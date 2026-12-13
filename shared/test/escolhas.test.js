import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alternarEscolha,
  chaveDasEscolhas,
  errosDasEscolhas,
  gruposPendentes,
  nomeComEscolhas,
  problemaNasEscolhas,
  somaDasEscolhas,
  textoDaRegra,
} from '../src/escolhas.js';
import { agruparItens } from '../src/itens.js';

const acucar = { id: 1, titulo: 'Açúcar', minimo: 1, maximo: 1, ativo: true, opcoes: [{ id: 11, nome: 'Com açúcar', precoCentavos: 0 }, { id: 12, nome: 'Sem açúcar', precoCentavos: 0 }, { id: 13, nome: 'Adoçante', precoCentavos: 0, ativo: false }] };
const molhos = { id: 2, titulo: 'Molhos', minimo: 0, maximo: 2, ativo: true, opcoes: [{ id: 21, nome: 'Barbecue', precoCentavos: 100 }, { id: 22, nome: 'Maionese verde', precoCentavos: 0 }, { id: 23, nome: 'Mostarda', precoCentavos: 0 }] };
const produto = { nome: 'Suco de Abacaxi', gruposEscolha: [acucar, molhos] };

test('texto da regra, soma dos acréscimos, nome do item e a chave', () => {
  assert.equal(textoDaRegra({ minimo: 1, maximo: 1 }), 'Escolha 1');
  assert.equal(textoDaRegra({ minimo: 0, maximo: 3 }), 'Escolha até 3');
  assert.equal(textoDaRegra({ minimo: 1, maximo: 3 }), 'Escolha de 1 a 3');
  assert.equal(textoDaRegra({ minimo: 2, maximo: 2 }), 'Escolha 2');
  assert.equal(somaDasEscolhas([{ precoCentavos: 100 }, { precoCentavos: 0 }]), 100);
  assert.equal(nomeComEscolhas('Suco de Abacaxi', 'Jarra', ['Sem açúcar']), 'Suco de Abacaxi (Jarra, Sem açúcar)');
  assert.equal(nomeComEscolhas('X Burguer', null, ['Barbecue', 'Mostarda']), 'X Burguer (Barbecue, Mostarda)');
  assert.equal(nomeComEscolhas('X Bacon', null, []), 'X Bacon');
  assert.equal(chaveDasEscolhas([{ opcaoId: 22 }, { opcaoId: 11 }]), '11,22');
});

test('marcar respeita o máximo (máximo 1 troca a marcada) e os pendentes travam o "Adicionar"', () => {
  const cardapio = [{ ...acucar, itens: acucar.opcoes }, { ...molhos, itens: molhos.opcoes }];
  let m = alternarEscolha([], cardapio[0], 11);
  m = alternarEscolha(m, cardapio[0], 12);
  assert.deepEqual(m, [12], 'máximo 1 troca');
  m = alternarEscolha(m, cardapio[1], 21);
  m = alternarEscolha(m, cardapio[1], 22);
  assert.deepEqual(alternarEscolha(m, cardapio[1], 23), m, 'no máximo, não marca mais');
  assert.deepEqual(alternarEscolha(m, cardapio[1], 21), [12, 22], 'desmarca');
  assert.deepEqual(gruposPendentes(cardapio, []).map((g) => g.titulo), ['Açúcar']);
  assert.deepEqual(gruposPendentes(cardapio, [12]), []);
});

test('conferência das escolhas do item contra o banco', () => {
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [12, 21, 22] }), null);
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [21] }).codigo, 'ESCOLHA_OBRIGATORIA');
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [21] }).mensagem, 'Escolha 1 em "Açúcar" de "Suco de Abacaxi".');
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [11, 12] }).codigo, 'ESCOLHAS_DEMAIS');
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [11, 21, 22, 23] }).codigo, 'ESCOLHAS_DEMAIS');
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [13] }).codigo, 'ESCOLHA_INDISPONIVEL');
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [11, 99] }).codigo, 'ESCOLHA_INVALIDA');
  assert.equal(problemaNasEscolhas({ produto, escolhidas: [11, 11] }).codigo, 'ESCOLHA_INVALIDA');
  // Grupo desativado: o mínimo não vale e a opção dele não pode ser marcada.
  const semAcucar = { ...produto, gruposEscolha: [{ ...acucar, ativo: false }, molhos] };
  assert.equal(problemaNasEscolhas({ produto: semAcucar, escolhidas: [] }), null);
  assert.equal(problemaNasEscolhas({ produto: semAcucar, escolhidas: [11] }).codigo, 'ESCOLHA_INDISPONIVEL');
  assert.equal(problemaNasEscolhas({ produto: { nome: 'X', gruposEscolha: [] }, escolhidas: [] }), null);
});

test('cadastro: até 5 grupos, título e nomes sem repetir, mínimo e máximo coerentes, acréscimo válido', () => {
  const ok = [{ titulo: 'Açúcar', minimo: 1, maximo: 1, itens: [{ nome: 'Com', precoCentavos: 0 }, { nome: 'Sem', precoCentavos: 0 }] }];
  assert.deepEqual(errosDasEscolhas(ok), []);
  const campos = (g) => errosDasEscolhas(g).map((e) => e.campo);
  assert.deepEqual(campos([{ ...ok[0], titulo: '' }]), ['escolhas.0.titulo']);
  assert.deepEqual(campos([ok[0], { ...ok[0] }]), ['escolhas.1.titulo']);
  assert.deepEqual(campos([{ ...ok[0], minimo: 2, maximo: 1 }]), ['escolhas.0.maximo']);
  assert.deepEqual(campos([{ ...ok[0], maximo: 3 }]), ['escolhas.0.maximo'], 'máximo maior que as opções');
  assert.deepEqual(campos([{ ...ok[0], itens: [{ nome: 'Com', precoCentavos: -1 }, { nome: 'Sem', precoCentavos: 0 }] }]), ['escolhas.0.itens.0.precoCentavos']);
  assert.deepEqual(campos([{ ...ok[0], itens: [{ nome: 'Com', precoCentavos: 0 }, { nome: 'com', precoCentavos: 0 }] }]), ['escolhas.0.itens.1.nome']);
  assert.ok(campos(Array.from({ length: 6 }, (_, i) => ({ ...ok[0], titulo: `G${i}` }))).includes('escolhas'));
});

test('itens com escolhas diferentes (mesmo preço) não se juntam na comanda nem no cupom', () => {
  const item = (id, escolha) => ({ id, produtoId: 7, nome: 'Suco', quantidade: 1, precoUnitarioCentavos: 1000, totalCentavos: 1000, escolhas: [{ opcaoId: escolha }] });
  assert.deepEqual(agruparItens([item(1, 11), item(2, 12), item(3, 11)]).map((l) => l.ids), [[1, 3], [2]]);
});
