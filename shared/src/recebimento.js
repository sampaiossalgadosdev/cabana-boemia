/**
 * Receber por item no salão (puro, testado com node:test; usado pela API, pelo PDV e pelo cupom).
 *
 * - Cada unidade lançada é um ItemPedido. Item NÃO dividido é pago inteiro (`recebimentoId`);
 *   item dividido em N partes é pago pelas partes (`partes[].recebimentoId`).
 * - O vínculo com o recebimento só existe enquanto ele vale: desfazer o recebimento solta os itens.
 * - Item de valor zero não precisa ser recebido (não segura o "Finalizar").
 */

export const PARTES_MIN = 2;
export const PARTES_MAX = 20;

/**
 * Divide o valor de uma unidade em `partes`: cada parte arredondada (meio para cima) e a ÚLTIMA
 * fica com a diferença (R$ 14,00 em 3 = 4,67 + 4,67 + 4,66). Se a última ficaria abaixo de
 * 1 centavo (valor pequeno em muitas partes), só nesse caso: cada parte arredondada para baixo
 * e a última fica com o que sobra (R$ 0,30 em 20 = 19 × 0,01 + 0,11). A soma é sempre o valor.
 * @param {number} valorCentavos inteiro >= partes (cada parte precisa de pelo menos 1 centavo)
 * @param {number} partes inteiro de 2 a 20
 * @returns {number[] | null} valores das partes, ou null se não dá para dividir
 */
export function dividirValor(valorCentavos, partes) {
  if (!Number.isInteger(valorCentavos) || !Number.isInteger(partes)) return null;
  if (partes < PARTES_MIN || partes > PARTES_MAX || valorCentavos < partes) return null;
  let base = Math.round(valorCentavos / partes);
  let ultima = valorCentavos - base * (partes - 1);
  if (ultima < 1) {
    base = Math.floor(valorCentavos / partes);
    ultima = valorCentavos - base * (partes - 1);
  }
  return [...Array(partes - 1).fill(base), ultima];
}

/** Item ativo (não removido) da comanda. */
export const itemAtivo = (i) => !i.canceladoEm;

/** Tem alguma coisa paga (a unidade inteira ou alguma parte): não pode mais mudar. */
export const itemComPagamento = (i) => i.recebimentoId != null || (i.partes ?? []).some((p) => p.recebimentoId != null);

/** Totalmente pago (ou de valor zero, que não precisa ser recebido). */
export function itemQuitado(i) {
  if (i.recebimentoId != null) return true;
  const partes = i.partes ?? [];
  if (partes.length) return partes.every((p) => p.recebimentoId != null);
  return (i.totalCentavos ?? 0) === 0;
}

/** O que ainda falta receber deste item. */
export function emAberto(i) {
  if (i.recebimentoId != null) return 0;
  const partes = i.partes ?? [];
  if (partes.length) return partes.filter((p) => p.recebimentoId == null).reduce((s, p) => s + p.valorCentavos, 0);
  return i.totalCentavos ?? 0;
}

/** Recebimentos que valem (desfeitos ficam de fora). */
export const recebimentosValidos = (recebimentos) => (recebimentos ?? []).filter((r) => !r.desfeitoEm);

/**
 * "Total", "Pago" e "Falta" da comanda. Total = itens ativos; Pago = recebimentos que valem;
 * Falta = o que os itens ativos ainda têm em aberto (nunca negativo).
 * @param {{ itens: object[], recebimentos?: object[] }} comanda
 */
export function resumoDoPagamento(comanda) {
  const ativos = (comanda.itens ?? []).filter(itemAtivo);
  const totalCentavos = ativos.reduce((s, i) => s + (i.totalCentavos ?? 0), 0);
  const pagoCentavos = recebimentosValidos(comanda.recebimentos).reduce((s, r) => s + r.valorCentavos, 0);
  const faltaCentavos = ativos.reduce((s, i) => s + emAberto(i), 0);
  return { totalCentavos, pagoCentavos, faltaCentavos, quitada: ativos.length > 0 && faltaCentavos === 0 };
}

/**
 * Pagamentos que valem, somados por forma, na ordem em que a forma apareceu primeiro
 * (conta e pré-conta: "Pix R$ 20,00", "Dinheiro R$ 34,00").
 * @returns {{ formaPagamento: string, valorCentavos: number, quantidade: number }[]}
 */
export function pagamentosPorForma(recebimentos) {
  const por = new Map();
  for (const r of recebimentosValidos(recebimentos)) {
    const linha = por.get(r.formaPagamento) ?? { formaPagamento: r.formaPagamento, valorCentavos: 0, quantidade: 0 };
    linha.valorCentavos += r.valorCentavos;
    linha.quantidade += 1;
    por.set(r.formaPagamento, linha);
  }
  return [...por.values()];
}
