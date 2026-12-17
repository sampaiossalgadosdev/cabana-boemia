/** Operações da equipe logada (PDV): fila do dia, finalizar pedido, tempo estimado. */
import * as chamadoRepo from '../repositories/chamado.repository.js';
import { contarDisponiveis as contarEntregadoresDisponiveis } from './entregador.service.js';
import { avisarEncerrado as avisarChamadoEncerrado, SEM_CHAMADA_DO_TAAKI } from './chamado.service.js';
import { freteGratisDaConfig } from '@restaurante/shared/frete';
import { chamaTaakiSobDemanda, modoDoPedido, TERMO_HIBRIDO_VERSAO } from '@restaurante/shared/hibrido';
import * as bairroRepo from '../repositories/bairro.repository.js';
import { ErroHttp } from '../lib/erros.js';
import { diaOperacional } from '../lib/fuso.js';
import { horaVirada } from './diaOperacional.service.js';
import { paraBusca } from '../lib/texto.js';
import { emitirParaEquipe } from '../lib/eventos.js';
import { prisma } from '../lib/prisma.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import * as lojaRepo from '../repositories/loja.repository.js';
import * as lojaService from './loja.service.js';
import * as equipeRepo from '../repositories/equipe.repository.js';
import * as clienteLojaRepo from '../repositories/clienteLoja.repository.js';
import { normalizarTelefone } from '@restaurante/shared/telefone';
import { adicionaisDoCardapio } from '../repositories/adicional.repository.js';
import { escolhaImpossivel, escolhasDoCardapioAtivo, opcoesDoCardapio, semOpcaoAtiva } from '../repositories/opcao.repository.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import * as enderecoService from './endereco.service.js';
import { bairroParaLoja, modoEntregaDaLoja } from './bairro.service.js';
import { OPCOES_TRANSACAO, pedidoDaEquipe, pagamentoOnlineDoPedido, STATUS_ABERTOS, STATUS_CANCELAVEIS, STATUS_FORA_DO_PDV, ehDaLoja } from './pedido.service.js';
import { exigirCaixaAberto } from './caixa.service.js';
import { usarCampanha } from './campanha.service.js';
import { lancarNaFinalizacao } from './livroRazao.service.js';
import { desfazVerificacaoSeMudou } from './cliente.service.js';
import { calcularTempoEstimado, manualDeHoje, saldoDisponivel, temSaldo } from './publico.service.js';

export { saldoDisponivel };
import { calcularTurnoAtivo, calcularProximaAbertura } from './turno.service.js';
import { bloqueioDoProduto, situacaoDaLoja } from './insumoDiario.service.js';
import * as pizzaService from './pizza.service.js';

export { STATUS_ABERTOS };

export const TEMPO_MIN = 1;
export const TEMPO_MAX = 240;

/**
 * Pedidos de um dia operacional (dataRef).
 * @param {{ dataRef: string, canais?: string[], somenteAbertos?: boolean }} filtro
 *   `dataRef`: "YYYY-MM-DD" ou "hoje" (dia operacional de `agora`).
 */
export async function listarPedidosDoDia(lojaId, { dataRef, canais, somenteAbertos = true, aguardandoDeOutrosDias = false }, agora = new Date()) {
  const dia = dataRef === 'hoje' ? diaOperacional(agora, await horaVirada(lojaId)) : dataRef;
  const pedidos = await pedidoRepo.listarDoDia({
    lojaId,
    dataRef: dia,
    canais,
    // Abertos = também os que esperam o aceite da loja (aceite manual).
    status: somenteAbertos ? STATUS_CANCELAVEIS : undefined,
    excluirStatus: STATUS_FORA_DO_PDV,
  });
  // Aceite manual (PDV 0.3.23): o pedido que espera o aceite aparece e toca mesmo sendo de outro dia
  // operacional (ex.: feito antes da virada e ainda esperando depois dela).
  if (aguardandoDeOutrosDias) {
    const ids = new Set(pedidos.map((p) => p.id));
    const outros = (await pedidoRepo.listarAguardandoAceite(lojaId)).filter((p) => !ids.has(p.id) && (!canais?.length || canais.includes(p.canal)));
    pedidos.push(...outros);
  }
  return { dataRef: dia, pedidos: pedidos.map(pedidoDaEquipe) };
}

