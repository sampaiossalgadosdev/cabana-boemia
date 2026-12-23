import { prisma } from '../lib/prisma.js';

/** Parte de uma unidade dividida (comanda do salão). */
export const SELECT_PARTE = { id: true, numero: true, partes: true, valorCentavos: true, recebimentoId: true };

/** Recebimentos da comanda do salão (os desfeitos também: o PDV e o cupom filtram). */
export const SELECT_RECEBIMENTO = {
  id: true,
  formaPagamento: true,
  valorCentavos: true,
  trocoParaCentavos: true,
  criadoEm: true,
  desfeitoEm: true,
  usuario: { select: { nome: true } },
  desfeitoPor: { select: { nome: true } },
};

/** Itens do pedido devolvidos (snapshot gravado na criação). */
export const SELECT_ITEM = {
  id: true,
  produtoId: true,
  nomeSnapshot: true,
  precoUnitarioCentavos: true,
  quantidade: true,
  pesoGramas: true,
  totalCentavos: true,
  observacao: true,
  // Ilha de impressão do item (o documento da ilha só leva os itens dela; não vai ao cliente).
  ilhaId: true,
  // Quando foi para a cozinha (null = comanda do salão ainda não enviou).
  enviadoCozinhaEm: true,
  // Adicionais por unidade do item, com nome e preço da compra.
  adicionais: {
    select: { adicionalId: true, nomeSnapshot: true, precoUnitarioCentavos: true, quantidade: true },
    orderBy: { adicionalId: 'asc' },
  },
  // Comanda do salão: pago inteiro neste recebimento, ou dividido em partes (cada uma paga à parte).
  recebimentoId: true,
  partes: { select: SELECT_PARTE, orderBy: { numero: 'asc' } },
  // Quem lançou e de onde (PDV ou app do garçom); só o salão mostra (pedidoPublico).
  origemLancamento: true,
  lancadoPor: { select: { nome: true } },
  envioGarcomId: true,
  // Pizza: tamanho, borda (snapshots) e os sabores na ordem escolhida.
  tamanhoPizzaId: true,
  tamanhoNomeSnapshot: true,
  fatiasSnapshot: true,
  bordaPizzaId: true,
  bordaNomeSnapshot: true,
  bordaPrecoCentavos: true,
  sabores: { select: { produtoId: true, nomeSnapshot: true }, orderBy: { ordem: 'asc' } },
  // Opção escolhida (ex.: Jarra), do momento da compra.
  opcaoProdutoId: true,
  opcaoNomeSnapshot: true,
  // Outras escolhas marcadas (grupo, nome e acréscimo da compra), na ordem dos grupos.
  escolhas: { select: { opcaoEscolhaId: true, grupoTituloSnapshot: true, nomeSnapshot: true, precoCentavos: true }, orderBy: { ordem: 'asc' } },
};

/** Opção do produto (todas: o service filtra as ativas). */
export const SELECT_OPCAO = { id: true, nome: true, precoCentavos: true, ativo: true, ordem: true };

