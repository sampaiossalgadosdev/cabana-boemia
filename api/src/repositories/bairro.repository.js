import { prisma } from '../lib/prisma.js';

// ───────── Cidades (ADMIN) ─────────

export const SELECT_CIDADE_CURTA = { id: true, nome: true, uf: true, sede: true, ativo: true, taxaTaakiPadraoCentavos: true };

/** A sede (Abatiá): a cidade de quem não tem cidade escolhida. */
export function sede(db = prisma) {
  return db.cidade.findFirst({ where: { sede: true }, select: SELECT_CIDADE_CURTA });
}

export function buscarCidadeCadastro(id, db = prisma) {
  return db.cidade.findUnique({ where: { id }, select: SELECT_CIDADE_CURTA });
}

/** Todas as cidades (a sede primeiro, depois por nome), com quantos bairros do ADMIN e lojas têm. */
export function listarCidades(db = prisma) {
  return db.cidade.findMany({
    select: {
      ...SELECT_CIDADE_CURTA,
      _count: { select: { bairros: { where: { lojaId: null } }, lojas: true, lojasLigadas: true } },
    },
    orderBy: [{ sede: 'desc' }, { nome: 'asc' }],
  });
}

export function criarCidadeCadastro(dados, db = prisma) {
  return db.cidade.create({ data: dados, select: SELECT_CIDADE_CURTA });
}

export function atualizarCidadeCadastro(id, dados, db = prisma) {
  return db.cidade.update({ where: { id }, data: dados, select: SELECT_CIDADE_CURTA });
}

/** Outras cidades que a loja ligou (ids). */
export async function cidadesLigadas(lojaId, db = prisma) {
  return (await db.lojaCidade.findMany({ where: { lojaId }, select: { cidadeId: true } })).map((c) => c.cidadeId);
}

export function ligarCidade(lojaId, cidadeId, db = prisma) {
  return db.lojaCidade.upsert({
    where: { lojaId_cidadeId: { lojaId, cidadeId } },
    create: { lojaId, cidadeId },
    update: {},
  });
}

export function desligarCidade(lojaId, cidadeId, db = prisma) {
  return db.lojaCidade.deleteMany({ where: { lojaId, cidadeId } });
}

// ───────── Bairros (ADMIN) ─────────

const SELECT_BAIRRO_ADMIN = {
  id: true,
  nome: true,
  ativo: true,
  outraCidade: true,
  lojaId: true,
  cidadeId: true,
  cidade: { select: SELECT_CIDADE_CURTA },
  loja: { select: { id: true, nome: true } },
  _count: { select: { areas: true, enderecos: true } },
};

/** Todos os bairros (inclusive inativos e os locais das lojas, com `lojaId`), por cidade e nome. */
export function listarBairrosAdmin(db = prisma) {
  return db.bairro.findMany({ select: SELECT_BAIRRO_ADMIN, orderBy: [{ cidade: { sede: 'desc' } }, { cidade: { nome: 'asc' } }, { nome: 'asc' }] });
}

export function buscarBairro(id, db = prisma) {
  return db.bairro.findUnique({
    where: { id },
    select: { id: true, nome: true, ativo: true, outraCidade: true, lojaId: true, cidadeId: true, cidade: { select: SELECT_CIDADE_CURTA } },
  });
}

export function criarBairroAdmin(dados, db = prisma) {
  return db.bairro.create({ data: dados, select: SELECT_BAIRRO_ADMIN });
}

export function atualizarBairroAdmin(id, dados, db = prisma) {
  return db.bairro.update({ where: { id }, data: dados, select: SELECT_BAIRRO_ADMIN });
}

/** Bairros do ADMIN e locais de uma loja numa cidade (para achar pelo nome ao criar um local). */
export function listarDaCidade(cidadeId, db = prisma) {
  return db.bairro.findMany({ where: { cidadeId }, select: { id: true, nome: true, ativo: true, lojaId: true } });
}

// ───────── O que cada loja vê ─────────

/**
 * Bairro com tudo o que a regra da entrega precisa: a cidade (sede, ativa, taxa padrão do Taaki), a
 * exceção do Taaki e as linhas de área (taxas próprias das lojas). `areasDe`: só as de uma loja (id), todas
 * (null) ou nenhuma (false).
 */
