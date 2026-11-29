/**
 * Adicionais do item (bacon extra, ovo…): regras puras usadas por API, app e PDV.
 *
 * A quantidade de cada adicional é POR UNIDADE do item: 3 X-Burger com "2x Bacon"
 * = 6 bacons cobrados. Valor da unidade = preço do produto + Σ preço × quantidade
 * dos adicionais; valor da linha = valor da unidade × quantidade do item.
 *
 * Um adicional pode vir no formato do item do pedido (`adicionalId`,
 * `precoUnitarioCentavos`) ou no da sacola/cardápio (`adicionalId` ou `id`,
 * `precoCentavos`): as funções aceitam os dois.
 */

/** Máximo de cada adicional por unidade do item (CHECK no banco). */
export const QUANTIDADE_ADICIONAL_MAX = 10;
/** Máximo de adicionais diferentes num item. */
export const ADICIONAIS_POR_ITEM_MAX = 20;

const idDe = (a) => a?.adicionalId ?? a?.id;
const precoDe = (a) => a.precoUnitarioCentavos ?? a.precoCentavos ?? 0;

/** Σ preço × quantidade dos adicionais de UMA unidade do item. */
export function valorDosAdicionais(adicionais = []) {
  return adicionais.reduce((s, a) => s + precoDe(a) * a.quantidade, 0);
}

/** Valor de uma unidade do item: preço do produto + adicionais. */
export function valorDaUnidade(precoProdutoCentavos, adicionais = []) {
  return precoProdutoCentavos + valorDosAdicionais(adicionais);
}

/** Valor da linha: (preço do produto + adicionais) × quantidade do item. */
export function valorDaLinha(precoProdutoCentavos, quantidade, adicionais = []) {
  return valorDaUnidade(precoProdutoCentavos, adicionais) * quantidade;
}

/**
 * Lista limpa: tira quantidade 0 (ou inválida), junta repetidos, limita a
 * quantidade a 1–10 e ordena por id (a ordem não muda o item).
 */
export function normalizarAdicionais(adicionais = []) {
  const porId = new Map();
  for (const a of adicionais ?? []) {
    const id = idDe(a);
    const q = Math.trunc(Number(a?.quantidade));
    if (!Number.isInteger(id) || id <= 0 || !Number.isFinite(q) || q <= 0) continue;
    const atual = porId.get(id);
    const quantidade = Math.min(QUANTIDADE_ADICIONAL_MAX, (atual?.quantidade ?? 0) + q);
    porId.set(id, { ...(atual ?? a), quantidade });
  }
  return [...porId.values()].sort((x, y) => idDe(x) - idDe(y));
}

/** Chave dos adicionais ("3:2,7:1"; vazia sem adicionais): diferencia linhas e agrupamentos. */
export function chaveDosAdicionais(adicionais = []) {
  return normalizarAdicionais(adicionais)
    .map((a) => `${idDe(a)}:${a.quantidade}`)
    .join(',');
}

/**
 * Muda a quantidade de um adicional na escolha (botões − e +), dentro de 0–10
 * e do limite de 20 diferentes. 0 tira da lista.
 * @param {{ id: number, nome: string, precoCentavos: number }} adicional do cardápio
 */
export function mudarAdicional(escolhidos = [], adicional, delta) {
  const atual = escolhidos.find((a) => idDe(a) === adicional.id);
  const q = Math.max(0, Math.min(QUANTIDADE_ADICIONAL_MAX, (atual?.quantidade ?? 0) + delta));
  const outros = escolhidos.filter((a) => idDe(a) !== adicional.id);
  if (q === 0) return outros;
  if (!atual && outros.length >= ADICIONAIS_POR_ITEM_MAX) return escolhidos;
  const novo = { adicionalId: adicional.id, nome: adicional.nome, precoCentavos: adicional.precoCentavos, quantidade: q };
  return normalizarAdicionais([...outros, novo]);
}

/** Quantidade escolhida de um adicional (0 = não escolhido). */
export function quantidadeDoAdicional(escolhidos = [], adicionalId) {
  return escolhidos.find((a) => idDe(a) === adicionalId)?.quantidade ?? 0;
}

/** "2x Bacon extra". */
export function textoDoAdicional(a) {
  return `${a.quantidade}x ${a.nome}`;
}

/** "2x Bacon extra, 1x Ovo" (vazio sem adicionais). */
export function resumoDosAdicionais(adicionais = []) {
  return (adicionais ?? []).map(textoDoAdicional).join(', ');
}
