import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dadosDoInsumo, mensagemDoInsumo, soNumero } from '../src/lib/insumos.js';

test('novo: estoque preenchido vira informe; vazio = começa em 0 sem informe; mínimo vazio = 0', () => {
  const com = dadosDoInsumo({ novo: true, nome: ' Pão ', estoque: '30', minimo: '', informarTodoDia: true });
  assert.deepEqual(com.erros, {});
  assert.deepEqual(com.dados, { nome: 'Pão', estoqueMinimo: 0, informarTodoDia: true, estoque: 30 });
  assert.equal(com.informou, true);
  assert.equal(mensagemDoInsumo({ novo: true, ...com }), 'Pão criado com estoque 30.');

  const sem = dadosDoInsumo({ novo: true, nome: 'Massa', estoque: '', minimo: '5', informarTodoDia: false });
  assert.deepEqual(sem.dados, { nome: 'Massa', estoqueMinimo: 5, informarTodoDia: false });
  assert.equal(sem.informou, false);
  assert.equal(mensagemDoInsumo({ novo: true, ...sem }), 'Massa criado com estoque 0.');
});

test('editar: só manda o estoque quando o número mudou (renomear não é informe)', () => {
  const original = { estoque: 12 };
  const igual = dadosDoInsumo({ novo: false, original, nome: 'Pão novo', estoque: '12', minimo: '0', informarTodoDia: true });
  assert.equal('estoque' in igual.dados, false);
  assert.equal(mensagemDoInsumo({ novo: false, ...igual }), 'Pão novo salvo.');
  const mudou = dadosDoInsumo({ novo: false, original, nome: 'Pão', estoque: '0', minimo: '0', informarTodoDia: true });
  assert.equal(mudou.dados.estoque, 0);
  assert.equal(mensagemDoInsumo({ novo: false, ...mudou }), 'Pão: estoque atualizado para 0.');
});

test('erros: nome vazio; estoque vazio ao editar', () => {
  assert.deepEqual(dadosDoInsumo({ novo: true, nome: '  ', estoque: '', minimo: '', informarTodoDia: false }).erros, { nome: 'Informe o nome' });
  assert.deepEqual(dadosDoInsumo({ novo: false, original: { estoque: 1 }, nome: 'X', estoque: '', minimo: '', informarTodoDia: false }).erros, {
    estoque: 'Informe o estoque atual',
  });
  assert.equal(soNumero('1.5a2'), '152');
  assert.equal(soNumero('12345678'), '123456');
});
