import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MENSAGEM_JSON_INVALIDO, mensagemDaApi } from '../src/lib/erros.js';

test('segurança (B1): 400 JSON_INVALIDO vira uma mensagem que diz o que fazer', () => {
  assert.equal(mensagemDaApi(400, { mensagem: 'JSON inválido', codigo: 'JSON_INVALIDO' }), MENSAGEM_JSON_INVALIDO);
  assert.match(MENSAGEM_JSON_INVALIDO, /emoji cortado.*Apague esse trecho/);
});

test('os outros erros como antes', () => {
  assert.equal(mensagemDaApi(400, { mensagem: 'Nome obrigatório', codigo: 'VALIDACAO' }), 'Nome obrigatório');
  assert.equal(mensagemDaApi(0, undefined), 'Sem conexão com o servidor.');
  assert.equal(mensagemDaApi(502, null), 'Erro 502');
});
