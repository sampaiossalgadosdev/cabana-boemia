import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formularioDoTurno, taxasParaApi, mudouOTurno, todosCom, resumoPorTurno, textoPadrao } from '../src/lib/taxaTurno.js';

const turnos = [
  { id: 1, nome: 'Almoço' },
  { id: 2, nome: 'Lanches' },
];
const bairros = [
  {
    id: 10,
    nome: 'Centro',
    taxaCentavos: 500,
    taxasPorTurno: [{ turnoId: 1, taxaCentavos: 0 }],
  },
  { id: 11, nome: 'Vila Rural', taxaCentavos: 800, taxasPorTurno: [] },
  {
    id: 12,
    nome: 'Sítio',
    taxaCentavos: 1200,
    taxasPorTurno: [
      { turnoId: 1, taxaCentavos: 1000 },
      { turnoId: 9, taxaCentavos: 1 },
    ],
  },
];

test('formulário do turno: a taxa própria ou null (segue a padrão)', () => {
  assert.deepEqual(formularioDoTurno(bairros, 1), {
    10: 0,
    11: null,
    12: 1000,
  });
  assert.deepEqual(formularioDoTurno(bairros, 2), {
    10: null,
    11: null,
    12: null,
  });
});

test('corpo do PUT: só os bairros com taxa própria (o zero conta)', () => {
  assert.deepEqual(taxasParaApi({ 10: 0, 11: null, 12: 1000 }), [
    { bairroId: 10, taxaCentavos: 0 },
    { bairroId: 12, taxaCentavos: 1000 },
  ]);
  assert.deepEqual(taxasParaApi({ 10: null }), []);
});

test('mudou: compara com o gravado', () => {
  assert.equal(mudouOTurno(bairros, 1, { 10: 0, 11: null, 12: 1000 }), false);
  assert.equal(mudouOTurno(bairros, 1, { 10: 0, 11: 0, 12: 1000 }), true);
  assert.equal(mudouOTurno(bairros, 1, { 10: null, 11: null, 12: 1000 }), true);
});

test('grátis em todos e o resumo na tabela', () => {
  assert.deepEqual(todosCom(bairros, 0), { 10: 0, 11: 0, 12: 0 });
  assert.deepEqual(resumoPorTurno(bairros[0], turnos), ['Almoço: Grátis']);
  assert.deepEqual(resumoPorTurno(bairros[1], turnos), []);
  assert.deepEqual(resumoPorTurno(bairros[2], turnos), ['Almoço: R$ 10,00'], 'turno que não existe mais fica de fora');
  assert.equal(textoPadrao(500), 'Padrão: R$ 5,00');
  assert.equal(textoPadrao(0), 'Padrão: Grátis');
});
