import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adicionarProduto, atualizarPrecos, consolidar, itensParaApi, temOpcoes, totais } from '../src/renderer/src/lib/lancamento.js';
import { adicionarQuantidade } from '../src/renderer/src/lib/novoPedido.js';
import { precoNoBotao } from '../src/renderer/src/lib/pizza.js';
import { itemComandaParaApi, pedidoParaApi } from '../src/main/ipc.js';

/**
 * Escolha obrigatória no PDV (ex.: suco Copo R$ 10 / Jarra R$ 20): o toque abre a escolha; a linha
 * leva a opção (nome e preço dela), opções diferentes não se juntam e o corpo leva só o `opcaoId`.
 */
const suco = {
  id: 7,
  nome: 'Suco de Abacaxi',
  precoCentavos: 1000,
  saldo: null,
  disponivelHoje: true,
  opcoes: { titulo: 'Tamanho', itens: [{ id: 1, nome: 'Copo', precoCentavos: 1000 }, { id: 2, nome: 'Jarra', precoCentavos: 2000 }] },
};
const formatar = (c) => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`;

test('sem a escolha o toque não lança; com ela, a linha da opção (opções diferentes, linhas diferentes)', () => {
  assert.equal(temOpcoes(suco), true);
  assert.deepEqual(adicionarProduto([], suco), [], 'sem escolha não entra');
  let linhas = adicionarProduto([], suco, { opcaoId: 2, nome: 'Jarra' });
  linhas = adicionarProduto(linhas, suco, { opcaoId: 2, nome: 'Jarra' });
  linhas = adicionarQuantidade(linhas, suco, 2, { opcaoId: 1, nome: 'Copo' }).linhas;
  assert.deepEqual(linhas.map((l) => [l.nome, l.quantidade, l.precoCentavos]), [['Suco de Abacaxi (Jarra)', 2, 2000], ['Suco de Abacaxi (Copo)', 2, 1000]]);
  assert.equal(totais(linhas).subtotalCentavos, 6000);
  assert.equal(consolidar(linhas).length, 2);
  assert.deepEqual(itensParaApi(linhas), [
    { produtoId: 7, quantidade: 2, observacao: null, opcaoId: 2 },
    { produtoId: 7, quantidade: 2, observacao: null, opcaoId: 1 },
  ]);
  // Opção que não é do produto: não entra.
  assert.deepEqual(adicionarProduto([], suco, { opcaoId: 99, nome: 'X' }), []);
});

test('o botão mostra a faixa; o preço novo da opção chega pelo cardápio recarregado', () => {
  assert.equal(precoNoBotao(suco, null, formatar), 'R$ 10,00 a R$ 20,00');
  const linhas = adicionarProduto([], suco, { opcaoId: 2, nome: 'Jarra' });
  const novo = { ...suco, opcoes: { ...suco.opcoes, itens: [suco.opcoes.itens[0], { id: 2, nome: 'Jarra', precoCentavos: 2200 }] } };
  assert.equal(atualizarPrecos(linhas, new Map([[7, novo]]))[0].precoCentavos, 2200);
  const semJarra = { ...suco, opcoes: { ...suco.opcoes, itens: [suco.opcoes.itens[0]] } };
  assert.equal(atualizarPrecos(linhas, new Map([[7, semJarra]]))[0].precoCentavos, 2000, 'a que saiu fica (a API recusa)');
});

test('main: o opcaoId passa para a API (inteiro positivo), no pedido e na comanda', () => {
  const pedido = pedidoParaApi({ clienteId: 1, enderecoId: 2, formaPagamento: 'PIX', itens: [{ produtoId: 7, quantidade: 1, opcaoId: 2, precoCentavos: 1 }] });
  assert.deepEqual(pedido.itens[0], { produtoId: 7, quantidade: 1, observacao: null, opcaoId: 2 });
  assert.deepEqual(itemComandaParaApi({ produtoId: 7, quantidade: 1, opcaoId: 1 }), { produtoId: 7, quantidade: 1, opcaoId: 1 });
  assert.throws(() => itemComandaParaApi({ produtoId: 7, opcaoId: 'x' }));
});
