import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarCobertura } from '../src/logica/cobertura.js';

test('cobertura: coberta enquanto alguma camada está aberta; fechar duas vezes não desconta de novo', () => {
  const c = criarCobertura();
  const avisos = [];
  c.assinar(() => avisos.push(c.coberta()));
  assert.equal(c.coberta(), false);
  const fecharA = c.cobrir();
  const fecharB = c.cobrir();
  assert.equal(c.coberta(), true);
  fecharA();
  fecharA();
  assert.equal(c.coberta(), true, 'a outra camada continua aberta');
  fecharB();
  assert.equal(c.coberta(), false);
  assert.deepEqual(avisos, [true, true, true, false]);
});