/**
 * Finaliza um pedido aberto. A forma de pagamento informada SOBRESCREVE a
 * escolhida pelo cliente (vale o que foi pago de fato). Troco só existe em
 * DINHEIRO: em outra forma é apagado. Exige caixa aberto (409 CAIXA_FECHADO)
 * e grava o `caixaId`: o pedido entra no caixa em que foi finalizado.
 * Avisa a equipe com "pedido:atualizado".
 */
export async function finalizarPedido(lojaId, id, { formaPagamento }, agora = new Date(), { usuarioId = null } = {}) {
  // De outra loja = 404 antes de tudo (a loja do pedido nunca muda; o caixa é travado depois).
  const inicial = await pedidoRepo.buscarStatus(id);
  if (!ehDaLoja(inicial, lojaId)) {
    throw new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });
  }
  exigirForma(inicial, formaPagamento);
  const pedido = await prisma.$transaction(
    (tx) => finalizarNaTransacao(tx, lojaId, id, { formaPagamento, agora, usuarioId }),
    OPCOES_TRANSACAO,
  );
  return avisarFinalizado(lojaId, pedido, agora);
}

/** Pago na entrega exige a forma; pago online finaliza sem (Decisão 9). */
function exigirForma(pedido, formaPagamento) {
  if (!pedido.meioOnline && !formaPagamento && !pedido.pagoEm) {
    throw new ErroHttp(400, 'Escolha a forma de pagamento', {
      codigo: 'VALIDACAO',
      detalhes: [{ campo: 'formaPagamento', mensagem: 'Escolha a forma de pagamento' }],
    });
  }
}

/**
 * Núcleo do finalizar, dentro da transação de quem chama (também o "Entregue" do entregador, a
 * devolução "cliente não atendeu" e o finalizar do ADMIN). Pago na entrega exige caixa aberto.
 * Entregadores, Etapa 3:
 * - pedido com entregador do Taaki que ainda não marcou "Entregue" = 409 ENTREGA_EM_ANDAMENTO
 *   (quem finaliza a entrega é o entregador), a não ser com `entregaJaResolvida` (devolução,
 *   ADMIN, o próprio "Entregue");
 * - entregue em dinheiro: a finalização é a baixa ("Recebi o dinheiro do entregador"): grava quem
 *   deu a baixa e quando, e libera o entregador.
 * Auditoria (05/12/2026): pedido com entrega pelo Taaki finalizado SEM entregador do Taaki (o
 * chamado esperando, nunca chamado ou o "Entregar com motoboy da loja") = entrega pela loja: marca
 * `entregaPelaLojaEm` (com a ocorrência, se ainda não havia) e a taxa fica com a loja no livro-razão.
 * `entregaPelaLoja`: o ADMIN finalizando pela tela Entregas (só muda o texto da ocorrência).
 */
