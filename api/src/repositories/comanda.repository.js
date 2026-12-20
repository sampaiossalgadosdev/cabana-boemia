import { prisma } from '../lib/prisma.js';
import { SELECT_PEDIDO } from './pedido.repository.js';

/**
 * Trava a linha do pedido da loja até o fim da transação (SELECT ... FOR UPDATE).
 * Lançar, remover item e fechar a mesma comanda ficam em fila: quem fecha
 * espera o lançamento terminar (e vice-versa), então nenhum item entra numa
 * comanda já fechada. Devolve `{ id, canal, status }` ou null.
 */
export async function travar(lojaId, id, tx) {
  const [linha] = await tx.$queryRaw`
    SELECT "id", "canal"::text AS "canal", "status"::text AS "status"
    FROM "Pedido" WHERE "id" = ${id} AND "lojaId" = ${lojaId} FOR UPDATE`;
  return linha ?? null;
}

/** Subtotal = soma dos itens não cancelados; salão não tem taxa de entrega. */
export async function recalcularTotais(pedidoId, tx) {
  const { _sum } = await tx.itemPedido.aggregate({
    where: { pedidoId, canceladoEm: null },
    _sum: { totalCentavos: true },
  });
  const subtotal = _sum.totalCentavos ?? 0;
  await tx.pedido.update({
    where: { id: pedidoId },
    data: { subtotalCentavos: subtotal, taxaEntregaCentavos: 0, totalCentavos: subtotal },
  });
}

export function contarItensAtivos(pedidoId, tx) {
  return tx.itemPedido.count({ where: { pedidoId, canceladoEm: null } });
}

/** Marca o item como cancelado só se for desta comanda e ainda não estiver cancelado. */
export async function cancelarItemSeAtivo(pedidoId, itemId, canceladoEm, tx) {
  const { count } = await tx.itemPedido.updateMany({
    where: { id: itemId, pedidoId, canceladoEm: null },
    data: { canceladoEm },
  });
  return count;
}

export function buscarItem(pedidoId, itemId, tx) {
  return tx.itemPedido.findFirst({ where: { id: itemId, pedidoId }, select: { id: true, canceladoEm: true } });
}

/**
 * Itens da comanda com esses ids (ativos ou não), na ordem de lançamento.
 * Quem chama confere se todos vieram e se estão ativos.
 */
export function buscarItens(pedidoId, ids, tx) {
  return tx.itemPedido.findMany({
    where: { pedidoId, id: { in: ids } },
    select: {
      id: true,
      produtoId: true,
      quantidade: true,
      pesoGramas: true,
      observacao: true,
      precoUnitarioCentavos: true,
      canceladoEm: true,
      enviadoCozinhaEm: true,
      // Foi para a cozinha num papel (ordem de produção)? O sem papel ainda muda observação e adicionais.
      impressoes: { where: { trabalho: { tipo: 'PEDIDO' } }, select: { trabalhoId: true }, take: 1 },
      totalCentavos: true,
      recebimentoId: true,
      partes: { select: { id: true, valorCentavos: true, recebimentoId: true }, orderBy: { numero: 'asc' } },
      adicionais: { select: { adicionalId: true, quantidade: true }, orderBy: { adicionalId: 'asc' } },
      // Opção da linha (as unidades novas copiam a mesma opção, pelo preço de agora).
      opcaoProdutoId: true,
      // Outras escolhas da linha (copiadas para as unidades novas).
      escolhas: { select: { opcaoEscolhaId: true }, orderBy: { ordem: 'asc' } },
      // Pizza da linha (as unidades novas copiam tamanho, sabores e borda).
      tamanhoPizzaId: true,
      bordaPizzaId: true,
      bordaPrecoCentavos: true,
      sabores: { select: { produtoId: true }, orderBy: { ordem: 'asc' } },
    },
    orderBy: { id: 'asc' },
  });
}

/** Itens ATIVOS da comanda com o que é preciso para receber (valor, pago, partes). */
export function itensParaReceber(pedidoId, tx) {
  return tx.itemPedido.findMany({
    where: { pedidoId, canceladoEm: null },
    select: {
      id: true,
      quantidade: true,
      pesoGramas: true,
      totalCentavos: true,
      recebimentoId: true,
      partes: { select: { id: true, valorCentavos: true, recebimentoId: true }, orderBy: { numero: 'asc' } },
    },
    orderBy: { id: 'asc' },
  });
}

export function criarRecebimento(dados, tx) {
  return tx.recebimento.create({ data: dados, select: { id: true } });
}

