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

/**
 * Outras escolhas nos cardápios: só os grupos ativos e as opções ativas.
 * `escolhasDoCardapioAtivo` = `[{ id, titulo, minimo, maximo, itens: [{ id, nome, precoCentavos }] }]`.
 */
export const SELECT_ESCOLHAS_CARDAPIO = {
  gruposEscolha: {
    where: { ativo: true },
    select: {
      id: true,
      titulo: true,
      minimo: true,
      maximo: true,
      opcoes: { where: { ativo: true }, select: { id: true, nome: true, precoCentavos: true }, orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
    },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
  },
};

export function escolhasDoCardapioAtivo(produto) {
  return (produto.gruposEscolha ?? [])
    .filter((g) => g.opcoes?.length)
    .map((g) => ({ id: g.id, titulo: g.titulo, minimo: g.minimo, maximo: g.maximo, itens: g.opcoes.map((o) => ({ id: o.id, nome: o.nome, precoCentavos: o.precoCentavos })) }));
}

/** Um grupo obrigatório ficou sem opções ativas suficientes: não tem como ser pedido. */
export function escolhaImpossivel(produto) {
  return (produto.gruposEscolha ?? []).some((g) => (g.opcoes?.length ?? 0) < g.minimo);
}

/** Produto com opções mas nenhuma ativa: não tem como ser pedido (fica fora do cardápio). */
export function semOpcaoAtiva(produto) {
  return Boolean(produto.tituloOpcoes) && !(produto.opcoes ?? []).length;
}