export const selectBairroCompleto = (areasDe) => ({
  id: true,
  nome: true,
  ativo: true,
  lojaId: true,
  cidadeId: true,
  cidade: { select: SELECT_CIDADE_CURTA },
  taxaTaaki: { select: { taxaCentavos: true, ativo: true } },
  ...(areasDe !== false && {
    areas: { ...(areasDe != null && { where: { lojaId: areasDe } }), select: { lojaId: true, taxaCentavos: true, ativo: true } },
  }),
});

/**
 * Bairros que a loja pode atender: os do ADMIN nas cidades dadas e os locais dela (inativos inclusive;
 * a regra decide). Por nome.
 */
export function candidatosDaLoja(lojaId, cidadeIds, db = prisma) {
  return db.bairro.findMany({
    where: { OR: [{ lojaId: null, cidadeId: { in: cidadeIds } }, { lojaId }] },
    select: selectBairroCompleto(lojaId),
    orderBy: { nome: 'asc' },
  });
}

export function buscarCompleto(bairroId, lojaId, db = prisma) {
  return db.bairro.findUnique({ where: { id: bairroId }, select: selectBairroCompleto(lojaId) });
}

/** Bairro do ADMIN na sede pelo nome (pedidos de antes do lote das cidades guardam só o nome). */
export function buscarNaSedePorNome(nome, db = prisma) {
  return db.bairro.findFirst({ where: { nome, lojaId: null, cidade: { sede: true } }, select: selectBairroCompleto(false) });
}

// ───────── Taxa própria da loja (AreaEntrega) ─────────

/** Cria ou atualiza a taxa própria (campos ausentes não mudam; na criação a taxa é obrigatória). */
export async function definirTaxaPropria(lojaId, bairroId, { taxaCentavos, ativo }, db = prisma) {
  const update = {};
  if (taxaCentavos !== undefined) update.taxaCentavos = taxaCentavos;
  if (ativo !== undefined) update.ativo = ativo;
  const onde = { lojaId_bairroId: { lojaId, bairroId } };
  // O Prisma confere o `create` do upsert mesmo quando atualiza: sem a taxa (só o "ativo"), atualiza direto.
  if (await db.areaEntrega.findUnique({ where: onde, select: { lojaId: true } })) return db.areaEntrega.update({ where: onde, data: update });
  return db.areaEntrega.create({ data: { lojaId, bairroId, taxaCentavos, ativo: ativo ?? true } });
}

export function buscarArea(lojaId, bairroId, db = prisma) {
  return db.areaEntrega.findUnique({ where: { lojaId_bairroId: { lojaId, bairroId } }, select: { taxaCentavos: true, ativo: true } });
}

/** Volta ao valor do Taaki (apaga a taxa própria). Sem linha = nada. */
export function apagarTaxaPropria(lojaId, bairroId, db = prisma) {
  return db.areaEntrega.deleteMany({ where: { lojaId, bairroId } });
}

// ───────── Taxa por turno (DONO) ─────────

/** Taxas de um turno: `[{ bairroId, taxaCentavos }]` (só os bairros com taxa própria no turno). */
export function taxasDoTurno(turnoId, db = prisma) {
  return db.taxaTurno.findMany({ where: { turnoId }, select: { bairroId: true, taxaCentavos: true } });
}

/** Todas as taxas por turno da loja (tela "Frete por bairro/cidade"). */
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

export function buscarTaaki(bairroId, db = prisma) {
  return db.taxaBairroTaaki.findUnique({ where: { bairroId }, select: { bairroId: true, taxaCentavos: true, ativo: true } });
}

/** Bairros do ADMIN (sem os locais das lojas) com a cidade e a exceção do Taaki, por cidade e nome. */
export function listarComTaaki(db = prisma) {
  return db.bairro.findMany({
    where: { lojaId: null },
    select: selectBairroCompleto(false),
    orderBy: [{ cidade: { sede: 'desc' } }, { cidade: { nome: 'asc' } }, { nome: 'asc' }],
  });
}

/** Tira a exceção (o bairro volta à taxa padrão da cidade). Sem exceção = nada. */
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
