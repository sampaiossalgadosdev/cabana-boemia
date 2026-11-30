import { prisma } from '../lib/prisma.js';

const SELECT_USUARIO = { select: { id: true, nome: true } };

const SELECT_MOVIMENTO = {
  id: true,
  tipo: true,
  valorCentavos: true,
  motivo: true,
  criadoEm: true,
  usuario: SELECT_USUARIO,
};

export const SELECT_CAIXA = {
  id: true,
  abertoEm: true,
  valorInicialCentavos: true,
  fechadoEm: true,
  valorContadoCentavos: true,
  esperadoCentavos: true,
  diferencaCentavos: true,
  observacao: true,
  abertoPor: SELECT_USUARIO,
  fechadoPor: SELECT_USUARIO,
  movimentos: { select: SELECT_MOVIMENTO, orderBy: { id: 'asc' } },
};

/**
 * Trava o caixa aberto DA LOJA em modo COMPARTILHADO até o fim da transação: várias
 * finalizações/movimentos ao mesmo tempo, mas o fechamento (FOR UPDATE)
 * espera todas terminarem. Se o fechamento vencer, o WHERE é reavaliado
 * depois do commit dele e não volta linha (caixa fechado). Devolve o id ou null.
 */
export async function travarAbertoCompartilhado(lojaId, tx) {
  const [linha] = await tx.$queryRaw`
    SELECT "id" FROM "Caixa" WHERE "lojaId" = ${lojaId} AND "fechadoEm" IS NULL FOR SHARE`;
  return linha?.id ?? null;
}

/** Trava o caixa aberto da loja em modo EXCLUSIVO (fechamento). Devolve a linha ou null. */
export async function travarAbertoExclusivo(lojaId, tx) {
  const [linha] = await tx.$queryRaw`
    SELECT "id", "valorInicialCentavos" FROM "Caixa" WHERE "lojaId" = ${lojaId} AND "fechadoEm" IS NULL FOR UPDATE`;
  return linha ?? null;
}

export function criar({ lojaId, abertoPorId, valorInicialCentavos, abertoEm }, db = prisma) {
  return db.caixa.create({ data: { lojaId, abertoPorId, valorInicialCentavos, abertoEm }, select: SELECT_CAIXA });
}

export function buscarAberto(lojaId, db = prisma) {
  return db.caixa.findFirst({ where: { lojaId, fechadoEm: null }, select: SELECT_CAIXA });
}

export function buscarPorId(id, db = prisma) {
  return db.caixa.findUnique({ where: { id }, select: SELECT_CAIXA });
}

export function criarMovimento(dados, db = prisma) {
  return db.movimentoCaixa.create({ data: dados, select: SELECT_MOVIMENTO });
}

/**
 * Pedidos que contam pelo próprio pedido: os que não têm recebimento que vale (delivery, site,
 * app). A comanda do salão conta pelos recebimentos (ver abaixo).
 */
const SEM_RECEBIMENTO = { recebimentos: { none: { desfeitoEm: null } } };

/**
 * Dinheiro que entrou neste caixa: pedidos FINALIZADOS em DINHEIRO (sem recebimentos) + recebimentos
 * de comanda em DINHEIRO que valem, contados no RECEBIMENTO (é quando o dinheiro entra na gaveta).
 */
export async function somarVendasEmDinheiro(caixaId, db = prisma) {
  const [pedidos, recebidos] = await Promise.all([
    db.pedido.aggregate({
      where: { caixaId, status: 'FINALIZADO', formaPagamento: 'DINHEIRO', ...SEM_RECEBIMENTO },
      _sum: { totalCentavos: true },
    }),
    db.recebimento.aggregate({
      where: { caixaId, formaPagamento: 'DINHEIRO', desfeitoEm: null },
      _sum: { valorCentavos: true },
    }),
  ]);
  return (pedidos._sum.totalCentavos ?? 0) + (recebidos._sum.valorCentavos ?? 0);
}

