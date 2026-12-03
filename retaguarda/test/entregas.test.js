import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOME_OCORRENCIA, NOME_SITUACAO, podeFinalizarPeloEntregador, podeLiberar, textoFinalizar, textoLiberar } from '../src/lib/entregas.js';

const e = (extra = {}) => ({
  pedidoId: 9,
  numeroDia: 12,
  loja: { nome: 'Lanchonete Teste' },
  entregador: { nome: 'Marcos' },
  situacao: 'A_CAMINHO',
  dinheiroPendente: false,
  ...extra,
});

test('entregas: liberar só com dinheiro pendente; finalizar menos no "cliente não atendeu"', () => {
  assert.equal(podeLiberar(e()), false);
  assert.equal(podeLiberar(e({ situacao: 'DINHEIRO_PENDENTE', dinheiroPendente: true })), true);
  assert.equal(podeFinalizarPeloEntregador(e()), true);
  assert.equal(podeFinalizarPeloEntregador(e({ situacao: 'VOLTANDO' })), false);
});

test('entregas: textos das confirmações e nomes', () => {
  assert.match(textoFinalizar(e()), /entregue pelo Marcos/);
  assert.match(textoFinalizar(e({ dinheiroPendente: true })), /baixa do dinheiro do pedido nº 12/);
  assert.match(textoLiberar(e()), /continua aberto até a loja dar a baixa/);
  assert.equal(NOME_OCORRENCIA.PEDIDO_PERDIDO, 'Pedido perdido/refeito');
  for (const s of ['IR_PARA_LOJA', 'REFAZENDO', 'REFACAO_PRONTA', 'A_CAMINHO', 'NO_CLIENTE', 'VOLTANDO', 'DINHEIRO_PENDENTE', 'CONCLUIDO']) assert.ok(NOME_SITUACAO[s]);
});
