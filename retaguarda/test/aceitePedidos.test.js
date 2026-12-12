import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACEITE_PEDIDOS, ajudaDoAceite, etiquetaDoAceite, PDV_DO_ACEITE_MANUAL } from '../src/lib/aceitePedidos.js';

test('aceite de pedidos da loja: as duas opções, a ajuda de cada uma e a etiqueta da lista', () => {
  assert.deepEqual(Object.keys(ACEITE_PEDIDOS), ['AUTOMATICO', 'MANUAL']);
  assert.match(ajudaDoAceite('MANUAL'), /15 minutos/);
  assert.match(ajudaDoAceite('MANUAL'), new RegExp(`Taaki PDV ${PDV_DO_ACEITE_MANUAL.replaceAll('.', '\\.')}`));
  assert.match(ajudaDoAceite('AUTOMATICO'), /como sempre/);
  assert.equal(etiquetaDoAceite({ aceitePedidos: 'MANUAL' }), 'aceite manual');
  assert.equal(etiquetaDoAceite({ aceitePedidos: 'AUTOMATICO' }), null);
  assert.equal(etiquetaDoAceite(null), null);
});
