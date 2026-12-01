import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alternarVisiveis,
  conferencia,
  corpoDoLote,
  descricaoDaEscolha,
  escolhaVazia,
  filtrarProdutos,
  listaDeNomes,
  problemaDaEscolha,
  todosVisiveisMarcados,
} from '../src/lib/lote.js';

const lanches = { id: 1, nome: 'Lanches', ativo: true, ilhaId: 20 };
const bebidas = { id: 2, nome: 'Bebidas', ativo: true, ilhaId: null };
const sazonais = { id: 3, nome: 'Sazonais', ativo: false, ilhaId: null };
const dados = {
  categorias: [lanches, bebidas, sazonais],
  ilhas: [
    { id: 10, nome: 'Cozinha', padrao: true, ativa: true },
    { id: 20, nome: 'Lanche', padrao: false, ativa: true },
    { id: 30, nome: 'Pastel', padrao: false, ativa: false },
  ],
  adicionais: [
    { id: 100, nome: 'Bacon', precoCentavos: 300, ativo: true },
    { id: 101, nome: 'Queijo', precoCentavos: 200, ativo: true },
  ],
};
const produto = (id, nome, extra = {}) => ({
  id,
  nome,
  categoria: lanches,
  tipoPreco: 'UNIDADE',
  precoCentavos: 1000,
  ativo: true,
  disponivelHoje: true,
  ilhaId: null,
  adicionais: [],
  ...extra,
});
const xBurger = produto(1, 'X-Burger', { adicionais: [dados.adicionais[0]] });
const paoDeQueijo = produto(2, 'Pão de Queijo', { categoria: bebidas, precoCentavos: 50 });
const pratoKg = produto(3, 'Prato por kg', { tipoPreco: 'POR_KG', precoCentavos: 0, ativo: false });
const escolha = (extra) => ({ ...escolhaVazia(), ...extra });

test('filtrarProdutos: busca sem acento, categoria e situação (padrão: ativos)', () => {
  const todos = [xBurger, paoDeQueijo, pratoKg];
  assert.deepEqual(filtrarProdutos(todos, { busca: 'pao' }).map((p) => p.nome), ['Pão de Queijo']);
  assert.deepEqual(filtrarProdutos(todos, { busca: 'QUEIJÓ' }).map((p) => p.nome), ['Pão de Queijo']);
  assert.deepEqual(filtrarProdutos(todos, {}).map((p) => p.nome), ['X-Burger', 'Pão de Queijo'], 'ativos');
  assert.deepEqual(filtrarProdutos(todos, { situacao: 'inativos' }).map((p) => p.nome), ['Prato por kg']);
  assert.equal(filtrarProdutos(todos, { situacao: 'todos' }).length, 3);
  assert.deepEqual(filtrarProdutos(todos, { categoriaId: '2', situacao: 'todos' }).map((p) => p.nome), ['Pão de Queijo']);
});

test('selecionar todos: só os visíveis; os de fora do filtro continuam marcados', () => {
  const visiveis = [xBurger, paoDeQueijo];
  assert.deepEqual(alternarVisiveis([3], visiveis), [3, 1, 2]);
  assert.equal(todosVisiveisMarcados([3, 1, 2], visiveis), true);
  assert.deepEqual(alternarVisiveis([3, 1, 2], visiveis), [3], 'desmarca só os visíveis');
  assert.deepEqual(alternarVisiveis([1], visiveis), [1, 2], 'parcial: marca o que falta');
  assert.equal(todosVisiveisMarcados([], []), false);
});

