import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HORA_VIRADA_ENTREGADORES,
  anosCompletos,
  aposRecusa,
  avisosDaLei,
  recusasDoDia,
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

test('recusas seguidas: soma no mesmo dia, zera no dia seguinte, offline no limite', () => {
  let e = { recusasSeguidas: 0, recusasDia: null };
  for (let i = 1; i <= 4; i++) {
    const r = aposRecusa(e, '2026-12-02', 5);
    assert.equal(r.ficaOffline, false);
    assert.equal(r.recusasSeguidas, i);
    e = r;
  }
  assert.equal(recusasDoDia(e, '2026-12-02'), 4);
  assert.equal(recusasDoDia(e, '2026-12-03'), 0);
  const quinta = aposRecusa(e, '2026-12-02', 5);
  assert.equal(quinta.ficaOffline, true);
  assert.equal(quinta.recusasSeguidas, 0);
  // Dia novo: começa do zero.
  const outroDia = aposRecusa(e, '2026-12-03', 5);
  assert.deepEqual(outroDia, { recusasSeguidas: 1, recusasDia: '2026-12-03', ficaOffline: false });
});

test('sem aceite: offline só depois do tempo com chamado disponível', () => {
  const desde = new Date('2026-12-02T20:00:00Z');
  assert.equal(semAceiteVenceu(null, new Date('2026-12-02T23:00:00Z'), 15), false);
  assert.equal(semAceiteVenceu(desde, new Date('2026-12-02T20:14:59Z'), 15), false);
  assert.equal(semAceiteVenceu(desde, new Date('2026-12-02T20:15:00Z'), 15), true);
});

test('texto do motivo', () => {
  assert.match(textoDoMotivoOffline('SEM_ACEITE', { offlineSemAceiteMin: 15 }), /15 minutos/);
  assert.match(textoDoMotivoOffline('RECUSAS', { recusasSeguidasMax: 5 }), /5 pedidos seguidos/);
  assert.equal(textoDoMotivoOffline('MANUAL'), null);
});
