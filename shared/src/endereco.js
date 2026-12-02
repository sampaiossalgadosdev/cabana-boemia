/**
 * Endereço de entrega do cliente (app e site): complemento e ponto de referência obrigatórios,
 * com pelo menos 2 caracteres (o entregador acha a casa por eles). O PDV continua opcional.
 */
export const MINIMO_COMPLEMENTO = 2;
export const PLACEHOLDER_COMPLEMENTO = 'Ex.: casa verde, portão preto';
export const PLACEHOLDER_REFERENCIA = 'Ex.: perto da igreja';

const preenchido = (v) => String(v ?? '').trim().length >= MINIMO_COMPLEMENTO;

/** O endereço tem complemento e referência? (salvo antes da regra = pede para completar) */
export function enderecoCompleto(e) {
  return Boolean(e) && preenchido(e.complemento) && preenchido(e.referencia);
}

/** Erros por campo do complemento e da referência (vazio = tudo certo). */
export function errosDoComplemento(e) {
  const erros = {};
  if (!preenchido(e?.complemento)) erros.complemento = 'Informe o complemento (pelo menos 2 letras)';
  if (!preenchido(e?.referencia)) erros.referencia = 'Informe um ponto de referência (pelo menos 2 letras)';
  return erros;
}