test('problemaDaEscolha: o que falta no passo 1', () => {
  assert.match(problemaDaEscolha(escolhaVazia()), /o que alterar/);
  assert.match(problemaDaEscolha(escolha({ campo: 'CATEGORIA' })), /categoria/);
  assert.equal(problemaDaEscolha(escolha({ campo: 'CATEGORIA', categoriaId: '2' })), null);
  assert.match(problemaDaEscolha(escolha({ campo: 'ATIVO' })), /novo valor/);
  assert.equal(problemaDaEscolha(escolha({ campo: 'ATIVO', valor: false })), null);
  assert.equal(problemaDaEscolha(escolha({ campo: 'ILHA', ilha: 'categoria' })), null);
  assert.match(problemaDaEscolha(escolha({ campo: 'ADICIONAIS' })), /adicional/);
  assert.match(problemaDaEscolha(escolha({ campo: 'PRECO', percentual: '' })), /percentual/);
  assert.match(problemaDaEscolha(escolha({ campo: 'PRECO', percentual: '1,234' })), /percentual/);
  assert.equal(problemaDaEscolha(escolha({ campo: 'PRECO', percentual: '7,5' })), null);
  assert.match(problemaDaEscolha(escolha({ campo: 'PRECO', modo: 'VALOR', valorCentavos: null })), /valor/);
  assert.equal(problemaDaEscolha(escolha({ campo: 'PRECO', modo: 'VALOR', valorCentavos: 150 })), null);
});

test('conferência da categoria: atual e novo; destino inativo avisa', () => {
  const c = conferencia([xBurger, paoDeQueijo], escolha({ campo: 'CATEGORIA', categoriaId: '3' }), dados);
  assert.deepEqual(c.linhas.map((l) => [l.nome, l.atual, l.novo, l.muda]), [
    ['X-Burger', 'Lanches', 'Sazonais (inativa)', true],
    ['Pão de Queijo', 'Bebidas', 'Sazonais (inativa)', true],
  ]);
  assert.equal(c.alterados, 2);
  assert.equal(c.bloqueio, null);
  assert.match(c.avisos[0], /Sazonais está inativa.*não vão aparecer no app/);
  assert.equal(conferencia([paoDeQueijo], escolha({ campo: 'CATEGORIA', categoriaId: '2' }), dados).alterados, 0);
  assert.equal(descricaoDaEscolha(escolha({ campo: 'CATEGORIA', categoriaId: '3' }), dados), 'Categoria: Sazonais (inativa)');
});

test('conferência do ativo: ativar produto com preço 0 bloqueia e diz qual', () => {
  const c = conferencia([xBurger, pratoKg], escolha({ campo: 'ATIVO', valor: true }), dados);
  assert.deepEqual(c.linhas.map((l) => [l.atual, l.novo, l.muda]), [['Ativo', 'Ativo', false], ['Inativo', 'Ativo', true]]);
  assert.match(c.bloqueio, /Defina o preço antes de ativar: Prato por kg/);
  assert.equal(conferencia([xBurger, pratoKg], escolha({ campo: 'ATIVO', valor: false }), dados).bloqueio, null);
  const d = conferencia([xBurger], escolha({ campo: 'DISPONIVEL_HOJE', valor: false }), dados);
  assert.deepEqual([d.linhas[0].atual, d.linhas[0].novo], ['Disponível hoje', 'Fora de hoje']);
});

test('conferência da ilha: própria, da categoria, padrão; destino inativo avisa', () => {
  const c = conferencia([xBurger, paoDeQueijo], escolha({ campo: 'ILHA', ilha: '30' }), dados);
  assert.deepEqual(c.linhas.map((l) => [l.atual, l.novo]), [
    ['Lanche (da categoria)', 'Pastel (inativa)'],
    ['Cozinha (padrão)', 'Pastel (inativa)'],
  ]);
  assert.match(c.avisos[0], /Pastel está inativa/);
  const volta = conferencia([{ ...xBurger, ilhaId: 30 }, xBurger], escolha({ campo: 'ILHA', ilha: 'categoria' }), dados);
  assert.deepEqual(volta.linhas.map((l) => [l.novo, l.muda]), [
    ['Segue a categoria: Lanche (da categoria)', true],
    ['Segue a categoria: Lanche (da categoria)', false],
  ]);
});

