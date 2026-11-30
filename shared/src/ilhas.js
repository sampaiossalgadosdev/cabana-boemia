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
 * - Ordem de produção (OP): a ilha com impressora própria recebe sempre. A ilha SEM impressora
 *   própria só recebe com a opção da loja "Imprimir ordem de produção" ligada (sai na principal,
 *   junto do ticket) ou no salão (a OP é o único papel da cozinha).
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

/**
 * Ilhas que recebem ordem de produção: as que têm item (não cancelado) e impressora própria,
 * ou todas as que têm item quando `todas` (opção da loja ligada ou salão). Em ordem de id.
 * Item sem ilha (anterior às ilhas) conta na `padraoId`.
 * @param {{ ilhaId?: number | null, canceladoEm?: unknown }[]} itens
 * @param {{ comImpressora: Iterable<number>, todas?: boolean, padraoId?: number | null }} opcoes
 */
export function ilhasDasOrdens(itens, { comImpressora, todas = false, padraoId = null }) {
  const com = comImpressora instanceof Set ? comImpressora : new Set(comImpressora ?? []);
  const ids = new Set();
  for (const i of itens ?? []) {
    if (i?.canceladoEm) continue;
    const ilha = i?.ilhaId ?? padraoId;
    if (ilha != null && (todas || com.has(ilha))) ids.add(ilha);
  }
  return [...ids].sort((a, b) => a - b);
}

/**
 * Itens agrupados por ilha (item sem ilha = a padrão), na ordem de id da ilha.
 * @returns {Map<number, object[]>}
 */
export function itensPorIlha(itens, padraoId = null) {
  const mapa = new Map();
  for (const i of itens ?? []) {
    const ilha = i?.ilhaId ?? padraoId;
    if (ilha == null) continue;
    if (!mapa.has(ilha)) mapa.set(ilha, []);
    mapa.get(ilha).push(i);
  }
  return new Map([...mapa].sort((a, b) => a[0] - b[0]));
}

/**
 * Nomes das OUTRAS ilhas com itens (rodapé da OP: "Este pedido também tem itens em: …"),
 * na ordem de id, sem repetir. Ilha sem nome conhecido (desativada e fora da lista) fica de fora.
 * @param {number} ilhaId a ilha da OP
 * @param {{ ilhaId?: number | null }[]} itens itens do pedido (ou do envio do salão)
 * @param {Map<number, string>} nomes
 */
export function outrasIlhas(ilhaId, itens, nomes, padraoId = null) {
  const ids = [...new Set((itens ?? []).map((i) => i?.ilhaId ?? padraoId))]
    .filter((id) => id != null && id !== ilhaId && nomes.has(id))
    .sort((a, b) => a - b);
  return ids.map((id) => nomes.get(id));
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
