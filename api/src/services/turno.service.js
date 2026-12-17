/**
 * Turno ativo e próxima abertura, sempre no horário local (America/Sao_Paulo).
 *
 * Cada HorarioTurno vira o intervalo [inicio, fim) em minutos do dia local.
 * Se fim <= inicio, o horário cruza a meia-noite e o fim ganha +1440
 * ("00:00" = 1440 = meia-noite, fim do dia). Um turno está ativo se:
 *   - o horário de HOJE cobre `min`, ou
 *   - o horário de ONTEM cobre `min + 1440` (parte que passou da meia-noite).
 * Ex.: sábado 19:00–00:00 = [1140, 1440). Domingo 00:00 → 0 + 1440 = 1440,
 * que não é < 1440 → fechado.
 */
import { partesLocais, localParaUtc } from '../lib/fuso.js';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import { acharSobreposicao, mensagemSobreposicao } from '@restaurante/shared/horarios';

const DIA = 1440;

function paraMinutos(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Intervalo [ini, fim) em minutos, a partir da meia-noite do dia do horário. */
function intervalo(h) {
  const ini = paraMinutos(h.inicio);
  let fim = paraMinutos(h.fim);
  if (fim <= ini) fim += DIA;
  return { ini, fim };
}

/**
 * Função pura: qual turno está ativo em `agora`.
 * @param {{ id: number, nome: string, horarios: { diaSemana: number, inicio: string, fim: string }[] }[]} turnos
 * @param {Date} agora
 * @returns {{ id: number, nome: string } | null}
 */
export function calcularTurnoAtivo(turnos, agora) {
  return calcularTurnoAtivoComInicio(turnos, agora)?.turno ?? null;
}

/**
 * Função pura: o turno ativo em `agora` e o instante em que o horário que está valendo
 * começou (`inicioEm`, UTC). Horário que passou da meia-noite: o início é o de ontem.
 * Base da data de referência dos insumos do dia (insumoDiario.service).
 * @returns {{ turno: { id: number, nome: string }, inicioEm: Date } | null}
 */
export function calcularTurnoAtivoComInicio(turnos, agora) {
  const local = partesLocais(agora);
  const { diaSemana, minutos } = local;
  const ontem = (diaSemana + 6) % 7;

  for (const t of turnos) {
    for (const h of t.horarios) {
      const { ini, fim } = intervalo(h);
      const cobreHoje = h.diaSemana === diaSemana && ini <= minutos && minutos < fim;
      const cobreDeOntem = h.diaSemana === ontem && ini <= minutos + DIA && minutos + DIA < fim;
      if (cobreHoje || cobreDeOntem) {
        const dia = cobreHoje ? local.dia : local.dia - 1; // localParaUtc normaliza o dia 0
        return { turno: { id: t.id, nome: t.nome }, inicioEm: localParaUtc(local.ano, local.mes, dia, ini) };
      }
    }
  }
  return null;
}

/**
 * Função pura: primeira abertura de turno estritamente depois de `agora`
 * (olha até 7 dias à frente).
 * @returns {{ turno: { id: number, nome: string }, em: Date, diaSemana: number, inicio: string } | null}
 */
export function calcularProximaAbertura(turnos, agora) {
  const local = partesLocais(agora);
  let melhor = null;

  for (let desloc = 0; desloc <= 7; desloc++) {
    const dia = (local.diaSemana + desloc) % 7;
    for (const t of turnos) {
      for (const h of t.horarios) {
        if (h.diaSemana !== dia) continue;
        const absoluto = desloc * DIA + paraMinutos(h.inicio);
        if (absoluto <= local.minutos) continue;
        if (!melhor || absoluto < melhor.absoluto) melhor = { absoluto, t, h, desloc };
      }
    }
    if (melhor) break; // dias em ordem: o primeiro dia com abertura já tem a menor
  }
  if (!melhor) return null;

  const { t, h, desloc } = melhor;
  return {
    turno: { id: t.id, nome: t.nome },
    em: localParaUtc(local.ano, local.mes, local.dia + desloc, paraMinutos(h.inicio)),
    diaSemana: h.diaSemana,
    inicio: h.inicio,
  };
}

/** Turno ativo agora na loja, lendo os turnos ativos do banco. */
export async function turnoAtivo(lojaId, agora = new Date(), db) {
  return calcularTurnoAtivo(await turnoRepo.listarAtivosComHorarios(lojaId, db), agora);
}

/** Próxima abertura da loja depois de `agora`, lendo os turnos ativos do banco. */
export async function proximaAbertura(lojaId, agora = new Date(), db) {
  return calcularProximaAbertura(await turnoRepo.listarAtivosComHorarios(lojaId, db), agora);
}

// ───────── Retaguarda: horários ─────────

// Regra de sobreposição mora no shared (a retaguarda avisa antes de gravar).
export { acharSobreposicao };

/** Todos os turnos da loja com horários (inclusive inativos). */
export function listarTurnos(lojaId) {
  return turnoRepo.listarComHorarios(lojaId);
}

/**
 * Troca todos os horários do turno. Recusa (422 HORARIO_SOBREPOSTO) horário
 * que cruza outro do mesmo turno ou de outro turno ativo DA MESMA LOJA (lojas
 * diferentes podem abrir no mesmo horário). Os turnos da loja ficam
 * travados durante a checagem (duas edições ao mesmo tempo não se cruzam).
 * @param {number} turnoId
 * @param {{ diaSemana: number, inicio: string, fim: string }[]} horarios (já validados: HH:MM, 0–6, inicio ≠ fim)
 */
export async function definirHorarios(lojaId, turnoId, horarios) {
  await prisma.$transaction(async (tx) => {
    await turnoRepo.travarTurnos(lojaId, tx);
    const turnos = await turnoRepo.listarComHorarios(lojaId, tx);
    const turno = turnos.find((t) => t.id === turnoId);
    if (!turno) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });

    const lista = [
      ...horarios.map((horario) => ({ turno, horario })),
      ...turnos
        .filter((t) => t.id !== turnoId && t.ativo)
        .flatMap((t) => t.horarios.map((horario) => ({ turno: t, horario }))),
    ];
    const conflito = acharSobreposicao(lista);
    if (conflito) {
      throw new ErroHttp(422, mensagemSobreposicao(conflito), {
        codigo: 'HORARIO_SOBREPOSTO',
        detalhes: conflito.map(({ turno: t, horario: h }) => ({
          turnoId: t.id,
          turno: t.nome,
          diaSemana: h.diaSemana,
          inicio: h.inicio,
          fim: h.fim,
        })),
      });
    }
    await turnoRepo.substituirHorarios(turnoId, horarios, tx);
  });
  avisarCardapioAtualizado(lojaId, 'turnos');
  return (await turnoRepo.listarComHorarios(lojaId)).find((t) => t.id === turnoId);
}

