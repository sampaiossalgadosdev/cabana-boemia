import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erroDasEscolhas, escolhasDoProduto, escolhasParaApi, grupoNovo, mudarGrupo, mudarOpcaoDoGrupo, resumoDaRegra } from '../src/lib/escolhas.js';

const daApi = {
  escolhas: [
    { id: 4, titulo: 'Açúcar', minimo: 1, maximo: 1, ativo: true, itens: [{ id: 10, nome: 'Com', precoCentavos: 0, ativo: true }, { id: 11, nome: 'Adoçante', precoCentavos: 50, ativo: false }] },
  ],
};

test('do produto para o formulário e de volta para a API (ids, ordem e o desativado)', () => {
  const f = escolhasDoProduto(daApi);
  assert.equal(f[0].chave, 'grupo-4');
  assert.deepEqual(escolhasParaApi(f), [
    { id: 4, titulo: 'Açúcar', minimo: 1, maximo: 1, ativo: true, itens: [{ id: 10, nome: 'Com', precoCentavos: 0, ativo: true }, { id: 11, nome: 'Adoçante', precoCentavos: 50, ativo: false }] },
  ]);
  assert.deepEqual(escolhasDoProduto({}), []);
});

test('grupo novo, mudar grupo e opção; erro do cadastro pelas regras do shared', () => {
  let g = [grupoNovo()];
  assert.equal(erroDasEscolhas(g), 'Título da escolha com 1 a 30 caracteres');
  g = mudarGrupo(g, g[0].chave, { titulo: 'Molhos', minimo: 0, maximo: 2 });
  g = mudarOpcaoDoGrupo(g, g[0].chave, g[0].itens[0].chave, { nome: 'Barbecue', precoCentavos: 100 });
  assert.match(erroDasEscolhas(g), /Nome da opção/);
  g = mudarOpcaoDoGrupo(g, g[0].chave, g[0].itens[1].chave, { nome: 'Maionese' });
  assert.equal(erroDasEscolhas(g), null);
  assert.equal(escolhasParaApi(g)[0].id, undefined, 'novo não manda id');
  assert.equal(erroDasEscolhas(mudarGrupo(g, g[0].chave, { maximo: 3 })), '"Molhos": o máximo (3) passa das opções ativas (2)');
  assert.equal(erroDasEscolhas([]), null);
});

test('resumo da regra', () => {
  assert.equal(resumoDaRegra({ minimo: 1, maximo: 1 }), 'Obrigatória · escolha 1');
  assert.equal(resumoDaRegra({ minimo: 0, maximo: 2 }), 'Opcional · escolha até 2');
  assert.equal(resumoDaRegra({ minimo: 1, maximo: 3 }), 'Obrigatória · escolha de 1 a 3');
  assert.equal(resumoDaRegra({ minimo: 2, maximo: 1 }), 'Regra inválida');
});
