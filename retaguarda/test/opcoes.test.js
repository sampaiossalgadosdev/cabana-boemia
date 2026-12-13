import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erroDasOpcoes, faixaDoProduto, ligarOpcoes, moverOpcao, opcoesDoProduto, opcoesParaApi, precoDoProdutoComOpcoes, tirarOpcao } from '../src/lib/opcoes.js';

const produto = {
  opcoes: { titulo: 'Tamanho', itens: [{ id: 1, nome: 'Copo', precoCentavos: 1000, ativo: true }, { id: 2, nome: 'Jarra', precoCentavos: 2000, ativo: false }] },
};

test('estado do formulário a partir do produto e de volta para a API', () => {
  const e = opcoesDoProduto(produto);
  assert.equal(e.temOpcoes, true);
  assert.equal(e.tituloOpcoes, 'Tamanho');
  assert.deepEqual(opcoesParaApi(e), { titulo: 'Tamanho', itens: [{ id: 1, nome: 'Copo', precoCentavos: 1000, ativo: true }, { id: 2, nome: 'Jarra', precoCentavos: 2000, ativo: false }] });
  assert.deepEqual(opcoesDoProduto(null), { temOpcoes: false, tituloOpcoes: '', opcoes: [] });
  assert.equal(opcoesParaApi(opcoesDoProduto(null)), null);
});

test('ligar começa com duas linhas; o preço do produto é o menor das ativas; a faixa só com as ativas', () => {
  const ligado = ligarOpcoes(opcoesDoProduto(null));
  assert.equal(ligado.opcoes.length, 2);
  assert.ok(ligado.opcoes.every((o) => o.id === null && o.ativo));
  assert.equal(erroDasOpcoes({ ...ligado, tituloOpcoes: 'Tamanho' }), 'Nome da opção com 1 a 40 caracteres');
  const e = opcoesDoProduto(produto);
  assert.equal(precoDoProdutoComOpcoes(e), 1000);
  assert.equal(faixaDoProduto(e.opcoes), 'R$ 10,00');
  assert.equal(faixaDoProduto([...e.opcoes.slice(0, 1), { ...e.opcoes[1], ativo: true }]), 'R$ 10,00 a R$ 20,00');
  assert.equal(erroDasOpcoes(e), null);
  assert.equal(erroDasOpcoes({ ...e, tituloOpcoes: '' }), 'Informe o título da escolha (ex.: Tamanho)');
});

test('subir, descer e tirar mudam só a lista', () => {
  const e = opcoesDoProduto(produto);
  assert.deepEqual(moverOpcao(e.opcoes, 1, -1).map((o) => o.nome), ['Jarra', 'Copo']);
  assert.deepEqual(moverOpcao(e.opcoes, 0, -1).map((o) => o.nome), ['Copo', 'Jarra']);
  assert.deepEqual(tirarOpcao(e.opcoes, 'opcao-1').map((o) => o.nome), ['Jarra']);
});

test('a foto do banco de imagens do Taaki vale no campo da foto', async () => {
  const { fotoValida } = await import('../src/lib/pizza.js');
  assert.equal(fotoValida('/api/publico/catalogo/imagens/3'), true);
  assert.equal(fotoValida('/api/publico/imagens/12'), true);
  assert.equal(fotoValida('/api/publico/catalogo/x'), false);
  assert.equal(fotoValida('http://inseguro.com/a.jpg'), false);
});