export async function finalizarNaTransacao(tx, lojaId, id, { formaPagamento = null, agora = new Date(), usuarioId = null, entregaJaResolvida = false, entregaPelaLoja = false } = {}) {
  const inicial = await pedidoRepo.buscarStatus(id, tx);
  if (!ehDaLoja(inicial, lojaId)) throw new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });
  // Pago online (Decisão 9): sem caixa e sem escolher forma; o dinheiro não passa pela gaveta.
  // O meio online nunca muda depois da criação, então dá para decidir antes de travar.
  const online = Boolean(inicial.meioOnline);
  exigirForma(inicial, formaPagamento);
  // Caixa primeiro (mesma ordem de travas do fechamento de comanda): caixa → pedido.
  const caixaId = online ? null : await exigirCaixaAberto(lojaId, tx);
  const atual = await pedidoRepo.buscarPorId(id, tx);
  if (!ehDaLoja(atual, lojaId)) throw new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });
  const chamado = atual.chamado?.status === 'ACEITO' ? atual.chamado : null;
  if (chamado && !chamado.entregueEm && !entregaJaResolvida && STATUS_ABERTOS.includes(atual.status)) {
    throw new ErroHttp(
      409,
      chamado.naoAtendidoEm
        ? 'O cliente não atendeu: quando o entregador trouxer o pedido, use "Pedido devolvido".'
        : 'O entregador do Taaki ainda não marcou a entrega. Quem finaliza é o entregador.',
      { codigo: 'ENTREGA_EM_ANDAMENTO' },
    );
  }
  // Estornado (por fora) ou contestado: avisa antes de entregar; parcial ainda vale (item faltando).
  if (online && !['PAGO', 'ESTORNADO_PARCIAL'].includes(pagamentoOnlineDoPedido(atual)?.situacao)) {
    throw new ErroHttp(409, 'O pagamento online deste pedido foi estornado ou contestado. Fale com o Taaki antes de entregar.', {
      codigo: 'PAGAMENTO_ESTORNADO',
    });
  }
  // Já pago ("pago agora" no PDV ou online): vale a forma em que foi pago; a informada é ignorada.
  // O caixa do pagamento é o aberto agora (com pedido aberto o caixa não fecha).
  // Entregue pelo entregador do Taaki sem estar pago (a baixa do pendente, "Recebi o dinheiro" ou
  // "Recebi a maquininha de volta"): vale a forma do pedido. A informada é ignorada: o cartão na
  // maquininha da loja nunca entra no caixa como dinheiro (o PDV 0.3.26 manda DINHEIRO).
  const baixaDoPendente = Boolean(chamado?.entregueEm && chamado.dinheiroCentavos != null && atual.formaPagamento);
  const forma = atual.pagoEm || online || baixaDoPendente ? atual.formaPagamento : formaPagamento;

  const count = await pedidoRepo.finalizarSeAberto(
    id,
    {
      formaPagamento: forma,
      trocoParaCentavos: forma === 'DINHEIRO' ? atual.trocoParaCentavos : null,
      finalizadoEm: agora,
      caixaId,
    },
    STATUS_ABERTOS,
    tx,
  );
  if (count === 0) {
    // Já encerrado (ou outra atendente finalizou no mesmo instante).
    const s = await pedidoRepo.buscarStatus(id, tx);
    const situacao = s?.status === 'CANCELADO' ? 'cancelado' : 'finalizado';
    throw new ErroHttp(409, `Pedido já está ${situacao}`, { codigo: 'PEDIDO_ENCERRADO' });
  }
  // Entrega pelo Taaki sem entregador do Taaki: quem entregou foi a loja (a taxa fica com ela).
  // Loja HÍBRIDA que chamou o Taaki: a chamada é desfeita (volta a motoboy próprio, a loja não deve
  // a taxa da tabela); as outras: `entregaPelaLojaEm`.
  if (atual.valorEntregadorCentavos != null && atual.enderecoTexto && !atual.retirarNoBalcao && atual.chamado?.entregadorId == null && !atual.entregaPelaLojaEm) {
    await tx.pedido.update({ where: { id }, data: atual.taakiChamadoEm ? SEM_CHAMADA_DO_TAAKI : { entregaPelaLojaEm: agora } });
    await tx.ocorrenciaEntrega.create({
      data: {
        tipo: 'ENTREGA_PELA_LOJA',
        pedidoId: id,
        lojaId,
        detalhe: entregaPelaLoja ? 'Finalizado pelo Taaki sem entregador do Taaki: a taxa fica com a loja' : 'Finalizado pela loja sem entregador do Taaki: a taxa fica com a loja',
        registradoPorId: usuarioId,
        criadoEm: agora,
      },
    });
  }
  // Pago na entrega: a reserva do frete grátis da primeira compra vira uso.
  await usarCampanha(tx, id, agora);
  // Livro-razão: taxa do entregador do Taaki recebida pela loja ("Recebi o dinheiro") e
  // crédito da campanha em loja com motoboy próprio (Etapa 6).
  await lancarNaFinalizacao(tx, id, agora);
  // Entregue em dinheiro: esta finalização é a baixa do dinheiro (libera o entregador).
  if (chamado?.entregueEm && chamado.dinheiroCentavos != null && !chamado.dinheiroRecebidoEm && usuarioId != null) {
    await chamadoRepo.registrarDinheiroRecebido(id, usuarioId, agora, tx);
  }
  // Chamado do entregador do Taaki (se havia): sai de todas as listas.
  await chamadoRepo.encerrar(id, agora, tx);
  return pedidoRepo.buscarPorId(id, tx);
}

