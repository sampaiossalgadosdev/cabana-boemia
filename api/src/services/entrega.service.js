/**
 * Entregadores do Taaki, Etapa 3: a entrega e as exceções.
 *
 * Entregador (app): "Retirei" (o cliente vê "Saiu para entrega"), "Cheguei", "Entregue",
 * "Cliente não atendeu" (só `esperaClienteNaoAtendeuMin` depois do "Cheguei") e "Perdi/derrubei o
 * pedido" (depois do "Retirei"). Cada pedido do agrupamento tem os seus.
 * - Entregue pago (online ou "pago agora" no balcão): o pedido finaliza na hora. Em dinheiro: o
 *   pedido continua aberto com o "dinheiro pendente" até a loja dar a baixa ("Recebi o dinheiro do
 *   entregador" = o finalizar) ou o ADMIN liberar o entregador; enquanto isso ele não aceita outro.
 * - Perdi/derrubei: o valor dos produtos (subtotal − desconto) vira desconto da diária dele (Etapa 4
 *   aplica) e crédito da loja no fechamento semanal; a loja recebe uma comanda nova (REFAÇÃO) do
 *   mesmo pedido, sem novo chamado nem nova baixa de estoque; quando ela marcar "Pronto" de novo, o
 *   alarme vai só para ele.
 * Loja (PDV): "Pedido devolvido: cliente não atendeu" (também com motoboy próprio): pago = FINALIZADO
 * sem estorno; na entrega = CANCELADO (estoque volta, a loja não deve a taxa; o Taaki banca a taxa
 * do entregador). O cliente fica marcado: no app e no site só paga online até o ADMIN desmarcar.
 *
 * Travas: sempre o pedido e depois o chamado (`travarParaEntrega`), a mesma ordem do cancelamento.
 */
import { tipoDaPendencia } from '@restaurante/shared/hibrido';
import { liberarDesconto } from './descontoFrete.service.js';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { emitirParaEquipe, emitirParaEntregadores } from '../lib/eventos.js';
import { valorDaPerda, esperaParaNaoAtendeu, situacaoDaEntrega, dinheiroPendente } from '@restaurante/shared/chamado';
import * as repo from '../repositories/chamado.repository.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import * as configuracao from './configuracaoPlataforma.service.js';
import { desmarcarNumero, marcarNumero } from './marcaTelefone.service.js';
import { OPCOES_TRANSACAO, STATUS_ABERTOS, ehDaLoja, pedidoDaEquipe, cancelarNaTransacao, avisarCancelamento } from './pedido.service.js';
import { finalizarNaTransacao, avisarFinalizado } from './equipe.service.js';
import * as ilhaService from './ilha.service.js';
import { pedidoAceito, recalcularDisponiveis, notificarEntregador, ganhoDoChamado } from './chamado.service.js';
import { lancarGanho, lancarPerda } from './fechamentoEntregador.service.js';

const naoEncontrado = () => new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });
const passo = (mensagem, codigo = 'PASSO_INVALIDO') => new ErroHttp(409, mensagem, { codigo });

/** Pedido "pago" (o entregador não cobra nada): online ou "pago agora" no balcão. */
const pedidoPago = (p) => Boolean(p.meioOnline || p.pagoEm);

/**
 * Dentro da transação: trava pedido e chamado, confere que o chamado é DESTE entregador, aceito e
 * com o pedido aberto. Devolve o chamado (com o pedido).
 */
async function meuChamado(tx, usuarioId, pedidoId) {
  const c = await repo.travarParaEntrega(pedidoId, tx);
  if (!c || c.entregadorId !== usuarioId) throw naoEncontrado();
  if (c.status === 'ENCERRADO' || !STATUS_ABERTOS.includes(c.pedido.status)) {
    throw passo(c.pedido.status === 'CANCELADO' ? 'Este pedido foi cancelado.' : 'Este pedido já foi encerrado.', 'PEDIDO_ENCERRADO');
  }
  if (c.status !== 'ACEITO') throw naoEncontrado();
  return c;
}

