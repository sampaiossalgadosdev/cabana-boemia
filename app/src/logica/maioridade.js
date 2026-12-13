/**
 * Bebida alcoólica (+18), lógica pura (testada): o cliente confirma UMA vez por aparelho que tem 18
 * anos ou mais (decisão do dono, 2026-12-13); o pedido com bebida alcoólica vai com
 * `maioridadeConfirmada: true` e a API grava a declaração (sem ela = 422 MAIORIDADE_NAO_CONFIRMADA).
 */
import { lerTexto, gravarTexto } from './armazenamento.js';

export const CHAVE_MAIORIDADE = 'delivery-abatia:maioridade:v1';
export const PERGUNTA_MAIORIDADE = 'Você tem 18 anos ou mais?';
export const TEXTO_MAIORIDADE =
  'A venda de bebida alcoólica é proibida para menores de 18 anos. O entregador pode pedir um documento com foto na entrega.';
export const RECUSA_MAIORIDADE = 'Bebida alcoólica só para maiores de 18 anos.';

/** O aparelho já confirmou? */
export async function maioridadeConfirmada(storage) {
  const texto = await lerTexto(CHAVE_MAIORIDADE, storage);
  if (!texto) return false;
  try {
    return JSON.parse(texto)?.confirmada === true;
  } catch {
    return false;
  }
}

/** Grava a confirmação deste aparelho (com a data, só para referência local). */
export function gravarMaioridade(storage, agora = new Date()) {
  return gravarTexto(CHAVE_MAIORIDADE, JSON.stringify({ confirmada: true, em: agora.toISOString() }), storage);
}

/** A sacola tem algum produto de categoria alcoólica (pelo cardápio da loja)? */
export function temBebidaAlcoolica(itens = [], produtosPorId = new Map()) {
  return itens.some((i) => produtosPorId.get(i.produtoId)?.alcoolico === true);
}
