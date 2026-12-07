import { prisma } from '../lib/prisma.js';

const SELECT_TAMANHO = {
  id: true,
  nome: true,
  precoCentavos: true,
  fatias: true,
  maxSabores: true,
  bordaPrecoCentavos: true,
  ativo: true,
  ordem: true,
};
const SELECT_BORDA = { id: true, nome: true, ativo: true, ordem: true };
const ORDEM = [{ ordem: 'asc' }, { id: 'asc' }];

/** Tamanhos da loja (ativos e inativos), na ordem do dono. */
export function listarTamanhos(lojaId, db = prisma) {
  return db.tamanhoPizza.findMany({ where: { lojaId }, select: SELECT_TAMANHO, orderBy: ORDEM });
}

/** Bordas da loja (ativas e inativas), na ordem do dono. */
export function listarBordas(lojaId, db = prisma) {
  return db.bordaPizza.findMany({ where: { lojaId }, select: SELECT_BORDA, orderBy: ORDEM });
}

export function buscarTamanho(lojaId, id, db = prisma) {
  return db.tamanhoPizza.findFirst({ where: { id, lojaId }, select: SELECT_TAMANHO });
}

export function buscarBorda(lojaId, id, db = prisma) {
  return db.bordaPizza.findFirst({ where: { id, lojaId }, select: SELECT_BORDA });
}

export function criarTamanho(dados, db = prisma) {
  return db.tamanhoPizza.create({ data: dados, select: SELECT_TAMANHO });
}

export function atualizarTamanho(id, dados, db = prisma) {
  return db.tamanhoPizza.update({ where: { id }, data: dados, select: SELECT_TAMANHO });
}

export function criarBorda(dados, db = prisma) {
  return db.bordaPizza.create({ data: dados, select: SELECT_BORDA });
}

export function atualizarBorda(id, dados, db = prisma) {
  return db.bordaPizza.update({ where: { id }, data: dados, select: SELECT_BORDA });
}
