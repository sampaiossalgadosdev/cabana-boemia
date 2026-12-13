import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  errosDasOpcoes,
  faixaDasOpcoes,
  nomeComOpcao,
  opcoesAtivas,
  precoMinimoDasOpcoes,
  problemaNaOpcao,
  temOpcoes,
  textoDaFaixaDasOpcoes,
} from '../src/opcoes.js';
import { agruparItens } from '../src/itens.js';

const copo = { id: 1, nome: 'Copo', precoCentavos: 1000, ativo: true };
const jarra = { id: 2, nome: 'Jarra', precoCentavos: 2000, ativo: true };
const suco = { nome: 'Suco de Abacaxi', tituloOpcoes: 'Tamanho', opcoes: [copo, jarra] };

test('faixa, texto e menor preço só com as opções ativas', () => {
  assert.deepEqual(faixaDasOpcoes([copo, jarra]), { minCentavos: 1000, maxCentavos: 2000 });
  assert.equal(textoDaFaixaDasOpcoes([copo, jarra]), 'R$ 10,00 a R$ 20,00');
  assert.equal(textoDaFaixaDasOpcoes([{ ...copo, precoCentavos: 1200 }, { ...jarra, precoCentavos: 1200 }]), 'R$ 12,00');
  assert.equal(precoMinimoDasOpcoes([{ ...copo, ativo: false }, jarra]), 2000);
  assert.equal(precoMinimoDasOpcoes([]), null);
  assert.deepEqual(opcoesAtivas([copo, { ...jarra, ativo: false }]), [copo]);
  assert.equal(temOpcoes({ opcoes: { titulo: 'Tamanho', itens: [copo] } }), true);
  assert.equal(temOpcoes({ opcoes: null }), false);
  assert.equal(nomeComOpcao('Suco de Abacaxi', 'Jarra'), 'Suco de Abacaxi (Jarra)');
  assert.equal(nomeComOpcao('X Bacon', null), 'X Bacon');
});

test('a escolha é obrigatória e precisa ser uma opção ativa do produto', () => {
  assert.equal(problemaNaOpcao({ produto: suco, opcaoId: 2 }), null);
  assert.equal(problemaNaOpcao({ produto: suco, opcaoId: null }).codigo, 'OPCAO_OBRIGATORIA');
  assert.equal(problemaNaOpcao({ produto: suco, opcaoId: null }).mensagem, 'Escolha tamanho de "Suco de Abacaxi".');
  assert.equal(problemaNaOpcao({ produto: suco, opcaoId: 99 }).codigo, 'OPCAO_INDISPONIVEL');
  assert.equal(problemaNaOpcao({ produto: { ...suco, opcoes: [copo, { ...jarra, ativo: false }] }, opcaoId: 2 }).status, 409);
  assert.equal(problemaNaOpcao({ produto: { ...suco, opcoes: [{ ...copo, ativo: false }] }, opcaoId: null }).codigo, 'OPCAO_INDISPONIVEL');
  const xBacon = { nome: 'X Bacon', tituloOpcoes: null, opcoes: [] };
  assert.equal(problemaNaOpcao({ produto: xBacon, opcaoId: null }), null);
  assert.equal(problemaNaOpcao({ produto: xBacon, opcaoId: 1 }).codigo, 'OPCAO_INVALIDA');
});

test('cadastro: título, 1 a 10 opções sem repetir, preço válido, uma ativa', () => {
  assert.deepEqual(errosDasOpcoes({ titulo: 'Tamanho', itens: [copo, jarra] }), []);
  const campos = (o) => errosDasOpcoes(o).map((e) => e.campo);
  assert.deepEqual(campos({ titulo: ' ', itens: [copo] }), ['opcoes.titulo']);
  assert.deepEqual(campos({ titulo: 'Tamanho', itens: [] }), ['opcoes.itens']);
  assert.deepEqual(campos({ titulo: 'Tamanho', itens: [copo, { ...jarra, nome: ' copo ' }] }), ['opcoes.itens.1.nome']);
  assert.deepEqual(campos({ titulo: 'Tamanho', itens: [{ ...copo, precoCentavos: 0 }] }), ['opcoes.itens.0.precoCentavos']);
  assert.deepEqual(campos({ titulo: 'Tamanho', itens: [{ ...copo, precoCentavos: 10.5 }] }), ['opcoes.itens.0.precoCentavos']);
  assert.deepEqual(campos({ titulo: 'Tamanho', itens: [{ ...copo, ativo: false }] }), ['opcoes.itens']);
  assert.ok(campos({ titulo: 'T', itens: Array.from({ length: 11 }, (_, i) => ({ nome: `O${i}`, precoCentavos: 100 })) }).includes('opcoes.itens'));
});

test('opções diferentes do mesmo produto e mesmo preço não se juntam na comanda nem no cupom', () => {
  const item = (id, opcaoId) => ({ id, produtoId: 7, nome: 'Fanta 2L', quantidade: 1, precoUnitarioCentavos: 1200, totalCentavos: 1200, opcao: { opcaoId, nome: '' } });
  const linhas = agruparItens([item(1, 1), item(2, 2), item(3, 1)]);
  assert.deepEqual(linhas.map((l) => l.ids), [[1, 3], [2]]);
});