/** { SANGRIA: n, SUPRIMENTO: n } em centavos. */
export async function somarMovimentos(caixaId, db = prisma) {
  const grupos = await db.movimentoCaixa.groupBy({
    by: ['tipo'],
    where: { caixaId },
    _sum: { valorCentavos: true },
  });
  const soma = { SANGRIA: 0, SUPRIMENTO: 0 };
  for (const g of grupos) soma[g.tipo] = g._sum.valorCentavos ?? 0;
  return soma;
}

/**
 * Por forma de pagamento neste caixa: [{ forma, quantidade, totalCentavos }]. Pedidos finalizados
 * sem recebimento (quantidade = pedidos) + recebimentos de comanda que valem (quantidade = pagamentos).
 */
export async function totaisPorForma(caixaId, db = prisma) {
  const [pedidos, recebidos] = await Promise.all([
    db.pedido.groupBy({
      by: ['formaPagamento'],
      where: { caixaId, status: 'FINALIZADO', ...SEM_RECEBIMENTO },
      _sum: { totalCentavos: true },
      _count: { _all: true },
    }),
    db.recebimento.groupBy({
      by: ['formaPagamento'],
      where: { caixaId, desfeitoEm: null },
      _sum: { valorCentavos: true },
      _count: { _all: true },
    }),
  ]);
  const por = new Map();
  const somar = (forma, quantidade, total) => {
    const linha = por.get(forma) ?? { forma, quantidade: 0, totalCentavos: 0 };
    linha.quantidade += quantidade;
    linha.totalCentavos += total;
    por.set(forma, linha);
  };
  // Comanda só de itens grátis finaliza sem forma (nada recebido): fica fora dos totais por forma.
  for (const g of pedidos) if (g.formaPagamento) somar(g.formaPagamento, g._count._all, g._sum.totalCentavos ?? 0);
  for (const g of recebidos) somar(g.formaPagamento, g._count._all, g._sum.valorCentavos ?? 0);
  return [...por.values()];
}

/**
 * Recebimentos de comanda desfeitos neste caixa (fechamento: cupom e retaguarda), do mais antigo
 * ao mais novo: comanda, valor, forma, quem desfez e a hora.
 */
export async function recebimentosDesfeitos(caixaId, db = prisma) {
  const lista = await db.recebimento.findMany({
    where: { caixaId, desfeitoEm: { not: null } },
    select: {
      id: true,
      valorCentavos: true,
      formaPagamento: true,
      criadoEm: true,
      desfeitoEm: true,
      desfeitoPor: { select: { id: true, nome: true } },
      pedido: { select: { id: true, numeroDia: true, nomeCliente: true } },
    },
    orderBy: [{ desfeitoEm: 'asc' }, { id: 'asc' }],
  });
  return lista.map(({ pedido, ...r }) => ({ ...r, comanda: pedido }));
}

/**
 * Pedidos ainda abertos da loja, de QUALQUER dia (comandas do salão, delivery e
 * site confirmados): bloqueiam o fechamento do caixa dela.
 */
export function pedidosAbertos(lojaId, statusAbertos, db = prisma) {
  return db.pedido.findMany({
    where: { lojaId, status: { in: statusAbertos } },
    select: {
      id: true,
      numeroDia: true,
      canal: true,
      retirarNoBalcao: true,
      status: true,
      nomeCliente: true,
      mesaRotulo: true,
      totalCentavos: true,
      formaPagamento: true,
      criadoEm: true,
      _count: { select: { itens: { where: { canceladoEm: null } } } },
    },
    orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
  });
}

export function fechar(id, dados, db = prisma) {
  return db.caixa.update({ where: { id }, data: dados, select: SELECT_CAIXA });
}

/** Caixas da loja abertos entre `inicio` (incluso) e `fim` (excluso), do mais antigo ao mais novo. */
export function listarAbertosEntre(lojaId, inicio, fim, db = prisma) {
  return db.caixa.findMany({
    where: { lojaId, abertoEm: { gte: inicio, lt: fim } },
    select: SELECT_CAIXA,
    orderBy: [{ abertoEm: 'asc' }, { id: 'asc' }],
  });
}