/** Outras escolhas do produto (todos os grupos e opções: `problemaNasEscolhas` filtra as ativas). */
export const SELECT_GRUPOS_ESCOLHA = {
  select: {
    id: true,
    titulo: true,
    minimo: true,
    maximo: true,
    ativo: true,
    opcoes: { select: SELECT_OPCAO, orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
  },
  orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
};

export const SELECT_PEDIDO = {
  id: true,
  lojaId: true, // conferir a loja (não sai em pedidoPublico)
  loja: { select: { nome: true, slug: true, logoUrl: true } },
  chaveNfce: true, // só a equipe vê (pedidoDaEquipe)
  numeroDia: true,
  dataRef: true,
  canal: true,
  status: true,
  clienteId: true,
  nomeCliente: true,
  telefone: true,
  enderecoTexto: true,
  bairroNome: true,
  bairroId: true,
  subtotalCentavos: true,
  taxaEntregaCentavos: true,
  descontoCentavos: true,
  cupomLancamentoCentavos: true,
  cupomPercentual: true,
  cupomTetoCentavos: true,
  // Cupom da aba "Cupons" (pago pelo Taaki): o código e a parte dele no desconto.
  cupomCodigo: true,
  cupomCentavos: true,
  // Bebida alcoólica: aviso de conferir o documento e a declaração de maioridade do cliente.
  temBebidaAlcoolica: true,
  maioridadeDeclaradaEm: true,
  totalCentavos: true,
  formaPagamento: true,
  trocoParaCentavos: true,
  pagoEm: true,
  mesaRotulo: true,
  tempoEstimadoMin: true,
  encomenda: true,
  agendadoPara: true,
  retirarNoBalcao: true,
  observacao: true,
  // Pino e distância (só a equipe vê: pedidoDaEquipe e o cupom).
  latitudeEntrega: true,
  longitudeEntrega: true,
  distanciaMetros: true,
  distanciaOrigem: true,
  criadoEm: true,
  finalizadoEm: true,
  canceladoEm: true,
  criadoPor: { select: { nome: true } },
  // Pago online (Etapa 5): meio, aceite da loja, entrega da plataforma e o último pagamento.
  meioOnline: true,
  tipoPagamentoOnline: true,
  aceitoEm: true,
  // Aceite manual: o prazo e a recusa.
  aceiteManual: true,
  aceiteAte: true,
  recusadoEm: true,
  motivoRecusa: true,
  valorEntregadorCentavos: true,
  // Loja HÍBRIDA que chamou o Taaki: quando e a outra parte da taxa da tabela (o que a loja deve).
  valorPlataformaEntregaCentavos: true,
  taakiChamadoEm: true,
  // Chamado do entregador do Taaki (Etapa 2): etapa do cliente e, para a equipe, quem aceitou.
  chamado: {
    select: {
      status: true,
      disponivelDesde: true,
      aceitoEm: true,
      retiradoEm: true,
      entregadorId: true,
      // Etapa 3: entrega e exceções.
      chegouEm: true,
      naoAtendidoEm: true,
      entregueEm: true,
      refacoes: true,
      refacaoDesde: true,
      refacaoProntaEm: true,
      dinheiroCentavos: true,
      dinheiroRecebidoEm: true,
      dinheiroLiberadoEm: true,
      reaberturas: true,
      bonusCentavos: true,
      entregador: { select: { telefone: true, usuario: { select: { nome: true } } } },
    },
  },
  // Etapa 3: "Pedido devolvido: cliente não atendeu" e cancelado pelo cliente.
  naoEntregueEm: true,
  canceladoPeloCliente: true,
  entregaPelaLojaEm: true,
  pagamentos: {
    orderBy: { id: 'desc' },
    take: 1,
    select: { status: true, aprovadoEm: true, valorReembolsadoCentavos: true },
  },
  itens: { where: { canceladoEm: null }, select: SELECT_ITEM, orderBy: { id: 'asc' } },
  recebimentos: { select: SELECT_RECEBIMENTO, orderBy: { id: 'asc' } },
};

/**
 * Produtos pedidos, DA LOJA, com o que é preciso para revalidar, precificar e
 * baixar estoque. Produto de outra loja não volta (vira "não existe mais").
 */
export function buscarProdutosParaPedido(lojaId, ids, db = prisma) {
  return db.produto.findMany({
    where: { lojaId, id: { in: ids } },
    select: {
      id: true,
      lojaId: true,
      nome: true,
      tipoPreco: true,
      precoCentavos: true,
      // Pizza (sabor ou "Monte sua pizza"): o preço sai do tamanho.
      pizza: true,
      ativo: true,
      disponivelHoje: true,
      vendidoNoSite: true,
      controlaEstoque: true,
      // Ilha de impressão: a do produto, senão a da categoria, senão a padrão (gravada no item).
      ilhaId: true,
      // Bebida alcoólica (+18) vem da categoria.
      categoria: { select: { ativo: true, ilhaId: true, alcoolica: true } },
      turnos: { select: { turnoId: true } },
      insumos: { select: { insumoId: true, quantidade: true, insumo: { select: { nome: true } } } },
      // Adicionais ligados: o preço do item sai daqui, nunca do corpo.
      adicionais: { select: { adicional: { select: { id: true, lojaId: true, nome: true, precoCentavos: true, ativo: true } } } },
      // Opções (escolha obrigatória): o preço do item é o da opção escolhida, nunca o do corpo.
      tituloOpcoes: true,
      opcoes: { select: SELECT_OPCAO, orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
      // Outras escolhas: cada acréscimo marcado soma no preço da unidade.
      gruposEscolha: SELECT_GRUPOS_ESCOLHA,
    },
  });
}

/**
 * Baixa atômica: UPDATE ... SET estoque = estoque - qtd WHERE id = ? AND estoque >= qtd.
 * Devolve quantas linhas mudaram (0 = sem saldo). Concorrente espera a trava
 * da linha e o Postgres reavalia o WHERE com o saldo já baixado.
 */
export async function baixarEstoqueProduto(id, quantidade, db = prisma) {
  const { count } = await db.produto.updateMany({
    where: { id, controlaEstoque: true, estoque: { gte: quantidade } },
    data: { estoque: { decrement: quantidade } },
  });
  return count;
}

export async function baixarEstoqueInsumo(id, quantidade, db = prisma) {
  const { count } = await db.insumo.updateMany({
    where: { id, estoque: { gte: quantidade } },
    data: { estoque: { decrement: quantidade } },
  });
  return count;
}

/**
 * Próximo número do dia da LOJA, atômico: a linha do contador fica travada até
 * o commit (outro pedido da mesma loja e dia espera) e volta junto num rollback.
 * Cada loja tem a sua numeração.
 * @param {string} dia "YYYY-MM-DD" (dia operacional)
 */
export async function proximoNumeroDoDia(lojaId, dia, db = prisma) {
  const [{ ultimo }] = await db.$queryRaw`
    INSERT INTO "ContadorPedido" ("lojaId", "dataRef", "ultimo") VALUES (${lojaId}, ${dia}::date, 1)
    ON CONFLICT ("lojaId", "dataRef") DO UPDATE SET "ultimo" = "ContadorPedido"."ultimo" + 1
    RETURNING "ultimo"`;
  return ultimo;
}


export function criarPedido(dados, db = prisma) {
  return db.pedido.create({ data: dados, select: { id: true } });
}

export function criarItem(dados, db = prisma) {
  return db.itemPedido.create({ data: dados, select: { id: true } });
}

export function criarMovimentacoes(dados, db = prisma) {
  return db.movimentacaoEstoque.createMany({ data: dados });
}

/** `dados.lojaId` obrigatório: a fila de impressão é por loja. */
/** `itemIds`: itens do documento de ilha (OP ou CANCELAMENTO_ITEM); sem eles, todos os da ilha. */
export function criarTrabalhoImpressao({ itemIds, ...dados }, db = prisma) {
  return db.trabalhoImpressao.create({
    data: { ...dados, ...(itemIds?.length && { itens: { create: itemIds.map((itemPedidoId) => ({ itemPedidoId })) } }) },
    select: { id: true, pedidoId: true, caixaId: true, tipo: true, status: true, ilhaId: true },
  });
}

export function buscarPorId(id, db = prisma) {
  return db.pedido.findUnique({ where: { id }, select: SELECT_PEDIDO });
}

export function buscarPorChave(chaveIdempotencia, db = prisma) {
  return db.pedido.findUnique({ where: { chaveIdempotencia }, select: SELECT_PEDIDO });
}

/** Histórico do cliente (todas as lojas, ou só `lojaId`), mais novo primeiro; `antesDeId` pagina (ids menores). */
export function listarDoCliente(clienteId, { antesDeId, limite, lojaId }, db = prisma) {
  return db.pedido.findMany({
    where: { clienteId, ...(lojaId ? { lojaId } : {}), ...(antesDeId ? { id: { lt: antesDeId } } : {}) },
    orderBy: { id: 'desc' },
    take: limite,
    select: SELECT_PEDIDO,
  });
}

export function ultimoDoCliente(clienteId, lojaId, db = prisma) {
  return db.pedido.findFirst({
    where: { clienteId, lojaId },
    orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
    select: SELECT_PEDIDO,
  });
}

/**
 * Pedidos da loja num dia operacional, do mais antigo para o mais novo.
 * @param {{ lojaId: number, dataRef: string, canais?: string[], status?: string[], excluirStatus?: string[] }} filtro
 */
export function listarDoDia({ lojaId, dataRef, canais, status, excluirStatus }, db = prisma) {
  return db.pedido.findMany({
    where: {
      lojaId,
      dataRef: new Date(`${dataRef}T00:00:00.000Z`),
      ...(canais?.length ? { canal: { in: canais } } : {}),
      ...(status?.length ? { status: { in: status } } : excluirStatus?.length ? { status: { notIn: excluirStatus } } : {}),
    },
    orderBy: [{ numeroDia: 'asc' }],
    select: SELECT_PEDIDO,
  });
}

/** Aceite manual: os pedidos da loja que esperam o aceite, de qualquer dia (o mais antigo primeiro). */
export function listarAguardandoAceite(lojaId, db = prisma) {
  return db.pedido.findMany({ where: { lojaId, status: 'AGUARDANDO_ACEITE' }, orderBy: [{ id: 'asc' }], select: SELECT_PEDIDO });
}

/**
 * Finaliza só se ainda estiver aberto (UPDATE condicionado ao status: duas
 * atendentes finalizando ao mesmo tempo, só uma vence). Devolve o count.
 */
export async function finalizarSeAberto(id, { formaPagamento, trocoParaCentavos, finalizadoEm, caixaId }, statusAbertos, db = prisma) {
  const { count } = await db.pedido.updateMany({
    where: { id, status: { in: statusAbertos } },
    data: { status: 'FINALIZADO', formaPagamento, trocoParaCentavos, finalizadoEm, caixaId },
  });
  return count;
}

export function buscarStatus(id, db = prisma) {
  return db.pedido.findUnique({ where: { id }, select: { id: true, lojaId: true, status: true, canal: true, pagoEm: true, meioOnline: true, aceitoEm: true, aceiteManual: true, clienteId: true, entregaPelaLojaEm: true } });
}

/** Atualiza só se ainda estiver aberto (UPDATE condicionado ao status). Devolve o count. */
export async function atualizarSeAberto(id, dados, statusAbertos, db = prisma) {
  const { count } = await db.pedido.updateMany({ where: { id, status: { in: statusAbertos } }, data: dados });
  return count;
}

/**
 * Cancela só se ainda estiver aberto (UPDATE condicionado: cancelar duas
 * vezes, ou cancelar e finalizar ao mesmo tempo, só um vence). Devolve o count.
 */
export async function cancelarSeAberto(lojaId, id, canceladoEm, statusAbertos, db = prisma) {
  const { count } = await db.pedido.updateMany({
    where: { id, lojaId, status: { in: statusAbertos } },
    data: { status: 'CANCELADO', canceladoEm },
  });
  return count;
}

/**
 * Baixas (VENDA) dos itens ainda não cancelados do pedido: é exatamente o que
 * o estorno devolve (não a receita atual, que pode ter mudado desde a venda).
 */
export function vendasDoPedido(pedidoId, db = prisma) {
  return db.movimentacaoEstoque.findMany({
    where: { tipo: 'VENDA', itemPedido: { pedidoId, canceladoEm: null } },
    select: { produtoId: true, insumoId: true, quantidade: true, itemPedidoId: true },
    orderBy: { id: 'asc' },
  });
}

export async function devolverEstoqueProduto(id, quantidade, db = prisma) {
  await db.produto.update({ where: { id }, data: { estoque: { increment: quantidade } } });
}

export async function devolverEstoqueInsumo(id, quantidade, db = prisma) {
  await db.insumo.update({ where: { id }, data: { estoque: { increment: quantidade } } });
}

export function definirChaveNfce(id, chaveNfce, db = prisma) {
  return db.pedido.update({ where: { id }, data: { chaveNfce }, select: { id: true } });
}
