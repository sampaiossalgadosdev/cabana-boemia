import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  alternarSabor,
  faixaDaPizza,
  filtrarSabores,
  pizzaDaEscolha,
  pizzaParaApi,
  saboresDoCardapio,
  situacaoDaEscolha,
} from '../src/lib/pizza.js';
import { adicionar, chaveDaLinha, totalDaSacola, unidades } from '../src/lib/sacola.js';
import { LANCAR, corpoDoEnvio, novaEntrada } from '../src/lib/fila.js';

const grande = { id: 3, nome: 'Grande', precoCentavos: 6500, fatias: 8, maxSabores: 2, bordaPrecoCentavos: 1000 };
const broto = { id: 1, nome: 'Broto', precoCentavos: 3500, fatias: 4, maxSabores: 1, bordaPrecoCentavos: 600 };
const catupiry = { id: 7, nome: 'Catupiry' };
const calabresa = { id: 10, nome: '06 · Calabresa', pizza: 'SALGADA' };
const portuguesa = { id: 11, nome: '17 · Portuguesa', pizza: 'SALGADA' };
const atum = { id: 12, nome: '16 · Atum', pizza: 'SALGADA' };
const brigadeiro = { id: 20, nome: '62 · Brigadeiro', pizza: 'DOCE' };
const monte = { id: 99, nome: 'Monte sua pizza', pizza: 'MONTAR' };

describe('pizza no site do garçom', () => {
  test('sabores do cardápio por tipo (o Monte e os produtos comuns ficam de fora)', () => {
    const categorias = [
      { produtos: [monte] },
      { produtos: [calabresa, portuguesa, { id: 5, nome: 'Coca', pizza: null }] },
      { produtos: [brigadeiro] },
    ];
    const s = saboresDoCardapio(categorias);
    assert.deepEqual(s.SALGADA.map((x) => x.id), [10, 11]);
    assert.deepEqual(s.DOCE.map((x) => x.id), [20]);
  });

  test('busca do sabor pelo número ("6" acha o 06, não o 16) e pelo nome sem acento', () => {
    const todos = [calabresa, portuguesa, atum];
    assert.deepEqual(filtrarSabores(todos, '6').map((x) => x.id), [10]);
    assert.deepEqual(filtrarSabores(todos, 'PORTUGUÉSA').map((x) => x.id), [11]);
    assert.equal(filtrarSabores(todos, '').length, 3);
  });

  test('montagem: máximo do tamanho, sem repetir e sem misturar doce com salgado', () => {
    let l = alternarSabor([], calabresa, 2);
    l = alternarSabor(l, brigadeiro, 2);
    assert.deepEqual(l.map((x) => x.id), [10], 'doce com salgado não entra');
    l = alternarSabor(l, portuguesa, 2);
    l = alternarSabor(l, atum, 2);
    assert.deepEqual(l.map((x) => x.id), [10, 11], 'o terceiro não cabe na Grande');
    assert.deepEqual(alternarSabor(l, calabresa, 2).map((x) => x.id), [11], 'tocar de novo tira');
  });

  test('o que falta e o preço (tamanho + borda do tamanho)', () => {
    assert.equal(situacaoDaEscolha({ tamanho: null, sabores: [calabresa] }).falta, 'Escolha o tamanho');
    assert.equal(situacaoDaEscolha({ tamanho: grande, sabores: [] }).falta, 'Escolha ao menos um sabor');
    assert.equal(situacaoDaEscolha({ tamanho: broto, sabores: [calabresa, portuguesa] }).falta, 'Broto: no máximo 1 sabor');
    const ok = situacaoDaEscolha({ tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry });
    assert.equal(ok.pronta, true);
    assert.equal(ok.precoCentavos, 7500);
  });

  test('linha da sacola: nome, preço de uma pizza e o formato da API; pizzas diferentes não se juntam', () => {
    const meio = pizzaDaEscolha(monte, { tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry });
    assert.equal(meio.nome, 'Pizza Grande (8 fatias)');
    assert.equal(meio.precoCentavos, 7500);
    assert.deepEqual(meio.pizza, {
      tamanhoId: 3,
      tamanho: 'Grande',
      fatias: 8,
      sabores: [
        { produtoId: 10, nome: '06 · Calabresa' },
        { produtoId: 11, nome: '17 · Portuguesa' },
      ],
      bordaId: 7,
      borda: 'Catupiry',
      bordaPrecoCentavos: 1000,
    });
    const semBorda = pizzaDaEscolha(monte, { tamanho: grande, sabores: [calabresa, portuguesa] });
    let sacola = adicionar([], { ...meio, quantidade: 2, observacao: '' });
    sacola = adicionar(sacola, { ...meio, quantidade: 1, observacao: '' });
    sacola = adicionar(sacola, { ...semBorda, quantidade: 1, observacao: '' });
    const invertida = pizzaDaEscolha(monte, { tamanho: grande, sabores: [portuguesa, calabresa], borda: catupiry });
    sacola = adicionar(sacola, { ...invertida, quantidade: 1, observacao: '' });
    assert.equal(sacola.length, 3, 'a mesma pizza soma; sem borda e a ordem dos sabores separam');
    assert.equal(sacola[0].quantidade, 3);
    assert.notEqual(chaveDaLinha(sacola[0]), chaveDaLinha(sacola[1]));
    assert.equal(unidades(sacola), 5);
    assert.equal(totalDaSacola(sacola), 7500 * 3 + 6500 + 7500);
  });

  test('envio: só os ids da pizza, nunca o preço', () => {
    const meio = pizzaDaEscolha(monte, { tamanho: grande, sabores: [calabresa, portuguesa], borda: catupiry });
    const sabor = pizzaDaEscolha(calabresa, { tamanho: broto, sabores: [calabresa] });
    const e = novaEntrada({
      id: 'e1',
      tipo: LANCAR,
      agora: 1,
      dados: { comandaId: 5, itens: [{ ...meio, quantidade: 2, observacao: 'bem assada' }, { ...sabor, quantidade: 1 }] },
    });
    const corpo = corpoDoEnvio(e);
    assert.deepEqual(corpo.itens, [
      { produtoId: 99, quantidade: 2, observacao: 'bem assada', pizza: { tamanhoId: 3, sabores: [10, 11], bordaId: 7 } },
      { produtoId: 10, quantidade: 1, observacao: null, pizza: { tamanhoId: 1, sabores: [10], bordaId: null } },
    ]);
    assert.deepEqual(pizzaParaApi(meio.pizza), { tamanhoId: 3, sabores: [10, 11], bordaId: 7 });
  });

  test('faixa de preço no botão', () => {
    assert.equal(faixaDaPizza({ faixa: { minCentavos: 3500, maxCentavos: 10000 } }), 'R$ 35,00 a R$ 100,00');
    assert.equal(faixaDaPizza({ tamanhos: [broto, grande] }), 'R$ 35,00 a R$ 65,00');
    assert.equal(faixaDaPizza(null), null);
  });
});