/** Depois do commit do finalizar: avisa a equipe e tira o chamado das listas. Devolve o pedido da equipe. */
export function avisarFinalizado(lojaId, pedido, agora = new Date()) {
  const equipe = pedidoDaEquipe(pedido);
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  if (pedido.chamado) void avisarChamadoEncerrado(pedido.id, agora);
  return equipe;
}

/** `manualMin` só aparece se foi definido hoje (dia operacional); senão null. */
function tempoPublico(c, agora) {
  return {
    padraoMin: c.tempoEstimadoPadraoMin,
    manualMin: manualDeHoje(c, agora) ? c.tempoEstimadoManualMin : null,
    vigenteMin: calcularTempoEstimado(c, agora),
  };
}

export async function obterTempoEstimado(lojaId, agora = new Date()) {
  return tempoPublico(await lojaService.buscar(lojaId), agora);
}

/** `minutos` null = volta ao padrão (limpa o manual e a data). */
export async function definirTempoEstimado(lojaId, minutos, agora = new Date()) {
  await lojaService.buscar(lojaId);
  const config = await lojaRepo.definirTempoManual(lojaId, {
    tempoEstimadoManualMin: minutos,
    tempoManualDefinidoEm: minutos == null ? null : agora,
  });
  return tempoPublico(config, agora);
}

// ───────── Clientes (lançamento do WhatsApp) ─────────
//
// Auditoria de segurança (14/12/2026): o cadastro do cliente é da plataforma, mas a equipe de uma
// loja só vê os clientes vinculados a ela (pedido na loja, cadastro pelo PDV ou o telefone completo
// digitado) e, de cada um, só os endereços que pode usar (ver clienteLoja.repository). Nome,
// telefone e e-mail só mudam no cadastro feito pela própria loja (sem conta no app); a anotação da
// equipe é de cada loja. O endereço digitado pela loja vale para ela e não entra na conta do app.

export const BUSCA_LIMITE = 10;

/**
 * Cliente visto pela loja, com os endereços que ela pode usar (principal primeiro) e o bairro de
 * cada um visto por ela (taxa dela; `ativo` = a loja entrega lá).
 * `doSite` (nome antigo, o PDV 0.3.26 lê): o cadastro NÃO é desta loja, então nome e e-mail ficam
 * travados no PDV (e o telefone, se houver). O e-mail só sai no cadastro da própria loja.
 */
