import test from 'node:test';
import assert from 'node:assert/strict';
import { descontoDoCupom, nomeDoCupom, cupomNoPeriodo, regraValida, reaisCurto } from '../src/cupomLancamento.js';

const regra = { percentual: 7, tetoCentavos: 300 };

test('7% abaixo do teto, meio para cima', () => {
  assert.equal(descontoDoCupom(3000, regra), 210); // R$ 30,00 → R$ 2,10
  assert.equal(descontoDoCupom(1050, regra), 74); // 73,5 → 74
  assert.equal(descontoDoCupom(1049, regra), 73); // 73,43 → 73
  assert.equal(descontoDoCupom(0, regra), 0);
});

test('teto de R$ 3,00 por pedido', () => {
  assert.equal(descontoDoCupom(4286, regra), 300); // 300,02 → teto
  assert.equal(descontoDoCupom(4285, regra), 300); // 299,95 → 300
  assert.equal(descontoDoCupom(10000, regra), 300);
});

test('teto total: o último pedido ganha só o que sobra', () => {
  assert.equal(descontoDoCupom(3000, regra, 1000), 210);
  assert.equal(descontoDoCupom(3000, regra, 150), 150);
  assert.equal(descontoDoCupom(3000, regra, 0), 0);
  assert.equal(descontoDoCupom(3000, regra, -5), 0);
});

test('nunca passa do subtotal', () => {
  assert.equal(descontoDoCupom(5, { percentual: 50, tetoCentavos: 5000 }), 3);
  assert.equal(descontoDoCupom(1, { percentual: 50, tetoCentavos: 5000 }), 1);
});

test('regra fora das faixas', () => {
  assert.equal(regraValida({ percentual: 0, tetoCentavos: 300 }), false);
  assert.equal(regraValida({ percentual: 51, tetoCentavos: 300 }), false);
  assert.equal(regraValida({ percentual: 7, tetoCentavos: 5001 }), false);
  assert.equal(regraValida({ percentual: 7.5, tetoCentavos: 300 }), false);
  assert.throws(() => descontoDoCupom(100, { percentual: 7, tetoCentavos: 0 }), RangeError);
  assert.throws(() => descontoDoCupom(-1, regra), RangeError);
});

test('nome do cupom', () => {
  assert.equal(nomeDoCupom(regra), 'Cupom de lançamento: 7% de desconto, até R$ 3');
  assert.equal(nomeDoCupom({ percentual: 10, tetoCentavos: 350 }), 'Cupom de lançamento: 10% de desconto, até R$ 3,50');
  assert.equal(reaisCurto(5), 'R$ 0,05');
});

test('período [início, fim) e ligado', () => {
  const c = { ativo: true, inicio: '2026-12-11T03:00:00Z', fim: '2026-12-13T03:00:00Z' };
  assert.equal(cupomNoPeriodo(c, new Date('2026-12-11T02:59:59Z')), false);
  assert.equal(cupomNoPeriodo(c, new Date('2026-12-11T03:00:00Z')), true);
  assert.equal(cupomNoPeriodo(c, new Date('2026-12-13T02:59:59Z')), true);
  assert.equal(cupomNoPeriodo(c, new Date('2026-12-13T03:00:00Z')), false);
  assert.equal(cupomNoPeriodo({ ...c, ativo: false }, new Date('2026-12-12T12:00:00Z')), false);
  assert.equal(cupomNoPeriodo({ ativo: true, inicio: null, fim: null }, new Date()), false);
});
