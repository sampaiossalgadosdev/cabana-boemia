import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { alternarSabor, filtrarSabores, pizzaDaEscolha, pizzaParaApi as pizzaDaLinhaParaApi, precoNoBotao, saboresDoCardapio, situacaoDaEscolha } from '../src/renderer/src/lib/pizza.js';
import { adicionarPizza, atualizarPrecos, itensParaApi, totais, valorDaLinhaPdv, valorDaUnidadeDaLinha } from '../src/renderer/src/lib/lancamento.js';
import { itemComandaParaApi, pedidoParaApi, pizzaParaApi } from '../src/main/ipc.js';

const formatar = (c) => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`;
const broto = { id: 1, nome: 'Broto', precoCentavos: 3500, fatias: 4, maxSabores: 1, bordaPrecoCentavos: 600 };
const grande = { id: 3, nome: 'Grande', precoCentavos: 6500, fatias: 8, maxSabores: 2, bordaPrecoCentavos: 1000 };
const calabresa = { id: 10, nome: '06 · Calabresa', pizza: 'SALGADA' };
const portuguesa = { id: 11, nome: '17 · Portuguesa', pizza: 'SALGADA' };
const paulista = { id: 12, nome: '16 · Paulista', pizza: 'SALGADA' };
const brigadeiro = { id: 20, nome: '62 · Brigadeiro', pizza: 'DOCE' };
const catupiry = { id: 1, nome: 'Catupiry' };

describe('diálogo da pizza', () => {
  test('o que falta, o preço e não mistura doce com salgado', () => {
    assert.equal(situacaoDaEscolha({ tamanho: null, sabores: [], borda: null }).falta, 'Escolha o tamanho');
    assert.equal(situacaoDaEscolha({ tamanho: grande, sabores: [], borda: null }).falta, 'Escolha ao menos um sabor');
    assert.deepEqual(situacaoDaEscolha({ tamanho: grande, sabores: [calabresa], borda: catupiry }), { falta: null, pronta: true, precoCentavos: 7500 });
    assert.equal(situacaoDaEscolha({ tamanho: broto, sabores: [calabresa, portuguesa], borda: null }).falta, 'Broto: no máximo 1 sabor');
    let escolhidos = alternarSabor([], calabresa, 2);
    escolhidos = alternarSabor(escolhidos, brigadeiro, 2);
    assert.deepEqual(escolhidos.map((s) => s.id), [10], 'doce não entra com salgado');
    escolhidos = alternarSabor(escolhidos, portuguesa, 2);
    escolhidos = alternarSabor(escolhidos, paulista, 2);
    assert.deepEqual(escolhidos.map((s) => s.id), [10, 11], 'máximo do tamanho');
    escolhidos = alternarSabor(alternarSabor(escolhidos, calabresa, 2), portuguesa, 2);
    assert.deepEqual(alternarSabor(escolhidos, brigadeiro, 2).map((s) => s.id), [20], 'sem sabor, o doce volta');
  });

  test('sabores do cardápio e busca por número', () => {
    const { SALGADA, DOCE } = saboresDoCardapio([{ produtos: [calabresa, paulista, brigadeiro, { id: 30, pizza: 'MONTAR' }, { id: 40, pizza: null }] }]);
    assert.deepEqual(SALGADA.map((s) => s.id), [10, 12]);
    assert.deepEqual(DOCE.map((s) => s.id), [20]);
    assert.deepEqual(filtrarSabores(SALGADA, '6').map((s) => s.id), [10]);
    assert.deepEqual(filtrarSabores(SALGADA, 'paulísta').map((s) => s.id), [12]);
  });

  test('botão do produto: pizza mostra a faixa dos tamanhos', () => {
    const pizzaria = { tamanhos: [broto, grande], faixa: { minCentavos: 3500, maxCentavos: 6500 } };
    assert.equal(precoNoBotao({ pizza: 'SALGADA', precoCentavos: 0 }, pizzaria, formatar), 'R$ 35,00 a R$ 65,00');
    assert.equal(precoNoBotao({ pizza: null, precoCentavos: 1200 }, pizzaria, formatar), 'R$ 12,00');
  });
});

describe('pizza no novo pedido do PDV', () => {
  const meio = pizzaDaEscolha({ tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry });

  test('linha com tamanho + borda; igual junta, diferente separa', () => {
    let linhas = adicionarPizza([], 30, meio, 2, 'sem cebola');
    linhas = adicionarPizza(linhas, 30, meio, 1, 'sem cebola');
    linhas = adicionarPizza(linhas, 30, pizzaDaEscolha({ tamanho: grande, sabores: [calabresa, portuguesa] }), 1);
    assert.equal(linhas.length, 2);
    assert.equal(linhas[0].quantidade, 3);
    assert.equal(valorDaUnidadeDaLinha(linhas[0]), 7500);
    assert.equal(valorDaLinhaPdv(linhas[0]), 22500);
    assert.equal(totais(linhas).subtotalCentavos, 22500 + 6500);
    assert.deepEqual(itensParaApi(linhas)[0], {
      produtoId: 30,
      quantidade: 3,
      observacao: 'sem cebola',
      pizza: { tamanhoId: 3, sabores: [10, 11], bordaId: 1 },
    });
  });

  test('cardápio recarregado: preço de agora do tamanho e da borda', () => {
    const linhas = adicionarPizza([], 30, meio, 1);
    const [l] = atualizarPrecos(linhas, new Map(), { tamanhos: [{ ...grande, precoCentavos: 7000, bordaPrecoCentavos: 1200 }] });
    assert.equal(valorDaLinhaPdv(l), 8200);
  });
});

describe('main: a pizza vai à API só com ids', () => {
  test('comanda: a pizza da linha (sabores com nome) precisa ser convertida antes de ir ao main', () => {
    const { pizza } = pizzaDaEscolha({ tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry });
    assert.throws(() => itemComandaParaApi({ produtoId: 30, quantidade: 1, pizza }), /sabor/);
    assert.deepEqual(itemComandaParaApi({ produtoId: 30, quantidade: 1, pizza: pizzaDaLinhaParaApi(pizza) }).pizza, {
      tamanhoId: 3,
      sabores: [10, 11],
      bordaId: 1,
    });
  });

  test('pizzaParaApi, pedido e comanda', () => {
    assert.deepEqual(pizzaParaApi({ tamanhoId: 3, sabores: [10, 11], bordaId: null, preco: 1 }), { tamanhoId: 3, sabores: [10, 11], bordaId: null });
    assert.throws(() => pizzaParaApi({ tamanhoId: 3, sabores: [10, 10] }), /repetido/);
    assert.throws(() => pizzaParaApi({ tamanhoId: 3, sabores: [] }), /Pizza inválida/);
    assert.equal(pizzaParaApi(null), null);
    const pedido = pedidoParaApi({
      clienteId: 1,
      enderecoId: 2,
      formaPagamento: 'PIX',
      itens: [{ produtoId: 30, quantidade: 1, precoCentavos: 1, pizza: { tamanhoId: 3, sabores: [10], bordaId: 1 } }],
    });
    assert.deepEqual(pedido.itens[0], { produtoId: 30, quantidade: 1, observacao: null, pizza: { tamanhoId: 3, sabores: [10], bordaId: 1 } });
    assert.deepEqual(itemComandaParaApi({ produtoId: 30, quantidade: 1, pizza: { tamanhoId: 3, sabores: [20, 21] } }), {
      produtoId: 30,
      quantidade: 1,
      pizza: { tamanhoId: 3, sabores: [20, 21], bordaId: null },
    });
  });
});