function clienteDaEquipe(c, lojaId, modoEntrega) {
  const daLoja = clienteLojaRepo.ehDaLoja(c, lojaId);
  return {
    id: c.id,
    nome: c.nome,
    email: daLoja ? (c.email ?? null) : null,
    telefone: c.telefone,
    observacao: c.lojasVinculadas?.[0]?.observacao ?? null,
    doSite: !daLoja,
    enderecos: clienteLojaRepo.enderecosVisiveis(c, lojaId).map((e) => ({
      id: e.id,
      rua: e.rua,
      numero: e.numero,
      complemento: e.complemento,
      referencia: e.referencia,
      cep: e.cep ?? null,
      cidade: e.cidade ?? null,
      estado: e.estado ?? null,
      principal: e.principal,
      bairro: bairroParaLoja(e.bairro, lojaId, modoEntrega),
    })),
  };
}

/**
 * 409 com o cliente que já tem o telefone: a loja digitou o número completo, então passa a vê-lo
 * (como na busca pelo telefone completo: só o nome e o que ela pode ver). A mensagem não traz dados
 * da pessoa; o PDV oferece "Usar <nome>" pelos detalhes.
 */
async function clienteJaExiste(existente, lojaId) {
  await clienteLojaRepo.vincular(existente.id, lojaId);
  return new ErroHttp(409, 'Já existe cliente com este telefone.', {
    codigo: 'CLIENTE_JA_EXISTE',
    detalhes: { cliente: clienteDaEquipe(existente, lojaId, await modoEntregaDaLoja(lojaId)) },
  });
}

const clienteNaoEncontrado = () => new ErroHttp(404, 'Cliente não encontrado', { codigo: 'NAO_ENCONTRADO' });

async function vinculadoOu404(lojaId, id, db = prisma) {
  const c = await clienteLojaRepo.clienteVinculado(id, lojaId, db);
  if (!c) throw clienteNaoEncontrado();
  return c;
}

const resposta = async (lojaId, id) =>
  clienteDaEquipe(await clienteLojaRepo.clienteVinculado(id, lojaId), lojaId, await modoEntregaDaLoja(lojaId));

/**
 * Busca por nome (sem acento nem maiúsculas, pela coluna nomeBusca) ou trecho do telefone (a partir
 * de 3 dígitos) entre os clientes DESTA loja. Telefone completo (celular com DDD) acha também quem
 * ainda não é da loja: só o nome e os endereços que ela já usou (nenhum, para quem nunca pediu lá),
 * e o cliente passa a ser da loja (o atendimento pelo telefone segue normal).
 * @param {string} busca já com trim e pelo menos 2 caracteres
 */
export async function buscarClientes(lojaId, busca) {
  const digitos = busca.replace(/\D/g, '');
  const vinculados = await clienteLojaRepo.buscarVinculados(
    { lojaId, termo: paraBusca(busca), digitos: digitos.length >= 3 ? digitos : null },
    BUSCA_LIMITE,
  );
  const completo = normalizarTelefone(busca);
  let porTelefone = [];
  if (completo) {
    porTelefone = (await clienteLojaRepo.buscarPorTelefoneCompleto(completo, lojaId, BUSCA_LIMITE)).filter(
      (c) => !vinculados.some((v) => v.id === c.id),
    );
    await clienteLojaRepo.vincularVarios(porTelefone.map((c) => c.id), lojaId);
  }
  const modo = await modoEntregaDaLoja(lojaId);
  return [...porTelefone, ...vinculados].slice(0, BUSCA_LIMITE).map((c) => clienteDaEquipe(c, lojaId, modo));
}

/** Pino do endereço digitado (se vier): a mesma regra do endereço do cliente (raio da cidade). */
function comPino(endereco) {
  const { latitude, longitude, ...resto } = endereco;
  const pin = enderecoService.pinoDoCorpo({ latitude, longitude });
  return { ...resto, latitude: pin?.latitude ?? null, longitude: pin?.longitude ?? null };
}

/**
 * Cadastro rápido: cliente desta loja (+ endereço principal, se vier), numa transação. Sem
 * endereço: encomenda retirada no balcão. Telefone já cadastrado = 409 CLIENTE_JA_EXISTE com o
 * cliente existente (só o nome e o que a loja pode ver; o PDV seleciona ele).
 */
