/**
 * Entregadores do Taaki, Etapa 2: o chamado.
 *
 * - Nasce no "Pronto (chamar entregador)" do PDV (`marcarPronto`), em pedido com entrega de loja
 *   PLATAFORMA. Vai para TODOS os entregadores online (socket `chamados:mudou` + push).
 * - Aceite (`aceitar`): o primeiro leva. Com a linha do entregador travada (dois aceites dele ao
 *   mesmo tempo não furam o agrupamento), confere online, a regra dos 10 minutos e o mesmo
 *   bairro, e faz o UPDATE condicionado ao chamado ainda DISPONIVEL (só um vence; o outro leva
 *   409 CHAMADO_JA_ACEITO "Pedido já aceito por outro entregador").
 * - Recusa (`recusar`): o pedido some só para quem recusou; no máximo `recusasPorDiaMax` por dia
 *   (409 LIMITE_RECUSAS). Todos os elegíveis (online, sem dinheiro pendente) recusaram = o chamado
 *   REABRE na hora (`reabrirSeTodosRecusaram`: as recusas são apagadas, todos recebem de novo, o
 *   entregador ganha um bônus pago pelo Taaki até o teto; o ADMIN recebe o alerta uma vez). O
 *   ADMIN também reabre pela tela Entregas (`reabrirPeloAdmin`, sem bônus).
 * - Rotina de 1 minuto (`iniciarRotinaChamados`): "chamado disponível" de cada online livre (base do
 *   offline por falta de aceite; quem está no meio de uma entrega não conta), o offline em si, a
 *   reabertura dos recusados por todos e o alerta do tempo máximo (`esperaChamadoMin`). O pedido
 *   nunca é cancelado sozinho.
 * - "Entregar com motoboy da loja" (`entregarPelaLoja`, PDV, só com o chamado disponível): o chamado
 *   encerra, sai dos entregadores e a taxa fica com a loja.
 * - Pedido finalizado ou cancelado: o chamado encerra (`encerrarNaTransacao`) e sai de todos.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { emitirParaEquipe, emitirParaEntregadores } from '../lib/eventos.js';
import { enviadorPush, tokenExpoValido } from '../lib/push.js';
import { avaliarChamados, dinheiroPendente, situacaoDaEntrega, partesDoEndereco, tagDoChamado, valorDaPerda } from '@restaurante/shared/chamado';
import { formatarDinheiro } from '@restaurante/shared/cupom';
import { dividirTaxaEntrega } from '@restaurante/shared/split';
import {
  AVISO_PAGAMENTO_NA_ENTREGA,
  TERMO_HIBRIDO_VERSAO,
  cobraComMaquininha,
  problemaParaChamarTaaki,
  textoDevolverMaquininha,
  textoLevarMaquininha,
  textoObservacaoMaquininha,
  tipoDaPendencia,
} from '@restaurante/shared/hibrido';
import * as lojaRepo from '../repositories/loja.repository.js';
import * as repo from '../repositories/chamado.repository.js';
import * as entregadorRepo from '../repositories/entregador.repository.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import * as configuracao from './configuracaoPlataforma.service.js';
import * as entregadorService from './entregador.service.js';
import { criarAlerta } from './alerta.service.js';
import { OPCOES_TRANSACAO, STATUS_ABERTOS, ehDaLoja, pedidoDaEquipe } from './pedido.service.js';

/** Canal do Android (criado no app com o som de alarme): o nome é o mesmo dos dois lados. Só chamado e refação. */
export const CANAL_ANDROID_CHAMADOS = 'chamados';
/** Canal dos avisos sem alarme (importância normal, som padrão, respeita o Não perturbe). */
export const CANAL_ANDROID_AVISOS = 'avisos';
/** Som próprio do chamado (arquivo incluído no build do app). */
export const SOM_CHAMADO = 'alarme_chamado.wav';

const naoEncontrado = () => new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });

// ───────── PDV: "Pronto (chamar entregador)" ─────────

/**
 * A loja marcou o pedido como pronto: cria o chamado (uma vez; repetir devolve como está).
 * Só pedido com entrega pelos entregadores do Taaki, aberto. Pago online ainda sem o aceite da
 * loja: o "pronto" também é o aceite (como Em preparo).
 */
export async function marcarPronto(lojaId, pedidoId, { usuarioId = null, agora = new Date() } = {}) {
  let criado = false;
  let refacaoPronta = null;
  const pedido = await prisma.$transaction(async (tx) => {
    // Pedido travado: o cancelamento pelo cliente (permitido só sem chamado) não cruza com o "Pronto".
    await tx.$queryRaw`SELECT "id" FROM "Pedido" WHERE "id" = ${pedidoId} FOR UPDATE`;
    const atual = await pedidoRepo.buscarStatus(pedidoId, tx);
    if (!ehDaLoja(atual, lojaId) || atual.canal === 'SALAO') throw naoEncontrado();
    const p = await tx.pedido.findUnique({
      where: { id: pedidoId },
      select: { status: true, retirarNoBalcao: true, enderecoTexto: true, bairroNome: true, valorEntregadorCentavos: true, meioOnline: true, aceitoEm: true },
    });
    if (!STATUS_ABERTOS.includes(p.status)) {
      throw new ErroHttp(409, `Pedido já está ${p.status === 'CANCELADO' ? 'cancelado' : 'finalizado'}`, { codigo: 'PEDIDO_ENCERRADO' });
    }
    if (p.retirarNoBalcao || !p.enderecoTexto || p.valorEntregadorCentavos == null) {
      throw new ErroHttp(409, 'Este pedido não é entregue pelos entregadores do Taaki.', { codigo: 'SEM_ENTREGADOR_TAAKI' });
    }
    // Refação (Etapa 3): o pedido perdido foi refeito; o "Pronto" avisa só o entregador dele.
    const existente = await repo.buscar(pedidoId, tx);
    if (atual.entregaPelaLojaEm) {
      throw new ErroHttp(409, 'Este pedido está com o motoboy da loja.', { codigo: 'ENTREGA_PELA_LOJA' });
    }
    if (existente?.status === 'ACEITO' && existente.refacaoDesde) {
      if (!existente.refacaoProntaEm) {
        await repo.atualizar(pedidoId, { refacaoProntaEm: agora }, tx);
        refacaoPronta = await repo.buscar(pedidoId, tx);
      }
      return pedidoRepo.buscarPorId(pedidoId, tx);
    }
    // Dois "Pronto" ao mesmo tempo: um cria, o outro acha o criado (sem erro).
    criado = await repo.criarSeNaoExiste({ pedidoId, lojaId, bairroNome: (p.bairroNome ?? '').slice(0, 80), chamadoPorId: usuarioId, disponivelDesde: agora }, tx);
    if (p.meioOnline && !p.aceitoEm) {
      await tx.pedido.updateMany({ where: { id: pedidoId, aceitoEm: null }, data: { aceitoEm: agora } });
    }
    return pedidoRepo.buscarPorId(pedidoId, tx);
  }, OPCOES_TRANSACAO);
  const equipe = pedidoDaEquipe(pedido);
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  if (refacaoPronta) {
    const { avisarRefacaoPronta } = await import('./entrega.service.js');
    await avisarRefacaoPronta(refacaoPronta);
  }
  if (criado) {
    emitirParaEntregadores('chamados:mudou', { pedidoId, motivo: 'novo' });
    await recalcularDisponiveis(agora);
    await notificarNovo(pedidoId);
  }
  return equipe;
}

