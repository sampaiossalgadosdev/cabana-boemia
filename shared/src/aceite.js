/**
 * Aceite manual dos pedidos do cliente (app e site), por loja: o pedido entra AGUARDANDO_ACEITE e
 * a loja aceita ou recusa no PDV em até 15 minutos; depois disso é cancelado sozinho. Regras e
 * textos puros, os mesmos na API, no PDV e no app.
 */

/** Prazo para a loja aceitar ou recusar (contado da chegada ao PDV; no Pix e no cartão, da aprovação). */
export const PRAZO_ACEITE_MS = 15 * 60 * 1000;

/**
 * Motivos que a loja escolhe ao recusar: `rotulo` no PDV, `cliente` no fim de "Recusado pela loja: ...".
 * O "Outro" não tem texto livre (decisão do dono).
 */
export const MOTIVOS_RECUSA = [
  { valor: 'PRODUTO_EM_FALTA', rotulo: 'Produto em falta', cliente: 'produto em falta' },
  { valor: 'LOJA_FECHANDO', rotulo: 'Loja fechando', cliente: 'a loja está fechando' },
  { valor: 'OUTRO', rotulo: 'Outro', cliente: 'a loja não pôde aceitar o pedido' },
];

/** Os motivos que a loja pode mandar (SEM_RESPOSTA é só do sistema, no prazo). */
export const MOTIVOS_DA_LOJA = MOTIVOS_RECUSA.map((m) => m.valor);

export const TEXTO_SEM_RESPOSTA = 'Cancelado: a loja não respondeu a tempo';

/**
 * Texto para o cliente do pedido recusado ou cancelado pelo prazo; null nos outros.
 * @param {string | null | undefined} motivo `motivoRecusa` do pedido
 */
export function textoDaRecusa(motivo) {
  if (motivo === 'SEM_RESPOSTA') return TEXTO_SEM_RESPOSTA;
  const m = MOTIVOS_RECUSA.find((x) => x.valor === motivo);
  return m ? `Recusado pela loja: ${m.cliente}` : null;
}

/** Rótulo do motivo no PDV ("Produto em falta", "Sem resposta no prazo"). */
export function rotuloDoMotivo(motivo) {
  if (motivo === 'SEM_RESPOSTA') return 'Sem resposta no prazo';
  return MOTIVOS_RECUSA.find((x) => x.valor === motivo)?.rotulo ?? null;
}

const FORMATO_HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });

/** "20:15" (horário de Brasília) do prazo; null sem prazo válido. */
export function horaDoPrazo(aceiteAte) {
  const t = aceiteAte ? new Date(aceiteAte) : null;
  return t && !Number.isNaN(t.getTime()) ? FORMATO_HORA.format(t) : null;
}

/** "Esperando a loja aceitar (até 20:15)" (sem prazo: sem o horário). */
export function textoAguardandoAceite(aceiteAte) {
  const hora = horaDoPrazo(aceiteAte);
  return hora ? `Esperando a loja aceitar (até ${hora})` : 'Esperando a loja aceitar';
}

/** Minutos inteiros que faltam para o prazo (arredonda para cima; 0 quando já passou). */
export function minutosParaOPrazo(aceiteAte, agora = new Date()) {
  const fim = aceiteAte ? new Date(aceiteAte).getTime() : NaN;
  if (Number.isNaN(fim)) return 0;
  return Math.max(0, Math.ceil((fim - new Date(agora).getTime()) / 60_000));
}