export async function criarCliente(lojaId, { nome, telefone, email = null, observacao = null, endereco = null }) {
  const existente = await clienteLojaRepo.primeiroPorTelefone(telefone, lojaId);
  if (existente) throw await clienteJaExiste(existente, lojaId);
  if (endereco) endereco = comPino(endereco);
  const id = await prisma.$transaction(async (tx) => {
    // Cadastro único entre lojas: o endereço aponta para um bairro da cidade.
    if (endereco) await enderecoService.garantirBairroAtivo(endereco.bairroId, tx);
    const cliente = await clienteLojaRepo.criarCliente({ nome, telefone, email, lojaId }, tx);
    await clienteLojaRepo.definirObservacao(cliente.id, lojaId, observacao, tx);
    if (endereco) await clienteLojaRepo.criarEndereco({ ...endereco, clienteId: cliente.id, lojaId, principal: true }, tx);
    return cliente.id;
  });
  return resposta(lojaId, id);
}

/**
 * Edição pelo PDV. A anotação (observação) é desta loja e muda sempre. Nome, telefone e e-mail só
 * mudam no cadastro feito por esta loja no PDV (sem conta no app); nos outros são ignorados (o PDV
 * os mostra travados). Telefone de outro cliente = 409. Cliente que não é da loja = 404.
 */
export async function atualizarCliente(lojaId, id, { nome, telefone, email = null, observacao = null }) {
  const atual = await vinculadoOu404(lojaId, id);
  await clienteLojaRepo.definirObservacao(id, lojaId, observacao);
  if (clienteLojaRepo.ehDaLoja(atual, lojaId)) {
    if (telefone !== atual.telefone) {
      const outro = await clienteLojaRepo.primeiroPorTelefone(telefone, lojaId, id);
      if (outro) throw await clienteJaExiste(outro, lojaId);
    }
    // Telefone trocado pelo PDV: o novo não foi confirmado por código.
    await clienteLojaRepo.atualizarCliente(id, { nome, telefone, email, ...desfazVerificacaoSeMudou(atual, telefone) });
  }
  return resposta(lojaId, id);
}

/**
 * Endereço novo digitado pela loja: vale para os pedidos dela (vira o principal dela: é para onde
 * vai agora) e não entra na conta do app. Até ENDERECOS_MAX por cliente e loja.
 */
export async function adicionarEndereco(lojaId, clienteId, endereco) {
  await vinculadoOu404(lojaId, clienteId);
  const dados = comPino(endereco);
  await prisma.$transaction(async (tx) => {
    await enderecoService.garantirBairroAtivo(dados.bairroId, tx);
    if ((await clienteLojaRepo.contarNoEscopo(clienteId, lojaId, tx)) >= enderecoService.ENDERECOS_MAX) {
      throw new ErroHttp(409, `Limite de ${enderecoService.ENDERECOS_MAX} endereços. Corrija um dos que já existem.`, {
        codigo: 'LIMITE_ENDERECOS',
      });
    }
    await clienteLojaRepo.desmarcarPrincipaisDoEscopo(clienteId, lojaId, null, tx);
    await clienteLojaRepo.criarEndereco({ ...dados, clienteId, lojaId, principal: true }, tx);
  });
  return resposta(lojaId, clienteId);
}

/**
 * Corrige um endereço que a loja pode ver. Endereço da conta do app (o cliente cadastrou, a loja só
 * usou num pedido) não muda aqui: 409 ENDERECO_DO_APP (a loja digita um endereço novo). Vira o
 * principal do escopo dele, como o novo.
 */
