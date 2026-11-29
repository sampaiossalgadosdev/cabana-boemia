/**
 * Ilhas de impressão na retaguarda (puro, testado). A ilha de um produto é a dele; sem ela
 * (ou desativada), a da categoria; sem nenhuma, a padrão da loja (mesma regra da API).
 */

/** "Rede 192.168.0.50:9100", "USB · EPSON TM-T20" ou "Sai na impressora principal". */
export function resumoDaImpressora(impressora) {
  if (!impressora) return 'Sai na impressora principal';
  if (impressora.tipo === 'REDE') return `Rede · ${impressora.ip}:${impressora.porta}`;
  return `USB · ${impressora.nomeWindows}`;
}

/**
 * Ilha onde o produto imprime e por quê: `{ ilha, origem: 'produto' | 'categoria' | 'padrao' }`.
 * @param {{ ilhaId?: number | null, categoria: { id: number, ilhaId?: number | null } }} produto
 */
export function ilhaDoProduto(produto, categorias, ilhas) {
  const ativas = new Map(ilhas.filter((i) => i.ativa).map((i) => [i.id, i]));
  if (produto.ilhaId != null && ativas.has(produto.ilhaId)) return { ilha: ativas.get(produto.ilhaId), origem: 'produto' };
  const categoria = categorias.find((c) => c.id === produto.categoria?.id) ?? produto.categoria;
  if (categoria?.ilhaId != null && ativas.has(categoria.ilhaId)) return { ilha: ativas.get(categoria.ilhaId), origem: 'categoria' };
  return { ilha: ilhas.find((i) => i.padrao) ?? null, origem: 'padrao' };
}

/** Texto da coluna "Ilha": "Pastel", "Pastel (da categoria)" ou "Cozinha (padrão)". */
export function textoDaIlha({ ilha, origem }) {
  if (!ilha) return '—';
  if (origem === 'categoria') return `${ilha.nome} (da categoria)`;
  if (origem === 'padrao') return `${ilha.nome} (padrão)`;
  return ilha.nome;
}

/** Marcar/desmarcar um id na lista (lote). */
export const alternar = (ids, id) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
