/**
 * Bloqueio do login da equipe por conta (auditoria de segurança, 14/12/2026). O limite antigo era só
 * por IP + e-mail: com IPs variados, a senha do ADMIN podia ser testada sem trava.
 *
 * Regra (decisão do dono): temporário e progressivo, NUNCA permanente, para ninguém travar uma conta
 * para sempre de propósito.
 * - A cada FALHAS_PARA_BLOQUEIO (10) senhas erradas seguidas na conta, de qualquer IP: bloqueio de
 *   15 min, depois 30, 60 e no máximo 2 h a cada nova rodada de 10.
 * - Sem falha por 24 h, a contagem e o nível voltam do zero. Login certo zera na hora.
 * - Bloqueada: 429 CONTA_BLOQUEADA antes de conferir a senha (nem a senha certa entra até liberar).
 * - Vale também para e-mail que não existe (a resposta é igual: não revela quais contas existem).
 * Guardado no banco (tabela TentativaLogin): sobrevive ao deploy e vale para todas as instâncias.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';

export const FALHAS_PARA_BLOQUEIO = 10;
export const BLOQUEIO_BASE_MS = 15 * 60 * 1000;
export const BLOQUEIO_MAX_MS = 2 * 60 * 60 * 1000;
export const ESQUECE_APOS_MS = 24 * 60 * 60 * 1000;

/** Duração do bloqueio no nível (1 = primeiro bloqueio): 15 min × 2^(nível−1), até 2 h. */
export const duracaoDoBloqueio = (nivel) => Math.min(BLOQUEIO_BASE_MS * 2 ** Math.max(0, nivel - 1), BLOQUEIO_MAX_MS);

const chave = (email) => String(email ?? '').trim().toLowerCase().slice(0, 254);

const contaBloqueada = (ate, agora) =>
  new ErroHttp(429, 'Muitas senhas erradas nesta conta. Aguarde alguns minutos e tente de novo.', {
    codigo: 'CONTA_BLOQUEADA',
    detalhes: { segundos: Math.max(1, Math.ceil((ate.getTime() - agora.getTime()) / 1000)) },
  });

/** Lança 429 se a conta está bloqueada agora. */
export async function conferirBloqueio(email, agora = new Date(), db = prisma) {
  const linha = await db.tentativaLogin.findUnique({ where: { email: chave(email) } });
  if (linha?.bloqueadoAte && linha.bloqueadoAte > agora) throw contaBloqueada(linha.bloqueadoAte, agora);
}

/**
 * Senha errada (ou e-mail inexistente): soma uma falha; na 10ª, bloqueia no próximo nível.
 * @returns {Promise<{ falhas: number, nivel: number, bloqueadoAte: Date | null }>}
 */
export async function registrarFalha(email, agora = new Date(), db = prisma) {
  const k = chave(email);
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "TentativaLogin" ("email", "falhas", "nivel", "ultimaFalhaEm") VALUES (${k}, 0, 0, ${agora.toISOString()}::timestamp)
      ON CONFLICT ("email") DO NOTHING`;
    const [linha] = await tx.$queryRaw`SELECT * FROM "TentativaLogin" WHERE "email" = ${k} FOR UPDATE`;
    const esqueceu = agora.getTime() - new Date(linha.ultimaFalhaEm).getTime() > ESQUECE_APOS_MS;
    let falhas = (esqueceu ? 0 : linha.falhas) + 1;
    let nivel = esqueceu ? 0 : linha.nivel;
    let bloqueadoAte = linha.bloqueadoAte && !esqueceu ? new Date(linha.bloqueadoAte) : null;
    if (falhas >= FALHAS_PARA_BLOQUEIO) {
      nivel += 1;
      falhas = 0;
      bloqueadoAte = new Date(agora.getTime() + duracaoDoBloqueio(nivel));
    }
    await tx.tentativaLogin.update({ where: { email: k }, data: { falhas, nivel, bloqueadoAte, ultimaFalhaEm: agora } });
    return { falhas, nivel, bloqueadoAte };
  });
}

/** Login certo: esquece as falhas da conta. */
export async function registrarSucesso(email, db = prisma) {
  await db.tentativaLogin.deleteMany({ where: { email: chave(email) } });
}

/** Rotina diária: contas sem falha há mais de 24 h e sem bloqueio em vigor. */
export async function limparTentativasAntigas(agora = new Date(), db = prisma) {
  const { count } = await db.tentativaLogin.deleteMany({
    where: { ultimaFalhaEm: { lt: new Date(agora.getTime() - ESQUECE_APOS_MS) }, OR: [{ bloqueadoAte: null }, { bloqueadoAte: { lt: agora } }] },
  });
  return count;
}
