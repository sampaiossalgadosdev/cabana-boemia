/**
 * Sacola do garçom (lógica pura, testada): os itens escolhidos para uma comanda e ainda não
 * enviados. Fica no IndexedDB por comanda (não se perde se a tela apagar). O preço aqui é só
 * prévia: o oficial sai do servidor no lançamento.
 */
import { chaveDosAdicionais, valorDaLinha } from '@restaurante/shared/adicionais';
import { agruparItens } from '@restaurante/shared/itens';

export const QUANTIDADE_MAX = 20;

/** Mesma linha = mesmo produto, mesma observação e mesmos adicionais. */
export const chaveDaLinha = (i) => `${i.produtoId}|${String(i.observacao ?? '').trim()}|${chaveDosAdicionais(i.adicionais)}`;

/**
 * Põe na sacola (linha igual soma, até 20).
 * @param {{ produtoId: number, nome: string, precoCentavos: number, quantidade: number,
 *   observacao?: string, adicionais?: { adicionalId: number, nome: string, precoCentavos: number, quantidade: number }[] }} item
 */
export function adicionar(sacola, item) {
  const novo = { ...item, observacao: String(item.observacao ?? '').trim() || null, adicionais: item.adicionais ?? [] };
  const chave = chaveDaLinha(novo);
  const igual = sacola.find((l) => chaveDaLinha(l) === chave);
  if (!igual) return [...sacola, { ...novo, quantidade: Math.min(QUANTIDADE_MAX, novo.quantidade) }];
  return sacola.map((l) => (l === igual ? { ...l, quantidade: Math.min(QUANTIDADE_MAX, l.quantidade + novo.quantidade) } : l));
}

/** − e + na linha; 0 tira a linha. */
export function mudarQuantidade(sacola, chave, delta) {
  return sacola
    .map((l) => (chaveDaLinha(l) === chave ? { ...l, quantidade: Math.min(QUANTIDADE_MAX, l.quantidade + delta) } : l))
    .filter((l) => l.quantidade > 0);
}

export const remover = (sacola, chave) => sacola.filter((l) => chaveDaLinha(l) !== chave);

export const valorDaLinhaDaSacola = (l) => valorDaLinha(l.precoCentavos, l.quantidade, l.adicionais);
export const totalDaSacola = (sacola) => sacola.reduce((s, l) => s + valorDaLinhaDaSacola(l), 0);
export const unidades = (sacola) => sacola.reduce((s, l) => s + l.quantidade, 0);

// ───────── Exibição ─────────

/** "R$ 12,50". */
export function formatarDinheiro(centavos) {
  const v = (Number(centavos) || 0) / 100;
  return `R$ ${v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** Texto sem acento, minúsculo e com espaços simples (busca). */
export const paraBusca = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Comandas pelo nome do cliente, pela mesa ou pelo número. */
export function filtrarComandas(comandas, busca) {
  const b = paraBusca(busca);
  if (!b) return comandas;
  return comandas.filter((c) => paraBusca(c.nomeCliente).includes(b) || paraBusca(c.mesaRotulo).includes(b) || String(c.numeroDia ?? '') === b);
}

/** Produtos do cardápio pelo nome (em qualquer parte) ou pelo código. */
export function filtrarProdutos(categorias, busca) {
  const b = paraBusca(busca);
  const todos = categorias.flatMap((c) => c.produtos);
  if (!b) return todos;
  return todos.filter((p) => paraBusca(p.nome).includes(b) || String(p.id) === b);
}

/** "12 min", "1 h 05". */
export function tempoAberta(criadoEm, agora = Date.now()) {
  const min = Math.max(0, Math.floor((agora - new Date(criadoEm).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/** Situação na cozinha de cada item da comanda (da API). */
export const TEXTO_COZINHA = {
  IMPRESSO: 'Impresso na cozinha',
  AGUARDANDO_IMPRESSAO: 'Aguardando a impressora',
  NAO_ENVIADO: 'No balcão, ainda não enviado',
};

/** Linhas da comanda: mesmos item, quem lançou e situação na cozinha viram uma linha. */
export const linhasDaComanda = (itens) =>
  agruparItens(itens ?? [], { extra: (i) => `${i.cozinha}|${i.origemLancamento}|${i.lancadoPor ?? ''}` });
