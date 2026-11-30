/**
 * Tela "Receber" da comanda do salão (lógica pura, testada com node:test). Os valores aqui são
 * prévia: o valor oficial de cada recebimento sai da API (que confere o que a tela mostrou).
 *
 * Linhas: agrupadas como na comanda ("4× Coca"), mas a unidade paga não se junta com a não paga
 * (cada recebimento é uma linha, com a forma), e a unidade dividida fica sozinha, com as partes.
 * Seleção: ids dos itens (unidades não pagas) e das partes; numa linha agrupada escolhe-se
 * quantas unidades (as mais antigas primeiro).
 */
import { agruparItens } from '@restaurante/shared/itens';
import { recebimentosValidos, resumoDoPagamento } from '@restaurante/shared/recebimento';
import { lerReais } from './lancamento.js';

export { resumoDoPagamento };

/** Parte da chave só desta tela: dividida (sozinha), paga (por recebimento), grátis ou em aberto. */
const situacao = (i) =>
  i.partes?.length ? `d${i.id}` : i.recebimentoId != null ? `p${i.recebimentoId}` : (i.totalCentavos ?? 0) === 0 ? 'g' : 'a';

/**
 * @param {{ itens: object[], recebimentos?: object[] }} comanda formato público da API
 * @returns {Array<object & { chave: string, tipo: 'aberto' | 'pago' | 'dividido' | 'gratis', ids: number[], forma?: string | null }>}
 */
export function linhasParaReceber(comanda) {
  const formas = new Map(recebimentosValidos(comanda?.recebimentos).map((r) => [r.id, r.formaPagamento]));
  const ativos = (comanda?.itens ?? []).filter((i) => !i.canceladoEm);
  return agruparItens(ativos, { extra: situacao }).map((l) => {
    const chave = `${situacao(l)}:${l.ids[0]}`;
    if (l.partes?.length) {
      const partes = l.partes.map((pt) => ({ ...pt, pago: pt.recebimentoId != null, forma: formas.get(pt.recebimentoId) ?? null }));
      return { ...l, chave, tipo: 'dividido', partes };
    }
    if (l.recebimentoId != null) return { ...l, chave, tipo: 'pago', forma: formas.get(l.recebimentoId) ?? null };
    if ((l.totalCentavos ?? 0) === 0) return { ...l, chave, tipo: 'gratis' };
    return { ...l, chave, tipo: 'aberto' };
  });
}

/** Dividida e sem nenhuma parte paga (dá para desfazer a divisão). */
export const divisaoDesfazivel = (linha) => linha.tipo === 'dividido' && linha.partes.every((pt) => !pt.pago);

export const selecaoVazia = () => ({ itens: new Set(), partes: new Set() });

/** "Selecionar todos os não pagos": as unidades em aberto e as partes não pagas. */
export function todosNaoPagos(linhas) {
  const sel = selecaoVazia();
  for (const l of linhas) {
    if (l.tipo === 'aberto') l.ids.forEach((id) => sel.itens.add(id));
    if (l.tipo === 'dividido') l.partes.filter((pt) => !pt.pago).forEach((pt) => sel.partes.add(pt.id));
  }
  return sel;
}

/** Ao abrir: nada pago ainda = tudo marcado; já houve pagamento = nada marcado (decisão do dono). */
export const selecaoInicial = (comanda, linhas) =>
  recebimentosValidos(comanda?.recebimentos).length ? selecaoVazia() : todosNaoPagos(linhas);

/** Quantas unidades desta linha estão marcadas. */
export const marcadasNaLinha = (linha, sel) => linha.ids.filter((id) => sel.itens.has(id)).length;

/** Marca `n` unidades da linha (as mais antigas); 0 desmarca. */
export function definirNaLinha(sel, linha, n) {
  const itens = new Set([...sel.itens].filter((id) => !linha.ids.includes(id)));
  for (const id of linha.ids.slice(0, Math.max(0, Math.min(n, linha.ids.length)))) itens.add(id);
  return { itens, partes: new Set(sel.partes) };
}

/** A caixa da linha: alguma marcada = desmarca todas; nenhuma = marca todas. */
export const alternarLinha = (sel, linha) => definirNaLinha(sel, linha, marcadasNaLinha(linha, sel) ? 0 : linha.ids.length);

export function alternarParte(sel, parteId) {
  const partes = new Set(sel.partes);
  if (partes.has(parteId)) partes.delete(parteId);
  else partes.add(parteId);
  return { itens: new Set(sel.itens), partes };
}

/**
 * A comanda mudou (outro PDV, item novo, recebimento): só fica marcado o que ainda está em aberto.
 */
export function ajustarSelecao(sel, linhas) {
  const abertos = new Set(linhas.filter((l) => l.tipo === 'aberto').flatMap((l) => l.ids));
  const partes = new Set(linhas.filter((l) => l.tipo === 'dividido').flatMap((l) => l.partes.filter((pt) => !pt.pago).map((pt) => pt.id)));
  return { itens: new Set([...sel.itens].filter((id) => abertos.has(id))), partes: new Set([...sel.partes].filter((id) => partes.has(id))) };
}

/** Valor marcado (prévia): itens pelo total de cada um, partes pelo valor delas. */
export function valorDaSelecao(comanda, sel) {
  let valor = 0;
  for (const i of comanda?.itens ?? []) if (sel.itens.has(i.id)) valor += i.totalCentavos;
  for (const i of comanda?.itens ?? []) for (const pt of i.partes ?? []) if (sel.partes.has(pt.id)) valor += pt.valorCentavos;
  return valor;
}

/** Corpo do "Receber" (sem forma): ids em ordem. */
export const paraReceber = (sel) => ({
  itemIds: [...sel.itens].sort((a, b) => a - b),
  parteIds: [...sel.partes].sort((a, b) => a - b),
});

export const selecaoVaziaDe = (sel) => sel.itens.size === 0 && sel.partes.size === 0;

/**
 * Dinheiro: "Valor recebido" (opcional) para o troco. Vazio ou igual ao valor = sem troco; menor
 * = erro. Outras formas: nada.
 * @returns {{ trocoParaCentavos: number | null, trocoCentavos: number | null, erro: string | null }}
 */
export function avaliarRecebido(forma, texto, valorCentavos) {
  const nada = { trocoParaCentavos: null, trocoCentavos: null, erro: null };
  if (forma !== 'DINHEIRO') return nada;
  const recebido = lerReais(texto);
  if (recebido == null) return nada;
  if (Number.isNaN(recebido)) return { ...nada, erro: 'Valor inválido' };
  if (recebido < valorCentavos) return { ...nada, erro: 'O valor recebido é menor que o valor a pagar' };
  if (recebido === valorCentavos) return { ...nada, trocoCentavos: 0 };
  return { trocoParaCentavos: recebido, trocoCentavos: recebido - valorCentavos, erro: null };
}

/** "2 de 4" (stepper da linha agrupada). */
export const textoDasUnidades = (marcadas, total) => `${marcadas} de ${total}`;
