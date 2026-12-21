/**
 * Cidades e bairros (lote das cidades, 2026-12-20). Regras puras, iguais na API, no app, no PDV e
 * nos testes.
 *
 * - O ADMIN cadastra as cidades e os bairros de cada uma. A SEDE (Abatiá) é a cidade da plataforma.
 * - Nome para mostrar (e o retrato no pedido, no cupom e no chamado do entregador): na sede, só o
 *   bairro ("Centro"); fora dela, o bairro e a cidade ("Centro · Ribeirão do Pinhal"). Assim o
 *   Centro de Abatiá nunca se confunde com o de outra cidade (o agrupamento dos chamados é pelo nome).
 * - Toda loja entrega em todos os bairros ativos da cidade dela e das cidades que ligou; a taxa é a
 *   da loja ou, sem ela, a do Taaki (exceção do bairro ou padrão da cidade).
 */

/** Entre o bairro e a cidade, no nome de um bairro fora da sede. */
export const SEPARADOR_CIDADE = ' · ';

/**
 * Nome do bairro para mostrar: na sede (ou sem a cidade), só o nome; fora dela, com a cidade.
 * @param {string} nome
 * @param {{ nome?: string, sede?: boolean } | null | undefined} cidade
 */
export function rotuloDoBairro(nome, cidade) {
  const limpo = String(nome ?? '').trim();
  if (!cidade || cidade.sede !== false || !cidade.nome) return limpo;
  return `${limpo}${SEPARADOR_CIDADE}${cidade.nome}`;
}

/**
 * Menor e maior taxa de uma lista (centavos inteiros; os outros valores são ignorados). null = nenhuma.
 * @param {(number | null | undefined)[]} taxas
 */
export function faixaDeTaxas(taxas) {
  const validas = (taxas ?? []).filter((t) => Number.isInteger(t) && t >= 0);
  if (!validas.length) return null;
  return { minimoCentavos: Math.min(...validas), maximoCentavos: Math.max(...validas) };
}
