import { prisma } from '../lib/prisma.js';

// ───────── Bairros da cidade (ADMIN) ─────────

const SELECT_CIDADE = {
  id: true,
  nome: true,
  ativo: true,
  outraCidade: true,
  lojaId: true,
  loja: { select: { id: true, nome: true } },
  _count: { select: { areas: true, enderecos: true } },
};

/** Todos os bairros (inclusive inativos e os locais das lojas, com `lojaId`), por nome. */
export function listarCidade(db = prisma) {
  return db.bairro.findMany({ select: SELECT_CIDADE, orderBy: { nome: 'asc' } });
}

export function buscarCidade(id, db = prisma) {
  return db.bairro.findUnique({ where: { id }, select: { id: true, nome: true, ativo: true, outraCidade: true, lojaId: true } });
}

export function criarCidade(dados, db = prisma) {
  return db.bairro.create({ data: dados, select: SELECT_CIDADE });
}

export function atualizarCidade(id, dados, db = prisma) {
  return db.bairro.update({ where: { id }, data: dados, select: SELECT_CIDADE });
}

/** Lojas que têm o bairro na área de entrega (para avisar o PDV de cada uma). */
export async function lojasDoBairro(bairroId, db = prisma) {
  return (await db.areaEntrega.findMany({ where: { bairroId }, select: { lojaId: true } })).map((a) => a.lojaId);
}

// ───────── Área de entrega da loja (DONO) ─────────

const SELECT_AREA = {
  bairroId: true,
  taxaCentavos: true,
  ativo: true,
  bairro: { select: { nome: true, ativo: true, outraCidade: true } },
};

/** Área de entrega da loja (inclusive inativa), por nome do bairro. */
export function listarArea(lojaId, db = prisma) {
  return db.areaEntrega.findMany({ where: { lojaId }, select: SELECT_AREA, orderBy: { bairro: { nome: 'asc' } } });
}

/** Bairros onde a loja entrega agora: área ativa e bairro ativo na cidade. */
export function listarAreaAtiva(lojaId, db = prisma) {
  return db.areaEntrega.findMany({
    where: { lojaId, ativo: true, bairro: { ativo: true } },
    select: SELECT_AREA,
    orderBy: { bairro: { nome: 'asc' } },
  });
}

/** Linha da área (ou null): onde a loja entrega e a taxa. */
export function buscarArea(lojaId, bairroId, db = prisma) {
  return db.areaEntrega.findUnique({ where: { lojaId_bairroId: { lojaId, bairroId } }, select: SELECT_AREA });
}

export function criarArea(lojaId, { bairroId, taxaCentavos, ativo = true }, db = prisma) {
  return db.areaEntrega.create({ data: { lojaId, bairroId, taxaCentavos, ativo }, select: SELECT_AREA });
}

/** De bairro fora da área = P2025 (não encontrado). */
export function atualizarArea(lojaId, bairroId, dados, db = prisma) {
  return db.areaEntrega.update({ where: { lojaId_bairroId: { lojaId, bairroId } }, data: dados, select: SELECT_AREA });
}

// ───────── Taxa por turno (DONO) ─────────

/** Taxas de um turno: `[{ bairroId, taxaCentavos }]` (só os bairros com taxa própria no turno). */
export function taxasDoTurno(turnoId, db = prisma) {
  return db.taxaTurno.findMany({ where: { turnoId }, select: { bairroId: true, taxaCentavos: true } });
}

/** Taxa do bairro no turno (ou null = vale a da área). */
export function buscarTaxaTurno(turnoId, bairroId, db = prisma) {
  return db.taxaTurno.findUnique({ where: { turnoId_bairroId: { turnoId, bairroId } }, select: { taxaCentavos: true } });
}

/** Todas as taxas por turno da loja (tela "Bairros e taxas"). */
export function listarTaxasTurnoDaLoja(lojaId, db = prisma) {
  return db.taxaTurno.findMany({ where: { lojaId }, select: { turnoId: true, bairroId: true, taxaCentavos: true } });
}

/** Troca as taxas do turno pela lista dada (usar dentro de transação). */
export async function substituirTaxasDoTurno(lojaId, turnoId, taxas, db = prisma) {
  await db.taxaTurno.deleteMany({ where: { turnoId } });
  if (taxas.length) {
    await db.taxaTurno.createMany({ data: taxas.map((t) => ({ lojaId, turnoId, bairroId: t.bairroId, taxaCentavos: t.taxaCentavos })) });
  }
}

// ───────── Tabela de bairros do Taaki (ADMIN) ─────────

const SELECT_TAAKI = { bairroId: true, taxaCentavos: true, ativo: true, bairro: { select: { nome: true, ativo: true, outraCidade: true } } };

export function buscarTaaki(bairroId, db = prisma) {
  return db.taxaBairroTaaki.findUnique({ where: { bairroId }, select: SELECT_TAAKI });
}

/** Bairro com a exceção da tabela do Taaki (ou null), para `taxaTaakiDoBairro`. */
const SELECT_COM_TAAKI = {
  id: true,
  nome: true,
  ativo: true,
  outraCidade: true,
  lojaId: true,
  taxaTaaki: { select: { taxaCentavos: true, ativo: true } },
};

export function buscarComTaaki(bairroId, db = prisma) {
  return db.bairro.findUnique({ where: { id: bairroId }, select: SELECT_COM_TAAKI });
}

/** Bairro DA CIDADE pelo nome (o pedido guarda só o nome), com a exceção do Taaki. */
export function buscarCidadePorNomeComTaaki(nome, db = prisma) {
  return db.bairro.findFirst({ where: { nome, lojaId: null }, select: SELECT_COM_TAAKI });
}

/** Todos os bairros DA CIDADE (sem os locais das lojas) com a exceção do Taaki (ou null), por nome. */
export function listarCidadeComTaaki(db = prisma) {
  return db.bairro.findMany({ where: { lojaId: null }, select: SELECT_COM_TAAKI, orderBy: { nome: 'asc' } });
}

/** Taxa padrão da tabela do Taaki (centavos) ou null. */
export async function taxaTaakiPadrao(db = prisma) {
  return (await db.configuracaoPlataforma.findUnique({ where: { id: 1 }, select: { taxaTaakiPadraoCentavos: true } }))?.taxaTaakiPadraoCentavos ?? null;
}

export function gravarTaxaTaakiPadrao(taxaCentavos, db = prisma) {
  return db.configuracaoPlataforma.update({ where: { id: 1 }, data: { taxaTaakiPadraoCentavos: taxaCentavos } });
}

/** Tira a exceção (o bairro volta à taxa padrão). Sem exceção = nada. */
export function removerTaaki(bairroId, db = prisma) {
  return db.taxaBairroTaaki.deleteMany({ where: { bairroId } });
}

/** Cria ou atualiza a linha (campos ausentes não mudam; na criação, ativo padrão true). */
export async function gravarTaaki(bairroId, { taxaCentavos, ativo }, db = prisma) {
  const update = {};
  if (taxaCentavos !== undefined) update.taxaCentavos = taxaCentavos;
  if (ativo !== undefined) update.ativo = ativo;
  // O Prisma confere o `create` do upsert mesmo quando atualiza: sem a taxa (só o "ativo"), atualiza direto.
  if (await db.taxaBairroTaaki.findUnique({ where: { bairroId }, select: { bairroId: true } })) {
    return db.taxaBairroTaaki.update({ where: { bairroId }, data: update });
  }
  return db.taxaBairroTaaki.create({ data: { bairroId, taxaCentavos, ativo: ativo ?? true } });
}
