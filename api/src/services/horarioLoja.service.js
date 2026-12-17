/**
 * "Fechar loja agora" e "Abrir loja agora" pelo PDV (DONO e ATENDENTE; ADMIN com X-Loja).
 *
 * Não muda os horários da semana: grava na loja um ajuste que vence sozinho e que a regra do turno
 * ativo (turno.service `calcularTurnoAtivo`) considera em todo lugar (vitrine, cardápios, pedido do
 * app e do site, taxa por turno, insumos do dia).
 * - Fechar: fechada até o fim do turno de hoje (o horário que está valendo). Os pedidos do app e do
 *   site são recusados (LOJA_FECHADA); o PDV continua lançando, como fora do horário.
 * - Abrir: o próximo turno de hoje (dia operacional), aberto agora até o horário normal dele
 *   começar; daí vale o horário normal. Fechada pelo "Fechar agora" no meio do turno: reabre.
 * - Voltar ao horário normal: desfaz a abertura antecipada (aberta sem querer).
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { diaOperacional } from '../lib/fuso.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import { horaViradaDe } from './diaOperacional.service.js';
import { ajusteValendo, calcularProximaAbertura, calcularTurnoAtivoComInicio } from './turno.service.js';

const SEM_AJUSTE = { fechadaAte: null, abertaAte: null, abertaTurnoId: null };

/**
 * Função pura: a situação da loja em `agora` e o que os botões fazem.
 * @param {{ id: number, nome: string, horarios: object[] }[]} turnos ativos, com horários
 * @param {object} loja com `fechadaAte`, `abertaAte`, `abertaTurnoId`, `ajusteHorarioEm`, `horaViradaDia`
 *   e, opcional, `ajusteHorarioPor: { nome }`
 */
export function montarSituacao(turnos, loja, agora) {
  const hv = horaViradaDe(loja);
  const ajuste = ajusteValendo(loja, agora);
  const ativo = calcularTurnoAtivoComInicio(turnos, agora, loja);
  const normal = calcularTurnoAtivoComInicio(turnos, agora); // só pelo horário da semana

  let abrir = null;
  let motivoSemAbrir = null;
  if (!ativo) {
    if (normal) {
      // Fechada pelo PDV no meio do turno: "Abrir agora" desfaz o fechamento.
      abrir = { tipo: 'REABRIR', turno: normal.turno, normalEm: null };
    } else {
      const prox = calcularProximaAbertura(turnos, agora);
      if (prox && diaOperacional(prox.em, hv) === diaOperacional(agora, hv)) {
        abrir = { tipo: 'ANTECIPAR', turno: prox.turno, normalEm: prox.em };
      } else {
        motivoSemAbrir = turnos.length ? 'Não há outro turno hoje para abrir.' : 'A loja não tem turno com horário.';
      }
    }
  }

  const turnoDoAjuste = ajuste?.tipo === 'ABERTA' ? turnos.find((t) => t.id === ajuste.turnoId) : null;
  return {
    aberta: ativo !== null,
    turno: ativo?.turno ?? null,
    // Aberta: até quando o turno vai (o "Fechar agora" fecha até aí).
    fimEm: ativo?.fimEm ?? null,
    antecipada: Boolean(ativo?.antecipado),
    proximaAbertura: ativo ? null : calcularProximaAbertura(turnos, agora, loja),
    ajuste: ajuste
      ? {
          tipo: ajuste.tipo,
          ate: ajuste.ate,
          turno: turnoDoAjuste ? { id: turnoDoAjuste.id, nome: turnoDoAjuste.nome } : null,
          em: loja.ajusteHorarioEm ?? null,
          por: loja.ajusteHorarioPor ? { nome: loja.ajusteHorarioPor.nome } : null,
        }
      : null,
    podeFechar: ativo !== null,
    abrir,
    motivoSemAbrir,
  };
}

async function lerLoja(lojaId, db) {
  return db.loja.findUnique({
    where: { id: lojaId },
    select: {
      horaViradaDia: true,
      fechadaAte: true,
      abertaAte: true,
      abertaTurnoId: true,
      ajusteHorarioEm: true,
      ajusteHorarioPor: { select: { nome: true } },
    },
  });
}

/** Situação da loja agora (menu ☰ do PDV). */
export async function situacao(lojaId, agora = new Date()) {
  const [turnos, loja] = await Promise.all([turnoRepo.listarAtivosComHorarios(lojaId), lerLoja(lojaId, prisma)]);
  if (!loja) throw new ErroHttp(404, 'Loja não encontrada', { codigo: 'NAO_ENCONTRADO' });
  return montarSituacao(turnos, loja, agora);
}

/**
 * Lê com a loja travada (dois PDVs ao mesmo tempo: um vence, o outro vê o estado novo), decide
 * com `decidir(situacao)` (devolve os campos do ajuste ou lança) e grava.
 */
async function alterar(lojaId, usuarioId, agora, decidir) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Loja" WHERE id = ${lojaId} FOR UPDATE`;
    const turnos = await turnoRepo.listarAtivosComHorarios(lojaId, tx);
    const loja = await lerLoja(lojaId, tx);
    if (!loja) throw new ErroHttp(404, 'Loja não encontrada', { codigo: 'NAO_ENCONTRADO' });
    const dados = decidir(montarSituacao(turnos, loja, agora));
    const algum = dados.fechadaAte || dados.abertaAte;
    await tx.loja.update({
      where: { id: lojaId },
      data: { ...dados, ajusteHorarioEm: algum ? agora : null, ajusteHorarioPorId: algum ? usuarioId : null },
    });
  });
  // O PDV, o garçom e o monitor dos insumos recarregam; a taxa por turno muda com o turno.
  avisarCardapioAtualizado(lojaId, 'turnos');
  avisarCardapioAtualizado(lojaId, 'bairros');
  return situacao(lojaId, agora);
}

/** "Fechar loja agora": fechada até o fim do turno de hoje. Já fechada = 409 LOJA_JA_FECHADA. */
export function fecharAgora(lojaId, { usuarioId, agora = new Date() }) {
  return alterar(lojaId, usuarioId, agora, (s) => {
    if (!s.podeFechar) throw new ErroHttp(409, 'A loja já está fechada.', { codigo: 'LOJA_JA_FECHADA' });
    return { ...SEM_AJUSTE, fechadaAte: s.fimEm };
  });
}

/**
 * "Abrir loja agora": reabre o turno fechado pelo PDV ou abre o próximo turno de hoje antes da hora.
 * Já aberta = 409 LOJA_JA_ABERTA; nenhum turno hoje = 409 SEM_TURNO_HOJE.
 */
export function abrirAgora(lojaId, { usuarioId, agora = new Date() }) {
  return alterar(lojaId, usuarioId, agora, (s) => {
    if (s.aberta) throw new ErroHttp(409, 'A loja já está aberta.', { codigo: 'LOJA_JA_ABERTA' });
    if (!s.abrir) throw new ErroHttp(409, s.motivoSemAbrir, { codigo: 'SEM_TURNO_HOJE' });
    if (s.abrir.tipo === 'REABRIR') return { ...SEM_AJUSTE };
    return { ...SEM_AJUSTE, abertaAte: s.abrir.normalEm, abertaTurnoId: s.abrir.turno.id };
  });
}

/** Desfaz o ajuste que estiver valendo (volta ao horário da semana). Sem ajuste = nada muda. */
export function voltarAoNormal(lojaId, { usuarioId, agora = new Date() }) {
  return alterar(lojaId, usuarioId, agora, () => ({ ...SEM_AJUSTE }));
}
