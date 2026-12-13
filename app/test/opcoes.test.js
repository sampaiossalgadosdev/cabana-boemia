import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adicionar, carregarCarrinho, conciliar, editar, opcaoDeAgora, salvarCarrinho, subtotal } from '../src/logica/carrinho.js';
import { aplicarPrecosNovos, itensDoCorpo, repetirPedido } from '../src/logica/pedido.js';
import { sugestoes } from '../src/logica/sacola.js';
import { CARDAPIO_MUDOU } from '../src/logica/checkout.js';

/**
 * Escolha obrigatória (ex.: suco Copo R$ 10 / Jarra R$ 20) na sacola do app: a linha guarda a opção,
 * o nome e o preço são os dela, opções diferentes não se juntam, o corpo leva só o `opcaoId` e o
 * cardápio novo tira a linha cuja opção saiu do ar.
 */
const suco = {
  id: 7,
  nome: 'Suco de Abacaxi',
  precoCentavos: 1000,
  tipoPreco: 'UNIDADE',
  adicionais: [],
  opcoes: { titulo: 'Tamanho', itens: [{ id: 1, nome: 'Copo', precoCentavos: 1000 }, { id: 2, nome: 'Jarra', precoCentavos: 2000 }] },
};
const jarra = { opcaoId: 2, nome: 'Jarra' };
const copo = { opcaoId: 1, nome: 'Copo' };
const linhaJarra = { id: 7, nome: 'Suco de Abacaxi (Jarra)', precoCentavos: 2000 };
const cardapio = (produtos) => [{ id: 1, nome: 'Sucos', produtos }];

test('a linha guarda a opção; copo e jarra são linhas diferentes; a mesma opção soma', () => {
  let itens = adicionar([], linhaJarra, 1, '', [], null, jarra);
  itens = adicionar(itens, { id: 7, nome: 'Suco de Abacaxi (Copo)', precoCentavos: 1000 }, 1, '', [], null, copo);
  itens = adicionar(itens, linhaJarra, 2, '', [], null, jarra);
  assert.equal(itens.length, 2);
  assert.deepEqual(itens.map((i) => [i.nome, i.quantidade, i.opcao.nome]), [['Suco de Abacaxi (Jarra)', 3, 'Jarra'], ['Suco de Abacaxi (Copo)', 1, 'Copo']]);
  assert.equal(subtotal(itens[0]), 6000);
  assert.deepEqual(itensDoCorpo(itens), [
    { produtoId: 7, quantidade: 3, opcaoId: 2 },
    { produtoId: 7, quantidade: 1, opcaoId: 1 },
  ]);
});

test('editar troca a opção (com o nome e o preço) e junta com a linha igual', () => {
  let itens = adicionar([], linhaJarra, 1, '', [], null, jarra);
  itens = adicionar(itens, { id: 7, nome: 'Suco de Abacaxi (Copo)', precoCentavos: 1000 }, 1, '', [], null, copo);
  const daJarra = itens[0].id;
  itens = editar(itens, daJarra, { quantidade: 1, observacao: '', opcao: copo, nome: 'Suco de Abacaxi (Copo)', precoCentavos: 1000 });
  assert.deepEqual(itens.map((i) => [i.nome, i.quantidade, i.precoCentavos]), [['Suco de Abacaxi (Copo)', 2, 1000]]);
});

