import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { CHAVE_STORAGE, adicionar, carregarCarrinho, conciliar, editar, salvarCarrinho, subtotal, totalCentavos } from '../src/logica/carrinho.js';
import { aplicarPrecosNovos, itensDoCorpo, resumoItens } from '../src/logica/pedido.js';
import { repetirComSaldo } from '../src/logica/cardapio.js';
import { filtrarSabores, oQueFalta, pizzaDaEscolha, saboresDoCardapio, tamanhoComporta } from '../src/logica/pizza.js';
import { itensParaMostrar } from '../src/logica/areaLoja.js';

function storageFalso(inicial = {}) {
  const dados = new Map(Object.entries(inicial));
  return { getItem: (k) => (dados.has(k) ? dados.get(k) : null), setItem: (k, v) => dados.set(k, String(v)), dados };
}

const broto = { id: 1, nome: 'Broto', precoCentavos: 3500, fatias: 4, maxSabores: 1, bordaPrecoCentavos: 600 };
const grande = { id: 3, nome: 'Grande', precoCentavos: 6500, fatias: 8, maxSabores: 2, bordaPrecoCentavos: 1000 };
const catupiry = { id: 1, nome: 'Catupiry' };
const calabresa = { id: 10, nome: '06 · Calabresa', pizza: 'SALGADA', descricao: 'Molho, mussarela, calabresa', precoCentavos: 0, maxSacola: 20 };
const portuguesa = { id: 11, nome: '17 · Portuguesa', pizza: 'SALGADA', descricao: '', precoCentavos: 0, maxSacola: 20 };
const paulista = { id: 12, nome: '16 · Paulista', pizza: 'SALGADA', descricao: '', precoCentavos: 0, maxSacola: 20 };
const brigadeiro = { id: 20, nome: '62 · Brigadeiro', pizza: 'DOCE', descricao: '', precoCentavos: 0, maxSacola: 20 };
const montar = { id: 30, nome: 'Monte sua pizza', pizza: 'MONTAR', descricao: '', precoCentavos: 0, maxSacola: 20 };
const coca = { id: 40, nome: 'Coca-Cola 2L', pizza: null, precoCentavos: 1200, maxSacola: 20 };

const categorias = [
  { id: 1, nome: 'Monte sua pizza', produtos: [montar] },
  { id: 2, nome: 'Pizzas Salgadas', produtos: [calabresa, portuguesa, paulista] },
  { id: 3, nome: 'Pizzas Doces', produtos: [brigadeiro] },
  { id: 4, nome: 'Bebidas', produtos: [coca] },
];
const pizzaria = { tamanhos: [broto, grande], bordas: [catupiry] };

/** Pizza na sacola como a tela põe. */
function porNaSacola(itens, produto, escolha, quantidade = 1, observacao = '') {
  const e = pizzaDaEscolha(escolha);
  return adicionar(itens, { id: produto.id, nome: e.nome, precoCentavos: e.precoCentavos }, quantidade, observacao, [], e.pizza);
}

describe('pizza na sacola', () => {
  test('linha com o nome do tamanho, preço do tamanho + borda e pizzas diferentes em linhas diferentes', () => {
    let itens = porNaSacola([], calabresa, { tamanho: grande, sabores: [calabresa] });
    itens = porNaSacola(itens, montar, { tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry }, 2);
    itens = porNaSacola(itens, montar, { tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry }, 1);
    itens = porNaSacola(itens, montar, { tamanho: grande, sabores: [calabresa, paulista], borda: catupiry });
    itens = adicionar(itens, coca, 1);
    assert.equal(itens.length, 4);
    assert.equal(itens[0].nome, 'Pizza Grande (8 fatias)');
    assert.equal(subtotal(itens[0]), 6500);
    assert.equal(itens[1].quantidade, 3, 'a mesma pizza soma na linha');
    assert.equal(subtotal(itens[1]), (6500 + 1000) * 3);
    assert.equal(totalCentavos(itens), 6500 + 22500 + 7500 + 1200);
  });

  test('corpo do pedido leva só os ids da pizza, nunca preço', () => {
    const itens = porNaSacola([], montar, { tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry }, 1, 'sem cebola');
    assert.deepEqual(itensDoCorpo(itens), [
      { produtoId: 30, quantidade: 1, observacao: 'sem cebola', pizza: { tamanhoId: 3, sabores: [10, 11], bordaId: 1 } },
    ]);
  });

  test('editar a pizza troca tamanho, sabores e borda', () => {
    const itens = porNaSacola([], montar, { tamanho: grande, sabores: [calabresa, portuguesa] });
    const nova = pizzaDaEscolha({ tamanho: broto, sabores: [calabresa], borda: catupiry });
    const [linha] = editar(itens, itens[0].id, { quantidade: 2, observacao: '', pizza: nova.pizza, nome: nova.nome, precoCentavos: nova.precoCentavos });
    assert.equal(linha.nome, 'Pizza Broto (4 fatias)');
    assert.equal(subtotal(linha), (3500 + 600) * 2);
    assert.notEqual(linha.id, itens[0].id);
  });

  test('salva e lê a sacola com a pizza; pizza estragada some', async () => {
    const storage = storageFalso();
    const itens = porNaSacola([], montar, { tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry });
    await salvarCarrinho(itens, storage);
    assert.deepEqual(await carregarCarrinho(storage), itens);
    const ruim = JSON.stringify([{ ...itens[0], pizza: { tamanhoId: 3, sabores: [] } }]);
    assert.deepEqual(await carregarCarrinho(storageFalso({ [CHAVE_STORAGE]: ruim })), []);
  });
});

