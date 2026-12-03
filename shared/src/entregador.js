/**
 * Entregadores do Taaki: regras puras (testadas). A API decide e grava; a retaguarda e o app
 * mostram. Datas como "AAAA-MM-DD" (dia de Brasília).
 */

/**
 * Hora em que vira o "dia dos entregadores" (America/Sao_Paulo): 03:00. Vale para as recusas
 * seguidas (Etapa 1) e para o fechamento diário dos entregadores (Etapa 4). Constante única:
 * não repetir este número em outro lugar.
 */
export const HORA_VIRADA_ENTREGADORES = 3;

export const CATEGORIAS_CNH = Object.freeze(['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE']);
export const IDADE_MINIMA = 21;
export const ANOS_CNH_A = 2;

const DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Anos completos de `de` até `ate` ("AAAA-MM-DD"). */
export function anosCompletos(de, ate) {
  const a = DATA.exec(de);
  const b = DATA.exec(ate);
  if (!a || !b) return null;
  let anos = Number(b[1]) - Number(a[1]);
  if (b[2] + b[3] < a[2] + a[3]) anos -= 1;
  return anos;
}

/**
 * Requisitos da Lei 12.009/2009 (motofrete) que faltam. Só avisa: o cadastro não é bloqueado.
 * @param {{ dataNascimento: string, cnhCategoria: string, cnhPrimeiraHabilitacao: string, cursoMotofrete: boolean, colete: boolean }} e
 * @param {string} hoje "AAAA-MM-DD"
 * @returns {string[]}
 */
export function avisosDaLei(e, hoje) {
  const avisos = [];
  const idade = anosCompletos(e.dataNascimento, hoje);
  if (idade == null || idade < IDADE_MINIMA) avisos.push(`Menos de ${IDADE_MINIMA} anos`);
  if (!String(e.cnhCategoria ?? '').includes('A')) avisos.push('CNH sem a categoria A');
  else {
    const anos = anosCompletos(e.cnhPrimeiraHabilitacao, hoje);
    if (anos == null || anos < ANOS_CNH_A) avisos.push(`CNH há menos de ${ANOS_CNH_A} anos`);
  }
  if (!e.cursoMotofrete) avisos.push('Sem o curso de motofrete');
  if (!e.colete) avisos.push('Sem o colete');
  return avisos;
}

/**
 * Recusa de um chamado: soma às recusas seguidas do dia (dia novo começa do zero) e diz se
 * chegou ao limite (o entregador fica offline com o motivo RECUSAS e a contagem zera).
 * @param {{ recusasSeguidas: number, recusasDia: string | null }} atual
 * @param {string} dia dia dos entregadores de agora
 * @param {number} maximo recusas seguidas até ficar offline
 */
export function aposRecusa(atual, dia, maximo) {
  const antes = atual.recusasDia === dia ? atual.recusasSeguidas : 0;
  const recusasSeguidas = antes + 1;
  const ficaOffline = recusasSeguidas >= maximo;
  return { recusasSeguidas: ficaOffline ? 0 : recusasSeguidas, recusasDia: dia, ficaOffline };
}

/** Recusas seguidas valendo agora (as de outro dia não contam). */
export function recusasDoDia(atual, dia) {
  return atual.recusasDia === dia ? atual.recusasSeguidas : 0;
}

/**
 * Passou o tempo com chamado disponível sem aceitar nenhum? (o entregador fica offline com o
 * motivo SEM_ACEITE). Sem chamado disponível = nunca.
 */
export function semAceiteVenceu(chamadoDisponivelDesde, agora, minutos) {
  if (!chamadoDisponivelDesde) return false;
  return new Date(agora).getTime() - new Date(chamadoDisponivelDesde).getTime() >= minutos * 60_000;
}

/** Texto do motivo do offline automático, para o app. MANUAL e null = sem texto. */
export function textoDoMotivoOffline(motivo, config = {}) {
  if (motivo === 'SEM_ACEITE') {
    return `Você ficou offline porque passou ${config.offlineSemAceiteMin ?? 15} minutos sem aceitar nenhum pedido.`;
  }
  if (motivo === 'RECUSAS') {
    return `Você ficou offline porque recusou ${config.recusasSeguidasMax ?? 5} pedidos seguidos.`;
  }
  return null;
}