// ───────── PDV: "Chamar entregador Taaki" (loja HÍBRIDA) ─────────

/** Taxa do Taaki (padrão da cidade ou exceção) para o bairro do pedido; null = fora da tabela. */
async function taxaTaakiDoBairro(bairroNome, db) {
  const { taxaTaakiPorNome } = await import('./bairro.service.js');
  return taxaTaakiPorNome(bairroNome, db);
}

/** Situação da chamada (o que o PDV mostra antes de confirmar e o que a rota confere). */
async function situacaoDaChamada(lojaId, p, db) {
  const loja = await lojaRepo.buscarPorId(lojaId, db);
  const taxaTaakiCentavos = await taxaTaakiDoBairro(p.bairroNome, db);
  const problema = problemaParaChamarTaaki(p, {
    modoEntrega: loja?.modoEntrega,
    termoAceito: loja?.termoHibridoVersao === TERMO_HIBRIDO_VERSAO,
    taxaTaakiCentavos,
  });
  return { loja, taxaTaakiCentavos, problema, maquininha: cobraComMaquininha(p) };
}

/**
 * Prévia do PDV antes de chamar: se pode, o motivo, quanto a loja vai dever (a taxa da tabela do
 * Taaki), se precisa confirmar o aviso da maquininha e se há entregador do Taaki disponível agora.
 */
export async function previaDaChamada(lojaId, pedidoId) {
  const p = await pedidoRepo.buscarPorId(pedidoId);
  if (!ehDaLoja(p, lojaId) || p.canal === 'SALAO') throw naoEncontrado();
  const { taxaTaakiCentavos, problema, maquininha } = await situacaoDaChamada(lojaId, p, prisma);
  return {
    podeChamar: !problema,
    codigo: problema?.codigo ?? null,
    mensagem: problema?.mensagem ?? null,
    taxaTaakiCentavos,
    precisaCiencia: maquininha,
    aviso: maquininha ? AVISO_PAGAMENTO_NA_ENTREGA : null,
    entregadoresDisponiveis: (await entregadorService.contarDisponiveis()) > 0,
  };
}

/**
 * Loja HÍBRIDA chama o entregador do Taaki num pedido (o pedido nasceu como motoboy próprio). Numa
 * transação com o pedido e o chamado travados (ordem pedido → chamado): confere a regra
 * (`problemaParaChamarTaaki`), exige `ciente` no pedido cobrado com a maquininha da loja (422
 * CIENCIA_OBRIGATORIA), grava no pedido a taxa da tabela do Taaki dividida pelo percentual de agora
 * (o que o entregador recebe e o que a loja deve no acerto semanal) e cria o chamado; depois da
 * desistência (chamado encerrado sem aceite) reabre o MESMO chamado, sem bônus. Chamado já
 * chamando = devolve o pedido como está (dois cliques não chamam duas vezes). A taxa que o cliente
 * pagou não muda.
 */
export async function chamarTaaki(lojaId, pedidoId, { usuarioId, ciente = false, agora = new Date() } = {}) {
  let chamou = false;
  const pedido = await prisma.$transaction(async (tx) => {
    const existente = await repo.travarParaEntrega(pedidoId, tx);
    const p = await pedidoRepo.buscarPorId(pedidoId, tx);
    if (!ehDaLoja(p, lojaId) || p.canal === 'SALAO') throw naoEncontrado();
    const { taxaTaakiCentavos, problema, maquininha } = await situacaoDaChamada(lojaId, p, tx);
    if (problema?.codigo === 'JA_CHAMADO') return p;
    if (problema) throw new ErroHttp(409, problema.mensagem, { codigo: problema.codigo });
    if (maquininha && ciente !== true) {
      throw new ErroHttp(422, AVISO_PAGAMENTO_NA_ENTREGA, { codigo: 'CIENCIA_OBRIGATORIA', detalhes: { aviso: AVISO_PAGAMENTO_NA_ENTREGA } });
    }
    const { percentualEntregador } = await configuracao.obter(tx);
    const divisao = dividirTaxaEntrega(taxaTaakiCentavos, percentualEntregador);
    await tx.pedido.update({
      where: { id: pedidoId },
      data: {
        origemTaxaEntrega: 'TABELA_TAAKI',
        valorEntregadorCentavos: divisao.entregadorCentavos,
        valorPlataformaEntregaCentavos: divisao.plataformaCentavos,
        percentualEntregador,
        taakiChamadoEm: agora,
        taakiChamadoPorId: usuarioId,
        entregaPelaLojaEm: null,
        // Pago online ainda sem o aceite da loja: chamar também é o aceite (como o "Pronto").
        ...(p.meioOnline && !p.aceitoEm && { aceitoEm: agora }),
      },
    });
    const bairroNome = (p.bairroNome ?? '').slice(0, 80);
    if (existente) {
      // Chamar de novo depois de desistir: o mesmo chamado volta a chamar (recusas apagadas, sem
      // bônus novo; as reaberturas e o bônus de antes ficam como estão).
      await repo.apagarRecusas(pedidoId, tx);
      await repo.atualizar(pedidoId, { status: 'DISPONIVEL', encerradoEm: null, disponivelDesde: agora, chamadoPorId: usuarioId, alertadoEm: null, bairroNome }, tx);
    } else {
      await repo.criarSeNaoExiste({ pedidoId, lojaId, bairroNome, chamadoPorId: usuarioId, disponivelDesde: agora }, tx);
    }
    chamou = true;
    return pedidoRepo.buscarPorId(pedidoId, tx);
  }, OPCOES_TRANSACAO);
  const equipe = pedidoDaEquipe(pedido);
  if (chamou) {
    emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
    emitirParaEntregadores('chamados:mudou', { pedidoId, motivo: 'novo' });
    await recalcularDisponiveis(agora);
    await notificarNovo(pedidoId);
  }
  return equipe;
}

