import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filtrarPorNome } from '../src/lib/busca.js';

const categorias = [{ nome: 'Pães' }, { nome: 'Lanches' }, { nome: 'Pão de Queijo' }, { nome: 'Açaí' }, { nome: 'Bebidas' }];

test('filtrarPorNome: ignora acento e maiúsculas ("pao" acha "Pão")', () => {
  assert.deepEqual(filtrarPorNome(categorias, 'pao').map((c) => c.nome), ['Pão de Queijo']);
  assert.deepEqual(filtrarPorNome(categorias, 'PÃE').map((c) => c.nome), ['Pães']);
  assert.deepEqual(filtrarPorNome(categorias, 'acai').map((c) => c.nome), ['Açaí']);
  assert.deepEqual(filtrarPorNome(categorias, 'AÇAÍ').map((c) => c.nome), ['Açaí']);
});

test('filtrarPorNome: qualquer parte do nome, espaços extras não atrapalham', () => {
  assert.deepEqual(filtrarPorNome(categorias, '  de   queijo ').map((c) => c.nome), ['Pão de Queijo']);
  assert.deepEqual(filtrarPorNome(categorias, 'a').length, 5);
  assert.deepEqual(filtrarPorNome(categorias, 'xyz'), []);
});

test('filtrarPorNome: busca vazia devolve a lista inteira na ordem', () => {
  assert.equal(filtrarPorNome(categorias, ''), categorias);
  assert.equal(filtrarPorNome(categorias, '   '), categorias);
});

test('filtrarPorNome: outro campo de nome', () => {
  const produtos = [{ produto: { nome: 'Pão na chapa' } }, { produto: { nome: 'Café' } }];
  assert.deepEqual(filtrarPorNome(produtos, 'cafe', (x) => x.produto.nome), [produtos[1]]);
});
