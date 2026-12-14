import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MENSAGEM_JSON_INVALIDO, mensagemDaApi } from '../src/lib/erros.js';
import { aposRecusa, classificarErro, novaEntrada } from '../src/lib/fila.js';

test('segurança (B1): 400 JSON_INVALIDO vira uma mensagem que diz o que fazer', () => {
  assert.equal(mensagemDaApi(400, { mensagem: 'JSON inválido', codigo: 'JSON_INVALIDO' }), MENSAGEM_JSON_INVALIDO);
  assert.match(MENSAGEM_JSON_INVALIDO, /emoji cortado.*Apague esse trecho/);
});

test('os outros erros como antes', () => {
  assert.equal(mensagemDaApi(409, { mensagem: 'Comanda fechada', codigo: 'PEDIDO_ENCERRADO' }), 'Comanda fechada');
  assert.equal(mensagemDaApi(500, {}), 'Erro 500');
});

test('o envio recusado por JSON_INVALIDO fica na fila com a mensagem nova', () => {
  const err = Object.assign(new Error(mensagemDaApi(400, { codigo: 'JSON_INVALIDO', mensagem: 'JSON inválido' })), {
    status: 400,
    codigo: 'JSON_INVALIDO',
  });
  assert.equal(classificarErro(err), 'recusar');
  const fila = [novaEntrada({ id: 'a', tipo: 'LANCAR', dados: { comandaId: 1, itens: [] }, agora: 0 })];
  const [e] = aposRecusa(fila, 'a', err);
  assert.equal(e.situacao, 'RECUSADO');
  assert.equal(e.motivo, MENSAGEM_JSON_INVALIDO);
});