/** Campos da chamada do Taaki no pedido: limpos quando a loja desiste (volta a motoboy da loja). */
export const SEM_CHAMADA_DO_TAAKI = Object.freeze({
  origemTaxaEntrega: null,
  valorEntregadorCentavos: null,
  valorPlataformaEntregaCentavos: null,
  percentualEntregador: null,
  taakiChamadoEm: null,
  taakiChamadoPorId: null,
});

// ───────── App do entregador ─────────

/**
 * O que o entregador recebe neste pedido: a taxa dele + o bônus das reaberturas (pago pelo Taaki).
 * É o valor do card, do pedido aceito e do ganho no fechamento.
 */
export const ganhoDoChamado = (c) => (c.pedido?.valorEntregadorCentavos ?? 0) + (c.bonusCentavos ?? 0);

/** Card de um chamado disponível (antes do aceite: nada do cliente). */
function cardDoChamado(c) {
  const p = c.pedido;
  return {
    pedidoId: c.pedidoId,
    loja: { nome: p.loja.nome, logoUrl: p.loja.logoUrl ?? null },
    bairroNome: c.bairroNome,
    // Já com o bônus (o app mostra "inclui bônus de R$ 0,50").
    valorEntregadorCentavos: ganhoDoChamado(c),
    bonusCentavos: c.bonusCentavos ?? 0,
    reaberturas: c.reaberturas ?? 0,
    formaPagamento: p.formaPagamento,
    pagoOnline: Boolean(p.meioOnline),
    // Pago no balcão antes da entrega (loja híbrida): o app novo não mostra "na entrega" (aditivo).
    pagoAgora: Boolean(p.pagoEm),
    disponivelDesde: c.disponivelDesde,
  };
}

/**
 * Pedido aceito por ele: tudo o que precisa para buscar na loja e entregar (com os contatos) e a
 * situação da entrega (Etapa 3: os botões). `esperaMin`: tempo do "Cliente não atendeu".
 */
export function pedidoAceito(c, esperaMin = null) {
  const p = c.pedido;
  const partes = partesDoEndereco(p.enderecoTexto);
  return {
    pedidoId: c.pedidoId,
    numeroDia: p.numeroDia,
    aceitoEm: c.aceitoEm,
    retiradoEm: c.retiradoEm ?? null,
    chegouEm: c.chegouEm ?? null,
    naoAtendidoEm: c.naoAtendidoEm ?? null,
    entregueEm: c.entregueEm ?? null,
    refacoes: c.refacoes ?? 0,
    refacaoDesde: c.refacaoDesde ?? null,
    refacaoProntaEm: c.refacaoProntaEm ?? null,
    situacao: situacaoDaEntrega(c),
    dinheiroPendente: dinheiroPendente(c),
    dinheiroCentavos: c.dinheiroCentavos ?? null,
    // "Cliente não atendeu" aparece a partir daqui (null = ainda não chegou).
    naoAtendeuApos: c.chegouEm && esperaMin != null ? new Date(new Date(c.chegouEm).getTime() + esperaMin * 60_000) : null,
    // O que cobrar na entrega: nada (pago) ou o total em dinheiro, com o troco.
    cobrarCentavos: p.meioOnline || p.pagoEm ? 0 : p.totalCentavos,
    // "Perdi/derrubei": o desconto que a tela mostra antes de confirmar (produtos sem a taxa).
    valorPerdaCentavos: valorDaPerda(p),
    bairroNome: c.bairroNome,
    valorEntregadorCentavos: ganhoDoChamado(c),
    bonusCentavos: c.bonusCentavos ?? 0,
    formaPagamento: p.formaPagamento,
    pagoOnline: Boolean(p.meioOnline),
    pagoAgora: Boolean(p.pagoEm),
    totalCentavos: p.totalCentavos,
    trocoParaCentavos: p.trocoParaCentavos ?? null,
    // Maquininha da loja (híbrido): o aviso na frente da observação (o app mostra "Obs.: …").
    observacao: cobraComMaquininha(p) ? [textoObservacaoMaquininha(p), p.observacao].filter(Boolean).join(' · ') : (p.observacao ?? null),
    // Bebida alcoólica (+18): "conferir documento na entrega".
    temBebidaAlcoolica: Boolean(p.temBebidaAlcoolica),
    cliente: {
      nome: p.nomeCliente,
      telefone: p.telefone ?? null,
      endereco: p.enderecoTexto ?? null,
      rua: partes.endereco || null,
      complemento: partes.complemento,
      referencia: partes.referencia,
    },
    loja: { nome: p.loja.nome, whatsapp: p.loja.whatsapp ?? null, endereco: p.loja.endereco ?? null, logoUrl: p.loja.logoUrl ?? null },
  };
}