test('conciliação: preço novo da opção atualiza; opção desativada ou escolha nova tira a linha', () => {
  const itens = adicionar([], linhaJarra, 1, '', [], null, jarra);
  const maisCara = { ...suco, opcoes: { ...suco.opcoes, itens: [suco.opcoes.itens[0], { id: 2, nome: 'Jarra', precoCentavos: 2200 }] } };
  const r = conciliar(itens, cardapio([maisCara]));
  assert.equal(r.itens[0].precoCentavos, 2200);
  assert.deepEqual(r.precosAlterados, [{ nome: 'Suco de Abacaxi (Jarra)', de: 2000, para: 2200 }]);

  const semJarra = { ...suco, opcoes: { ...suco.opcoes, itens: [suco.opcoes.itens[0]] } };
  const r2 = conciliar(itens, cardapio([semJarra]));
  assert.deepEqual(r2.itens, []);
  assert.deepEqual(r2.removidos, ['Suco de Abacaxi (Jarra)']);

  // Linha sem opção (sacola antiga) num produto que passou a pedir a escolha: sai.
  const semOpcao = adicionar([], { id: 7, nome: 'Suco de Abacaxi', precoCentavos: 1000 }, 1);
  assert.deepEqual(conciliar(semOpcao, cardapio([suco])).itens, []);
  // Produto sem opções continua igual.
  const xBacon = { id: 9, nome: 'X Bacon', precoCentavos: 1800, adicionais: [], opcoes: null };
  const lanche = adicionar([], xBacon, 1);
  assert.equal(conciliar(lanche, cardapio([xBacon])).mudou, false);
  assert.deepEqual(opcaoDeAgora({ opcao: null }, xBacon), { opcao: null, escolhas: [], nome: 'X Bacon', precoCentavos: 1800 });
});

test('repetir pedido: a mesma opção com o preço de agora; opção fora do ar = indisponível', () => {
  const pedido = { itens: [{ produtoId: 7, nome: 'Suco de Abacaxi (Jarra)', quantidade: 2, opcao: { opcaoId: 2, nome: 'Jarra' }, adicionais: [] }] };
  const r = repetirPedido([], pedido, cardapio([suco]));
  assert.deepEqual(r.itens.map((i) => [i.nome, i.precoCentavos, i.quantidade, i.opcao.opcaoId]), [['Suco de Abacaxi (Jarra)', 2000, 2, 2]]);
  const semJarra = { ...suco, opcoes: { ...suco.opcoes, itens: [suco.opcoes.itens[0]] } };
  const r2 = repetirPedido([], pedido, cardapio([semJarra]));
  assert.deepEqual(r2.indisponiveis, ['Suco de Abacaxi (Jarra)']);
});

test('409 PRECO_ALTERADO: o preço de agora da opção da linha', () => {
  const itens = adicionar([], linhaJarra, 1, '', [], null, jarra);
  const r = aplicarPrecosNovos(itens, [{ produtoId: 7, nome: 'Suco de Abacaxi', precoUnitarioCentavos: 1000, opcoes: [{ id: 1, nome: 'Copo', precoCentavos: 1000 }, { id: 2, nome: 'Jarra', precoCentavos: 2500 }] }]);
  assert.equal(r.itens[0].precoCentavos, 2500);
  assert.deepEqual(r.alterados, [{ nome: 'Suco de Abacaxi (Jarra)', de: 2000, para: 2500 }]);
  assert.ok(CARDAPIO_MUDOU.has('OPCAO_INDISPONIVEL') && CARDAPIO_MUDOU.has('OPCAO_OBRIGATORIA'));
});

test('sacola salva guarda a opção; opção corrompida tira só a linha', async () => {
  const memoria = new Map();
  const storage = { getItem: async (k) => memoria.get(k) ?? null, setItem: async (k, v) => memoria.set(k, v) };
  const itens = adicionar([], linhaJarra, 1, '', [], null, jarra);
  await salvarCarrinho([...itens, { ...itens[0], produtoId: 8, opcao: { opcaoId: 'x' } }], storage);
  const lidos = await carregarCarrinho(storage);
  assert.deepEqual(lidos.map((i) => [i.produtoId, i.opcao]), [[7, jarra]]);
});

test('"Peça também" não sugere produto com escolha obrigatória (precisa escolher)', () => {
  const agua = { id: 3, nome: 'Água', precoCentavos: 400, tipoPreco: 'UNIDADE', categoria: 'Bebidas', opcoes: null };
  const sucoBebida = { ...suco, categoria: 'Bebidas' };
  const r = sugestoes({ aberto: true, categorias: [{ id: 1, nome: 'Bebidas', produtos: [agua, sucoBebida] }] }, []);
  assert.deepEqual(r.map((p) => p.nome), ['Água']);
});
