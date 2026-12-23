import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizarCodigo,
  codigoValido,
  descontoDoCupom,
  nomeDoCupom,
  textoDoValor,
  textoDasRegras,
  situacaoDoCupom,
  motivoIndisponivel,
  errosDoCupom,
  reais,
  reaisCurto,
  dataCurta,
} from '../src/cupons.js';

const inicio = '2026-12-20T03:00:00.000Z';
const fim = '2027-01-01T02:59:00.000Z'; // 31/12 23:59 em Brasília
const valor = { codigo: 'BAILE10', tipo: 'VALOR', valorCentavos: 1000, minimoCentavos: 3000, ativo: true, inicio, fim, pedidoId: null };
const pct = { codigo: 'TAAKI15', tipo: 'PERCENTUAL', percentual: 15, tetoCentavos: 800, minimoCentavos: 0, ativo: true, inicio, fim, pedidoId: null };

test('código: maiúsculas, sem acento, espaço nem pontuação', () => {
  assert.equal(normalizarCodigo(' baile-10 '), 'BAILE10');
  assert.equal(normalizarCodigo('Ação 5'), 'ACAO5');
  assert.equal(normalizarCodigo(null), '');
  assert.equal(codigoValido('BAILE10'), true);
  assert.equal(codigoValido('AB'), false);
  assert.equal(codigoValido('A'.repeat(21)), false);
  assert.equal(codigoValido('baile10'), false);
});

test('valor fixo: só sobre os produtos, nunca passa do subtotal, 0 abaixo do mínimo', () => {
  assert.equal(descontoDoCupom(4000, valor), 1000);
  assert.equal(descontoDoCupom(3000, valor), 1000); // no mínimo exato vale
  assert.equal(descontoDoCupom(2999, valor), 0);
  assert.equal(descontoDoCupom(500, { ...valor, minimoCentavos: 0 }), 500);
  assert.throws(() => descontoDoCupom(-1, valor), RangeError);
});

test('porcentagem: meio para cima e o teto', () => {
  assert.equal(descontoDoCupom(1000, pct), 150);
  assert.equal(descontoDoCupom(1003, pct), 150); // 150,45 → 150
  assert.equal(descontoDoCupom(1010, pct), 152); // 151,5 → 152
  assert.equal(descontoDoCupom(10000, pct), 800); // 1500 → teto 800
  assert.equal(descontoDoCupom(10000, { ...pct, tetoCentavos: null }), 1500);
  assert.equal(descontoDoCupom(5000, { ...pct, percentual: 100, tetoCentavos: null }), 5000);
});

test('textos', () => {
  assert.equal(nomeDoCupom(valor), 'Cupom BAILE10');
  assert.equal(textoDoValor(valor), 'R$ 10');
  assert.equal(textoDoValor({ ...valor, valorCentavos: 550 }), 'R$ 5,50');
  assert.equal(textoDoValor(pct), '15%');
  assert.equal(reais(123456), 'R$ 1.234,56');
  assert.equal(reaisCurto(300), 'R$ 3');
  assert.equal(dataCurta(fim), '31/12 às 23:59');
  assert.deepEqual(textoDasRegras(valor), ['Pedido mínimo R$ 30,00 em produtos', 'Válido até 31/12 às 23:59']);
  assert.deepEqual(textoDasRegras(pct), ['Até R$ 8,00 de desconto', 'Sem pedido mínimo', 'Válido até 31/12 às 23:59']);
});

test('situação na carteira', () => {
  const agora = new Date('2026-12-25T12:00:00Z');
  assert.equal(situacaoDoCupom(valor, agora), 'DISPONIVEL');
  assert.equal(situacaoDoCupom({ ...valor, pedidoId: 9 }, agora), 'USADO');
  assert.equal(situacaoDoCupom({ ...valor, ativo: false }, agora), 'DESATIVADO');
  assert.equal(situacaoDoCupom(valor, new Date(fim)), 'VENCIDO'); // fim exclusivo
  assert.equal(situacaoDoCupom(valor, new Date('2026-12-19T12:00:00Z')), 'AINDA_NAO');
});

test('motivo para não servir no pedido', () => {
  const agora = new Date('2026-12-25T12:00:00Z');
  assert.equal(motivoIndisponivel(valor, { subtotalCentavos: 3500, agora }), null);
  const m = motivoIndisponivel(valor, { subtotalCentavos: 2500, agora });
  assert.equal(m.codigo, 'CUPOM_PEDIDO_MINIMO');
  assert.match(m.mensagem, /faltam R\$ 5,00/);
  assert.equal(motivoIndisponivel({ ...valor, pedidoId: 3 }, { subtotalCentavos: 9000, agora }).codigo, 'CUPOM_USADO');
  assert.equal(motivoIndisponivel(valor, { subtotalCentavos: 9000, agora: new Date(fim) }).codigo, 'CUPOM_VENCIDO');
  assert.equal(motivoIndisponivel({ ...valor, ativo: false }, { subtotalCentavos: 9000, agora }).codigo, 'CUPOM_ENCERRADO');
});

test('formulário do ADMIN', () => {
  const base = { codigo: 'BAILE10', tipo: 'VALOR', valorCentavos: 1000, minimoCentavos: 0, quantidade: 20, inicio, fim };
  assert.deepEqual(errosDoCupom(base), {});
  assert.deepEqual(errosDoCupom({ ...base, tipo: 'PERCENTUAL', percentual: 10, tetoCentavos: null }), {});
  assert.ok(errosDoCupom({ ...base, codigo: 'ab' }).codigo);
  assert.ok(errosDoCupom({ ...base, valorCentavos: 0 }).valorCentavos);
  assert.ok(errosDoCupom({ ...base, tipo: 'PERCENTUAL', percentual: 101 }).percentual);
  assert.ok(errosDoCupom({ ...base, quantidade: 0 }).quantidade);
  assert.ok(errosDoCupom({ ...base, fim: inicio }).fim);
  assert.ok(errosDoCupom({ ...base, inicio: null }).inicio);
  assert.ok(errosDoCupom({ ...base, tipo: 'OUTRO' }).tipo);
});