/**
 * O entregador vê o chamado? O de demonstração (revisores das lojas de apps) só vê os de loja
 * escondida (a loja de demonstração): nunca um pedido real. Os outros veem todos, como sempre.
 */
export const chamadoVisivelPara = (demonstracao, c) => !demonstracao || Boolean(c?.pedido?.loja?.oculta);

const ehDemonstracao = async (usuarioId, db) =>
  Boolean((await db.entregador.findUnique({ where: { usuarioId }, select: { demonstracao: true } }))?.demonstracao);

/** Os disponíveis que ele vê (sem os recusados), avaliados com as regras. */
async function avaliadosPara(usuarioId, agora, db = prisma) {
  const [disponiveis, recusados, andamento, pendentes, demonstracao] = await Promise.all([
    repo.listarDisponiveis(db),
    repo.recusadosPor(usuarioId, db),
    repo.emAndamentoDo(usuarioId, db),
    repo.dinheiroPendenteDo(usuarioId, db),
    ehDemonstracao(usuarioId, db),
  ]);
  const visiveis = disponiveis.filter((c) => !recusados.has(c.pedidoId) && chamadoVisivelPara(demonstracao, c));
  const bairrosEmAndamento = [...new Set(andamento.map((c) => c.bairroNome))];
  let avaliados = avaliarChamados(visiveis, { agora, bairrosEmAndamento });
  // Etapa 3: com dinheiro pendente, nenhum pedido novo até levar o dinheiro à loja. Híbrido: com a
  // maquininha da loja (cartão ou Pix na entrega), até a loja confirmar que recebeu de volta.
  if (pendentes.length) {
    const bloqueio = motivoDaPendencia(pendentes[0]);
    avaliados = avaliados.map((a) => ({ ...a, podeAceitar: false, motivo: bloqueio.motivo, bloqueio: bloqueio.tipo }));
  }
  return { avaliados, visiveis, bairrosEmAndamento, pendentes };
}

/** Recusas do dia para a tela (o app tira o "Recusar" quando acabam). */
const paraAppRecusas = (e) => ({ recusasHoje: e.recusasHoje, recusasMax: e.recusasMax, recusasRestantes: e.recusasRestantes });

const MOTIVO_DINHEIRO = 'Leve o dinheiro do pedido entregue à loja antes de aceitar outro pedido.';

/** O que ele precisa levar à loja antes de outro pedido: o dinheiro ou a maquininha (o tipo sai da forma do pedido). */
function motivoDaPendencia(c) {
  if (tipoDaPendencia(c.pedido) === 'MAQUININHA') {
    return { tipo: 'MAQUININHA', motivo: textoDevolverMaquininha(c.pedido.loja?.nome, c.pedido.numeroDia), codigo: 'MAQUININHA_PENDENTE' };
  }
  const n = c.pedido.numeroDia;
  return { tipo: 'DINHEIRO', motivo: MOTIVO_DINHEIRO, codigo: 'DINHEIRO_PENDENTE', erro: `Leve o dinheiro do pedido${n ? ` nº ${n}` : ''} à loja antes de aceitar outro pedido.` };
}

/**
 * Tela do entregador: chamados disponíveis (do mais antigo ao mais novo, com quem pode ser
 * aceito e o motivo dos outros) e os pedidos que ele aceitou. Offline = nenhum chamado.
 */
export async function listarParaEntregador(usuarioId, agora = new Date()) {
  const eu = await entregadorRepo.buscar(usuarioId);
  if (!eu) throw new ErroHttp(404, 'Entregador não encontrado', { codigo: 'NAO_ENCONTRADO' });
  const { esperaClienteNaoAtendeuMin } = await configuracao.obter();
  // Maquininha com ele (entregue, sem a baixa da loja): fora da lista, para o app não mostrar a faixa
  // "Leve R$ X à loja" (o bloqueio continua: os cards e o aceite dizem para devolver a maquininha).
  const aceitos = (await repo.aceitosDo(usuarioId))
    .filter((c) => !(dinheiroPendente(c) && tipoDaPendencia(c.pedido) === 'MAQUININHA'))
    .map((c) => pedidoAceito(c, esperaClienteNaoAtendeuMin));
  const pendente = aceitos.some((a) => a.dinheiroPendente);
  const estado = paraAppRecusas(await entregadorService.meuEstado(usuarioId, agora));
  const base = { aceitos, dinheiroPendente: pendente, esperaClienteNaoAtendeuMin, ...estado };
  if (!eu.online) return { online: false, chamados: [], bairrosEmAndamento: [], ...base };
  const { avaliados, visiveis, bairrosEmAndamento } = await avaliadosPara(usuarioId, agora);
  const porId = new Map(visiveis.map((c) => [c.pedidoId, c]));
  const chamados = avaliados.map((a) => ({
    ...cardDoChamado(porId.get(a.pedidoId)),
    esperaMs: a.esperaMs,
    mesmoBairro: a.mesmoBairro,
    podeAceitar: a.podeAceitar,
    // Pedido cobrado com a maquininha da loja (híbrido): o aviso vai no campo do motivo, que o app
    // 1.0.0 mostra em vermelho também quando dá para aceitar (antes do aceite, para poder recusar).
    motivo: a.motivo ?? (cobraComMaquininha(porId.get(a.pedidoId).pedido) ? textoLevarMaquininha(porId.get(a.pedidoId).pedido) : undefined),
    prioritario: a.prioritario,
    maisAntigo: a.maisAntigo,
  }));
  return { online: true, chamados, bairrosEmAndamento, ...base };
}

/**
 * Aceite. Tudo numa transação com a linha do entregador travada; o chamado só muda com o UPDATE
 * condicionado (`aceitarSeDisponivel`), que é o que garante um entregador só por pedido.
 */
