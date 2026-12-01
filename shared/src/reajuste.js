/**
 * Reajuste de preço em lote (retaguarda › "Alterar em lote"), puro e só com inteiros.
 * A retaguarda usa para a conferência e a API para gravar: o mesmo cálculo nos dois lados.
 *
 * - Percentual em centésimos de ponto (7,5% = 750), para não usar ponto flutuante.
 * - Valor fixo em centavos.
 * - O resultado é em centavos (2 casas), arredondado com meio para cima.
 * - Nunca "definir o mesmo preço para todos": só aumentar ou diminuir o preço de cada um.
 */

/** Teto do preço de um produto (o mesmo do cadastro): R$ 100.000,00. */
export const PRECO_MAXIMO_CENTAVOS = 10_000_000;
/** Percentual de 0,01% a 1000% (em centésimos de ponto). */
export const PERCENTUAL_MAXIMO = 100_000;
const BASE_PERCENTUAL = 10_000; // 100,00%

export const MODOS_REAJUSTE = ['PERCENTUAL', 'VALOR'];
export const DIRECOES_REAJUSTE = ['AUMENTAR', 'DIMINUIR'];

/**
 * Preço novo em centavos. Pode dar zero ou negativo (quem chama bloqueia: `conferirReajuste`).
 * @param {number} precoCentavos
 * @param {{ modo: 'PERCENTUAL' | 'VALOR', direcao: 'AUMENTAR' | 'DIMINUIR', valor: number }} reajuste
 */
export function reajustarPreco(precoCentavos, { modo, direcao, valor }) {
  const sinal = direcao === 'DIMINUIR' ? -1 : 1;
  if (modo === 'VALOR') return precoCentavos + sinal * valor;
  // preço × (100% ± p) / 100%, meio para cima (Math.floor(x + 0,5) com inteiros).
  const n = precoCentavos * (BASE_PERCENTUAL + sinal * valor);
  return Math.floor((2 * n + BASE_PERCENTUAL) / (2 * BASE_PERCENTUAL));
}

/** O reajuste é válido? (modo, direção e valor inteiro dentro dos limites) */
export function reajusteValido(reajuste) {
  if (!reajuste || !MODOS_REAJUSTE.includes(reajuste.modo) || !DIRECOES_REAJUSTE.includes(reajuste.direcao)) return false;
  const { valor } = reajuste;
  if (!Number.isInteger(valor) || valor < 1) return false;
  return valor <= (reajuste.modo === 'PERCENTUAL' ? PERCENTUAL_MAXIMO : PRECO_MAXIMO_CENTAVOS);
}

/**
 * Conferência do lote: o preço atual e o novo de cada produto, e os que impedem a operação
 * (preço novo ≤ 0, ou acima do teto). Qualquer bloqueio impede o lote inteiro.
 * @param {{ id: number, nome: string, precoCentavos: number }[]} produtos
 * @param {{ modo: 'PERCENTUAL' | 'VALOR', direcao: 'AUMENTAR' | 'DIMINUIR', valor: number }} reajuste
 */
export function conferirReajuste(produtos, reajuste) {
  const linhas = produtos.map((p) => ({ id: p.id, nome: p.nome, atual: p.precoCentavos, novo: reajustarPreco(p.precoCentavos, reajuste) }));
  return {
    linhas,
    zerados: linhas.filter((l) => l.novo <= 0),
    acimaDoMaximo: linhas.filter((l) => l.novo > PRECO_MAXIMO_CENTAVOS),
  };
}

/** "7,5%" a partir de 750; "10%" a partir de 1000. */
export function textoDoPercentual(centesimos) {
  const inteiro = Math.trunc(centesimos / 100);
  const resto = Math.abs(centesimos % 100);
  if (!resto) return `${inteiro}%`;
  return `${inteiro},${String(resto).padStart(2, '0').replace(/0$/, '')}%`;
}

/**
 * "7,5" ou "7.5" → 750; "10" → 1000; até 2 casas. Inválido → null.
 * @param {string} texto
 */
export function lerPercentual(texto) {
  const t = String(texto ?? '').trim().replace(',', '.');
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(t)) return null;
  const [inteiro, casas = ''] = t.split('.');
  return Number(inteiro) * 100 + Number(casas.padEnd(2, '0'));
}
