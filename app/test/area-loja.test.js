import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABAS_DA_LOJA, lojasParaEscolher, situacaoParaAdmin } from '../src/logica/areaLoja.js';

test('abas da área da loja: Início, Pedidos e Perfil', () => {
  assert.deepEqual(ABAS_DA_LOJA.map((a) => a.titulo), ['Início', 'Pedidos', 'Perfil']);
});

test('"Em qual loja?": busca sem acento no nome e no slug, ativas primeiro e por nome', () => {
  const lojas = [
    { slug: 'zeca', nome: 'Zeca Lanches', ativa: true },
    { slug: 'cabana-boemia', nome: 'Cabana Boêmia', ativa: true },
    { slug: 'velha', nome: 'Árvore Velha', ativa: false },
  ];
  assert.deepEqual(lojasParaEscolher(lojas).map((l) => l.slug), ['cabana-boemia', 'zeca', 'velha']);
  assert.deepEqual(lojasParaEscolher(lojas, 'boemia').map((l) => l.slug), ['cabana-boemia']);
  assert.deepEqual(lojasParaEscolher(lojas, 'ARVORE').map((l) => l.slug), ['velha']);
  assert.deepEqual(lojasParaEscolher(null), []);
  assert.equal(situacaoParaAdmin({ ativa: false, oculta: true }), 'inativa · escondida da vitrine');
  assert.equal(situacaoParaAdmin({ ativa: true }), '');
});
