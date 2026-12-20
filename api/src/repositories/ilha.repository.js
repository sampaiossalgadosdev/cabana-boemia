import { prisma } from '../lib/prisma.js';

export const SELECT_IMPRESSORA = {
  tipo: true,
  nomeWindows: true,
  ip: true,
  porta: true,
  largura: true,
  tabela: true,
  guilhotina: true,
  qrMapa: true,
};

const SELECT_ILHA = {
  id: true,
  nome: true,
  padrao: true,
  ativa: true,
  ordem: true,
  impressora: { select: SELECT_IMPRESSORA },
  _count: { select: { produtos: true, categorias: true } },
};

const ORDEM = [{ ordem: 'asc' }, { nome: 'asc' }];

/** Todas as ilhas da loja (inclusive desativadas), com a impressora própria. */
export function listar(lojaId, db = prisma) {
  return db.ilhaImpressao.findMany({ where: { lojaId }, select: SELECT_ILHA, orderBy: ORDEM });
}

/** Ilha da loja (de outra loja = null). */
export function buscar(lojaId, id, db = prisma) {
  return db.ilhaImpressao.findFirst({ where: { id, lojaId }, select: SELECT_ILHA });
}

export function buscarPadrao(lojaId, db = prisma) {
  return db.ilhaImpressao.findFirst({ where: { lojaId, padrao: true }, select: { id: true } });
}

export function buscarPorNome(lojaId, nome, db = prisma) {
  return db.ilhaImpressao.findFirst({ where: { lojaId, nome }, select: { id: true } });
}

export function criar(lojaId, dados, db = prisma) {
  return db.ilhaImpressao.create({ data: { ...dados, lojaId }, select: SELECT_ILHA });
}

/** Só da loja: de outra loja = P2025. */
export function atualizar(lojaId, id, dados, db = prisma) {
  return db.ilhaImpressao.update({ where: { id, lojaId }, data: dados, select: SELECT_ILHA });
}

export function tirarPadrao(lojaId, db = prisma) {
  return db.ilhaImpressao.updateMany({ where: { lojaId, padrao: true }, data: { padrao: false } });
}

/** O que o roteamento precisa: ilhas ativas, a padrão e as que têm impressora própria. */
export async function contexto(lojaId, db = prisma) {
  const ilhas = await db.ilhaImpressao.findMany({
    where: { lojaId, ativa: true },
    select: { id: true, padrao: true, impressora: { select: { id: true } } },
  });
  return {
    ativas: new Set(ilhas.map((i) => i.id)),
    padraoId: ilhas.find((i) => i.padrao)?.id ?? null,
    comImpressora: new Set(ilhas.filter((i) => i.impressora).map((i) => i.id)),
  };
}

// ───────── Vínculos ─────────

export async function definirIlhaDaCategoria(lojaId, categoriaId, ilhaId, db = prisma) {
  const { count } = await db.categoria.updateMany({ where: { id: categoriaId, lojaId }, data: { ilhaId } });
  return count;
}

// ───────── Impressoras ─────────

/** Impressora principal (sem ilha) e as das ilhas da loja. */
export function listarImpressoras(lojaId, db = prisma) {
  return db.impressoraLoja.findMany({ where: { lojaId }, select: { ilhaId: true, ...SELECT_IMPRESSORA } });
}

export function buscarImpressora(lojaId, ilhaId, db = prisma) {
  return db.impressoraLoja.findFirst({ where: { lojaId, ilhaId }, select: { id: true } });
}

export function criarImpressora(lojaId, ilhaId, dados, db = prisma) {
  return db.impressoraLoja.create({ data: { ...dados, lojaId, ilhaId }, select: SELECT_IMPRESSORA });
}

export function atualizarImpressora(id, dados, db = prisma) {
  return db.impressoraLoja.update({ where: { id }, data: dados, select: SELECT_IMPRESSORA });
}

export function apagarImpressora(lojaId, ilhaId, db = prisma) {
  return db.impressoraLoja.deleteMany({ where: { lojaId, ilhaId } });
}

// ───────── Documentos do pedido ─────────

