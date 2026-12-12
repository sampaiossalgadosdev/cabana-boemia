import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRAZO_ACEITE_MS,
  MOTIVOS_RECUSA,
  MOTIVOS_DA_LOJA,
  textoDaRecusa,
  rotuloDoMotivo,
  horaDoPrazo,
  textoAguardandoAceite,
  minutosParaOPrazo,
} from '../src/aceite.js';
import { etapaDoCliente, TEXTO_ETAPA_CLIENTE, ETAPAS_ACEITE_CLIENTE } from '../src/chamado.js';

test('prazo de 15 minutos e os três motivos da loja (o do prazo é só do sistema)', () => {
  assert.equal(PRAZO_ACEITE_MS, 15 * 60 * 1000);
  assert.deepEqual(MOTIVOS_DA_LOJA, ['PRODUTO_EM_FALTA', 'LOJA_FECHANDO', 'OUTRO']);
  assert.deepEqual(MOTIVOS_RECUSA.map((m) => m.rotulo), ['Produto em falta', 'Loja fechando', 'Outro']);
});

test('texto da recusa para o cliente: "Recusado pela loja: <motivo>" e o do prazo à parte', () => {
  assert.equal(textoDaRecusa('PRODUTO_EM_FALTA'), 'Recusado pela loja: produto em falta');
  assert.equal(textoDaRecusa('LOJA_FECHANDO'), 'Recusado pela loja: a loja está fechando');
  assert.equal(textoDaRecusa('OUTRO'), 'Recusado pela loja: a loja não pôde aceitar o pedido');
  assert.equal(textoDaRecusa('SEM_RESPOSTA'), 'Cancelado: a loja não respondeu a tempo');
  assert.equal(textoDaRecusa(null), null);
  assert.equal(textoDaRecusa('QUALQUER'), null);
  assert.equal(rotuloDoMotivo('LOJA_FECHANDO'), 'Loja fechando');
  assert.equal(rotuloDoMotivo('SEM_RESPOSTA'), 'Sem resposta no prazo');
  assert.equal(rotuloDoMotivo(undefined), null);
});

test('horário do prazo em Brasília e o texto "Esperando a loja aceitar (até HH:MM)"', () => {
  assert.equal(horaDoPrazo('2026-11-14T23:15:00.000Z'), '20:15');
  assert.equal(horaDoPrazo(null), null);
  assert.equal(horaDoPrazo('lixo'), null);
  assert.equal(textoAguardandoAceite('2026-11-14T23:15:00.000Z'), 'Esperando a loja aceitar (até 20:15)');
  assert.equal(textoAguardandoAceite(null), 'Esperando a loja aceitar');
  // Não confunde com o "Aguardando a loja" do aceite automático.
  assert.notEqual(TEXTO_ETAPA_CLIENTE.AGUARDANDO_ACEITE, TEXTO_ETAPA_CLIENTE.AGUARDANDO_LOJA);
  assert.doesNotMatch(TEXTO_ETAPA_CLIENTE.AGUARDANDO_ACEITE, /^Aguardando a loja/);
});

test('minutos que faltam para o prazo (para cima; 0 quando passou)', () => {
  const agora = new Date('2026-11-14T23:00:00Z');
  assert.equal(minutosParaOPrazo('2026-11-14T23:15:00Z', agora), 15);
  assert.equal(minutosParaOPrazo('2026-11-14T23:00:30Z', agora), 1);
  assert.equal(minutosParaOPrazo('2026-11-14T22:59:00Z', agora), 0);
  assert.equal(minutosParaOPrazo(null, agora), 0);
});

test('etapa do cliente no aceite manual; o aceite automático não muda', () => {
  assert.equal(etapaDoCliente({ status: 'AGUARDANDO_ACEITE' }), 'AGUARDANDO_ACEITE');
  assert.equal(etapaDoCliente({ status: 'CANCELADO', motivoRecusa: 'PRODUTO_EM_FALTA' }), 'RECUSADO');
  assert.equal(etapaDoCliente({ status: 'CANCELADO', motivoRecusa: 'SEM_RESPOSTA' }), 'SEM_RESPOSTA');
  assert.equal(etapaDoCliente({ status: 'CANCELADO', motivoRecusa: null }), 'CANCELADO');
  assert.equal(etapaDoCliente({ status: 'CONFIRMADO' }), 'AGUARDANDO_LOJA');
  assert.equal(etapaDoCliente({ status: 'CONFIRMADO', meioOnline: 'PIX', aceitoEm: new Date() }), 'EM_PREPARO');
  for (const e of ETAPAS_ACEITE_CLIENTE) assert.ok(TEXTO_ETAPA_CLIENTE[e], e);
  assert.equal(TEXTO_ETAPA_CLIENTE.SEM_RESPOSTA, 'Cancelado: a loja não respondeu a tempo');
});
