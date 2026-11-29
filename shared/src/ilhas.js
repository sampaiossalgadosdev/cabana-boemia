/**
 * Ilhas de impressão (puro, sem dependências): de onde sai cada item e cada documento.
 *
 * - A ilha do item é a do produto; sem ela (ou desativada), a da categoria; sem
 *   nenhuma, a ilha padrão da loja.
 * - O cupom completo vai sempre para a impressora PRINCIPAL. Só a ilha com impressora
 *   PRÓPRIA ganha um documento separado, com os itens dela. Ilha sem impressora
 *   própria (a padrão de uma loja com uma impressora só) já está no cupom completo.
 * - Documento de ilha cuja impressora sumiu, ou mandado à principal pelo botão
 *   "Imprimir na principal", sai na principal com o destaque "ILHA: <nome>".
 */

/** Chave do destino da impressora principal (a das ilhas é `ilha-<id>`). */
export const DESTINO_PRINCIPAL = 'principal';
export const chaveDaIlha = (ilhaId) => `ilha-${ilhaId}`;

/**
 * @param {{ ilhaId?: number | null, categoriaIlhaId?: number | null }} produto
 * @param {{ ativas: Iterable<number>, padraoId?: number | null }} ilhas
 * @returns {number | null} null = a loja ainda não tem ilha padrão
 */
export function ilhaDoProduto(produto, { ativas, padraoId = null }) {
  const ok = ativas instanceof Set ? ativas : new Set(ativas ?? []);
  if (produto?.ilhaId != null && ok.has(produto.ilhaId)) return produto.ilhaId;
  if (produto?.categoriaIlhaId != null && ok.has(produto.categoriaIlhaId)) return produto.categoriaIlhaId;
  return padraoId ?? null;
}

/**
 * Ilhas que ganham documento próprio neste pedido: as que têm item (não cancelado) e
 * impressora própria. Em ordem de id.
 * @param {{ ilhaId?: number | null, canceladoEm?: unknown }[]} itens
 * @param {Iterable<number>} ilhasComImpressora
 */
export function ilhasDosDocumentos(itens, ilhasComImpressora) {
  const com = ilhasComImpressora instanceof Set ? ilhasComImpressora : new Set(ilhasComImpressora ?? []);
  const ids = new Set();
  for (const i of itens ?? []) if (!i?.canceladoEm && i?.ilhaId != null && com.has(i.ilhaId)) ids.add(i.ilhaId);
  return [...ids].sort((a, b) => a - b);
}

/** Só os itens da ilha (o documento da ilha não mostra os outros). */
export const itensDaIlha = (itens, ilhaId) => (itens ?? []).filter((i) => i?.ilhaId === ilhaId);

/**
 * Onde imprimir um trabalho: `{ chave, naPrincipal }`. `naPrincipal` = documento de
 * ilha saindo na principal (botão ou impressora da ilha removida): leva o destaque.
 * @param {{ ilha?: { id: number } | null, naPrincipal?: boolean }} trabalho
 * @param {Iterable<number>} ilhasComImpressora ilhas com impressora própria AGORA
 */
export function destinoDoTrabalho(trabalho, ilhasComImpressora) {
  const ilhaId = trabalho?.ilha?.id;
  if (ilhaId == null) return { chave: DESTINO_PRINCIPAL, naPrincipal: false };
  const com = ilhasComImpressora instanceof Set ? ilhasComImpressora : new Set(ilhasComImpressora ?? []);
  if (trabalho.naPrincipal || !com.has(ilhaId)) return { chave: DESTINO_PRINCIPAL, naPrincipal: true };
  return { chave: chaveDaIlha(ilhaId), naPrincipal: false };
}
