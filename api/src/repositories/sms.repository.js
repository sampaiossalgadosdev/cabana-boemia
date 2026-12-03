import { prisma } from '../lib/prisma.js';

/**
 * Código de verificação (só HMACs) e o contador global de SMS. Ver CodigoTelefone e UsoSms.
 */

/** Novo envio para o número: substitui o código anterior (tentativas zeradas). */
export function gravarCodigo({ telefoneHash, codigoHash, expiraEm, agora }, db = prisma) {
  return db.codigoTelefone.upsert({
    where: { telefoneHash },
    create: { telefoneHash, codigoHash, expiraEm, tentativas: 0, criadoEm: agora },
    update: { codigoHash, expiraEm, tentativas: 0, criadoEm: agora },
  });
}

/** Envio falhou: o código que acabou de ser gravado não vale (só se ainda for o mesmo). */
export function apagarCodigo(telefoneHash, codigoHash, db = prisma) {
  return db.codigoTelefone.deleteMany({ where: { telefoneHash, codigoHash } });
}

/**
 * Gasta uma tentativa (atômico): só código não vencido e com menos de `maximo` tentativas.
 * @returns {Promise<string | null>} o HMAC do código, ou null (sem código, vencido ou esgotado).
 */
export async function gastarTentativa(telefoneHash, agora, maximo, db = prisma) {
  const linhas = await db.$queryRaw`
    UPDATE "CodigoTelefone" SET "tentativas" = "tentativas" + 1
    WHERE "telefoneHash" = ${telefoneHash} AND "expiraEm" > ${agora.toISOString()}::timestamp
      AND "tentativas" < ${maximo}
    RETURNING "codigoHash"`;
  return linhas[0]?.codigoHash ?? null;
}

/** Acertou: invalida o código. 1 = este pedido usou; 0 = outro pedido usou antes (não vale de novo). */
export async function consumirCodigo(telefoneHash, codigoHash, db = prisma) {
  const { count } = await db.codigoTelefone.deleteMany({ where: { telefoneHash, codigoHash } });
  return count;
}

/** Rotina diária: códigos vencidos. */
export async function apagarCodigosVencidos(agora, db = prisma) {
  const { count } = await db.codigoTelefone.deleteMany({ where: { expiraEm: { lte: agora } } });
  return count;
}

/**
 * Reserva um envio no período sem passar do limite (INSERT … ON CONFLICT com o UPDATE
 * condicionado: várias instâncias ao mesmo tempo não passam). Total com este envio, ou null.
 */
export async function reservarNoPeriodo(periodo, limite, db = prisma) {
  if (!(limite > 0)) return null;
  const linhas = await db.$queryRaw`
    INSERT INTO "UsoSms" ("periodo", "envios") VALUES (${periodo}, 1)
    ON CONFLICT ("periodo") DO UPDATE SET "envios" = "UsoSms"."envios" + 1
      WHERE "UsoSms"."envios" < ${limite}
    RETURNING "envios"`;
  return linhas[0]?.envios ?? null;
}

/** Envio que não saiu: devolve a reserva nos períodos dados. */
export function devolverNosPeriodos(periodos, db = prisma) {
  return db.$executeRaw`
    UPDATE "UsoSms" SET "envios" = "envios" - 1 WHERE "periodo" = ANY(${periodos}) AND "envios" > 0`;
}

/** Rotina diária: contadores de mais de 40 dias ("AAAA-MM-DD…" compara como texto). */
export async function apagarUsoAntigo(diaLimite, db = prisma) {
  const { count } = await db.usoSms.deleteMany({ where: { periodo: { lt: diaLimite } } });
  return count;
}
