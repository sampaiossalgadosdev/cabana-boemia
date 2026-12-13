/**
 * Opções do produto nos cardápios (app, site, PDV, garçom): só as ATIVAS, na ordem do dono.
 * `opcoesDoCardapio` = `{ titulo, itens: [{ id, nome, precoCentavos }] }` ou null (sem opções).
 */
export const SELECT_OPCOES_CARDAPIO = {
  tituloOpcoes: true,
  opcoes: { where: { ativo: true }, select: { id: true, nome: true, precoCentavos: true }, orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
};

export function opcoesDoCardapio(produto) {
  if (!produto.tituloOpcoes) return null;
  return { titulo: produto.tituloOpcoes, itens: (produto.opcoes ?? []).map((o) => ({ id: o.id, nome: o.nome, precoCentavos: o.precoCentavos })) };
}

/** Produto com opções mas nenhuma ativa: não tem como ser pedido (fica fora do cardápio). */
export function semOpcaoAtiva(produto) {
  return Boolean(produto.tituloOpcoes) && !(produto.opcoes ?? []).length;
}
