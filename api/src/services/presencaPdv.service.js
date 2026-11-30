/**
 * O PDV da loja está imprimindo? (aviso do app do garçom)
 *
 * - Presença: cada reserva do agente de impressão (`POST /equipe/impressoes/reservar`, a cada 30 s e
 *   a cada pedido novo; só com o PDV logado e imprimindo) grava `Loja.agenteVistoEm`, no máximo uma
 *   vez a cada 10 s. Sem reserva há mais de 75 s (duas voltas e meia) = PDV desconectado.
 * - "Loja usa impressão" = tem pelo menos uma impressora salva no servidor (a principal ou a de uma
 *   ilha, `ImpressoraLoja`). É a única configuração de impressão que a API conhece (o modo "não
 *   imprime" fica só no computador do PDV). Loja sem impressora salva não recebe aviso nenhum
 *   (nem "PDV desconectado" nem "Não imprimiu"): viraria aviso falso permanente.
 * - "Não imprimiu": ordem de produção pendente há mais de 2 minutos.
 */
import { prisma } from '../lib/prisma.js';
import { emitirParaEquipe } from '../lib/eventos.js';

export const PDV_SEM_CONTATO_MS = 75_000;
export const NAO_IMPRIMIU_MS = 2 * 60_000;
const GRAVAR_A_CADA_MS = 10_000;

/** PDV conectado: um agente reservou há no máximo 75 s. */
export const pdvConectado = (vistoEm, agora) => Boolean(vistoEm) && agora.getTime() - new Date(vistoEm).getTime() <= PDV_SEM_CONTATO_MS;

/** OP pendente há mais de 2 minutos. */
export const naoImprimiu = (desde, agora) => Boolean(desde) && agora.getTime() - new Date(desde).getTime() > NAO_IMPRIMIU_MS;

/**
 * Reserva do agente: grava a presença (no máximo a cada 10 s). Se o PDV estava desconectado, avisa o
 * app do garçom na hora (`salao:pdv`). Nunca lança (a impressão não para por causa do aviso).
 */
export async function registrarAgente(lojaId, agora = new Date()) {
  try {
    const loja = await prisma.loja.findUnique({ where: { id: lojaId }, select: { agenteVistoEm: true } });
    if (loja?.agenteVistoEm && agora.getTime() - loja.agenteVistoEm.getTime() < GRAVAR_A_CADA_MS) return;
    await prisma.loja.update({ where: { id: lojaId }, data: { agenteVistoEm: agora } });
    if (!pdvConectado(loja?.agenteVistoEm, agora)) emitirParaEquipe(lojaId, 'salao:pdv', { conectado: true, vistoEm: agora });
  } catch (err) {
    console.warn(`[pdv] presença do agente não gravada: ${err.message}`);
  }
}

/** Loja usa impressão: alguma impressora salva no servidor (principal ou de ilha). */
export async function usaImpressao(lojaId, db = prisma) {
  return (await db.impressoraLoja.count({ where: { lojaId } })) > 0;
}

/** `{ usaImpressao, conectado, vistoEm }` para o app do garçom. */
export async function situacaoDoPdv(lojaId, agora = new Date()) {
  const [loja, usa] = await Promise.all([
    prisma.loja.findUnique({ where: { id: lojaId }, select: { agenteVistoEm: true } }),
    usaImpressao(lojaId),
  ]);
  const vistoEm = loja?.agenteVistoEm ?? null;
  return { usaImpressao: usa, conectado: pdvConectado(vistoEm, agora), vistoEm };
}
