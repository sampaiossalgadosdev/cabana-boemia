import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comoEntra, erroDoMotivo, podeDesvincular, textoDoDesvinculo, textoDoTelefone } from '../src/lib/clientes.js';

test('clientes: como a conta entra e o telefone com a situação', () => {
  assert.equal(comoEntra({ google: true, apple: false, telefone: '43999990001', telefoneVerificado: true }), 'Google · Celular');
  assert.equal(comoEntra({ apple: true, telefone: '43999990001', telefoneVerificado: false }), 'Apple');
  assert.equal(comoEntra({ telefone: '43999990001' }), 'Sem login (cadastro do PDV ou do site)');
  assert.equal(textoDoTelefone({ telefone: '43999990001', telefoneVerificado: true }), '(43) 99999-0001 · verificado');
  assert.equal(textoDoTelefone({ telefone: '43999990001', telefoneVerificado: false }), '(43) 99999-0001 · não verificado');
  assert.equal(textoDoTelefone({ telefone: null }), 'Sem telefone');
});

test('clientes: desvincular exige telefone e motivo de 3 a 300 caracteres', () => {
  assert.equal(podeDesvincular({ telefone: '43999990001' }), true);
  assert.equal(podeDesvincular({ telefone: null }), false);
  assert.match(erroDoMotivo('  a '), /Informe o motivo/);
  assert.match(erroDoMotivo('x'.repeat(301)), /300/);
  assert.equal(erroDoMotivo('Número reciclado'), null);
  assert.match(textoDoDesvinculo({ nome: 'Ana', telefone: '43999990001' }), /Ana perde o telefone \(43\) 99999-0001/);
});
