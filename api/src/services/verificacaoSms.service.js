/**
 * Verificador de telefone com código gerado pela API e enviado por SMS (PHONE_VERIFIER=comtele).
 * Mesma interface dos outros (lib/verificadorTelefone.js): enviarCodigo(e164) e
 * conferirCodigo(e164, codigo) → boolean.
 *
 * - Código de 6 dígitos (crypto.randomInt); no banco só o HMAC do número e o do código
 *   (SMS_CODIGO_SECRET), nunca os dois em texto.
 * - Vale 10 minutos, no máximo 5 tentativas (atômico), invalidado ao acertar; novo envio para o
 *   número substitui o anterior. Comparação em tempo constante.
 * - Limite GLOBAL de envios por hora e por dia (proteção de custo, contador no banco: vale para
 *   todas as instâncias). Estourado = 503 e um alerta SMS_LIMITE para o ADMIN (no máximo 1 por hora).
 * - Log só com contagens e motivos: nunca o número nem o código.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { smsIndisponivel } from '../lib/comtele.js';
import * as smsRepo from '../repositories/sms.repository.js';
import { criarAlerta } from './alerta.service.js';

export const VALIDADE_CODIGO_MS = 10 * 60 * 1000;
export const TENTATIVAS_MAX = 5;
export const LIMITE_HORA_PADRAO = 60;
export const LIMITE_DIA_PADRAO = 300;
export const textoDoSms = (codigo) => `Taaki: seu código é ${codigo}. Não compartilhe com ninguém.`;

const UMA_HORA_MS = 60 * 60 * 1000;

/** Hora e dia de Brasília (UTC−3, sem horário de verão): "2026-12-02T14" e "2026-12-02". */
export function periodosDeBrasilia(agora) {
  const iso = new Date(agora.getTime() - 3 * UMA_HORA_MS).toISOString();
  return { hora: iso.slice(0, 13), dia: iso.slice(0, 10) };
}

export const gerarCodigo = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

const hmac = (segredo, tipo, valor) => createHmac('sha256', segredo).update(`${tipo}:${valor}`).digest('hex');

const mesmoHash = (a, b) => {
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === 32 && x.length === y.length && timingSafeEqual(x, y);
};

export const limiteAtingido = () =>
  smsIndisponivel('Muitos pedidos de código agora. Tente em alguns minutos ou entre com Google/Apple.');

/** Cota dos números ainda sem conta verificada: 2/3 do limite (o resto fica para quem já tem conta). */
export const cotaDeNovos = (limite) => Math.max(1, Math.floor((limite * 2) / 3));
export const SUFIXO_NOVOS = '|n';