/** Depois do commit de um passo do entregador: a equipe vê o pedido e o app dele atualiza. */
async function depoisDoPasso(c, { motivo = 'atualizado', recalcular = false, agora = new Date() } = {}) {
  const pedido = await pedidoRepo.buscarPorId(c.pedidoId);
  emitirParaEquipe(c.lojaId, 'pedido:atualizado', pedidoDaEquipe(pedido));
  emitirParaEntregadores('chamados:mudou', { pedidoId: c.pedidoId, motivo }, c.entregadorId);
  if (recalcular) await recalcularDisponiveis(agora);
  return pedido;
}

// ───────── Entregador ─────────

/** "Retirei": pegou o pedido na loja (também o refeito). O pedido vira "Saiu para entrega". */
export async function retirei(usuarioId, pedidoId, agora = new Date()) {
  const c = await prisma.$transaction(async (tx) => {
    const atual = await meuChamado(tx, usuarioId, pedidoId);
    if (atual.retiradoEm) return atual; // repetido
    if (atual.entregueEm || atual.naoAtendidoEm) throw passo('Este pedido já saiu da loja.');
    await repo.atualizar(pedidoId, { retiradoEm: agora, refacaoDesde: null, refacaoProntaEm: null }, tx);
    await pedidoRepo.atualizarSeAberto(pedidoId, { status: 'SAIU_ENTREGA' }, STATUS_ABERTOS, tx);
    return repo.buscar(pedidoId, tx);
  }, OPCOES_TRANSACAO);
  // Saiu da loja: o agrupamento (só o mesmo bairro) deixa de valer para este pedido.
  await depoisDoPasso(c, { recalcular: true, agora });
  return pedidoAceito(c, await espera());
}

/** "Cheguei" no endereço: começa a contar o tempo do "Cliente não atendeu". */
export async function cheguei(usuarioId, pedidoId, agora = new Date()) {
  const c = await prisma.$transaction(async (tx) => {
    const atual = await meuChamado(tx, usuarioId, pedidoId);
    if (!atual.retiradoEm) throw passo('Marque "Retirei" antes.');
    if (atual.entregueEm || atual.naoAtendidoEm) throw passo('Este pedido já foi resolvido.');
    if (atual.chegouEm) return atual;
    await repo.atualizar(pedidoId, { chegouEm: agora }, tx);
    return repo.buscar(pedidoId, tx);
  }, OPCOES_TRANSACAO);
  await depoisDoPasso(c);
  return pedidoAceito(c, await espera());
}

/**
 * "Cliente não atendeu": só `esperaClienteNaoAtendeuMin` depois do "Cheguei" (antes = 409
 * AINDA_NAO_PODE com os segundos que faltam). Ele volta para a loja; a taxa dele está garantida.
 */
export async function clienteNaoAtendeu(usuarioId, pedidoId, agora = new Date()) {
  const { esperaClienteNaoAtendeuMin } = await configuracao.obter();
  const c = await prisma.$transaction(async (tx) => {
    const atual = await meuChamado(tx, usuarioId, pedidoId);
    if (atual.naoAtendidoEm) return atual;
    if (atual.entregueEm) throw passo('Este pedido já foi entregue.');
    if (!atual.chegouEm) throw passo('Marque "Cheguei" antes.');
    const faltaMs = esperaParaNaoAtendeu(atual.chegouEm, esperaClienteNaoAtendeuMin, agora);
    if (faltaMs > 0) {
      throw new ErroHttp(409, `Espere ${esperaClienteNaoAtendeuMin} minutos depois do "Cheguei" e tente ligar para o cliente.`, {
        codigo: 'AINDA_NAO_PODE',
        detalhes: { segundos: Math.ceil(faltaMs / 1000) },
      });
    }
    // A taxa dele + o bônus das reaberturas (o bônus é sempre do Taaki).
    const ganho = ganhoDoChamado(atual);
    await repo.atualizar(pedidoId, { naoAtendidoEm: agora, ganhoEntregadorCentavos: ganho, taxaPagaPeloTaakiCentavos: atual.bonusCentavos ?? 0 }, tx);
    // Etapa 4: a taxa dele entra no dia de hoje (o fechamento diário).
    await lancarGanho(tx, { entregadorId: usuarioId, pedidoId, lojaId: atual.lojaId, valorCentavos: ganho, agora });
    return repo.buscar(pedidoId, tx);
  }, OPCOES_TRANSACAO);
  await depoisDoPasso(c);
  return pedidoAceito(c, esperaClienteNaoAtendeuMin);
}