/** Liga os itens e as partes ao recebimento (só os ainda livres). Devolve quantos de cada. */
export async function marcarPagos(recebimentoId, { itemIds, parteIds }, tx) {
  const itens = itemIds.length
    ? (await tx.itemPedido.updateMany({ where: { id: { in: itemIds }, recebimentoId: null }, data: { recebimentoId } })).count
    : 0;
  const partes = parteIds.length
    ? (await tx.parteItem.updateMany({ where: { id: { in: parteIds }, recebimentoId: null }, data: { recebimentoId } })).count
    : 0;
  return { itens, partes };
}

export function buscarRecebimento(pedidoId, recebimentoId, tx) {
  return tx.recebimento.findFirst({ where: { id: recebimentoId, pedidoId }, select: { id: true, desfeitoEm: true } });
}

/** Desfaz: solta os itens e as partes e grava quem desfez e quando (a linha fica como registro). */
export async function desfazerRecebimento(recebimentoId, { desfeitoEm, desfeitoPorId }, tx) {
  await tx.itemPedido.updateMany({ where: { recebimentoId }, data: { recebimentoId: null } });
  await tx.parteItem.updateMany({ where: { recebimentoId }, data: { recebimentoId: null } });
  await tx.recebimento.update({ where: { id: recebimentoId }, data: { desfeitoEm, desfeitoPorId } });
}

/** Recebimentos que valem (não desfeitos) da comanda: forma e valor. */
export function recebimentosValidos(pedidoId, tx) {
  return tx.recebimento.findMany({
    where: { pedidoId, desfeitoEm: null },
    select: { id: true, formaPagamento: true, valorCentavos: true },
    orderBy: { id: 'asc' },
  });
}

export function criarPartes(itemPedidoId, valores, tx) {
  return tx.parteItem.createMany({
    data: valores.map((valorCentavos, i) => ({ itemPedidoId, numero: i + 1, partes: valores.length, valorCentavos })),
  });
}

export function apagarPartes(itemPedidoIds, tx) {
  return tx.parteItem.deleteMany({ where: { itemPedidoId: { in: itemPedidoIds } } });
}

/** Opção da loja: ticket da conta ao finalizar comanda do salão. */
export async function ticketContaSalao(lojaId, db = prisma) {
  const loja = await db.loja.findUnique({ where: { id: lojaId }, select: { ticketContaSalao: true } });
  return loja?.ticketContaSalao ?? 'PERGUNTAR';
}

export function definirObservacao(pedidoId, ids, observacao, tx) {
  return tx.itemPedido.updateMany({ where: { pedidoId, id: { in: ids }, canceladoEm: null }, data: { observacao } });
}

/**
 * Troca os adicionais de um item (snapshot de agora) e o total dele. O preço do
 * produto gravado no item não muda.
 */
export async function trocarAdicionais(itemId, adicionais, totalCentavos, tx) {
  await tx.itemPedidoAdicional.deleteMany({ where: { itemPedidoId: itemId } });
  if (adicionais.length) {
    await tx.itemPedidoAdicional.createMany({
      data: adicionais.map((a) => ({
        itemPedidoId: itemId,
        adicionalId: a.adicionalId,
        nomeSnapshot: a.nome,
        precoUnitarioCentavos: a.precoUnitarioCentavos,
        quantidade: a.quantidade,
      })),
    });
  }
  await tx.itemPedido.update({ where: { id: itemId }, data: { totalCentavos } });
}

/** Baixas (VENDA) de um item: é exatamente o que a remoção devolve. */
export function vendasDoItem(itemPedidoId, tx) {
  return tx.movimentacaoEstoque.findMany({
    where: { tipo: 'VENDA', itemPedidoId },
    select: { produtoId: true, insumoId: true, quantidade: true, itemPedidoId: true },
    orderBy: { id: 'asc' },
  });
}

export function fechar(id, { formaPagamento, finalizadoEm, caixaId }, tx) {
  return tx.pedido.update({
    where: { id },
    data: { status: 'FINALIZADO', formaPagamento, trocoParaCentavos: null, finalizadoEm, caixaId },
  });
}

/**
 * Todas as comandas abertas da loja, de qualquer dia (cliente que fica depois
 * da meia-noite continua na grade), da mais antiga para a mais nova.
 */
export function listarAbertas(lojaId, db = prisma) {
  return db.pedido.findMany({
    where: { lojaId, canal: 'SALAO', status: 'ABERTO' },
    orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
    select: SELECT_PEDIDO,
  });
}
