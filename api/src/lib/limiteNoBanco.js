import { prisma } from './prisma.js';

/**
 * Armazenamento do express-rate-limit no Postgres (tabela LimiteTaxa): os contadores de login e de
 * SMS sobrevivem ao deploy e valem para todas as instâncias. Auditoria de segurança (14/12/2026):
 * em memória, cada reinício zerava as tentativas de senha e de código.
 *
 * Contagem por janela fixa: a primeira batida abre a janela (`reiniciaEm` = agora + janela); depois
 * dela, a próxima batida reabre. Tudo num INSERT … ON CONFLICT atômico (sem corrida entre instâncias).
 * Linhas vencidas são apagadas pela rotina diária (`limparLimitesVencidos`).
 */
export class LimiteNoBanco {
  /** @param {{ prefixo: string, db?: object, relogio?: () => Date }} opcoes */
  constructor({ prefixo, db = prisma, relogio = () => new Date() }) {
    if (!prefixo || typeof prefixo !== 'string') throw new Error('LimiteNoBanco: prefixo obrigatório');
    this.prefix = prefixo;
    this.db = db;
    this.relogio = relogio;
    this.localKeys = false;
    this.janelaMs = 60_000;
  }

  init(opcoes) {
    if (!(Number.isInteger(opcoes.windowMs) && opcoes.windowMs > 0)) throw new Error('LimiteNoBanco: windowMs inválido');
    this.janelaMs = opcoes.windowMs;
  }

  chave(key) {
    return `${this.prefix}${key}`.slice(0, 200);
  }

  async get(key) {
    const linha = await this.db.limiteTaxa.findUnique({ where: { chave: this.chave(key) } });
    if (!linha || linha.reiniciaEm <= this.relogio()) return undefined;
    return { totalHits: linha.contagem, resetTime: linha.reiniciaEm };
  }

  async increment(key) {
    const agora = this.relogio();
    const fim = new Date(agora.getTime() + this.janelaMs);
    const linhas = await this.db.$queryRaw`
      INSERT INTO "LimiteTaxa" ("chave", "contagem", "reiniciaEm") VALUES (${this.chave(key)}, 1, ${fim.toISOString()}::timestamp)
      ON CONFLICT ("chave") DO UPDATE SET
        "contagem" = CASE WHEN "LimiteTaxa"."reiniciaEm" <= ${agora.toISOString()}::timestamp THEN 1 ELSE "LimiteTaxa"."contagem" + 1 END,
        "reiniciaEm" = CASE WHEN "LimiteTaxa"."reiniciaEm" <= ${agora.toISOString()}::timestamp THEN ${fim.toISOString()}::timestamp ELSE "LimiteTaxa"."reiniciaEm" END
      RETURNING "contagem", "reiniciaEm"`;
    return { totalHits: linhas[0].contagem, resetTime: linhas[0].reiniciaEm };
  }

  async decrement(key) {
    await this.db.$executeRaw`
      UPDATE "LimiteTaxa" SET "contagem" = "contagem" - 1 WHERE "chave" = ${this.chave(key)} AND "contagem" > 0`;
  }

  async resetKey(key) {
    await this.db.limiteTaxa.deleteMany({ where: { chave: this.chave(key) } });
  }
}

/** Rotina diária: janelas vencidas há mais de um dia. */
export async function limparLimitesVencidos(agora = new Date(), db = prisma) {
  const { count } = await db.limiteTaxa.deleteMany({ where: { reiniciaEm: { lt: new Date(agora.getTime() - 24 * 60 * 60 * 1000) } } });
  return count;
}

/**
 * Store para um limitador: no banco. Só o `test/setup.js` (pré-carregado nos testes) liga
 * `globalThis.__limitesEmMemoriaNosTestes`, para cada app de teste ter os próprios contadores; não há
 * variável de ambiente nem configuração que desligue o banco em produção.
 * @param {string} prefixo único por limitador (ex.: "login:")
 * @param {{ noBanco?: boolean }} [opcoes] `noBanco: true` força o banco (os testes de segurança usam)
 */
export function storeDeLimite(prefixo, { noBanco } = {}) {
  const usarBanco = noBanco ?? !globalThis.__limitesEmMemoriaNosTestes;
  return usarBanco ? new LimiteNoBanco({ prefixo }) : undefined;
}