/**
 * "Entregue". Pago: finaliza o pedido na hora (sem cobrar). Em dinheiro: o valor fica pendente com
 * ele (total do pedido) até a baixa da loja. `porAdmin`: o ADMIN marca por ele (celular sem
 * bateria); fica registrado quem marcou.
 */
export async function entregue(usuarioId, pedidoId, agora = new Date()) {
  const { c, finalizado } = await prisma.$transaction(async (tx) => {
    const atual = await meuChamado(tx, usuarioId, pedidoId);
    if (atual.entregueEm) return { c: atual, finalizado: null };
    if (atual.naoAtendidoEm) throw passo('O cliente não atendeu: leve o pedido de volta à loja.');
    if (!atual.retiradoEm) throw passo('Marque "Retirei" antes.');
    return marcarEntregue(tx, atual, { quem: usuarioId, agora });
  }, OPCOES_TRANSACAO);
  await depoisEntregue(c, finalizado, agora);
  return pedidoAceito(c, await espera());
}

async function marcarEntregue(tx, atual, { quem, agora, formaPagamento = null }) {
  const p = atual.pedido;
  const pago = pedidoPago(p);
  // A taxa dele + o bônus das reaberturas (pago pelo Taaki).
  const ganho = ganhoDoChamado(atual);
  await repo.atualizar(
    atual.pedidoId,
    {
      entregueEm: agora,
      entreguePorId: quem,
      retiradoEm: atual.retiradoEm ?? agora,
      refacaoDesde: null,
      refacaoProntaEm: null,
      ganhoEntregadorCentavos: ganho,
      taxaPagaPeloTaakiCentavos: atual.bonusCentavos ?? 0,
      ...(!pago && { dinheiroCentavos: p.totalCentavos }),
    },
    tx,
  );
  // Etapa 4: a taxa do entregador que aceitou (também quando o ADMIN marca por ele), com o bônus.
  await lancarGanho(tx, { entregadorId: atual.entregadorId, pedidoId: atual.pedidoId, lojaId: atual.lojaId, valorCentavos: ganho, agora });
  let finalizado = null;
  if (pago) {
    finalizado = await finalizarNaTransacao(tx, atual.lojaId, atual.pedidoId, { agora, entregaJaResolvida: true });
  } else if (formaPagamento) {
    // ADMIN finalizando o pedido em dinheiro: a baixa também é dele.
    finalizado = await finalizarNaTransacao(tx, atual.lojaId, atual.pedidoId, { formaPagamento, agora, usuarioId: quem, entregaJaResolvida: true });
  }
  return { c: await repo.buscar(atual.pedidoId, tx), finalizado };
}

async function depoisEntregue(c, finalizado, agora) {
  if (finalizado) {
    avisarFinalizado(c.lojaId, finalizado, agora);
    emitirParaEntregadores('chamados:mudou', { pedidoId: c.pedidoId, motivo: 'entregue' }, c.entregadorId);
    await recalcularDisponiveis(agora);
  } else {
    // Em dinheiro: ele fica bloqueado até a baixa (sai da contagem de disponíveis).
    await depoisDoPasso(c, { motivo: 'entregue', recalcular: true, agora });
  }
}

/**
 * "Perdi/derrubei o pedido" (depois do "Retirei"): desconto da diária dele, crédito da loja, a
 * comanda de refação (com o aviso grande) e o pedido volta para a loja refazer, preso a ele.
 */
