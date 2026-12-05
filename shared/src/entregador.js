/**
 * Entregadores do Taaki: regras puras (testadas). A API decide e grava; a retaguarda e o app
 * mostram. Datas como "AAAA-MM-DD" (dia de Brasília).
 */

/**
 * Hora em que vira o "dia dos entregadores" (America/Sao_Paulo): 03:00. Vale para as recusas
 * do dia e para o fechamento diário dos entregadores (Etapa 4). Constante única:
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
 * Recusas por dia (auditoria de 05/12/2026): no máximo `maximo` recusas no dia dos entregadores
 * (vira às 03:00). Recusar não deixa mais offline e aceitar não zera a contagem.
 * @param {{ recusasNoDia: number, recusasDia: string | null }} atual
 * @param {string} dia dia dos entregadores de agora
 */
export function recusasDoDia(atual, dia) {
  return atual.recusasDia === dia ? (atual.recusasNoDia ?? 0) : 0;
}

/** Quantas recusas ainda restam hoje (nunca negativo). */
export function recusasRestantes(atual, dia, maximo) {
  return Math.max(0, maximo - recusasDoDia(atual, dia));
}

/**
 * Mais uma recusa: soma às do dia (dia novo começa do zero). `permitida` = ainda havia recusa
 * sobrando (senão a API responde 409 LIMITE_RECUSAS e nada muda).
 */
export function aposRecusa(atual, dia, maximo) {
  const antes = recusasDoDia(atual, dia);
  if (antes >= maximo) return { permitida: false, recusasNoDia: antes, recusasDia: dia, restantes: 0 };
  const recusasNoDia = antes + 1;
  return { permitida: true, recusasNoDia, recusasDia: dia, restantes: Math.max(0, maximo - recusasNoDia) };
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
  // Regra antiga (até 05/12/2026): recusas seguidas deixavam offline. Fica para o histórico.
  if (motivo === 'RECUSAS') return 'Você ficou offline porque recusou muitos pedidos seguidos.';
  return null;
}
