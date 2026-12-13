import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adicionar, conciliar, editar, escolhasDaLinha, opcaoDeAgora, subtotal, carregarCarrinho, salvarCarrinho } from '../src/logica/carrinho.js';
import { corpoDoPedido, itensDoCorpo, aplicarPrecosNovos, repetirPedido } from '../src/logica/pedido.js';
import { gravarMaioridade, maioridadeConfirmada, temBebidaAlcoolica } from '../src/logica/maioridade.js';
import { interpretarErroDoEnvio } from '../src/logica/checkout.js';

const GRUPOS = [
  { id: 1, titulo: 'Açúcar', minimo: 1, maximo: 1, itens: [{ id: 10, nome: 'Com açúcar', precoCentavos: 0 }, { id: 11, nome: 'Adoçante', precoCentavos: 50 }] },
  { id: 2, titulo: 'Extras', minimo: 0, maximo: 2, itens: [{ id: 20, nome: 'Hortelã', precoCentavos: 100 }, { id: 21, nome: 'Gelo', precoCentavos: 0 }] },
];
const suco = { id: 7, nome: 'Suco', precoCentavos: 1000, opcoes: { titulo: 'Tamanho', itens: [{ id: 3, nome: 'Jarra', precoCentavos: 2000 }] }, escolhas: GRUPOS };

function memoria() {
  const m = new Map();
  return { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => void m.set(k, v), removeItem: async (k) => void m.delete(k) };
}

test('linha com escolhas: nome, preço (opção + acréscimos), id e corpo só com os ids', () => {
  const esc = escolhasDaLinha(GRUPOS, [20, 11]);
  assert.deepEqual(esc.map((e) => [e.grupo, e.nome]), [['Açúcar', 'Adoçante'], ['Extras', 'Hortelã']], 'na ordem dos grupos');
  const agora = opcaoDeAgora({ opcao: { opcaoId: 3, nome: 'Jarra' }, escolhas: esc }, suco);
  assert.equal(agora.nome, 'Suco (Jarra, Adoçante, Hortelã)');
  assert.equal(agora.precoCentavos, 2150);
  let itens = adicionar([], { id: 7, nome: agora.nome, precoCentavos: agora.precoCentavos }, 2, '', [], null, agora.opcao, agora.escolhas);
  itens = adicionar(itens, { id: 7, nome: 'Suco (Jarra, Com açúcar)', precoCentavos: 2000 }, 1, '', [], null, agora.opcao, escolhasDaLinha(GRUPOS, [10]));
  assert.equal(itens.length, 2, 'escolhas diferentes = linhas diferentes');
  assert.equal(subtotal(itens[0]), 4300);
  assert.deepEqual(itensDoCorpo(itens)[0], { produtoId: 7, quantidade: 2, opcaoId: 3, escolhas: [11, 20] });
  // Editar para outras escolhas que já existem numa linha: as duas se juntam.
  const juntou = editar(itens, itens[0].id, { quantidade: 2, observacao: '', escolhas: escolhasDaLinha(GRUPOS, [10]), nome: 'Suco (Jarra, Com açúcar)', precoCentavos: 2000 });
  assert.equal(juntou.length, 1);
  assert.equal(juntou[0].quantidade, 3);
});