export async function perdi(usuarioId, pedidoId, agora = new Date()) {
  const { c, trabalho } = await prisma.$transaction(async (tx) => {
    const atual = await meuChamado(tx, usuarioId, pedidoId);
    if (!atual.retiradoEm) throw passo('Só depois do "Retirei".');
    if (atual.entregueEm || atual.naoAtendidoEm) throw passo('Este pedido já foi resolvido.');
    const p = atual.pedido;
    const valor = valorDaPerda(p);
    const nome = (await tx.usuario.findUnique({ where: { id: usuarioId }, select: { nome: true } }))?.nome ?? 'entregador';
    await repo.atualizar(
      pedidoId,
      {
        retiradoEm: null,
        chegouEm: null,
        refacaoDesde: agora,
        refacaoProntaEm: null,
        refacoes: { increment: 1 },
        descontoPerdaCentavos: { increment: valor },
      },
      tx,
    );
    // Volta para a cozinha (o cliente vê "Atrasado: seu pedido está sendo refeito").
    await pedidoRepo.atualizarSeAberto(pedidoId, { status: 'EM_PREPARO' }, STATUS_ABERTOS, tx);
    if (valor > 0) {
      await tx.lancamentoLoja.create({
        data: {
          lojaId: atual.lojaId,
          pedidoId,
          tipo: 'CREDITO_PERDA_ENTREGA',
          valorCentavos: -valor,
          observacao: `Pedido perdido/derrubado pelo entregador ${nome}`.slice(0, 300),
          criadoEm: agora,
        },
      });
    }
    const ocorrencia = await tx.ocorrenciaEntrega.create({
      data: { tipo: 'PEDIDO_PERDIDO', pedidoId, lojaId: atual.lojaId, entregadorId: usuarioId, valorCentavos: valor, registradoPorId: usuarioId, criadoEm: agora },
    });
    // Etapa 4: o desconto entra no dia do "Perdi" (o fechamento diário dele).
    await lancarPerda(tx, { entregadorId: usuarioId, pedidoId, lojaId: atual.lojaId, valorCentavos: valor, ocorrenciaId: ocorrencia.id, agora });
    const trabalho = await ilhaService.criarDocumentos(tx, { lojaId: atual.lojaId, pedidoId, tipo: 'PEDIDO', agora, refacao: true });
    return { c: await repo.buscar(pedidoId, tx), trabalho };
  }, OPCOES_TRANSACAO);
  emitirParaEquipe(c.lojaId, 'impressao:nova', trabalho);
  // Agora ele tem um pedido aceito sem retirada: só aceita o mesmo bairro até buscar o refeito.
  await depoisDoPasso(c, { recalcular: true, agora });
  return pedidoAceito(c, await espera());
}

const espera = async () => (await configuracao.obter()).esperaClienteNaoAtendeuMin;

// ───────── Loja ─────────

/**
 * Refação pronta (o "Pronto" do PDV num pedido refeito): marca e toca o alarme SÓ no celular do
 * entregador dele (socket na sala dele + push no canal de alarme). Chamado de `marcarPronto`.
 */
export async function avisarRefacaoPronta(c) {
  const dados = { pedidoId: c.pedidoId, numeroDia: c.pedido?.numeroDia ?? null, loja: c.pedido?.loja?.nome ?? null };
  emitirParaEntregadores('entrega:refacao-pronta', dados, c.entregadorId);
  emitirParaEntregadores('chamados:mudou', { pedidoId: c.pedidoId, motivo: 'refacao-pronta' }, c.entregadorId);
  await notificarEntregador(c.entregadorId, {
    title: 'SEU PEDIDO REFEITO ESTÁ PRONTO',
    body: `Buscar na loja ${dados.loja ?? ''}`.trim(),
    data: { tipo: 'refacao-pronta', ...dados },
    alarme: true,
  });
}

/**
 * "Pedido devolvido: cliente não atendeu" (PDV; também loja com motoboy próprio). Com entregador do
 * Taaki, só depois do "Cliente não atendeu" dele. Pago = FINALIZADO sem estorno; na entrega =
 * CANCELADO (estoque volta, a loja não deve a taxa; o Taaki banca a taxa do entregador). O cliente
 * fica marcado (só pagamento online) e a ocorrência vai para o ADMIN.
 */
