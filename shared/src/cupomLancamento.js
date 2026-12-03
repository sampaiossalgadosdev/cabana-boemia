/**
 * Cupom de lançamento (Etapa 5 dos entregadores): desconto sobre o valor dos PRODUTOS (nunca a
 * taxa de entrega), só na primeira compra pelo app, dentro do período configurado pelo ADMIN.
 * Puro e testado; usado pela API (valor oficial) e pelo app (prévia da sacola).
 *
 * Arredondamento: percentual do subtotal com meio para cima, aritmética inteira; depois o teto
 * por pedido, o subtotal (nunca deixa os produtos negativos) e, havendo teto total de gasto, o
 * que sobra dele (o último pedido pode ganhar só o resto).
 */

export const CUPOM_PERCENTUAL_MIN = 1;
export const CUPOM_PERCENTUAL_MAX = 50;
export const CUPOM_TETO_MIN_CENTAVOS = 1;
export const CUPOM_TETO_MAX_CENTAVOS = 5000;
export const CUPOM_PADRAO = Object.freeze({ percentual: 7, tetoCentavos: 300 });

const inteiroNaoNegativo = (v) => Number.isInteger(v) && v >= 0;

/** Percentual e teto dentro das faixas? */
export function regraValida(regra) {
  return (
    Number.isInteger(regra?.percentual) &&
    regra.percentual >= CUPOM_PERCENTUAL_MIN &&
    regra.percentual <= CUPOM_PERCENTUAL_MAX &&
    Number.isInteger(regra.tetoCentavos) &&
    regra.tetoCentavos >= CUPOM_TETO_MIN_CENTAVOS &&
    regra.tetoCentavos <= CUPOM_TETO_MAX_CENTAVOS
  );
}

/**
 * Desconto do cupom em centavos.
 * @param {number} subtotalCentavos valor dos produtos (com os adicionais), sem a taxa
 * @param {{ percentual: number, tetoCentavos: number }} regra
 * @param {number | null} [restanteCentavos] o que sobra do teto total (null = sem teto total)
 */
export function descontoDoCupom(subtotalCentavos, regra, restanteCentavos = null) {
  if (!inteiroNaoNegativo(subtotalCentavos)) throw new RangeError('subtotal inválido');
  if (!regraValida(regra)) throw new RangeError('regra do cupom inválida');
  const pelaPorcentagem = Math.floor((subtotalCentavos * regra.percentual + 50) / 100);
  let desconto = Math.min(pelaPorcentagem, regra.tetoCentavos, subtotalCentavos);
  if (restanteCentavos != null) desconto = Math.min(desconto, Math.max(0, restanteCentavos));
  return desconto;
}

/** "R$ 3" (inteiro) ou "R$ 3,50". */
export function reaisCurto(centavos) {
  const reais = Math.floor(centavos / 100);
  const resto = centavos % 100;
  return resto === 0 ? `R$ ${reais}` : `R$ ${reais},${String(resto).padStart(2, '0')}`;
}

/** "Cupom de lançamento: 7% de desconto, até R$ 3". */
export function nomeDoCupom(regra) {
  return `Cupom de lançamento: ${regra.percentual}% de desconto, até ${reaisCurto(regra.tetoCentavos)}`;
}

/** Nome curto para o cupom impresso e o PDV. */
export const NOME_CURTO_CUPOM = 'Cupom de lançamento';

/** Cupom ligado e `agora` dentro do período [início, fim)? */
export function cupomNoPeriodo(config, agora = new Date()) {
  if (!config?.ativo || !config.inicio || !config.fim) return false;
  const t = agora.getTime();
  return t >= new Date(config.inicio).getTime() && t < new Date(config.fim).getTime();
}