/**
 * Só os testes: chamado no meio do aceite, entre a leitura do chamado e a lista dos disponíveis
 * (reproduz de propósito a corrida de dois aceites quase juntos). Em produção fica null.
 */
export const ganchosDeTeste = { depoisDeLerChamado: null };

export async function aceitar(usuarioId, pedidoId, agora = new Date()) {
  const chamado = await prisma.$transaction(async (tx) => {
    if (!(await entregadorRepo.travar(usuarioId, tx))) throw new ErroHttp(404, 'Entregador não encontrado', { codigo: 'NAO_ENCONTRADO' });
    const eu = await entregadorRepo.buscar(usuarioId, tx);
    if (!eu.online) throw new ErroHttp(409, 'Fique online para aceitar pedidos.', { codigo: 'ENTREGADOR_OFFLINE' });
    const atual = await repo.buscar(pedidoId, tx);
    if (!atual) throw naoEncontrado();
    if (atual.status === 'ACEITO' && atual.entregadorId === usuarioId) return atual; // repetido: já é dele
    if (atual.status === 'ACEITO') throw jaAceito();
    if (atual.status === 'ENCERRADO') throw new ErroHttp(409, 'Este pedido não está mais disponível.', { codigo: 'CHAMADO_ENCERRADO' });
    if (ganchosDeTeste.depoisDeLerChamado) await ganchosDeTeste.depoisDeLerChamado(pedidoId);
    const { avaliados, pendentes } = await avaliadosPara(usuarioId, agora, tx);
    // Etapa 3: dinheiro pendente bloqueia o aceite (os já aceitos continuam normais). Híbrido: a
    // maquininha da loja também (409 MAQUININHA_PENDENTE; o app mostra o texto da API).
    if (pendentes.length) {
      const p = motivoDaPendencia(pendentes[0]);
      throw new ErroHttp(409, p.erro ?? p.motivo, { codigo: p.codigo });
    }
    const meu = avaliados.find((a) => a.pedidoId === pedidoId);
    if (!meu) {
      // Saiu da lista entre as leituras: outro entregador aceitou (ou o pedido encerrou) no mesmo
      // instante. "Você recusou" só com a recusa dele gravada.
      const depois = await repo.buscar(pedidoId, tx);
      if (depois?.status === 'ACEITO') throw jaAceito();
      if ((await repo.recusadosPor(usuarioId, tx)).has(pedidoId)) {
        throw new ErroHttp(409, 'Você recusou este pedido.', { codigo: 'CHAMADO_RECUSADO' });
      }
      throw new ErroHttp(409, 'Este pedido não está mais disponível.', { codigo: 'CHAMADO_ENCERRADO' });
    }
    if (!meu.podeAceitar) {
      throw new ErroHttp(409, meu.motivo, { codigo: meu.bloqueio === 'BAIRRO' ? 'SO_MESMO_BAIRRO' : 'CHAMADO_MAIS_ANTIGO_PRIMEIRO' });
    }
    if ((await repo.aceitarSeDisponivel(pedidoId, usuarioId, agora, tx)) === 0) {
      // Perdeu: outro entregador levou ou o pedido foi finalizado/cancelado no mesmo instante.
      const depois = await repo.buscar(pedidoId, tx);
      if (depois?.status === 'ENCERRADO') throw new ErroHttp(409, 'Este pedido não está mais disponível.', { codigo: 'CHAMADO_ENCERRADO' });
      throw jaAceito();
    }
    // Aceitar zera o "chamado disponível" (o tempo sem aceite recomeça). As recusas do dia continuam.
    await entregadorRepo.atualizar(usuarioId, { chamadoDisponivelDesde: null }, tx);
    return repo.buscar(pedidoId, tx);
  }, OPCOES_TRANSACAO);

  const pedido = await pedidoRepo.buscarPorId(pedidoId);
  emitirParaEquipe(chamado.lojaId, 'pedido:atualizado', pedidoDaEquipe(pedido));
  emitirParaEntregadores('chamados:mudou', { pedidoId, motivo: 'aceito', entregadorId: usuarioId });
  await recalcularDisponiveis(agora);
  await notificarRemovido(pedidoId);
  return pedidoAceito(chamado, (await configuracao.obter()).esperaClienteNaoAtendeuMin);
}

const jaAceito = () => new ErroHttp(409, 'Pedido já aceito por outro entregador.', { codigo: 'CHAMADO_JA_ACEITO' });

/**
 * Recusa: o pedido some só para ele e conta nas recusas do dia (no limite, 409 LIMITE_RECUSAS).
 * Se todos os elegíveis recusaram, o chamado reabre na hora (com o bônus).
 */
export async function recusar(usuarioId, pedidoId, agora = new Date()) {
  const atual = await repo.buscar(pedidoId);
  if (!atual) throw naoEncontrado();
  if (atual.status !== 'DISPONIVEL') throw new ErroHttp(409, 'Este pedido não está mais disponível.', { codigo: 'CHAMADO_ENCERRADO' });
  // O de demonstração não recusa (nem gasta recusas em) um chamado que não vê.
  if (!chamadoVisivelPara(await ehDemonstracao(usuarioId, prisma), atual)) throw naoEncontrado();
  const { entregador } = await entregadorService.registrarRecusa(usuarioId, pedidoId, agora);
  emitirParaEntregadores('chamados:mudou', { pedidoId, motivo: 'recusado' }, usuarioId);
  await recalcularDisponiveis(agora);
  const reaberto = await reabrirSeTodosRecusaram(pedidoId, agora);
  // `ficouOffline` fica pela compatibilidade com o app anterior (recusa não deixa mais offline).
  return { entregador, ficouOffline: false, reaberto: Boolean(reaberto) };
}

/** Bônus depois de mais uma reabertura automática: soma, sem passar do teto (ou mantém, se já passou). */
export function bonusDepoisDaReabertura(atual, { bonusReaberturaCentavos, bonusReaberturaTetoCentavos }) {
  if (atual >= bonusReaberturaTetoCentavos) return atual;
  return Math.min(atual + bonusReaberturaCentavos, bonusReaberturaTetoCentavos);
}

