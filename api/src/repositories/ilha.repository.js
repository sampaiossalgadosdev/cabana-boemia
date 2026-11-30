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

export async function definirIlhaDosProdutos(lojaId, produtoIds, ilhaId, db = prisma) {
  const { count } = await db.produto.updateMany({ where: { id: { in: produtoIds }, lojaId }, data: { ilhaId } });
  return count;
}

export function contarProdutos(lojaId, ids, db = prisma) {
  return db.produto.count({ where: { lojaId, id: { in: ids } } });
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

/** Itens ativos que ainda não foram para a cozinha (comanda do salão), na ordem de lançamento. */
export function itensParaEnviar(pedidoId, db = prisma, itemIds = null) {
  return db.itemPedido.findMany({
    where: { pedidoId, canceladoEm: null, enviadoCozinhaEm: null, ...(itemIds && { id: { in: itemIds } }) },
    select: { id: true, ilhaId: true },
    orderBy: { id: 'asc' },
  });
}

/** Algum item (mesmo removido depois) já foi para a cozinha: o próximo envio é "ADICIONAL". */
export async function jaEnviouAlgum(pedidoId, db = prisma) {
  return (await db.itemPedido.count({ where: { pedidoId, enviadoCozinhaEm: { not: null } } })) > 0;
}

export function marcarEnviados(ids, agora, db = prisma) {
  return db.itemPedido.updateMany({ where: { id: { in: ids }, enviadoCozinhaEm: null }, data: { enviadoCozinhaEm: agora } });
}

/** Dos itens dados, os que já tinham ido para a cozinha (precisam do aviso CANCELADO). */
export function itensEnviados(pedidoId, ids, db = prisma) {
  return db.itemPedido.findMany({
    where: { pedidoId, id: { in: ids }, enviadoCozinhaEm: { not: null } },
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