export async function pedidoDevolvido(lojaId, pedidoId, { usuarioId = null, agora = new Date() } = {}) {
  const inicial = await pedidoRepo.buscarStatus(pedidoId);
  if (!ehDaLoja(inicial, lojaId) || inicial.canal === 'SALAO') throw naoEncontrado();
  const r = await prisma.$transaction(async (tx) => {
    const ch = await repo.travarParaEntrega(pedidoId, tx);
    const p = await pedidoRepo.buscarPorId(pedidoId, tx);
    if (!STATUS_ABERTOS.includes(p.status)) {
      throw passo(`Pedido já está ${p.status === 'CANCELADO' ? 'cancelado' : 'finalizado'}`, 'PEDIDO_ENCERRADO');
    }
    if (p.retirarNoBalcao || !p.enderecoTexto) throw passo('Este pedido não é de entrega.', 'SEM_ENTREGA');
    const aceito = ch?.status === 'ACEITO' ? ch : null;
    if (aceito && !aceito.naoAtendidoEm) {
      throw passo('O entregador ainda não marcou "Cliente não atendeu".', 'ENTREGADOR_NAO_MARCOU');
    }
    const pago = pedidoPago(p);
    if (aceito && !pago) {
      // Em dinheiro: o cliente não pagou; o Taaki banca a taxa do entregador.
      await repo.atualizar(pedidoId, { taxaPagaPeloTaakiCentavos: aceito.ganhoEntregadorCentavos ?? ganhoDoChamado(aceito) }, tx);
    }
    let resultado;
    if (pago) {
      resultado = { pedido: await finalizarNaTransacao(tx, lojaId, pedidoId, { agora, entregaJaResolvida: true }), trabalho: null, cancelado: false };
      // Pago e o cliente não atendeu: o desconto no frete volta a contar (decisão do dono).
      await liberarDesconto(tx, pedidoId);
    } else {
      const { trabalho } = await cancelarNaTransacao(tx, lojaId, pedidoId, { usuarioId, agora, devolucao: true });
      resultado = { trabalho, cancelado: true };
    }
    await tx.pedido.update({ where: { id: pedidoId }, data: { naoEntregueEm: agora, devolvidoPorId: usuarioId } });
    if (p.clienteId) {
      await tx.cliente.updateMany({
        where: { id: p.clienteId, somenteOnline: false },
        data: { somenteOnline: true, somenteOnlineEm: agora, somenteOnlinePedidoId: pedidoId },
      });
    }
    // E o número do pedido: qualquer conta que verificar este telefone herda a marca.
    await marcarNumero(tx, { telefone: p.telefone, pedidoId, clienteId: p.clienteId ?? null, agora });
    await tx.ocorrenciaEntrega.create({
      data: {
        tipo: 'CLIENTE_NAO_ATENDEU',
        pedidoId,
        lojaId,
        entregadorId: aceito?.entregadorId ?? null,
        detalhe: pago ? 'Pago: finalizado sem estorno' : aceito ? 'Na entrega: cancelado; o Taaki paga a taxa do entregador' : 'Na entrega: cancelado',
        registradoPorId: usuarioId,
        criadoEm: agora,
      },
    });
    return { ...resultado, pedido: await pedidoRepo.buscarPorId(pedidoId, tx), entregadorId: aceito?.entregadorId ?? null };
  }, OPCOES_TRANSACAO);
  const equipe = r.cancelado ? avisarCancelamento(lojaId, r.pedido, r.trabalho) : avisarFinalizado(lojaId, r.pedido, agora);
  if (r.entregadorId) emitirParaEntregadores('chamados:mudou', { pedidoId, motivo: 'devolvido' }, r.entregadorId);
  return equipe;
}

// ───────── ADMIN ─────────

const SELECT_LISTA_ADMIN = {
  numeroDia: true,
  nomeCliente: true,
  telefone: true,
  totalCentavos: true,
  loja: { select: { id: true, nome: true } },
};

/** Pedidos com dinheiro pendente (o entregador entregou em dinheiro e a loja ainda não deu a baixa). */
export async function listarDinheiroPendente() {
  const linhas = await repo.listarDinheiroPendente();
  return linhas.map((c) => ({
    pedidoId: c.pedidoId,
    numeroDia: c.pedido.numeroDia,
    loja: { id: c.lojaId, nome: c.pedido.loja.nome },
    cliente: c.pedido.nomeCliente,
    entregador: { id: c.entregadorId, nome: c.entregador?.usuario?.nome ?? null, telefone: c.entregador?.telefone ?? null },
    dinheiroCentavos: c.dinheiroCentavos,
    // Híbrido: o que ele leva de volta à loja (o tipo sai da forma do pedido).
    pendencia: tipoDaPendencia(c.pedido),
    entregueEm: c.entregueEm,
  }));
}

/**
 * Entregas em andamento (chamado aceito e pedido aberto), para o ADMIN: a situação, o entregador e
 * o dinheiro pendente. Base do "Finalizar pelo entregador" e do "Liberar entregador".
 */