test('conferência dos adicionais: incluir, tirar (o que não tem não conta) e por quilo bloqueia o incluir', () => {
  const incluir = conferencia([xBurger, paoDeQueijo], escolha({ campo: 'ADICIONAIS', adicionalIds: [100, 101] }), dados);
  assert.deepEqual(incluir.linhas.map((l) => [l.atual, l.novo]), [['Bacon', 'Bacon, Queijo'], ['Nenhum', 'Bacon, Queijo']]);
  assert.equal(incluir.alterados, 2);
  const tirar = conferencia([xBurger, paoDeQueijo], escolha({ campo: 'ADICIONAIS', acao: 'TIRAR', adicionalIds: [100] }), dados);
  assert.deepEqual(tirar.linhas.map((l) => [l.novo, l.muda]), [['Nenhum', true], ['Nenhum', false]]);
  assert.equal(tirar.alterados, 1);
  const kg = conferencia([xBurger, pratoKg], escolha({ campo: 'ADICIONAIS', adicionalIds: [101] }), dados);
  assert.match(kg.bloqueio, /por quilo não tem adicionais: Prato por kg/);
  assert.equal(conferencia([pratoKg], escolha({ campo: 'ADICIONAIS', acao: 'TIRAR', adicionalIds: [101] }), dados).bloqueio, null);
});

test('conferência do preço: atual e novo (com /kg), bloqueio de ≤ 0 com os nomes, preços novos no corpo', () => {
  const kgCaro = { ...pratoKg, precoCentavos: 5990, ativo: true };
  const c = conferencia([xBurger, kgCaro], escolha({ campo: 'PRECO', percentual: '10' }), dados);
  assert.deepEqual(c.linhas.map((l) => [l.atual, l.novo]), [['R$ 10,00', 'R$ 11,00'], ['R$ 59,90/kg', 'R$ 65,89/kg']]);
  assert.deepEqual(c.precosNovos, [{ produtoId: 1, precoCentavos: 1100 }, { produtoId: 3, precoCentavos: 6589 }]);
  assert.equal(c.bloqueio, null);

  const zera = conferencia([xBurger, paoDeQueijo, pratoKg], escolha({ campo: 'PRECO', modo: 'VALOR', direcao: 'DIMINUIR', valorCentavos: 50 }), dados);
  assert.match(zera.bloqueio, /preço zero ou negativo: Pão de Queijo e Prato por kg/);
  assert.deepEqual(zera.linhas.map((l) => l.invalido), [false, true, true]);
  assert.equal(descricaoDaEscolha(escolha({ campo: 'PRECO', direcao: 'DIMINUIR', percentual: '7,5' }), dados), 'Preço: diminuir 7,5%');

  assert.deepEqual(corpoDoLote([1, 3], escolha({ campo: 'PRECO', percentual: '10' }), c), {
    produtoIds: [1, 3],
    alteracao: { campo: 'PRECO', modo: 'PERCENTUAL', direcao: 'AUMENTAR', valor: 1000, precosNovos: c.precosNovos },
  });
});

test('corpoDoLote dos outros campos', () => {
  assert.deepEqual(corpoDoLote([1], escolha({ campo: 'CATEGORIA', categoriaId: '2' })).alteracao, { campo: 'CATEGORIA', categoriaId: 2 });
  assert.deepEqual(corpoDoLote([1], escolha({ campo: 'ILHA', ilha: 'categoria' })).alteracao, { campo: 'ILHA', ilhaId: null });
  assert.deepEqual(corpoDoLote([1], escolha({ campo: 'ILHA', ilha: '20' })).alteracao, { campo: 'ILHA', ilhaId: 20 });
  assert.deepEqual(corpoDoLote([1], escolha({ campo: 'DISPONIVEL_HOJE', valor: false })).alteracao, { campo: 'DISPONIVEL_HOJE', valor: false });
  assert.deepEqual(corpoDoLote([1], escolha({ campo: 'ADICIONAIS', acao: 'TIRAR', adicionalIds: [100] })).alteracao, {
    campo: 'ADICIONAIS',
    acao: 'TIRAR',
    adicionalIds: [100],
  });
});

test('listaDeNomes', () => {
  assert.equal(listaDeNomes(['A']), 'A');
  assert.equal(listaDeNomes(['A', 'B']), 'A e B');
  assert.equal(listaDeNomes(['A', 'B', 'C']), 'A, B e C');
});
