import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODOS_ENTREGA, ajudaDoModoEntrega, avisosDoHibrido, textoDoAceiteDoTermo } from '../src/lib/hibrido.js';
import { textoDaPendencia, textoFinalizar } from '../src/lib/entregas.js';

test('Lojas: os três modos, a ajuda do híbrido (PDV 0.3.27 e o termo) e os avisos da lista', () => {
  assert.deepEqual(Object.keys(MODOS_ENTREGA), ['PROPRIO', 'PLATAFORMA', 'HIBRIDO']);
  assert.match(ajudaDoModoEntrega('HIBRIDO'), /PDV 0\.3\.27/);
  assert.match(ajudaDoModoEntrega('HIBRIDO'), /termo/);
  assert.match(ajudaDoModoEntrega('PLATAFORMA'), /só em dinheiro/);
  assert.match(ajudaDoModoEntrega('PROPRIO'), /Motoboy próprio/);
  assert.deepEqual(avisosDoHibrido({ modoEntrega: 'PROPRIO', mercadoPago: null }), []);
  const avisos = avisosDoHibrido({ modoEntrega: 'HIBRIDO', mercadoPago: null, termoHibrido: null });
  assert.equal(avisos.length, 2);
  assert.match(avisos[1], /Não conectada ao Mercado Pago/);
  assert.deepEqual(avisosDoHibrido({ modoEntrega: 'HIBRIDO', mercadoPago: { status: 'CONECTADA' }, termoHibrido: { atual: true } }), []);
  assert.equal(avisosDoHibrido({ modoEntrega: 'HIBRIDO', mercadoPago: { status: 'EXPIRADA' }, termoHibrido: { atual: true } }).length, 1);
});

test('termo: aceito (quem e quando) ou versão nova para aceitar', () => {
  assert.equal(textoDoAceiteDoTermo(null), null);
  assert.equal(textoDoAceiteDoTermo({ aceitoEm: '2026-12-16T15:00:00Z', por: 'Dono', atual: true }), 'Termo aceito por Dono em 16/12/2026.');
  assert.match(textoDoAceiteDoTermo({ aceitoEm: '2026-12-16T15:00:00Z', por: 'Dono', atual: false }), /O termo mudou/);
});

test('Entregas: dinheiro ou maquininha pendente', () => {
  const e = { dinheiroPendente: true, dinheiroCentavos: 4250, numeroDia: 7, loja: { nome: 'Top Pizza' }, entregador: { nome: 'Marcos' } };
  assert.equal(textoDaPendencia(e), 'Dinheiro pendente: R$ 42,50');
  assert.equal(textoDaPendencia({ ...e, pendencia: 'MAQUININHA' }), 'Maquininha da loja pendente (cobrou R$ 42,50)');
  assert.equal(textoDaPendencia({ ...e, dinheiroPendente: false }), null);
  assert.match(textoFinalizar({ ...e, pendencia: 'MAQUININHA' }), /a maquininha voltou/);
  assert.match(textoFinalizar(e), /dinheiro/);
});