/**
 * Todos os entregadores elegíveis (online, ativos, sem dinheiro pendente) recusaram o chamado?
 * Reabre NA HORA: apaga as recusas, soma o bônus (até o teto; depois continua reabrindo sem
 * aumentar), avisa todos (socket + alarme) e, na primeira vez do chamado, alerta o ADMIN. Sem
 * nenhum elegível online: só o alerta (ninguém para reabrir). Com a linha do chamado travada:
 * duas recusas ao mesmo tempo reabrem uma vez só. Devolve o chamado reaberto ou null. Nunca lança.
 */
export async function reabrirSeTodosRecusaram(pedidoId, agora = new Date()) {
  try {
    const config = await configuracao.obter();
    const r = await prisma.$transaction(async (tx) => {
      const c = await repo.travar(pedidoId, tx);
      if (!c || c.status !== 'DISPONIVEL') return null;
      const [ids, recusas] = await Promise.all([entregadorService.elegiveis(tx), repo.recusasDoChamado(pedidoId, tx)]);
      if (!recusas.size) return null;
      if (!ids.length) return { semNinguem: true };
      if (ids.some((id) => !recusas.has(id))) return null;
      await repo.apagarRecusas(pedidoId, tx);
      const bonusCentavos = bonusDepoisDaReabertura(c.bonusCentavos ?? 0, config);
      await repo.atualizar(pedidoId, { reaberturas: { increment: 1 }, reabertoEm: agora, bonusCentavos }, tx);
      return { chamado: await repo.buscar(pedidoId, tx) };
    }, OPCOES_TRANSACAO);
    if (!r) return null;
    if (r.semNinguem) {
      await alertarChamado(pedidoId, agora, 'Nenhum entregador disponível online para o pedido');
      return null;
    }
    await depoisDeReabrir(r.chamado, agora);
    const bonus = r.chamado.bonusCentavos ? ` (bônus do entregador agora ${formatarDinheiro(r.chamado.bonusCentavos)})` : '';
    await alertarChamado(pedidoId, agora, `Todos os entregadores recusaram: o chamado reabriu sozinho${bonus}`);
    return r.chamado;
  } catch (err) {
    console.warn(`[chamados] reabertura falhou: ${err.message}`);
    return null;
  }
}

/**
 * ADMIN (tela Entregas): reabre o chamado disponível (apaga as recusas e avisa todos de novo),
 * sem bônus e sem alerta. Encerrado ou já aceito = 409.
 */
export async function reabrirPeloAdmin(pedidoId, agora = new Date()) {
  const c = await prisma.$transaction(async (tx) => {
    const atual = await repo.travar(pedidoId, tx);
    if (!atual) throw naoEncontrado();
    if (atual.status !== 'DISPONIVEL') {
      throw new ErroHttp(409, atual.status === 'ACEITO' ? 'Um entregador já aceitou este pedido.' : 'Este chamado já foi encerrado.', {
        codigo: atual.status === 'ACEITO' ? 'CHAMADO_JA_ACEITO' : 'CHAMADO_ENCERRADO',
      });
    }
    await repo.apagarRecusas(pedidoId, tx);
    await repo.atualizar(pedidoId, { reaberturas: { increment: 1 }, reabertoEm: agora }, tx);
    return repo.buscar(pedidoId, tx);
  }, OPCOES_TRANSACAO);
  await depoisDeReabrir(c, agora);
  return { pedidoId, reaberturas: c.reaberturas, bonusCentavos: c.bonusCentavos };
}

/** Depois de reabrir: o pedido volta para todos (tela + alarme) e o PDV vê o bônus. */
async function depoisDeReabrir(c, agora) {
  emitirParaEntregadores('chamados:mudou', { pedidoId: c.pedidoId, motivo: 'reaberto' });
  try {
    emitirParaEquipe(c.lojaId, 'pedido:atualizado', pedidoDaEquipe(await pedidoRepo.buscarPorId(c.pedidoId)));
  } catch (err) {
    console.warn(`[chamados] aviso da reabertura ao PDV falhou: ${err.message}`);
  }
  await recalcularDisponiveis(agora);
  await notificarNovo(c.pedidoId);
}

async function alertarChamado(pedidoId, agora, motivo) {
  if (!(await repo.marcarAlertado(pedidoId, agora))) return false;
  const c = await repo.buscar(pedidoId);
  await criarAlerta({
    tipo: 'CHAMADO_SEM_ACEITE',
    lojaId: c.lojaId,
    pedidoId,
    mensagem: `${motivo}: pedido nº ${c.pedido.numeroDia ?? pedidoId} de ${c.pedido.loja.nome} para ${c.bairroNome}, esperando entregador desde ${c.disponivelDesde.toISOString()}. O pedido continua disponível.`,
  });
  return true;
}

// ───────── Entrega pela loja (PDV) ─────────

/**
 * "Entregar com motoboy da loja" (PDV): só enquanto o chamado está disponível (ninguém aceitou;
 * aceito = 409 ENTREGA_EM_ANDAMENTO). O chamado encerra e sai dos entregadores, a ocorrência fica
 * registrada e o pedido segue como entrega própria (a loja marca "Saiu para entrega" e finaliza
 * normalmente; a taxa fica com ela no livro-razão).
 */
