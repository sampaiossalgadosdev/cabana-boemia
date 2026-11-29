/**
 * Adicionais oferecidos num produto (seção "Adicionais" do formulário). Puro,
 * testado. A lista guarda só os ids, na ordem da tela Adicionais.
 */

/** Ids de todos os adicionais cadastrados agora (inclusive os desativados, que voltam ao reativar). */
export function todosOsAdicionais(adicionais) {
  return adicionais.map((a) => a.id);
}

/** Acrescenta um (sem repetir), mantendo a ordem do cadastro. */
export function incluirAdicional(ids, id, adicionais) {
  if (ids.includes(id)) return ids;
  const ordem = new Map(adicionais.map((a, i) => [a.id, i]));
  return [...ids, id].sort((x, y) => (ordem.get(x) ?? Infinity) - (ordem.get(y) ?? Infinity));
}

export function tirarAdicional(ids, id) {
  return ids.filter((x) => x !== id);
}

/** Os que ainda dá para acrescentar (opções do "Adicionar"). */
export function adicionaisFora(adicionais, ids) {
  const escolhidos = new Set(ids);
  return adicionais.filter((a) => !escolhidos.has(a.id));
}

/** Escolhidos, com os dados do cadastro, na ordem do cadastro (id que sumiu do cadastro sai). */
export function adicionaisEscolhidos(adicionais, ids) {
  const escolhidos = new Set(ids);
  return adicionais.filter((a) => escolhidos.has(a.id));
}