describe('conciliação com o cardápio de agora', () => {
  const itens = porNaSacola([], montar, { tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry });

  test('preço do tamanho e da borda atualizados com aviso', () => {
    const nova = { tamanhos: [broto, { ...grande, precoCentavos: 7000, bordaPrecoCentavos: 1200 }], bordas: [catupiry] };
    const r = conciliar(itens, categorias, nova);
    assert.equal(subtotal(r.itens[0]), 8200);
    assert.deepEqual(r.precosAlterados, [{ nome: 'Pizza Grande (8 fatias)', de: 7500, para: 8200 }]);
    assert.ok(r.mudou);
  });

  test('igual = nada muda', () => {
    assert.equal(conciliar(itens, categorias, pizzaria).mudou, false);
  });

  test('tamanho, borda ou sabor que saiu do ar tira a pizza da sacola', () => {
    assert.deepEqual(conciliar(itens, categorias, { tamanhos: [broto], bordas: [catupiry] }).removidos, ['Pizza Grande (8 fatias)']);
    assert.deepEqual(conciliar(itens, categorias, { tamanhos: [broto, grande], bordas: [] }).removidos, ['Pizza Grande (8 fatias)']);
    const semPortuguesa = categorias.map((c) => ({ ...c, produtos: c.produtos.filter((p) => p.id !== 11) }));
    assert.equal(conciliar(itens, semPortuguesa, pizzaria).itens.length, 0);
    // O tamanho passou a ter 1 sabor só: a meio a meio não vale mais.
    assert.equal(conciliar(itens, categorias, { tamanhos: [{ ...grande, maxSabores: 1 }], bordas: [catupiry] }).itens.length, 0);
    assert.equal(conciliar(itens, categorias, null).itens.length, 0, 'loja deixou de ser pizzaria');
  });

  test('409 PRECO_ALTERADO: aplica o preço novo do tamanho', () => {
    const r = aplicarPrecosNovos(itens, [], [{ id: 3, precoCentavos: 6800, bordaPrecoCentavos: 900 }]);
    assert.equal(subtotal(r.itens[0]), 7700);
    assert.deepEqual(r.alterados, [{ nome: 'Pizza Grande (8 fatias)', de: 7500, para: 7700 }]);
  });
});

describe('repetir pedido com pizza', () => {
  const pedido = {
    itens: [
      {
        produtoId: 30,
        nome: 'Pizza Grande (8 fatias)',
        quantidade: 1,
        observacao: 'bem assada',
        pizza: { tamanhoId: 3, tamanho: 'Grande', fatias: 8, sabores: [{ produtoId: 10, nome: '06 · Calabresa' }, { produtoId: 11, nome: '17 · Portuguesa' }], bordaId: 1, borda: 'Catupiry', bordaPrecoCentavos: 800 },
      },
      { produtoId: 40, nome: 'Coca-Cola 2L', quantidade: 1 },
    ],
  };

  test('volta com o preço de agora', () => {
    const r = repetirComSaldo([], pedido, categorias, pizzaria);
    assert.equal(r.adicionados, 2);
    assert.equal(subtotal(r.itens[0]), 7500, 'borda pelo preço de agora (R$ 10)');
    assert.equal(r.itens[0].observacao, 'bem assada');
  });

  test('tamanho que saiu do ar = indisponível', () => {
    const r = repetirComSaldo([], pedido, categorias, { tamanhos: [broto], bordas: [catupiry] });
    assert.deepEqual(r.indisponiveis, ['Pizza Grande (8 fatias)']);
    assert.equal(r.adicionados, 1);
  });

  test('histórico e pedidos da loja mostram sabores e borda', () => {
    const comPizza = [{ ...pedido.itens[0], id: 1, totalCentavos: 7500, precoUnitarioCentavos: 6500 }];
    assert.equal(resumoItens(comPizza), '1× Pizza Grande (8 fatias) (1/2 06 · Calabresa, 1/2 17 · Portuguesa, Borda: Catupiry)');
    assert.deepEqual(itensParaMostrar(comPizza)[0].adicionais, ['1/2 06 · Calabresa', '1/2 17 · Portuguesa', 'Borda: Catupiry']);
  });
});

describe('tela da pizza', () => {
  test('o que falta e o tamanho que comporta os sabores', () => {
    assert.equal(oQueFalta({ tamanho: null, sabores: [] }), 'Escolha o tamanho');
    assert.equal(oQueFalta({ tamanho: grande, sabores: [] }), 'Escolha ao menos um sabor');
    assert.equal(oQueFalta({ tamanho: grande, sabores: [calabresa] }), null);
    assert.equal(oQueFalta({ tamanho: broto, sabores: [calabresa, portuguesa] }), 'A pizza Broto tem 1 sabor');
    assert.equal(tamanhoComporta(broto, 2), false);
    assert.equal(tamanhoComporta(grande, 2), true);
  });

  test('sabores por tipo e busca pelo nome (sem acento) ou pelo número', () => {
    const { SALGADA, DOCE } = saboresDoCardapio(categorias);
    assert.deepEqual(SALGADA.map((p) => p.id), [10, 11, 12]);
    assert.deepEqual(DOCE.map((p) => p.id), [20]);
    assert.deepEqual(filtrarSabores(SALGADA, '6').map((p) => p.id), [10], '"6" não acha o 16');
    assert.deepEqual(filtrarSabores(SALGADA, '06').map((p) => p.id), [10]);
    assert.deepEqual(filtrarSabores(SALGADA, '16').map((p) => p.id), [12]);
    assert.deepEqual(filtrarSabores(SALGADA, 'PORTUGUÉSA').map((p) => p.id), [11]);
    assert.equal(filtrarSabores(SALGADA, '').length, 3);
  });
});
