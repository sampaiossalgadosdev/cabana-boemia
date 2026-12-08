/**
 * Pizza no app (puro, testado): a pizza da linha da sacola, o corpo do pedido, a conciliação com
 * o cardápio e o "repetir". As regras (preço, faixa, sabores, mistura) são as do shared.
 *
 * Pizza da linha = { tamanhoId, tamanho, fatias, sabores: [{ produtoId, nome }], bordaId, borda,
 * bordaPrecoCentavos }: o mesmo formato que a API devolve no item do pedido. O preço do tamanho
 * fica em `precoCentavos` da linha (como o preço do produto nas outras linhas).
 */
import { ehSabor, idsDosSabores, precoDaPizza, problemaNaPizza, textoDosSabores, tituloDaPizza } from '@restaurante/shared/pizza';

/**
 * Pizza montada na tela → pizza da linha, o nome ("Pizza Grande (8 fatias)") e o preço do tamanho.
 * @param {{ tamanho: object, sabores: Array<{ id: number, nome: string }>, borda?: object | null }} escolha
 */
export function pizzaDaEscolha({ tamanho, sabores, borda = null }) {
  return {
    nome: tituloDaPizza(tamanho.nome, tamanho.fatias),
    precoCentavos: tamanho.precoCentavos,
    pizza: {
      tamanhoId: tamanho.id,
      tamanho: tamanho.nome,
      fatias: tamanho.fatias,
      sabores: sabores.map((s) => ({ produtoId: s.id, nome: s.nome })),
      bordaId: borda?.id ?? null,
      borda: borda?.nome ?? null,
      bordaPrecoCentavos: borda ? tamanho.bordaPrecoCentavos : null,
    },
  };
}

/** Preço de UMA pizza da linha (tamanho + borda). */
export function valorDaUnidadeDaPizza(linha) {
  return linha.precoCentavos + (linha.pizza?.bordaId != null ? (linha.pizza.bordaPrecoCentavos ?? 0) : 0);
}

/** Pizza no corpo do pedido e da prévia: só ids (nunca preço nem nome). */
export function pizzaParaCorpo(pizza) {
  return { tamanhoId: pizza.tamanhoId, sabores: idsDosSabores(pizza), bordaId: pizza.bordaId ?? null };
}

/** Sabores do cardápio de agora (salgadas e doces), por tipo, na ordem das categorias. */
export function saboresDoCardapio(categorias = []) {
  const todos = categorias.flatMap((c) => c.produtos).filter(ehSabor);
  return { SALGADA: todos.filter((p) => p.pizza === 'SALGADA'), DOCE: todos.filter((p) => p.pizza === 'DOCE') };
}

/**
 * Refaz a pizza com o cardápio de AGORA (sacola salva, conciliação e "repetir"): tamanho, borda e
 * sabores precisam estar no cardápio, e a combinação precisa continuar valendo (ex.: o tamanho
 * passou a ter menos sabores). Devolve a linha com nome e preços de agora, ou null se não vale.
 * @param {{ produtoId: number, pizza: object }} linha
 * @param {Map<number, object>} produtosPorId produtos do cardápio de agora
 * @param {{ tamanhos: object[], bordas: object[] } | null} pizzaria do cardápio de agora
 */
export function pizzaDeAgora(linha, produtosPorId, pizzaria) {
  const produto = produtosPorId.get(linha.produtoId);
  if (!produto || !pizzaria || !linha.pizza) return null;
  const tamanho = pizzaria.tamanhos.find((t) => t.id === linha.pizza.tamanhoId);
  const borda = linha.pizza.bordaId != null ? pizzaria.bordas.find((b) => b.id === linha.pizza.bordaId) : null;
  const ids = idsDosSabores(linha.pizza);
  const sabores = ids.map((id) => produtosPorId.get(id));
  const corpo = { tamanhoId: linha.pizza.tamanhoId, sabores: ids, bordaId: linha.pizza.bordaId ?? null };
  if (!tamanho || (linha.pizza.bordaId != null && !borda)) return null;
  if (problemaNaPizza({ produto, pizza: corpo, tamanho, sabores, borda })) return null;
  return pizzaDaEscolha({ tamanho, sabores, borda });
}

/** Preço da pizza de agora para a tela (antes de pôr na sacola). */
export const precoDaEscolha = (tamanho, borda) => (tamanho ? precoDaPizza(tamanho, borda) : null);

/** O que ainda falta para pôr a pizza na sacola (texto do rodapé), ou null se dá para pôr. */
export function oQueFalta({ tamanho, sabores }) {
  if (!tamanho) return 'Escolha o tamanho';
  if (!sabores.length) return 'Escolha ao menos um sabor';
  if (sabores.length > tamanho.maxSabores) return `A pizza ${tamanho.nome} tem ${textoDosSabores(tamanho.maxSabores).toLowerCase()}`;
  return null;
}

/** O tamanho comporta os sabores já escolhidos? (senão a opção fica desabilitada). */
export const tamanhoComporta = (tamanho, quantidadeDeSabores) => quantidadeDeSabores <= tamanho.maxSabores;

const semAcento = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR');

/**
 * Busca de sabores pelo nome (sem acento) ou pelo número do cardápio de papel ("6" acha
 * "06 · Calabresa"; "06" também). Vazia = todos.
 */
export function filtrarSabores(sabores, busca) {
  const termo = semAcento(busca).trim();
  if (!termo) return sabores;
  const numero = /^\d+$/.test(termo) ? Number(termo) : null;
  return sabores.filter((s) => {
    // Número: só o número do cardápio ("6" não acha o "16").
    if (numero != null) {
      const m = /^(\d+)/.exec(s.nome);
      return Boolean(m) && Number(m[1]) === numero;
    }
    return semAcento(s.nome).includes(termo);
  });
}
