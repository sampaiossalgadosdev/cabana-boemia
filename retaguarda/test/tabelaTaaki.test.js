import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corpoDoInterruptor, interruptorHabilitado, linhaDaTabela, textoDoPadrao } from '../src/lib/tabelaTaaki.js';

const bairro = (extra) => ({ naTabela: false, ativo: false, taxaCentavos: null, taxaVigenteCentavos: null, ...extra });

test('texto da taxa padrão', () => {
  assert.equal(textoDoPadrao(null), 'Sem taxa padrão: só os bairros com exceção');
  assert.match(textoDoPadrao(300), /3,00/);
  assert.equal(textoDoPadrao(0), 'Grátis');
});

test('linha: padrão, exceção, exceção desligada e sem taxa', () => {
  assert.deepEqual(linhaDaTabela(bairro({ taxaVigenteCentavos: 300 })).origem, 'PADRAO');
  const vila = linhaDaTabela(bairro({ naTabela: true, ativo: true, taxaCentavos: 500, taxaVigenteCentavos: 500 }));
  assert.equal(vila.origem, 'EXCECAO');
  assert.match(vila.taxa, /5,00/);
  assert.equal(vila.entrega, true);
  assert.deepEqual(linhaDaTabela(bairro({ naTabela: true, taxaCentavos: 500 })), { taxa: 'Não entrega', origem: 'EXCECAO', entrega: false });
  assert.deepEqual(linhaDaTabela(bairro({})), { taxa: 'Não entrega', origem: null, entrega: false });
});

test('interruptor: com exceção liga/desliga; sem ela, desligar o padrão cria a exceção desligada', () => {
  assert.deepEqual(corpoDoInterruptor(bairro({ naTabela: true }), true, 300), { ativo: true });
  assert.deepEqual(corpoDoInterruptor(bairro({ taxaVigenteCentavos: 300 }), false, 300), { taxaCentavos: 300, ativo: false });
  assert.equal(corpoDoInterruptor(bairro({}), true, null), null);
  assert.equal(interruptorHabilitado(bairro({})), false);
  assert.equal(interruptorHabilitado(bairro({ taxaVigenteCentavos: 300 })), true);
  assert.equal(interruptorHabilitado(bairro({ naTabela: true })), true);
});
