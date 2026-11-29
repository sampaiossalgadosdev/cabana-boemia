import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORIGENS, NOME_ORIGEM, NOME_ORIGEM_CURTO, origemDoPedido, nomeDaOrigem } from '../src/origem.js';

test('origem pelo canal e pela retirada no balcão', () => {
  assert.equal(origemDoPedido({ canal: 'APP' }), 'APP');
  assert.equal(origemDoPedido({ canal: 'SITE' }), 'SITE');
  assert.equal(origemDoPedido({ canal: 'WHATSAPP', retirarNoBalcao: false }), 'PDV_DELIVERY');
  assert.equal(origemDoPedido({ canal: 'WHATSAPP' }), 'PDV_DELIVERY');
  assert.equal(origemDoPedido({ canal: 'WHATSAPP', encomenda: true, retirarNoBalcao: false }), 'PDV_DELIVERY');
  assert.equal(origemDoPedido({ canal: 'WHATSAPP', encomenda: true, retirarNoBalcao: true }), 'PDV_BALCAO');
  assert.equal(origemDoPedido({ canal: 'SALAO' }), 'SALAO');
});

test('canal desconhecido ou pedido vazio = null', () => {
  assert.equal(origemDoPedido({ canal: 'OUTRO' }), null);
  assert.equal(origemDoPedido(null), null);
  assert.equal(nomeDaOrigem({ canal: 'OUTRO' }), 'OUTRO');
  assert.equal(nomeDaOrigem(null), '');
});

test('nomes completo e curto', () => {
  assert.deepEqual(ORIGENS, ['APP', 'SITE', 'PDV_DELIVERY', 'PDV_BALCAO', 'SALAO']);
  for (const o of ORIGENS) assert.ok(NOME_ORIGEM[o] && NOME_ORIGEM_CURTO[o]);
  assert.equal(nomeDaOrigem({ canal: 'WHATSAPP', retirarNoBalcao: true }), 'PDV – Balcão/Retirada');
  assert.equal(nomeDaOrigem({ canal: 'WHATSAPP', retirarNoBalcao: true }, { curto: true }), 'PDV – Balcão');
  assert.equal(nomeDaOrigem({ canal: 'APP' }), 'App');
});

test('a origem que a API mandou vale; inválida cai no canal', () => {
  assert.equal(nomeDaOrigem({ canal: 'SITE', origem: 'APP' }), 'App');
  assert.equal(nomeDaOrigem({ canal: 'SITE', origem: 'XYZ' }), 'Site');
});