export async function entregarPelaLoja(lojaId, pedidoId, { usuarioId = null, agora = new Date() } = {}) {
  const pedido = await prisma.$transaction(async (tx) => {
    const c = await repo.travarParaEntrega(pedidoId, tx);
    const p = await pedidoRepo.buscarPorId(pedidoId, tx);
    if (!ehDaLoja(p, lojaId) || p.canal === 'SALAO') throw naoEncontrado();
    if (!STATUS_ABERTOS.includes(p.status)) {
      throw new ErroHttp(409, `Pedido já está ${p.status === 'CANCELADO' ? 'cancelado' : 'finalizado'}`, { codigo: 'PEDIDO_ENCERRADO' });
    }
    if (c?.status === 'ACEITO') {
      throw new ErroHttp(409, 'Um entregador do Taaki já aceitou este pedido. Quem finaliza é o entregador.', { codigo: 'ENTREGA_EM_ANDAMENTO' });
    }
    if (c?.status !== 'DISPONIVEL') {
      throw new ErroHttp(409, 'Este pedido não está chamando entregador do Taaki.', { codigo: 'SEM_CHAMADO' });
    }
    await repo.encerrar(pedidoId, agora, tx);
    // Loja HÍBRIDA que chamou o Taaki e desistiu: o pedido volta a ser de motoboy próprio (sem a
    // taxa do Taaki; a loja pode chamar de novo). Loja PLATAFORMA: a entrega pela loja de sempre.
    const hibrido = Boolean(p.taakiChamadoEm);
    await tx.pedido.update({ where: { id: pedidoId }, data: hibrido ? SEM_CHAMADA_DO_TAAKI : { entregaPelaLojaEm: agora } });
    await tx.ocorrenciaEntrega.create({
      data: {
        tipo: 'ENTREGA_PELA_LOJA',
        pedidoId,
        lojaId,
        detalhe: hibrido ? 'A loja desistiu do entregador do Taaki antes do aceite: entrega com o motoboy dela' : 'A loja entregou com o motoboy dela: a taxa fica com a loja',
        registradoPorId: usuarioId,
        criadoEm: agora,
      },
    });
    return pedidoRepo.buscarPorId(pedidoId, tx);
  }, OPCOES_TRANSACAO);
  const equipe = pedidoDaEquipe(pedido);
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  await avisarEncerrado(pedidoId, agora);
  return equipe;
}

// ───────── Encerramento (finalizar / cancelar) ─────────

/** Dentro da transação de quem finaliza ou cancela. Devolve se havia chamado aberto. */
export function encerrarNaTransacao(tx, pedidoId, agora) {
  return repo.encerrar(pedidoId, agora, tx);
}

/** Depois do commit do encerramento: some de todos (tela e notificação). Nunca lança. */
export async function avisarEncerrado(pedidoId, agora = new Date()) {
  try {
    emitirParaEntregadores('chamados:mudou', { pedidoId, motivo: 'encerrado' });
    await recalcularDisponiveis(agora);
    await notificarRemovido(pedidoId);
  } catch (err) {
    console.warn(`[chamados] aviso de encerramento falhou: ${err.message}`);
  }
}

// ───────── "Chamado disponível" e rotina ─────────

/**
 * Para cada entregador online: há chamado que ele pode aceitar agora? Começa a contar (a partir
 * de agora: o primeiro momento em que ele pôde aceitar; recalculado em cada mudança e na rotina
 * de 1 minuto) ou para de contar. Base do offline por falta de aceite (`verificarSemAceite`).
 * Nunca lança.
 */
export async function recalcularDisponiveis(agora = new Date()) {
  try {
    const online = await repo.onlineAtivos();
    if (!online.length) return;
    // Quem está no meio de uma entrega não conta (nunca cai por SEM_ACEITE; vai ficar livre logo).
    const ocupados = await repo.ocupados();
    for (const e of online) {
      if (ocupados.has(e.usuarioId)) {
        if (e.chamadoDisponivelDesde) await entregadorService.marcarChamadoDisponivel(e.usuarioId, null);
        continue;
      }
      const { avaliados } = await avaliadosPara(e.usuarioId, agora);
      const aceitaveis = avaliados.filter((a) => a.podeAceitar);
      if (!aceitaveis.length) {
        if (e.chamadoDisponivelDesde) await entregadorService.marcarChamadoDisponivel(e.usuarioId, null);
        continue;
      }
      if (e.chamadoDisponivelDesde) continue;
      await entregadorService.marcarChamadoDisponivel(e.usuarioId, agora);
    }
  } catch (err) {
    console.warn(`[chamados] recalcular disponíveis falhou: ${err.message}`);
  }
}

/**
 * Rotina de 1 minuto: reabre os recusados por todos (ex.: alguém ficou offline ou levou o dinheiro à
 * loja), alerta do tempo máximo, "chamado disponível" e o offline por falta de aceite.
 */
export async function rodarRotina(agora = new Date()) {
  const { esperaChamadoMin } = await configuracao.obter();
  for (const pedidoId of await repo.disponiveisComRecusa()) await reabrirSeTodosRecusaram(pedidoId, agora);
  for (const c of await repo.semAceiteHaMuito(new Date(agora.getTime() - esperaChamadoMin * 60_000))) {
    await alertarChamado(c.pedidoId, agora, `Sem aceite há mais de ${esperaChamadoMin} minutos`);
  }
  await recalcularDisponiveis(agora);
  const derrubados = await entregadorService.verificarSemAceite(agora);
  for (const id of derrubados) {
    emitirParaEntregadores('entregador:estado', await entregadorService.meuEstado(id, agora), id);
    await aoFicarOffline(id, agora);
  }
  return { derrubados };
}

