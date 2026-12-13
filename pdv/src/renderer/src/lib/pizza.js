/**
 * Pizza no PDV (puro, testado): o diálogo de tamanho, sabores e borda, a linha do novo pedido e o
 * corpo para a API. As regras (preço, sabores, mistura doce/salgado) são as do shared; o preço
 * aqui é prévia: a API cobra o do banco.
 *
 * Pizza da linha = { tamanhoId, tamanho, fatias, sabores: [{ produtoId, nome }], bordaId, borda,
 * bordaPrecoCentavos } (o formato do item na API); o preço do tamanho vai em `precoCentavos`.
 */
import { ehSabor, faixaDePreco, idsDosSabores, podeEscolherSabor, precoDaPizza, textoDaFaixa, tituloDaPizza } from '@restaurante/shared/pizza';
import { paraBusca } from './painel.js';

/** Pizza escolhida no diálogo → nome ("Pizza Grande (8 fatias)"), preço do tamanho e a pizza. */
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

/** Pizza no corpo (novo pedido e comanda): só ids. */
export const pizzaParaApi = (pizza) => ({ tamanhoId: pizza.tamanhoId, sabores: idsDosSabores(pizza), bordaId: pizza.bordaId ?? null });

/** Preço de UMA pizza da linha (tamanho + borda). */
export const valorDaUnidadeDaPizza = (linha) => linha.precoCentavos + (linha.pizza?.bordaId != null ? (linha.pizza.bordaPrecoCentavos ?? 0) : 0);

/** Sabores do cardápio carregado (todas as categorias do turno), por tipo. */
export function saboresDoCardapio(categorias = []) {
  const todos = categorias.flatMap((c) => c.produtos).filter(ehSabor);
  return { SALGADA: todos.filter((p) => p.pizza === 'SALGADA'), DOCE: todos.filter((p) => p.pizza === 'DOCE') };
}

/** Busca de sabor pelo nome (sem acento) ou pelo número do cardápio ("6" acha o "06", não o "16"). */
export function filtrarSabores(sabores, busca) {
  const termo = paraBusca(busca).trim();
  if (!termo) return sabores;
  if (/^\d+$/.test(termo)) {
    const numero = Number(termo);
    return sabores.filter((s) => {
      const m = /^(\d+)/.exec(s.nome);
      return Boolean(m) && Number(m[1]) === numero;
    });
  }
  return sabores.filter((s) => paraBusca(s.nome).includes(termo));
}

/**
 * Situação do diálogo: o preço de uma pizza, o que falta ("Escolha o tamanho"…) e se dá para
 * confirmar. Sabor do card = ele mesmo.
 */
export function situacaoDaEscolha({ tamanho, sabores, borda }) {
  let falta = null;
  if (!tamanho) falta = 'Escolha o tamanho';
  else if (!sabores.length) falta = 'Escolha ao menos um sabor';
  else if (sabores.length > tamanho.maxSabores) falta = `${tamanho.nome}: no máximo ${tamanho.maxSabores} sabor${tamanho.maxSabores === 1 ? '' : 'es'}`;
  return { falta, pronta: !falta, precoCentavos: tamanho ? precoDaPizza(tamanho, borda) : null };
}

/** Marca/desmarca um sabor na montagem, respeitando o máximo do tamanho e o tipo (doce/salgada). */
export function alternarSabor(escolhidos, sabor, maxSabores) {
  if (escolhidos.some((s) => s.id === sabor.id)) return escolhidos.filter((s) => s.id !== sabor.id);
  return podeEscolherSabor(escolhidos, sabor, maxSabores).ok ? [...escolhidos, sabor] : escolhidos;
}

/** Preço no botão do produto: pizza = a faixa dos tamanhos ("R$ 35,00 a R$ 100,00"); senão o preço. */
export function precoNoBotao(produto, pizzaria, formatar) {
  if (produto.pizza) return textoDaFaixa(pizzaria?.faixa ?? faixaDePreco(pizzaria?.tamanhos ?? [])) ?? 'sem tamanho';
  // Escolha obrigatória (ex.: Copo/Jarra): a faixa das opções.
  if (produto.opcoes?.itens?.length) return textoDaFaixa(faixaDePreco(produto.opcoes.itens));
  return formatar(produto.precoCentavos);
}