// ───────── Retaguarda: criar, renomear, desativar ─────────

const nomeEmUso = () => new ErroHttp(409, 'Já existe um turno com este nome', { codigo: 'NOME_EM_USO' });

function erroDeSobreposicao(conflito) {
  return new ErroHttp(422, mensagemSobreposicao(conflito), {
    codigo: 'HORARIO_SOBREPOSTO',
    detalhes: conflito.map(({ turno: t, horario: h }) => ({
      turnoId: t.id,
      turno: t.nome,
      diaSemana: h.diaSemana,
      inicio: h.inicio,
      fim: h.fim,
    })),
  });
}

/** Turno novo da loja (sem horários: o dono define em "Turnos e horários"). */
export async function criarTurno(lojaId, { nome }) {
  try {
    const turno = await prisma.turno.create({ data: { lojaId, nome } });
    avisarCardapioAtualizado(lojaId, 'turnos');
    return (await turnoRepo.listarComHorarios(lojaId)).find((t) => t.id === turno.id);
  } catch (err) {
    if (err?.code === 'P2002') throw nomeEmUso();
    throw err;
  }
}

/**
 * Renomeia e/ou ativa/desativa o turno. Turno desativado não abre a loja nem
 * entra no cardápio (os horários ficam guardados). Reativar confere os horários
 * dele contra os outros turnos ativos (422 HORARIO_SOBREPOSTO), com os turnos travados.
 * @param {{ nome?: string, ativo?: boolean }} dados
 */
export async function alterarTurno(lojaId, turnoId, dados) {
  try {
    await prisma.$transaction(async (tx) => {
      await turnoRepo.travarTurnos(lojaId, tx);
      const turnos = await turnoRepo.listarComHorarios(lojaId, tx);
      const turno = turnos.find((t) => t.id === turnoId);
      if (!turno) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
      if (dados.ativo === true && !turno.ativo) {
        const lista = turnos
          .filter((t) => t.id === turnoId || t.ativo)
          .flatMap((t) => t.horarios.map((horario) => ({ turno: t, horario })));
        const conflito = acharSobreposicao(lista);
        if (conflito) throw erroDeSobreposicao(conflito);
      }
      await tx.turno.update({ where: { id: turnoId }, data: dados });
    });
  } catch (err) {
    if (err?.code === 'P2002') throw nomeEmUso();
    throw err;
  }
  avisarCardapioAtualizado(lojaId, 'turnos');
  return (await turnoRepo.listarComHorarios(lojaId)).find((t) => t.id === turnoId);
}

// ───────── Retaguarda: excluir ─────────

/**
 * Produtos da loja que só estão neste turno: com a exclusão ficam sem turno e somem do cardápio
 * (app, site, PDV e garçom) até o dono marcar outro turno. O produto NÃO é apagado.
 */
export function produtosSoDoTurno(lojaId, turnoId, db = prisma) {
  return db.produto.findMany({
    where: { lojaId, turnos: { some: { turnoId }, every: { turnoId } } },
    select: { id: true, nome: true, ativo: true },
    orderBy: { nome: 'asc' },
  });
}

/** O que a exclusão do turno muda (para a confirmação da tela): `{ turno, produtos }`. */
export async function previaExclusao(lojaId, turnoId) {
  const turno = await prisma.turno.findFirst({ where: { id: turnoId, lojaId }, select: { id: true, nome: true } });
  if (!turno) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
  return { turno, produtos: await produtosSoDoTurno(lojaId, turnoId) };
}

/**
 * Exclui o turno da loja: os horários, os vínculos com os produtos e as taxas por turno dos bairros
 * vão junto (CASCADE). Nenhum pedido guarda o turno. Os produtos ficam (os que só estavam nele,
 * sem turno: devolvidos para o aviso).
 * @returns {Promise<{ turno: { id: number, nome: string }, produtosSemTurno: { id: number, nome: string, ativo: boolean }[] }>}
 */
export async function excluirTurno(lojaId, turnoId) {
  const r = await prisma.$transaction(async (tx) => {
    await turnoRepo.travarTurnos(lojaId, tx);
    const turno = await tx.turno.findFirst({ where: { id: turnoId, lojaId }, select: { id: true, nome: true } });
    if (!turno) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
    const produtosSemTurno = await produtosSoDoTurno(lojaId, turnoId, tx);
    await tx.turno.delete({ where: { id: turnoId } });
    return { turno, produtosSemTurno };
  });
  avisarCardapioAtualizado(lojaId, 'turnos');
  return r;
}