/** No `server.js` (no lugar da rotina da Etapa 1). Devolve a função de parar. */
export function iniciarRotinaChamados({ intervaloMs = 60_000 } = {}) {
  const rodar = () => rodarRotina().catch((err) => console.warn(`[chamados] rotina falhou: ${err.message}`));
  const timer = setInterval(rodar, intervaloMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * Ficou online ou offline: talvez já haja chamado para ele; e, se quem não tinha recusado saiu, os
 * recusados pelos que ficaram reabrem. Nunca lança.
 */
export async function aoMudarOnline(agora = new Date()) {
  await recalcularDisponiveis(agora);
  try {
    for (const pedidoId of await repo.disponiveisComRecusa()) await reabrirSeTodosRecusaram(pedidoId, agora);
  } catch (err) {
    console.warn(`[chamados] reabertura ao mudar online falhou: ${err.message}`);
  }
}

// ───────── Push ─────────

/** Registra (ou passa para este usuário) o token do aparelho. */
export async function registrarAparelho(usuarioId, { token, plataforma }) {
  if (!tokenExpoValido(token)) throw new ErroHttp(400, 'Token de notificação inválido', { codigo: 'VALIDACAO' });
  await repo.salvarDispositivo(token, usuarioId, plataforma);
}

export async function removerAparelho(usuarioId, token) {
  await repo.apagarDispositivo(String(token ?? ''), usuarioId);
}

async function enviar(mensagens) {
  if (!mensagens.length) return;
  const { invalidos } = await enviadorPush().enviar(mensagens);
  if (invalidos.length) await repo.apagarTokens(invalidos);
}

/**
 * Notificação para um entregador só (Etapa 3: refação pronta e pedido cancelado). `alarme`: no canal
 * de alarme (Android) e com o som próprio (iOS); sem alarme, no canal `avisos` (som padrão, respeita
 * o Não perturbe). Nunca lança.
 */
export async function notificarEntregador(usuarioId, { title, body, data, alarme = false }) {
  try {
    if (!usuarioId) return;
    const mensagens = (await repo.tokensDe([usuarioId])).map((d) => ({
      to: d.token,
      title,
      body,
      data,
      priority: alarme ? 'high' : 'normal',
      channelId: alarme ? CANAL_ANDROID_CHAMADOS : CANAL_ANDROID_AVISOS,
      ...(d.plataforma === 'ios' ? { sound: alarme ? SOM_CHAMADO : 'default', ...(alarme && { interruptionLevel: 'time-sensitive' }) } : {}),
      ttl: 60 * 30,
    }));
    await enviar(mensagens);
  } catch (err) {
    console.warn(`[chamados] push para o entregador falhou: ${err.message}`);
  }
}

/**
 * Chamado novo (ou reaberto): notificação com o alarme para os elegíveis (online, ativos, sem
 * dinheiro pendente: a mesma regra da contagem de disponíveis) que não recusaram. Android: canal
 * `chamados` (o som e a importância são do canal, criado pelo app). iOS: o som próprio.
 */
async function notificarNovo(pedidoId) {
  try {
    const c = await repo.buscar(pedidoId);
    if (!c || c.status !== 'DISPONIVEL') return;
    const [elegiveis, recusas] = await Promise.all([entregadorService.elegiveis(), repo.recusasDoChamado(pedidoId)]);
    const ids = elegiveis.filter((id) => !recusas.has(id));
    const valor = formatarDinheiro(ganhoDoChamado(c));
    const mensagens = (await repo.tokensDe(ids)).map((d) => ({
      to: d.token,
      title: 'Novo pedido para entregar',
      body: `${c.pedido.loja.nome} → ${c.bairroNome} · ${valor}`,
      data: { tipo: 'chamado', pedidoId },
      // Android: com o app em segundo plano quem exibe é o sistema (sem os dados); o app acha e
      // apaga pelo tag. Reaberto: substitui a da cortina (Android pelo tag, iPhone pelo collapseId).
      tag: tagDoChamado(pedidoId),
      collapseId: tagDoChamado(pedidoId),
      priority: 'high',
      channelId: CANAL_ANDROID_CHAMADOS,
      ...(d.plataforma === 'ios' ? { sound: SOM_CHAMADO, interruptionLevel: 'time-sensitive' } : {}),
      ttl: 60 * 30,
    }));
    await enviar(mensagens);
  } catch (err) {
    console.warn(`[chamados] push do chamado novo falhou: ${err.message}`);
  }
}

/**
 * Aceito por alguém ou encerrado: mensagem só de dados para os entregadores (também quem aceitou:
 * o outro aparelho dele), com que o app (Android, mesmo em segundo plano) apaga a notificação do
 * chamado daquele pedido (achada pelo tag `chamado-<id>`). No iPhone a notificação fica; ao tocar,
 * o app mostra "já aceito por outro entregador". `apenas`: só para esses entregadores.
 */
async function notificarRemovido(pedidoId, { apenas = null } = {}) {
  try {
    const ids =
      apenas ?? (await prisma.entregador.findMany({ where: { usuario: { ativo: true } }, select: { usuarioId: true } })).map((e) => e.usuarioId);
    const mensagens = (await repo.tokensDe(ids))
      .filter((d) => d.plataforma === 'android')
      .map((d) => ({ to: d.token, data: { tipo: 'chamado-removido', pedidoId }, priority: 'high', _contentAvailable: true, ttl: 60 * 30 }));
    await enviar(mensagens);
  } catch (err) {
    console.warn(`[chamados] push de remoção falhou: ${err.message}`);
  }
}

/**
 * Saiu do app ou de todos os aparelhos: fica offline (sem motivo) e os chamados saem da cortina dele.
 * Nunca lança (o logout não pode falhar por isso).
 */
export async function sairDaSessaoDoEntregador(usuarioId, agora = new Date()) {
  try {
    if (await entregadorService.deixarOffline(usuarioId, agora)) await aoFicarOffline(usuarioId, agora);
  } catch (err) {
    console.warn(`[chamados] offline ao sair falhou: ${err.message}`);
  }
}

/**
 * O entregador ficou offline (botão, sem aceite, desativado, acesso redefinido, saiu do app, saiu
 * de todos os aparelhos): os chamados disponíveis saem da cortina dele (o chamado "expirou" para
 * ele), e os demais seguem a regra de sempre (`aoMudarOnline`). Nunca lança.
 */
export async function aoFicarOffline(usuarioId, agora = new Date()) {
  try {
    await aoMudarOnline(agora);
  } catch (err) {
    console.warn(`[chamados] recálculo ao ficar offline falhou: ${err.message}`);
  }
  try {
    for (const c of await repo.listarDisponiveis()) await notificarRemovido(c.pedidoId, { apenas: [usuarioId] });
  } catch (err) {
    console.warn(`[chamados] remoção das notificações do offline falhou: ${err.message}`);
  }
}