export async function listarEmAndamento() {
  const linhas = await prisma.chamadoEntrega.findMany({
    where: { status: 'ACEITO' },
    orderBy: { aceitoEm: 'asc' },
    select: {
      ...repo.SELECT_CHAMADO,
      entregador: { select: { telefone: true, usuario: { select: { id: true, nome: true } } } },
    },
  });
  return linhas.map((c) => ({
    pedidoId: c.pedidoId,
    numeroDia: c.pedido.numeroDia,
    loja: { id: c.lojaId, nome: c.pedido.loja.nome },
    cliente: c.pedido.nomeCliente,
    bairroNome: c.bairroNome,
    entregador: { id: c.entregadorId, nome: c.entregador?.usuario?.nome ?? null, telefone: c.entregador?.telefone ?? null },
    situacao: situacaoDaEntrega(c),
    dinheiroPendente: dinheiroPendente(c),
    dinheiroCentavos: c.dinheiroCentavos,
    pendencia: dinheiroPendente(c) ? tipoDaPendencia(c.pedido) : null,
    aceitoEm: c.aceitoEm,
    entregueEm: c.entregueEm,
  }));
}

/**
 * Chamados esperando entregador (disponíveis), para o ADMIN: há quanto tempo, quantas reaberturas,
 * o bônus e quantas recusas agora. Base do "Reabrir chamado" e do "Finalizar (entrega pela loja)".
 */
export async function listarEsperando() {
  const linhas = await prisma.chamadoEntrega.findMany({
    where: { status: 'DISPONIVEL' },
    orderBy: { disponivelDesde: 'asc' },
    select: { ...repo.SELECT_CHAMADO, _count: { select: { recusas: true } } },
  });
  return linhas.map((c) => ({
    pedidoId: c.pedidoId,
    numeroDia: c.pedido.numeroDia,
    loja: { id: c.lojaId, nome: c.pedido.loja.nome },
    cliente: c.pedido.nomeCliente,
    bairroNome: c.bairroNome,
    disponivelDesde: c.disponivelDesde,
    reaberturas: c.reaberturas ?? 0,
    bonusCentavos: c.bonusCentavos ?? 0,
    valorEntregadorCentavos: ganhoDoChamado(c),
    recusas: c._count.recusas,
  }));
}

/** ADMIN libera o entregador (fica registrado quem); o pedido continua aberto até a baixa da loja. */
export async function liberarDinheiro(pedidoId, usuarioId, agora = new Date()) {
  const c = await repo.buscar(pedidoId);
  if (!c) throw naoEncontrado();
  if (!(await repo.liberarDinheiro(pedidoId, usuarioId, agora))) {
    throw passo('Este pedido não tem dinheiro pendente.', 'SEM_DINHEIRO_PENDENTE');
  }
  emitirParaEquipe(c.lojaId, 'pedido:atualizado', pedidoDaEquipe(await pedidoRepo.buscarPorId(pedidoId)));
  emitirParaEntregadores('chamados:mudou', { pedidoId, motivo: 'liberado' }, c.entregadorId);
  await recalcularDisponiveis(agora);
  return { liberado: true };
}

/**
 * ADMIN finaliza o pedido de um entregador que não consegue marcar (celular sem bateria): marca
 * "Entregue" por ele (registrado como do ADMIN) e finaliza. Em dinheiro, a baixa também fica no
 * nome do ADMIN (caixa da loja aberto, como sempre). Cliente não atendeu = use "Pedido devolvido".
 * Sem entregador do Taaki (chamado esperando ou nunca chamado): é entrega pela loja (a taxa fica
 * com ela; o chamado, se havia, encerra e sai dos entregadores).
 */
