import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adicionarProduto, atualizarPrecos, consolidar, escolhasDaLinha, itensParaApi, temEscolhas, totais } from '../src/renderer/src/lib/lancamento.js';

const grupos = [
  { id: 1, titulo: 'Açúcar', minimo: 1, maximo: 1, itens: [{ id: 10, nome: 'Sem açúcar', precoCentavos: 0 }, { id: 11, nome: 'Adoçante', precoCentavos: 50 }] },
];
const suco = { id: 7, nome: 'Suco', precoCentavos: 1000, saldo: null, disponivelHoje: true, opcoes: { titulo: 'Tamanho', itens: [{ id: 3, nome: 'Jarra', precoCentavos: 2000 }] }, escolhas: grupos };

test('PDV: linha com outras escolhas (nome, preço, junta só com as mesmas) e o corpo só com os ids', () => {
  assert.equal(temEscolhas(suco), true);
  const jarra = { opcaoId: 3, nome: 'Jarra' };
  let l = adicionarProduto([], suco, jarra, escolhasDaLinha(grupos, [11]));
  l = adicionarProduto(l, suco, jarra, escolhasDaLinha(grupos, [11]));
  l = adicionarProduto(l, suco, jarra, escolhasDaLinha(grupos, [10]));
  assert.deepEqual(l.map((x) => [x.nome, x.precoCentavos, x.quantidade]), [['Suco (Jarra, Adoçante)', 2050, 2], ['Suco (Jarra, Sem açúcar)', 2000, 1]]);
  assert.equal(totais(l).subtotalCentavos, 6100);
  assert.equal(consolidar(l).length, 2);
  assert.deepEqual(itensParaApi(l)[0], { produtoId: 7, quantidade: 2, observacao: null, opcaoId: 3, escolhas: [11] });
  const caro = { ...suco, escolhas: [{ ...grupos[0], itens: [grupos[0].itens[0], { id: 11, nome: 'Adoçante', precoCentavos: 100 }] }] };
  assert.equal(atualizarPrecos(l, new Map([[7, caro]]))[0].precoCentavos, 2100);
});
