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
      adicionais: { select: { adicionalId: true, quantidade: true }, orderBy: { adicionalId: 'asc' } },
    },
    orderBy: { id: 'asc' },
  });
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
