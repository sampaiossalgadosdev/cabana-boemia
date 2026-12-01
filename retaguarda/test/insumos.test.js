import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dadosDoInsumo, estoqueMudouNoMeio, mensagemDoInsumo, soNumero } from '../src/lib/insumos.js';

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

test('editar sem mexer no estoque: o corpo não leva estoque (abriu com 40, vendeu 10, mudou só o nome = nada de informe)', () => {
  const soNome = dadosDoInsumo({ novo: false, carregado: 40, editado: false, nome: 'Pão novo', estoque: '40', minimo: '0', informarTodoDia: true });
  assert.equal('estoque' in soNome.dados, false);
  assert.equal('estoqueCarregado' in soNome.dados, false);
  assert.equal(soNome.informou, false);
  assert.equal(mensagemDoInsumo({ novo: false, ...soNome }), 'Pão novo salvo.');
});

test('editar o estoque: manda o número e o valor carregado (mesmo que volte ao mesmo número)', () => {
  const mudou = dadosDoInsumo({ novo: false, carregado: 12, editado: true, nome: 'Pão', estoque: '0', minimo: '0', informarTodoDia: true });
  assert.equal(mudou.dados.estoque, 0);
  assert.equal(mudou.dados.estoqueCarregado, 12);
  assert.equal(mensagemDoInsumo({ novo: false, ...mudou }), 'Pão: estoque atualizado para 0.');
  // Contou e deu o mesmo número: ainda é o informe do dia.
  const igual = dadosDoInsumo({ novo: false, carregado: 12, editado: true, nome: 'Pão', estoque: '12', minimo: '', informarTodoDia: true });
  assert.deepEqual([igual.dados.estoque, igual.dados.estoqueCarregado, igual.informou], [12, 12, true]);
});

test('erros: nome vazio; estoque apagado ao editar', () => {
  assert.deepEqual(dadosDoInsumo({ novo: true, nome: '  ', estoque: '', minimo: '', informarTodoDia: false }).erros, { nome: 'Informe o nome' });
  assert.deepEqual(dadosDoInsumo({ novo: false, carregado: 1, editado: true, nome: 'X', estoque: '', minimo: '', informarTodoDia: false }).erros, {
    estoque: 'Informe o estoque atual',
  });
  assert.equal(soNumero('1.5a2'), '152');
  assert.equal(soNumero('12345678'), '123456');
});

test('409 ESTOQUE_MUDOU: devolve o estoque de agora para recarregar o campo; outro erro = null', () => {
  assert.equal(estoqueMudouNoMeio({ codigo: 'ESTOQUE_MUDOU', detalhes: { estoque: 30 } }), 30);
  assert.equal(estoqueMudouNoMeio({ codigo: 'ESTOQUE_MUDOU', detalhes: {} }), null);
  assert.equal(estoqueMudouNoMeio({ codigo: 'NOME_EM_USO' }), null);
  assert.equal(estoqueMudouNoMeio(null), null);
});