test('conciliação: escolha fora do ar ou grupo obrigatório novo tiram a linha; acréscimo novo muda o preço', async () => {
  const esc = escolhasDaLinha(GRUPOS, [11]);
  const itens = adicionar([], { id: 7, nome: 'Suco (Jarra, Adoçante)', precoCentavos: 2050 }, 1, '', [], null, { opcaoId: 3, nome: 'Jarra' }, esc);
  const caro = { ...suco, escolhas: [{ ...GRUPOS[0], itens: [GRUPOS[0].itens[0], { id: 11, nome: 'Adoçante', precoCentavos: 80 }] }, GRUPOS[1]] };
  const r = conciliar(itens, [{ produtos: [caro] }]);
  assert.equal(r.itens[0].precoCentavos, 2080);
  assert.equal(r.precosAlterados.length, 1);
  const semAdocante = { ...suco, escolhas: [{ ...GRUPOS[0], itens: [GRUPOS[0].itens[0]] }] };
  assert.deepEqual(conciliar(itens, [{ produtos: [semAdocante] }]).itens, []);
  const novoObrigatorio = { ...suco, escolhas: [...GRUPOS, { id: 3, titulo: 'Copo', minimo: 1, maximo: 1, itens: [{ id: 30, nome: 'Plástico', precoCentavos: 0 }] }] };
  assert.deepEqual(conciliar(itens, [{ produtos: [novoObrigatorio] }]).itens, []);
  // Sacola salva volta com as escolhas; escolha salva com formato errado tira só a linha.
  const st = memoria();
  await salvarCarrinho(itens, st);
  assert.deepEqual((await carregarCarrinho(st))[0].escolhas, esc);
  await salvarCarrinho([{ ...itens[0], escolhas: [{ opcaoId: 'x' }] }], st);
  assert.deepEqual(await carregarCarrinho(st), []);
});

test('409 e repetir: acréscimo de agora; repetir pedido refaz as escolhas pelo cardápio', () => {
  const esc = escolhasDaLinha(GRUPOS, [11]);
  const itens = adicionar([], { id: 7, nome: 'Suco (Jarra, Adoçante)', precoCentavos: 2050 }, 1, '', [], null, { opcaoId: 3, nome: 'Jarra' }, esc);
  const novo = [{ produtoId: 7, nome: 'Suco', precoUnitarioCentavos: 2000, adicionais: [], opcoes: [{ id: 3, nome: 'Jarra', precoCentavos: 2200 }], escolhas: [{ ...GRUPOS[0], itens: [GRUPOS[0].itens[0], { id: 11, nome: 'Adoçante', precoCentavos: 100 }] }] }];
  const { itens: atual } = aplicarPrecosNovos(itens, novo);
  assert.equal(atual[0].precoCentavos, 2300);
  const pedido = { itens: [{ produtoId: 7, nome: 'Suco (Jarra, Adoçante)', quantidade: 1, opcao: { opcaoId: 3, nome: 'Jarra' }, escolhas: [{ opcaoId: 11, grupo: 'Açúcar', nome: 'Adoçante', precoCentavos: 50 }] }] };
  const r = repetirPedido([], pedido, [{ produtos: [suco] }]);
  assert.equal(r.adicionados, 1);
  assert.equal(r.itens[0].nome, 'Suco (Jarra, Adoçante)');
});

test('bebida alcoólica: uma confirmação por aparelho, a sacola sabe e o corpo leva a declaração', async () => {
  const st = memoria();
  assert.equal(await maioridadeConfirmada(st), false);
  await gravarMaioridade(st);
  assert.equal(await maioridadeConfirmada(st), true);
  const produtos = new Map([[1, { id: 1, alcoolico: true }], [2, { id: 2, alcoolico: false }]]);
  assert.equal(temBebidaAlcoolica([{ produtoId: 2 }], produtos), false);
  assert.equal(temBebidaAlcoolica([{ produtoId: 2 }, { produtoId: 1 }], produtos), true);
  const corpo = corpoDoPedido([], { enderecoId: 1, formaPagamento: 'PIX', maioridadeConfirmada: true });
  assert.equal(corpo.maioridadeConfirmada, true);
  assert.equal('maioridadeConfirmada' in corpoDoPedido([], { enderecoId: 1, formaPagamento: 'PIX' }), false);
  const erro = Object.assign(new Error('Bebida alcoólica só para maiores de 18 anos.'), { status: 422, codigo: 'MAIORIDADE_NAO_CONFIRMADA' });
  assert.equal(interpretarErroDoEnvio(erro, { itens: [] }).acao, 'cardapio');
});
