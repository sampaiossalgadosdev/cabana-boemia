import { prisma } from '../lib/prisma.js';

/**
 * Trava o id do envio até o fim da transação (pg_advisory_xact_lock): duas requisições com o
 * mesmo id ao mesmo tempo ficam em fila; a segunda só lê depois que a primeira gravou (ou desfez).
 */
export async function travarId(id, tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`envio-garcom:${id}`}, 0))`;
}

export function buscar(id, db = prisma) {
  return db.envioGarcom.findUnique({ where: { id } });
}

export function criar(dados, db = prisma) {
  return db.envioGarcom.create({ data: dados });
}

/** Comanda aberta por um envio do app (`comandaIdEnvio`: a comanda aberta offline). */
export function comandaDoEnvio(lojaId, id, db = prisma) {
  return db.envioGarcom.findFirst({ where: { id, lojaId, tipo: 'ABRIR_COMANDA' }, select: { pedidoId: true } });
}

/**
 * Produtos e insumos envolvidos, travados em ordem de id (produtos, depois insumos: a mesma
 * ordem da baixa do PDV e do pedido), antes de qualquer baixa: as linhas do lote baixam uma a
 * uma sem risco de deadlock com outra venda.
 */
export async function travarEstoque(produtoIds, insumoIds, tx) {
  if (produtoIds.length) {
    await tx.$queryRaw`SELECT "id" FROM "Produto" WHERE "id" = ANY(${produtoIds}::int[]) ORDER BY "id" FOR UPDATE`;
  }
  if (insumoIds.length) {
    await tx.$queryRaw`SELECT "id" FROM "Insumo" WHERE "id" = ANY(${insumoIds}::int[]) ORDER BY "id" FOR UPDATE`;
  }
}

/** Situação da impressão das OPs dos itens: itemId → 'IMPRESSO' | 'PENDENTE'. */
export async function impressaoDosItens(itemIds, db = prisma) {
  if (!itemIds.length) return new Map();
  const vinculos = await db.itemTrabalhoImpressao.findMany({
    where: { itemPedidoId: { in: itemIds }, trabalho: { tipo: 'PEDIDO' } },
    select: { itemPedidoId: true, trabalho: { select: { status: true } } },
  });
  const situacao = new Map();
  for (const v of vinculos) {
    if (v.trabalho.status === 'IMPRESSO') situacao.set(v.itemPedidoId, 'IMPRESSO');
    else if (!situacao.has(v.itemPedidoId)) situacao.set(v.itemPedidoId, 'PENDENTE');
  }
  return situacao;
}