export function ilhasDosItens(pedidoId, db = prisma) {
  return db.itemPedido.findMany({
    where: { pedidoId, canceladoEm: null },
    select: { id: true, ilhaId: true, enviadoCozinhaEm: true },
    orderBy: { id: 'asc' },
  });
}

/**
 * Itens ativos que ainda não foram para a cozinha (comanda do salão), na ordem de lançamento,
 * com `semPapel` (categoria que não imprime no salão, ex.: cerveja).
 */
export async function itensParaEnviar(pedidoId, db = prisma, itemIds = null) {
  const itens = await db.itemPedido.findMany({
    where: { pedidoId, canceladoEm: null, enviadoCozinhaEm: null, ...(itemIds && { id: { in: itemIds } }) },
    select: { id: true, ilhaId: true, produto: { select: { categoria: { select: { imprimirNoSalao: true } } } } },
    orderBy: { id: 'asc' },
  });
  return itens.map(({ produto, ...i }) => ({ ...i, semPapel: produto?.categoria?.imprimirNoSalao === false }));
}

/**
 * Algum papel já foi para a cozinha (uma ordem de produção, mesmo de itens removidos depois): o
 * próximo envio é "ADICIONAL". Itens sem papel (categoria que não imprime no salão) não contam.
 */
export async function jaEnviouAlgum(pedidoId, db = prisma) {
  return (await db.itemTrabalhoImpressao.count({ where: { itemPedido: { pedidoId }, trabalho: { tipo: 'PEDIDO' } } })) > 0;
}

/**
 * Salão: dos itens dados (recém-lançados), os de categoria que não imprime no salão contam como
 * enviados já no lançamento, sem papel (não entram no "a enviar" nem na pergunta do PDV).
 */
export function marcarSemPapel(pedidoId, ids, agora, db = prisma) {
  if (!ids?.length) return { count: 0 };
  return db.itemPedido.updateMany({
    where: { pedidoId, id: { in: ids }, enviadoCozinhaEm: null, produto: { categoria: { imprimirNoSalao: false } } },
    data: { enviadoCozinhaEm: agora },
  });
}

export function marcarEnviados(ids, agora, db = prisma) {
  return db.itemPedido.updateMany({ where: { id: { in: ids }, enviadoCozinhaEm: null }, data: { enviadoCozinhaEm: agora } });
}

/**
 * Dos itens dados, os que já tinham ido para a cozinha NUM PAPEL (precisam do aviso CANCELADO). O
 * item sem papel (categoria que não imprime no salão) sai sem aviso.
 */
export function itensEnviados(pedidoId, ids, db = prisma) {
  return db.itemPedido.findMany({
    where: { pedidoId, id: { in: ids }, enviadoCozinhaEm: { not: null }, impressoes: { some: { trabalho: { tipo: 'PEDIDO' } } } },
    select: { id: true, ilhaId: true },
    orderBy: { id: 'asc' },
  });
}

/** Opção da loja: OP também nas ilhas sem impressora própria. */
export async function imprimeOrdemProducao(lojaId, db = prisma) {
  const loja = await db.loja.findUnique({ where: { id: lojaId }, select: { imprimirOrdemProducao: true } });
  return Boolean(loja?.imprimirOrdemProducao);
}

/** Opções de impressão da loja (OP nas ilhas sem impressora; ticket da conta do salão). */
export function opcoesDeImpressao(lojaId, db = prisma) {
  return db.loja.findUnique({ where: { id: lojaId }, select: { imprimirOrdemProducao: true, ticketContaSalao: true } });
}

/** Grava só o que veio (`imprimirOrdemProducao`, `ticketContaSalao`). */
export function definirOpcoesDeImpressao(lojaId, dados, db = prisma) {
  return db.loja.update({ where: { id: lojaId }, data: dados, select: { imprimirOrdemProducao: true, ticketContaSalao: true } });
}

/** Ilhas que já receberam o documento do pedido (para o cancelamento ir a elas). */
export async function ilhasQueReceberam(pedidoId, db = prisma) {
  const linhas = await db.trabalhoImpressao.findMany({
    where: { pedidoId, tipo: 'PEDIDO', ilhaId: { not: null } },
    distinct: ['ilhaId'],
    select: { ilhaId: true },
  });
  return linhas.map((l) => l.ilhaId).sort((a, b) => a - b);
}
