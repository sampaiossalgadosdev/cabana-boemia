/**
 * Agrupamento de itens só para EXIBIÇÃO (tela da comanda e cupom CONTA).
 * No banco continua um ItemPedido por toque (remover e estornar item a item);
 * aqui, itens do mesmo produto, mesmo preço, mesma observação e mesmos
 * adicionais (sem peso) viram uma linha "4x Refrigerante Lata". Puro, testado com node:test.
 */
import { normalizarAdicionais } from './adicionais.js';
import { chaveDaPizza } from './pizza.js';

/**
 * Partes da chave de agrupamento. Dois itens só se juntam se TODAS forem
 * iguais. Atributo novo que diferencia itens (ex.: adicionais) entra aqui.
 * @type {Array<(item: object) => unknown>}
 */
export const PARTES_DA_CHAVE = [
  (i) => i.produtoId,
  (i) => i.precoUnitarioCentavos,
  (i) => String(i.observacao ?? '').trim(),
  // Adicionais (id, quantidade e preço do snapshot): itens com adicionais diferentes não se juntam.
  (i) =>
    normalizarAdicionais(i.adicionais)
      .map((a) => `${a.adicionalId}:${a.quantidade}:${a.precoUnitarioCentavos}`)
      .join(','),
  // Pizza (tamanho, sabores na ordem e borda): pizzas diferentes não se juntam.
  (i) => chaveDaPizza(i.pizza),
  // Opção escolhida (ex.: Fanta Laranja e Uva custam igual): opções diferentes não se juntam.
  (i) => i.opcao?.opcaoId ?? null,
  // Outras escolhas marcadas (ex.: Com açúcar / Sem açúcar, mesmo preço): também não se juntam.
  (i) => (i.escolhas ?? []).map((e) => e.opcaoId).sort((a, b) => a - b).join(','),
];

/**
 * Chave da linha; null = o item não agrupa (prato por kg: cada peso é uma linha).
 * `extra` (opcional): mais uma parte só daquela tela (ex.: pago/dividido na comanda), sem mudar
 * a chave padrão (ordem de produção, ticket).
 */
export function chaveDeAgrupamento(item, { extra = null } = {}) {
  if (item.pesoGramas) return null;
  const partes = PARTES_DA_CHAVE.map((parte) => parte(item));
  if (extra) partes.push(extra(item));
  return JSON.stringify(partes);
}

/**
 * @param {{ id: number, produtoId: number, nome: string, quantidade: number, pesoGramas?: number | null,
 *   precoUnitarioCentavos: number, totalCentavos: number, observacao?: string | null }[]} itens
 *   itens no formato público da API, na ordem de lançamento
 * @param {{ extra?: (item: object) => unknown }} [opcoes] `extra`: separa itens por mais um atributo
 *   (ex.: a comanda não junta unidade paga com não paga, nem a dividida com as outras)
 * @returns {Array<object & { ids: number[] }>} linhas na ordem do primeiro lançamento de cada grupo;
 *   `ids` = itens do banco que formam a linha, do mais antigo para o mais novo
 */
export function agruparItens(itens = [], { extra = null } = {}) {
  const linhas = [];
  const grupos = new Map();
  for (const item of itens) {
    const chave = chaveDeAgrupamento(item, { extra });
    const linha = chave ? grupos.get(chave) : null;
    if (linha) {
      linha.quantidade += item.quantidade;
      linha.totalCentavos += item.totalCentavos;
      linha.ids.push(item.id);
      continue;
    }
    const nova = { ...item, ids: [item.id] };
    if (chave) grupos.set(chave, nova);
    linhas.push(nova);
  }
  return linhas;
}
