import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adicionaisEscolhidos, adicionaisFora, incluirAdicional, tirarAdicional, todosOsAdicionais } from '../src/lib/adicionais.js';

const cadastro = [
  { id: 7, nome: 'Bacon extra', ativo: true },
  { id: 2, nome: 'Ovo', ativo: true },
  { id: 9, nome: 'Cheddar', ativo: false },
];

test('"Disponibilizar todos" marca os cadastrados agora, inclusive os desativados', () => {
  assert.deepEqual(todosOsAdicionais(cadastro), [7, 2, 9]);
  assert.deepEqual(todosOsAdicionais([]), []);
});

test('um por um: inclui sem repetir, na ordem do cadastro; tira um específico', () => {
  let ids = incluirAdicional([], 9, cadastro);
  ids = incluirAdicional(ids, 7, cadastro);
  assert.deepEqual(ids, [7, 9]);
  assert.equal(incluirAdicional(ids, 7, cadastro), ids, 'repetido não muda');
  // Todos e depois tirar um.
  assert.deepEqual(tirarAdicional(todosOsAdicionais(cadastro), 2), [7, 9]);
});

test('opções do "Adicionar" e a lista mostrada', () => {
  assert.deepEqual(adicionaisFora(cadastro, [7]).map((a) => a.id), [2, 9]);
  assert.deepEqual(adicionaisFora(cadastro, [7, 2, 9]), []);
  assert.deepEqual(adicionaisEscolhidos(cadastro, [9, 7, 404]).map((a) => a.nome), ['Bacon extra', 'Cheddar']);
});