export async function atualizarEndereco(lojaId, clienteId, enderecoId, endereco) {
  const cliente = await vinculadoOu404(lojaId, clienteId);
  const atual = await clienteLojaRepo.enderecoVisivelParaLoja(cliente, enderecoId, lojaId);
  if (!atual) throw new ErroHttp(404, 'Endereço não encontrado', { codigo: 'NAO_ENCONTRADO' });
  if (atual.lojaId !== lojaId && !clienteLojaRepo.ehDaLoja(cliente, lojaId)) {
    throw new ErroHttp(409, 'Este endereço é do cadastro do cliente no app e não pode ser mudado aqui. Escolha "Endereço novo" e digite o endereço.', {
      codigo: 'ENDERECO_DO_APP',
    });
  }
  const { latitude, longitude, ...dados } = endereco;
  let pin = enderecoService.pinoDoCorpo({ latitude, longitude });
  // Rua, número ou bairro mudaram: o pino antigo aponta para o lugar antigo.
  const mudou = atual.rua.trim() !== dados.rua.trim() || atual.numero.trim() !== dados.numero.trim() || atual.bairro.id !== dados.bairroId;
  if (pin === undefined && mudou) pin = null;
  await prisma.$transaction(async (tx) => {
    await enderecoService.garantirBairroAtivo(dados.bairroId, tx);
    await clienteLojaRepo.desmarcarPrincipaisDoEscopo(clienteId, atual.lojaId, enderecoId, tx);
    const campos = { ...dados, principal: true, ...(pin === undefined ? {} : { latitude: pin?.latitude ?? null, longitude: pin?.longitude ?? null }) };
    await clienteLojaRepo.atualizarEndereco(enderecoId, campos, tx);
  });
  return resposta(lojaId, clienteId);
}

// ───────── Cardápio do PDV ─────────

/**
 * Grade do lançamento: produtos do turno pedido, ou do ativo, ou (loja
 * fechada) do da próxima abertura. Esgotado vem marcado (a grade desabilita);
 * fora de "disponível hoje" vem marcado mas pode ser lançado (só o site bloqueia).
 * `porKg`: produtos por quilo do turno (preço do quilo), para o salão.
 * `freteGratis`: regra vigente (`{ minimoCentavos }` ou null), para a prévia do delivery.
 * @param {{ turnoId?: number }} filtro
 */
/**
 * Modo HÍBRIDO no cardápio do PDV: `chamaTaakiSobDemanda`, se o dono aceitou o termo da versão
 * atual e a tabela do Taaki (o botão "Chamar entregador Taaki" fica bloqueado com o motivo no
 * bairro fora dela e mostra o que a loja vai dever). Outras lojas: só `chamaTaakiSobDemanda: false`.
 */
async function chamadaDoTaaki(config) {
  if (!chamaTaakiSobDemanda(config.modoEntrega)) return { chamaTaakiSobDemanda: false };
  const linhas = await bairroRepo.listarTaakiAtiva();
  return {
    chamaTaakiSobDemanda: true,
    termoHibridoAceito: config.termoHibridoVersao === TERMO_HIBRIDO_VERSAO,
    entregadoresTaakiDisponiveis: (await contarEntregadoresDisponiveis()) > 0,
    tabelaTaaki: linhas.map((l) => ({ bairroId: l.bairroId, nome: l.bairro.nome, taxaCentavos: l.taxaCentavos })),
  };
}