/** Alerta SMS_LIMITE para o ADMIN, no máximo um por hora (trava para duas instâncias ao mesmo tempo). */
export async function alertarLimite(qual, limite, agora, db = prisma, { novos = false } = {}) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('alerta-sms-limite', 0))`;
    const recente = await tx.alertaPlataforma.count({
      where: { tipo: 'SMS_LIMITE', criadoEm: { gt: new Date(agora.getTime() - UMA_HORA_MS) } },
    });
    if (recente) return;
    await criarAlerta(
      {
        tipo: 'SMS_LIMITE',
        mensagem:
          `Limite de SMS de verificação ${qual === 'hora' ? 'por hora' : 'por dia'}${novos ? ' para números sem conta' : ''} atingido (${limite}). ` +
          (novos ? 'Quem já tem conta continua recebendo o código. ' : '') +
          'Novos pedidos de código recebem "tente em alguns minutos" até o limite liberar. ' +
          `Para aumentar: ${qual === 'hora' ? 'SMS_LIMITE_HORA' : 'SMS_LIMITE_DIA'} no Railway.`,
      },
      tx,
    );
  });
}

/**
 * @param {{ segredo: string, enviarSms: (telefone11: string, texto: string) => Promise<void>,
 *           limiteHora?: number, limiteDia?: number, relogio?: () => Date, repo?: object,
 *           db?: object, alertar?: Function, gerar?: () => string }} opcoes
 */
export function criarVerificadorSms({
  segredo,
  enviarSms,
  limiteHora = LIMITE_HORA_PADRAO,
  limiteDia = LIMITE_DIA_PADRAO,
  relogio = () => new Date(),
  repo = smsRepo,
  db = prisma,
  alertar = alertarLimite,
  gerar = gerarCodigo,
  nome = 'comtele',
}) {
  /**
   * Reserva o envio na hora e no dia (todos ou nenhum). Número novo (sem conta verificada) reserva
   * também na cota dos números novos (2/3 da hora e do dia), para que pedidos de código para números
   * quaisquer não esgotem a cota de quem já tem conta (auditoria de 14/12/2026). O total não muda.
   */
  async function reservar(agora, numeroNovo) {
    const { hora, dia } = periodosDeBrasilia(agora);
    const passos = [
      ['hora', hora, limiteHora],
      ['dia', dia, limiteDia],
      ...(numeroNovo
        ? [
            ['hora', `${hora}${SUFIXO_NOVOS}`, cotaDeNovos(limiteHora), true],
            ['dia', `${dia}${SUFIXO_NOVOS}`, cotaDeNovos(limiteDia), true],
          ]
        : []),
    ];
    let estourou = null;
    try {
      const totais = await db.$transaction(async (tx) => {
        const r = [];
        for (const [qual, periodo, limite, novos] of passos) {
          const total = await repo.reservarNoPeriodo(periodo, limite, tx);
          if (total === null) {
            estourou = { qual, limite, novos };
            throw limiteAtingido();
          }
          r.push(total);
        }
        return { h: r[0], d: r[1] };
      });
      return { periodos: passos.map((p) => p[1]), ...totais };
    } catch (erro) {
      if (estourou) {
        const { qual, limite, novos } = estourou;
        console.warn(`[sms] limite ${qual === 'hora' ? 'por hora' : 'por dia'}${novos ? ' dos números novos' : ''} (${limite}) atingido`);
        await alertar(qual, limite, agora, db, { novos }).catch((e) => console.warn(`[sms] alerta do limite falhou: ${e.message}`));
      }
      throw erro;
    }
  }

  return {
    nome,
    /** `numeroNovo`: o número ainda não tem conta verificada (login com celular de número novo). */
    async enviarCodigo(telefone, { numeroNovo = false } = {}) {
      const agora = relogio();
      const digitos = String(telefone).replace(/^\+55/, '');
      const reserva = await reservar(agora, numeroNovo);
      const codigo = gerar();
      const telefoneHash = hmac(segredo, 'tel', digitos);
      const codigoHash = hmac(segredo, `cod:${digitos}`, codigo);
      try {
        await repo.gravarCodigo({ telefoneHash, codigoHash, expiraEm: new Date(agora.getTime() + VALIDADE_CODIGO_MS), agora }, db);
        await enviarSms(digitos, textoDoSms(codigo));
      } catch (erro) {
        await repo.apagarCodigo(telefoneHash, codigoHash, db).catch(() => {});
        await repo.devolverNosPeriodos(reserva.periodos, db).catch(() => {});
        throw erro;
      }
      console.log(`[sms] código enviado (${reserva.h}/${limiteHora} na hora, ${reserva.d}/${limiteDia} no dia)`);
    },
    async conferirCodigo(telefone, codigo) {
      const digitos = String(telefone).replace(/^\+55/, '');
      if (!/^\d{6}$/.test(String(codigo ?? ''))) return false;
      const telefoneHash = hmac(segredo, 'tel', digitos);
      const guardado = await repo.gastarTentativa(telefoneHash, relogio(), TENTATIVAS_MAX, db);
      if (!guardado) return false;
      if (!mesmoHash(guardado, hmac(segredo, `cod:${digitos}`, codigo))) return false;
      // Invalidado ao acertar; dois pedidos com o mesmo código ao mesmo tempo: só um vale.
      return (await repo.consumirCodigo(telefoneHash, guardado, db)) === 1;
    },
  };
}

/** Rotina diária: códigos vencidos e contadores de mais de 40 dias. */
export async function limparSms(agora = new Date(), db = prisma) {
  const codigos = await smsRepo.apagarCodigosVencidos(agora, db);
  const limite = periodosDeBrasilia(new Date(agora.getTime() - 40 * 24 * UMA_HORA_MS)).dia;
  const usos = await smsRepo.apagarUsoAntigo(limite, db);
  return { codigos, usos };
}
