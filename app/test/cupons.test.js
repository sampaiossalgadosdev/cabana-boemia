import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ERROS_DE_CUPOM,
  avisoCupomRecusado,
  cupomEscolhidoNaSacola,
  cuponsParaASacola,
  disponiveis,
  interpretarErroDoResgate,
  textoDisponiveis,
} from '../src/logica/cupons.js';
import { resumoDaSacola } from '../src/logica/sacola.js';
import { corpoDoPedido } from '../src/logica/pedido.js';
import { interpretarErroDoEnvio } from '../src/logica/checkout.js';
import { ErroApi } from '../src/lib/api.js';

const inicio = '2026-12-20T03:00:00.000Z';
const fim = '2027-01-01T03:00:00.000Z';
const agora = new Date('2026-12-22T15:00:00Z');
const base = { ativo: true, inicio, fim, pedidoId: null, situacao: 'DISPONIVEL', tetoCentavos: null, percentual: null, valorCentavos: null };
const carteira = [
  { ...base, id: 1, codigo: 'DEZ', tipo: 'VALOR', valorCentavos: 1000, minimoCentavos: 3000 },
  { ...base, id: 2, codigo: 'CINCO', tipo: 'VALOR', valorCentavos: 500, minimoCentavos: 0 },
  { ...base, id: 3, codigo: 'QUINZE', tipo: 'PERCENTUAL', percentual: 15, tetoCentavos: 800, minimoCentavos: 0 },
  { ...base, id: 4, codigo: 'VELHO', tipo: 'VALOR', valorCentavos: 900, minimoCentavos: 0, situacao: 'VENCIDO' },
];

test('só os disponíveis vão para a sacola; os que servem primeiro, o maior desconto no topo', () => {
  assert.deepEqual(disponiveis(carteira).map((c) => c.id), [1, 2, 3]);
  const lista = cuponsParaASacola(carteira, 2000, agora);
  assert.deepEqual(lista.map((c) => c.codigo), ['CINCO', 'QUINZE', 'DEZ']);
  assert.equal(lista[0].descontoCentavos, 500);
  assert.equal(lista[1].descontoCentavos, 300); // 15% de R$ 20
  assert.match(lista[2].motivo, /Pedido mínimo de R\$ 30,00/);
  assert.equal(lista[2].descontoCentavos, 0);
  const grande = cuponsParaASacola(carteira, 10000, agora);
  assert.deepEqual(grande.map((c) => [c.codigo, c.descontoCentavos]), [['DEZ', 1000], ['QUINZE', 800], ['CINCO', 500]]);
});

test('cupom escolhido na sacola: desconto, motivo e o que saiu da carteira', () => {
  assert.deepEqual(cupomEscolhidoNaSacola(carteira, 1, 4000, agora), { id: 1, codigo: 'DEZ', nome: 'Cupom DEZ', descontoCentavos: 1000, motivo: null });
  const abaixo = cupomEscolhidoNaSacola(carteira, 1, 2500, agora);
  assert.equal(abaixo.descontoCentavos, 0);
  assert.match(abaixo.motivo, /faltam R\$ 5,00/);
  assert.equal(cupomEscolhidoNaSacola(carteira, 4, 4000, agora), null, 'vencido não vale');
  assert.equal(cupomEscolhidoNaSacola(carteira, 99, 4000, agora), null);
  assert.equal(cupomEscolhidoNaSacola(carteira, null, 4000, agora), null);
});

test('resumo da sacola: o cupom escolhido no lugar do de lançamento', () => {
  const itens = [{ id: 'a', produtoId: 1, nome: 'X', precoCentavos: 2000, quantidade: 2, observacao: '' }];
  const lancamento = { nome: 'Cupom de lançamento: 7% de desconto, até R$ 3', percentual: 7, tetoCentavos: 300 };
  const so = resumoDaSacola(itens, { taxaBairroCentavos: 500, cupom: lancamento });
  assert.equal(so.cupom.descontoCentavos, 280);
  const escolhido = cupomEscolhidoNaSacola(carteira, 1, 4000, agora);
  const r = resumoDaSacola(itens, { taxaBairroCentavos: 500, cupom: lancamento, cupomEscolhido: escolhido });
  assert.deepEqual(r.cupom, { nome: 'Cupom DEZ', descontoCentavos: 1000 });
  assert.equal(r.totalCentavos, 4000 + 500 - 1000);
  const semValer = resumoDaSacola(itens, { taxaBairroCentavos: 500, cupomEscolhido: { nome: 'Cupom DEZ', descontoCentavos: 0, motivo: 'x' } });
  assert.equal(semValer.cupom, null);
  assert.equal(semValer.totalCentavos, 4500);
});

test('corpo do pedido leva só o id do cupom', () => {
  const itens = [{ id: 'a', produtoId: 1, nome: 'X', precoCentavos: 2000, quantidade: 1, observacao: '' }];
  assert.equal(corpoDoPedido(itens, { enderecoId: 3, formaPagamento: 'PIX', cupomId: 7 }).cupomId, 7);
  assert.equal('cupomId' in corpoDoPedido(itens, { enderecoId: 3, formaPagamento: 'PIX' }), false);
});

test('erros: cupom que não vale mais no envio e o resgate', () => {
  for (const codigo of ['CUPOM_USADO', 'CUPOM_VENCIDO', 'CUPOM_PEDIDO_MINIMO', 'CUPOM_INVALIDO']) {
    assert.ok(ERROS_DE_CUPOM.has(codigo));
    const r = interpretarErroDoEnvio(new ErroApi(422, { mensagem: 'O cupom DEZ já foi usado.', codigo }), { itens: [], taxaBairroCentavos: 0, taxaEntregaCentavos: 0 });
    assert.equal(r.acao, 'cupom');
    assert.match(r.mensagem, /O cupom saiu do pedido/);
  }
  assert.equal(interpretarErroDoResgate(new ErroApi(422, { mensagem: 'x', codigo: 'TELEFONE_NAO_VERIFICADO' })).acao, 'verificar');
  assert.equal(interpretarErroDoResgate(new ErroApi(409, { mensagem: 'Os cupons BAILE10 acabaram.', codigo: 'CUPOM_ESGOTADO' })).mensagem, 'Os cupons BAILE10 acabaram.');
  assert.match(interpretarErroDoResgate(new ErroApi(429, { mensagem: 'x' })).mensagem, /Muitos códigos/);
  assert.match(interpretarErroDoResgate(new TypeError('fetch failed')).mensagem, /conexão/);
  assert.equal(textoDisponiveis(1), '1 cupom disponível');
  assert.equal(textoDisponiveis(3), '3 cupons disponíveis');
  assert.equal(avisoCupomRecusado({ mensagem: 'O cupom DEZ venceu.' }), 'O cupom DEZ venceu. O pedido segue sem o cupom.');
  assert.equal(avisoCupomRecusado(null), '');
});