export async function cardapioDaEquipe(lojaId, { turnoId } = {}, agora = new Date()) {
  const [turnos, config] = await Promise.all([turnoRepo.listarAtivosComHorarios(lojaId), lojaService.buscar(lojaId)]);
  const ativo = calcularTurnoAtivo(turnos, agora);
  let turno = null;
  if (turnoId) {
    const t = turnos.find((x) => x.id === turnoId);
    if (!t) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
    turno = { id: t.id, nome: t.nome };
  } else {
    const primeiro = turnos[0] ? { id: turnos[0].id, nome: turnos[0].nome } : null;
    turno = ativo ?? calcularProximaAbertura(turnos, agora)?.turno ?? primeiro;
  }

  const base = {
    turno,
    turnoAtivo: ativo,
    turnos: turnos.map((t) => ({ id: t.id, nome: t.nome })),
    // Prévia do delivery (a taxa oficial é a da API): null = frete grátis desligado.
    freteGratis: freteGratisDaConfig(config, { canal: 'WHATSAPP' }),
    // Lote B: o frete grátis vale também nas entradas de outra cidade? (padrão: não; a API decide)
    freteGratisOutraCidade: Boolean(config.freteGratisOutraCidade),
    // Entregadores do Taaki: a taxa é da plataforma e o PDV não deixa digitar outra (a API recusa).
    // Loja HÍBRIDA sai como PROPRIO (o PDV 0.3.26 e anteriores tratam como motoboy próprio).
    modoEntrega: modoDoPedido(config.modoEntrega),
    // Entregadores do Taaki: false = o PDV avisa "Sem entregadores disponíveis" (e lança mesmo assim).
    entregadoresDisponiveis: modoDoPedido(config.modoEntrega) !== 'PLATAFORMA' || (await contarEntregadoresDisponiveis()) > 0,
    // Modo HÍBRIDO (aditivo, PDV 0.3.27): a loja chama o entregador do Taaki pedido a pedido.
    ...(await chamadaDoTaaki(config)),
  };
  if (!turno) return { ...base, pizzaria: null, categorias: [], porKg: [] };

  // Insumos do dia ainda não informados (da loja, valem para os produtos de qualquer turno).
  const { pendentes } = await situacaoDaLoja(lojaId, agora);
  // Tamanhos e bordas ativos (null = a loja não é pizzaria; pizza sem tamanho fica de fora).
  const pizzaria = await pizzaService.doCardapio(lojaId);
  const categorias = [];
  for (const p of await equipeRepo.listarProdutosDoTurno(lojaId, turno.id)) {
    if (p.pizza && !pizzaria) continue;
    if (semOpcaoAtiva(p) || escolhaImpossivel(p)) continue; // opções desativadas: não tem como lançar
    const bloqueadoPorInsumo = bloqueioDoProduto(p, pendentes);
    let cat = categorias.at(-1);
    if (cat?.id !== p.categoria.id) {
      cat = { id: p.categoria.id, nome: p.categoria.nome, produtos: [] };
      categorias.push(cat);
    }
    cat.produtos.push({
      id: p.id,
      nome: p.nome,
      descricao: p.descricao,
      precoCentavos: p.precoCentavos,
      // Pizza: SALGADA | DOCE | MONTAR (o PDV abre o diálogo de tamanho, sabores e borda).
      pizza: p.pizza ?? null,
      disponivelHoje: p.disponivelHoje,
      esgotado: !temSaldo(p),
      saldo: saldoDisponivel(p),
      // Bloqueio de verdade (a API recusa o lançamento) até a loja informar o insumo do dia.
      bloqueado: bloqueadoPorInsumo.length > 0,
      bloqueadoPorInsumo,
      // Adicionais ativos do produto (por unidade; o preço oficial é o da API no lançamento).
      adicionais: adicionaisDoCardapio(p),
      // Escolha obrigatória (o PDV abre a escolha no toque): `{ titulo, itens }` ou null.
      opcoes: opcoesDoCardapio(p),
      // Outras escolhas (o PDV abre a escolha no toque): `[{ id, titulo, minimo, maximo, itens }]`.
      escolhas: escolhasDoCardapioAtivo(p),
      // Bebida alcoólica (+18, da categoria): o PDV marca o produto.
      alcoolico: Boolean(p.categoria.alcoolica),
    });
  }
  // "Prato por kg" do salão: botão próprio com teclado de gramas (a grade é só UNIDADE).
  const porKg = await equipeRepo.listarPorKgDoTurno(lojaId, turno.id);
  return { ...base, pizzaria, categorias, porKg };
}
