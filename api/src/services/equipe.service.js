/** Operações da equipe logada (PDV): fila do dia, finalizar pedido, tempo estimado. */
import * as chamadoRepo from '../repositories/chamado.repository.js';
import { contarDisponiveis as contarEntregadoresDisponiveis } from './entregador.service.js';
import { avisarEncerrado as avisarChamadoEncerrado } from './chamado.service.js';
import { freteGratisDaConfig } from '@restaurante/shared/frete';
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
  const forma = atual.pagoEm || online ? atual.formaPagamento : formaPagamento;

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
  if (atual.valorEntregadorCentavos != null && atual.enderecoTexto && !atual.retirarNoBalcao && atual.chamado?.entregadorId == null && !atual.entregaPelaLojaEm) {
    await tx.pedido.update({ where: { id }, data: { entregaPelaLojaEm: agora } });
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

export const BUSCA_LIMITE = 10;

/**
 * Cliente com endereços (principal primeiro) e o bairro de cada um visto pela
 * loja (taxa dela; `ativo` = a loja entrega lá).
 * `doSite`: cadastro feito pelo login do Google (nome e e-mail são do cliente).
 */
function clienteDaEquipe(c, lojaId, modoEntrega) {
  return {
    id: c.id,
    nome: c.nome,
    email: c.email ?? null,
    telefone: c.telefone,
    observacao: c.observacao ?? null,
    doSite: Boolean(c.googleId),
    enderecos: c.enderecos.map((e) => ({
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

const clienteJaExiste = (existente, lojaId, modoEntrega) =>
  new ErroHttp(409, `Já existe cliente com este telefone: ${existente.nome}`, {
    codigo: 'CLIENTE_JA_EXISTE',
    detalhes: { cliente: clienteDaEquipe(existente, lojaId, modoEntrega) },
  });

const clienteNaoEncontrado = () => new ErroHttp(404, 'Cliente não encontrado', { codigo: 'NAO_ENCONTRADO' });

/**
 * Busca por nome, ignorando acento e maiúsculas ("joao" acha "João", pela
 * coluna nomeBusca), ou por trecho do telefone (a partir de 3 dígitos).
 * @param {string} busca já com trim e pelo menos 2 caracteres
 */
export async function buscarClientes(lojaId, busca) {
  const digitos = busca.replace(/\D/g, '');
  const clientes = await equipeRepo.buscarClientes(
    { termo: paraBusca(busca), digitos: digitos.length >= 3 ? digitos : null },
    BUSCA_LIMITE,
  );
  const modo = await modoEntregaDaLoja(lojaId);
  return clientes.map((c) => clienteDaEquipe(c, lojaId, modo));
}

/**
 * Cadastro rápido: cliente (+ endereço principal, se vier), numa transação.
 * Sem endereço: encomenda retirada no balcão. Telefone já cadastrado = 409
 * CLIENTE_JA_EXISTE com o cliente existente (o PDV seleciona ele).
 */
export async function criarCliente(lojaId, { nome, telefone, email = null, observacao = null, endereco = null }) {
  const existente = await equipeRepo.buscarClientePorTelefone(telefone);
  if (existente) throw clienteJaExiste(existente, lojaId, await modoEntregaDaLoja(lojaId));
  if (endereco) {
    // Pino (se vier) com a mesma regra do endereço do cliente (raio da cidade).
    const { latitude, longitude, ...resto } = endereco;
    const pin = enderecoService.pinoDoCorpo({ latitude, longitude });
    endereco = { ...resto, latitude: pin?.latitude ?? null, longitude: pin?.longitude ?? null };
  }
  const id = await prisma.$transaction(async (tx) => {
    // Cadastro único entre lojas: o endereço aponta para um bairro da cidade.
    if (endereco) await enderecoService.garantirBairroAtivo(endereco.bairroId, tx);
    const cliente = await equipeRepo.criarCliente({ nome, telefone, email, observacao }, tx);
    if (endereco) await tx.endereco.create({ data: { ...endereco, clienteId: cliente.id, principal: true } });
    return cliente.id;
  });
  return clienteDaEquipe(await equipeRepo.buscarClientePorId(id), lojaId, await modoEntregaDaLoja(lojaId));
}

/**
 * Edição pelo PDV. Cadastro do site (login Google): nome e e-mail são do
 * cliente e não mudam aqui; o telefone só é preenchido se estiver vazio; a
 * observação (anotação da equipe) muda sempre. Telefone de outro cliente = 409.
 */
export async function atualizarCliente(lojaId, id, { nome, telefone, email = null, observacao = null }) {
  const atual = await equipeRepo.buscarClientePorId(id);
  if (!atual) throw clienteNaoEncontrado();
  const dados = { observacao };
  if (!atual.googleId) Object.assign(dados, { nome, telefone, email });
  else if (!atual.telefone) dados.telefone = telefone;
  if (dados.telefone && dados.telefone !== atual.telefone) {
    const outro = await equipeRepo.buscarClientePorTelefone(dados.telefone, undefined, id);
    if (outro) throw clienteJaExiste(outro, lojaId, await modoEntregaDaLoja(lojaId));
  }
  // Telefone trocado pelo PDV: o novo não foi confirmado por código.
  await equipeRepo.atualizarCliente(id, { ...dados, ...desfazVerificacaoSeMudou(atual, dados.telefone) });
  return clienteDaEquipe(await equipeRepo.buscarClientePorId(id), lojaId, await modoEntregaDaLoja(lojaId));
}

/** Endereço novo para cliente existente (vira o principal: é para onde vai agora). */
export async function adicionarEndereco(lojaId, clienteId, endereco) {
  if (!(await equipeRepo.buscarClientePorId(clienteId))) throw clienteNaoEncontrado();
  await enderecoService.criar(clienteId, { ...endereco, principal: true }, { lojaId });
  return clienteDaEquipe(await equipeRepo.buscarClientePorId(clienteId), lojaId, await modoEntregaDaLoja(lojaId));
}

/** Corrige um endereço do cliente (de outro cliente = 404); vira o principal, como o novo. */
export async function atualizarEndereco(lojaId, clienteId, enderecoId, endereco) {
  if (!(await equipeRepo.buscarClientePorId(clienteId))) throw clienteNaoEncontrado();
  await enderecoService.atualizar(clienteId, enderecoId, { ...endereco, principal: true }, { lojaId });
  return clienteDaEquipe(await equipeRepo.buscarClientePorId(clienteId), lojaId, await modoEntregaDaLoja(lojaId));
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
    // Entregadores do Taaki: a taxa é da plataforma e o PDV não deixa digitar outra (a API recusa).
    modoEntrega: config.modoEntrega ?? 'PROPRIO',
    // Entregadores do Taaki: false = o PDV avisa "Sem entregadores disponíveis" (e lança mesmo assim).
    entregadoresDisponiveis: config.modoEntrega !== 'PLATAFORMA' || (await contarEntregadoresDisponiveis()) > 0,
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
