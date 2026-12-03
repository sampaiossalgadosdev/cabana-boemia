import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enderecoCompleto, errosDoComplemento } from '../src/endereco.js';

test('complemento e referência: os dois com pelo menos 2 caracteres', () => {
  assert.equal(enderecoCompleto({ complemento: 'casa verde', referencia: 'perto da igreja' }), true);
  assert.equal(enderecoCompleto({ complemento: 'ab', referencia: 'cd' }), true);
  assert.equal(enderecoCompleto({ complemento: ' a ', referencia: 'perto da igreja' }), false);
  assert.equal(enderecoCompleto({ complemento: 'casa verde', referencia: null }), false);
  assert.equal(enderecoCompleto(null), false);
  assert.deepEqual(errosDoComplemento({ complemento: 'casa', referencia: 'igreja' }), {});
  assert.deepEqual(Object.keys(errosDoComplemento({ complemento: '', referencia: '' })), ['complemento', 'referencia']);
});
