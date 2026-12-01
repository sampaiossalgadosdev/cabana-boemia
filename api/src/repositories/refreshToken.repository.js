import { prisma } from '../lib/prisma.js';

/** `familiaId` ausente = família nova (login); na renovação, a mesma do token trocado. */
export function criar({ usuarioId, hash, expiraEm, familiaId }, db = prisma) {
  return db.refreshToken.create({ data: { usuarioId, hash, expiraEm, ...(familiaId && { familiaId }) } });
}

/** Trava o token até o fim da transação: duas renovações com o mesmo token entram em fila. */
export async function travar(id, tx) {
  await tx.$queryRaw`SELECT "id" FROM "RefreshToken" WHERE "id" = ${id} FOR UPDATE`;
  return tx.refreshToken.findUnique({ where: { id } });
}

export function buscarPorId(id, db = prisma) {
  return db.refreshToken.findUnique({ where: { id } });
}

/** O token trocado aponta para o novo (para a tolerância de resposta perdida). */
export function anotarSucessor(id, sucessorId, db = prisma) {
  return db.refreshToken.update({ where: { id }, data: { substituidoPorId: sucessorId } });
}

/** Possível roubo: derruba só a família (aquele login), não as outras sessões do usuário. */
export async function revogarFamilia(familiaId, db = prisma) {
  const r = await db.refreshToken.updateMany({
    where: { familiaId, revogadoEm: null },
    data: { revogadoEm: new Date() },
  });
  return r.count;
}

export function buscarPorHash(hash, db = prisma) {
  return db.refreshToken.findUnique({ where: { hash }, include: { usuario: true } });
}

/**
 * Revoga um token só se ainda não estiver revogado. Devolve quantos foram
 * revogados (0 = outra requisição chegou antes → tratar como reuso).
 */
export async function revogarSeAtivo(id, db = prisma) {
  const r = await db.refreshToken.updateMany({
    where: { id, revogadoEm: null },
    data: { revogadoEm: new Date() },
  });
  return r.count;
}

export async function revogarPorHash(hash, db = prisma) {
  const r = await db.refreshToken.updateMany({
    where: { hash, revogadoEm: null },
    data: { revogadoEm: new Date() },
  });
  return r.count;
}

export async function revogarTodosDoUsuario(usuarioId, db = prisma) {
  const r = await db.refreshToken.updateMany({
    where: { usuarioId, revogadoEm: null },
    data: { revogadoEm: new Date() },
  });
  return r.count;
}
