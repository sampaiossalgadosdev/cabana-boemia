/**
 * Pizza no site do garçom (lógica pura, testada): a escolha de tamanho, sabores e borda, a linha da
 * sacola e o corpo para a API. As regras (preço, sabores, mistura doce/salgado) são as do shared,
 * as mesmas do PDV e do app; o preço aqui é prévia: a API cobra o do banco.
 *
 * Pizza da linha = { tamanhoId, tamanho, fatias, sabores: [{ produtoId, nome }], bordaId, borda,
 * bordaPrecoCentavos } (o formato do item na API). Na sacola, `precoCentavos` = UMA pizza
 * (tamanho + borda), para o total da sacola sair certo sem regra própria.
 */
import {
  chaveDaPizza,
  ehSabor,
  faixaDePreco,
  idsDosSabores,
  podeEscolherSabor,
  precoDaPizza,
  textoDaFaixa,
  tituloDaPizza,
} from '@restaurante/shared/pizza';

/** Pizza escolhida → a linha da sacola (sem quantidade nem observação). */
export function pizzaDaEscolha(produto, { tamanho, sabores, borda = null }) {
  return {
    produtoId: produto.id,
    nome: tituloDaPizza(tamanho.nome, tamanho.fatias),
    precoCentavos: precoDaPizza(tamanho, borda),
    adicionais: [],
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

/** Pizza no corpo do envio: só ids (o preço sai do banco). */
export const pizzaParaApi = (pizza) => ({ tamanhoId: pizza.tamanhoId, sabores: idsDosSabores(pizza), bordaId: pizza.bordaId ?? null });

/** Parte da chave da linha da sacola: pizzas diferentes não se juntam. */
export const chaveDaPizzaDaLinha = (linha) => (linha.pizza ? `|p${chaveDaPizza(linha.pizza)}` : '');

/** Sabores do cardápio carregado (todas as categorias do turno), por tipo. */
export function saboresDoCardapio(categorias = []) {
  const todos = categorias.flatMap((c) => c.produtos).filter(ehSabor);
  return { SALGADA: todos.filter((p) => p.pizza === 'SALGADA'), DOCE: todos.filter((p) => p.pizza === 'DOCE') };
}

const semAcento = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Busca de sabor pelo nome (sem acento) ou pelo número do cardápio ("6" acha o "06", não o "16"). */
export function filtrarSabores(sabores, busca) {
  const termo = semAcento(busca);
  if (!termo) return sabores;
  if (/^\d+$/.test(termo)) {
    const numero = Number(termo);
    return sabores.filter((s) => {
      const m = /^(\d+)/.exec(s.nome);
      return Boolean(m) && Number(m[1]) === numero;
    });
  }
  return sabores.filter((s) => semAcento(s.nome).includes(termo));
}

/** O que falta ("Escolha o tamanho"…), se dá para pôr na sacola e o preço de UMA pizza. */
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

/** Preço no botão: pizza = a faixa dos tamanhos ("R$ 35,00 a R$ 100,00"); sem tamanho = null. */
export const faixaDaPizza = (pizzaria) => textoDaFaixa(pizzaria?.faixa ?? faixaDePreco(pizzaria?.tamanhos ?? []));
