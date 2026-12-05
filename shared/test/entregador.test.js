import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HORA_VIRADA_ENTREGADORES,
  anosCompletos,
  aposRecusa,
  avisosDaLei,
  recusasDoDia,
  recusasRestantes,
  semAceiteVenceu,
  textoDoMotivoOffline,
} from '../src/entregador.js';

const ok = { dataNascimento: '1990-05-10', cnhCategoria: 'AB', cnhPrimeiraHabilitacao: '2015-01-01', cursoMotofrete: true, colete: true };

test('dia dos entregadores vira às 03:00', () => {
  assert.equal(HORA_VIRADA_ENTREGADORES, 3);
});

test('anos completos contam o aniversário', () => {
  assert.equal(anosCompletos('2005-12-02', '2026-12-02'), 21);
  assert.equal(anosCompletos('2005-12-03', '2026-12-02'), 20);
  assert.equal(anosCompletos('x', '2026-12-02'), null);
});

test('avisos da lei: tudo certo = nenhum; cada requisito que falta vira um aviso', () => {
  assert.deepEqual(avisosDaLei(ok, '2026-12-02'), []);
  assert.deepEqual(avisosDaLei({ ...ok, dataNascimento: '2005-12-03' }, '2026-12-02'), ['Menos de 21 anos']);
  assert.deepEqual(avisosDaLei({ ...ok, cnhCategoria: 'B' }, '2026-12-02'), ['CNH sem a categoria A']);
  assert.deepEqual(avisosDaLei({ ...ok, cnhPrimeiraHabilitacao: '2025-01-01' }, '2026-12-02'), ['CNH há menos de 2 anos']);
  assert.deepEqual(avisosDaLei({ ...ok, cursoMotofrete: false, colete: false }, '2026-12-02'), [
    'Sem o curso de motofrete',
    'Sem o colete',
  ]);
});

test('recusas por dia: até o máximo no dia dos entregadores, a 6ª não é permitida, dia novo zera', () => {
  let e = { recusasNoDia: 0, recusasDia: null };
  for (let i = 1; i <= 5; i++) {
    const r = aposRecusa(e, '2026-12-02', 5);
    assert.equal(r.permitida, true);
    assert.equal(r.recusasNoDia, i);
    assert.equal(r.restantes, 5 - i);
    e = r;
  }
  assert.equal(recusasDoDia(e, '2026-12-02'), 5);
  assert.equal(recusasRestantes(e, '2026-12-02', 5), 0);
  const sexta = aposRecusa(e, '2026-12-02', 5);
  assert.deepEqual(sexta, { permitida: false, recusasNoDia: 5, recusasDia: '2026-12-02', restantes: 0 });
  // Dia novo: começa do zero.
  assert.equal(recusasRestantes(e, '2026-12-03', 5), 5);
  assert.deepEqual(aposRecusa(e, '2026-12-03', 5), { permitida: true, recusasNoDia: 1, recusasDia: '2026-12-03', restantes: 4 });
  // Máximo diminuído no meio do dia: nunca negativo.
  assert.equal(recusasRestantes(e, '2026-12-02', 3), 0);
});

test('sem aceite: offline só depois do tempo com chamado disponível', () => {
  const desde = new Date('2026-12-02T20:00:00Z');
  assert.equal(semAceiteVenceu(null, new Date('2026-12-02T23:00:00Z'), 15), false);
  assert.equal(semAceiteVenceu(desde, new Date('2026-12-02T20:14:59Z'), 15), false);
  assert.equal(semAceiteVenceu(desde, new Date('2026-12-02T20:15:00Z'), 15), true);
});

test('texto do motivo', () => {
  assert.match(textoDoMotivoOffline('SEM_ACEITE', { offlineSemAceiteMin: 15 }), /15 minutos/);
  assert.match(textoDoMotivoOffline('RECUSAS'), /pedidos seguidos/);
  assert.equal(textoDoMotivoOffline('MANUAL'), null);
});
