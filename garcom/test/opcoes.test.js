import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adicionar, chaveDaLinha, totalDaSacola } from '../src/lib/sacola.js';
import { corpoDoEnvio } from '../src/lib/fila.js';

/** Escolha obrigatória no garçom (ex.: suco Copo/Jarra): linhas separadas e o envio só com o opcaoId. */
test('opções diferentes do mesmo produto ficam em linhas separadas; a mesma soma', () => {
  const jarra = { produtoId: 7, nome: 'Suco de Abacaxi (Jarra)', precoCentavos: 2000, quantidade: 1, opcao: { opcaoId: 2, nome: 'Jarra' } };
  const copo = { produtoId: 7, nome: 'Suco de Abacaxi (Copo)', precoCentavos: 1000, quantidade: 1, opcao: { opcaoId: 1, nome: 'Copo' } };
  let sacola = adicionar([], jarra);
  sacola = adicionar(sacola, copo);
  sacola = adicionar(sacola, jarra);
  assert.deepEqual(sacola.map((l) => [l.nome, l.quantidade]), [['Suco de Abacaxi (Jarra)', 2], ['Suco de Abacaxi (Copo)', 1]]);
  assert.notEqual(chaveDaLinha(jarra), chaveDaLinha(copo));
  assert.equal(totalDaSacola(sacola), 5000);
  const corpo = corpoDoEnvio({ id: 'e1', tipo: 'LANCAR_ITENS', dados: { comandaId: 3, itens: sacola } });
  assert.deepEqual(corpo.itens, [
    { produtoId: 7, quantidade: 2, observacao: null, opcaoId: 2 },
    { produtoId: 7, quantidade: 1, observacao: null, opcaoId: 1 },
  ]);
});

test('outras escolhas: linhas separadas por escolha e o envio só com os ids', () => {
  const sem = { produtoId: 7, nome: 'Suco (Jarra, Sem açúcar)', precoCentavos: 2000, quantidade: 1, opcao: { opcaoId: 2, nome: 'Jarra' }, escolhas: [{ opcaoId: 10, grupo: 'Açúcar', nome: 'Sem açúcar', precoCentavos: 0 }] };
  const ado = { ...sem, nome: 'Suco (Jarra, Adoçante)', precoCentavos: 2050, escolhas: [{ opcaoId: 11, grupo: 'Açúcar', nome: 'Adoçante', precoCentavos: 50 }] };
  let sacola = adicionar([], sem);
  sacola = adicionar(sacola, ado);
  sacola = adicionar(sacola, sem);
  assert.deepEqual(sacola.map((l) => [l.nome, l.quantidade]), [['Suco (Jarra, Sem açúcar)', 2], ['Suco (Jarra, Adoçante)', 1]]);
  assert.equal(totalDaSacola(sacola), 6050);
  const corpo = corpoDoEnvio({ id: 'e2', tipo: 'LANCAR_ITENS', dados: { comandaId: 3, itens: sacola } });
  assert.deepEqual(corpo.itens[1], { produtoId: 7, quantidade: 1, observacao: null, opcaoId: 2, escolhas: [11] });
});
