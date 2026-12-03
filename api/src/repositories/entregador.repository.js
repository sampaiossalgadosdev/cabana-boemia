import { prisma } from '../lib/prisma.js';

export const INCLUIR_USUARIO = { usuario: { select: { id: true, nome: true, email: true, ativo: true, criadoEm: true } } };

export function listar(db = prisma) {
  return db.entregador.findMany({ include: INCLUIR_USUARIO, orderBy: { usuario: { nome: 'asc' } } });
}

export function buscar(usuarioId, db = prisma) {
  return db.entregador.findUnique({ where: { usuarioId }, include: INCLUIR_USUARIO });
}

/** Trava a linha do entregador (recusas, online/offline: uma mudança por vez). */
export async function travar(usuarioId, db) {
  const [linha] = await db.$queryRaw`SELECT "usuarioId" FROM "Entregador" WHERE "usuarioId" = ${usuarioId} FOR UPDATE`;
  return Boolean(linha);
}

export function criar(dados, db = prisma) {
  return db.entregador.create({ data: dados, include: INCLUIR_USUARIO });
}

export function atualizar(usuarioId, dados, db = prisma) {
  return db.entregador.update({ where: { usuarioId }, data: dados, include: INCLUIR_USUARIO });
}

export function registrarHistorico(entregadorId, online, motivo, db = prisma) {
  return db.historicoEstadoEntregador.create({ data: { entregadorId, online, motivo: online ? null : motivo } });
}

/** Online com chamado disponível (candidatos ao offline por falta de aceite). */
export function listarComChamado(db = prisma) {
  return db.entregador.findMany({
    where: { online: true, chamadoDisponivelDesde: { not: null } },
    select: { usuarioId: true, chamadoDisponivelDesde: true },
  });
}

/** Online e ativos (a contagem de "entregadores disponíveis"; ver `entregadoresDisponiveis`). */
export function contarOnlineAtivos(db = prisma) {
  return db.entregador.count({ where: { online: true, usuario: { ativo: true } } });
}