export async function finalizarPeloAdmin(pedidoId, { usuarioId, agora = new Date() }) {
  const inicial = await pedidoRepo.buscarStatus(pedidoId);
  if (!inicial) throw naoEncontrado();
  const semEntregador = await prisma.$transaction(async (tx) => {
    const ch = await repo.travarParaEntrega(pedidoId, tx);
    if (ch?.status === 'ACEITO') return null;
    const p = await pedidoRepo.buscarPorId(pedidoId, tx);
    if (!STATUS_ABERTOS.includes(p.status)) throw passo('Este pedido já foi encerrado.', 'PEDIDO_ENCERRADO');
    if (p.valorEntregadorCentavos == null || p.retirarNoBalcao || !p.enderecoTexto) {
      throw passo('Este pedido não é entregue pelos entregadores do Taaki.', 'SEM_ENTREGA_EM_ANDAMENTO');
    }
    // Sem entregador do Taaki: a forma do pedido (o cartão do híbrido não vira dinheiro no caixa).
    return finalizarNaTransacao(tx, p.lojaId, pedidoId, { formaPagamento: pedidoPago(p) ? null : (p.formaPagamento ?? 'DINHEIRO'), agora, usuarioId, entregaPelaLoja: true });
  }, OPCOES_TRANSACAO);
  // avisarFinalizado também tira o chamado (se havia) dos entregadores.
  if (semEntregador) return avisarFinalizado(semEntregador.lojaId, semEntregador, agora);
  const { c, finalizado } = await prisma.$transaction(async (tx) => {
    const ch = await repo.travarParaEntrega(pedidoId, tx);
    if (!ch || ch.status !== 'ACEITO') throw passo('Este pedido não está com um entregador do Taaki.', 'SEM_ENTREGA_EM_ANDAMENTO');
    if (!STATUS_ABERTOS.includes(ch.pedido.status)) throw passo('Este pedido já foi encerrado.', 'PEDIDO_ENCERRADO');
    if (ch.naoAtendidoEm) throw passo('O cliente não atendeu: a loja usa "Pedido devolvido".');
    if (ch.entregueEm) {
      // Já entregue em dinheiro: o ADMIN dá a baixa.
      const pedido = await finalizarNaTransacao(tx, ch.lojaId, pedidoId, { formaPagamento: 'DINHEIRO', agora, usuarioId, entregaJaResolvida: true });
      return { c: await repo.buscar(pedidoId, tx), finalizado: pedido };
    }
    return marcarEntregue(tx, ch, { quem: usuarioId, agora, formaPagamento: 'DINHEIRO' });
  }, OPCOES_TRANSACAO);
  await depoisEntregue(c, finalizado, agora);
  return pedidoDaEquipe(finalizado ?? (await pedidoRepo.buscarPorId(pedidoId)));
}

/** Ocorrências (mais nova primeiro), com data, loja, entregador e cliente. */
export async function listarOcorrencias({ tipo = null, limite = 200 } = {}) {
  const linhas = await prisma.ocorrenciaEntrega.findMany({
    where: tipo ? { tipo } : {},
    orderBy: { id: 'desc' },
    take: limite,
    select: {
      id: true,
      tipo: true,
      valorCentavos: true,
      detalhe: true,
      criadoEm: true,
      pedidoId: true,
      pedido: { select: { ...SELECT_LISTA_ADMIN, clienteId: true } },
      entregador: { select: { usuario: { select: { nome: true } } } },
      registradoPor: { select: { nome: true } },
    },
  });
  return linhas.map((o) => ({
    id: o.id,
    tipo: o.tipo,
    criadoEm: o.criadoEm,
    pedidoId: o.pedidoId,
    numeroDia: o.pedido.numeroDia,
    loja: o.pedido.loja,
    entregador: o.entregador?.usuario?.nome ?? null,
    cliente: { id: o.pedido.clienteId, nome: o.pedido.nomeCliente, telefone: o.pedido.telefone },
    valorCentavos: o.valorCentavos,
    detalhe: o.detalhe,
    registradoPor: o.registradoPor?.nome ?? null,
  }));
}

/** Clientes marcados (só pagamento online). */
export async function listarClientesMarcados() {
  const linhas = await prisma.cliente.findMany({
    where: { somenteOnline: true },
    orderBy: { somenteOnlineEm: 'desc' },
    select: { id: true, nome: true, telefone: true, email: true, somenteOnlineEm: true, somenteOnlinePedidoId: true },
  });
  return linhas;
}

/**
 * ADMIN desmarca o cliente (volta a poder pagar na entrega): a conta e o número dela (senão a
 * marca do número continuaria valendo e o botão não teria efeito).
 */
export async function desmarcarCliente(clienteId) {
  const cliente = await prisma.cliente.findUnique({ where: { id: clienteId }, select: { telefone: true } });
  const { count } = await prisma.cliente.updateMany({
    where: { id: clienteId, somenteOnline: true },
    data: { somenteOnline: false, somenteOnlineEm: null, somenteOnlinePedidoId: null },
  });
  const numero = cliente?.telefone ? await desmarcarNumero(cliente.telefone) : false;
  if (!count && !numero) throw new ErroHttp(404, 'Cliente não encontrado ou não marcado', { codigo: 'NAO_ENCONTRADO' });
  return { desmarcado: true };
}

