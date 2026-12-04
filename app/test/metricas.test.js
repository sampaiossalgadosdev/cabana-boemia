import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CONTAGEM, descontarEnviado, diaDeBrasilia, limparVelhos, loteParaEnviar, somarEvento } from '../src/logica/metricas.js';

const hoje = '2026-12-10';

test('métricas: soma exibição e clique por anúncio, local e dia; nada da pessoa', () => {
  let p = {};
  p = somarEvento(p, { anuncioId: 3, local: 'CARROSSEL', tipo: 'exibicao', dia: hoje });
  p = somarEvento(p, { anuncioId: 3, local: 'CARROSSEL', tipo: 'exibicao', dia: hoje });
  p = somarEvento(p, { anuncioId: 3, local: 'CARROSSEL', tipo: 'clique', dia: hoje });
  p = somarEvento(p, { anuncioId: 3, local: 'TELA_CHEIA', tipo: 'exibicao', dia: hoje });
  assert.deepEqual(p, {
    '3|CARROSSEL|2026-12-10': { anuncioId: 3, local: 'CARROSSEL', dia: hoje, exibicoes: 2, cliques: 1 },
    '3|TELA_CHEIA|2026-12-10': { anuncioId: 3, local: 'TELA_CHEIA', dia: hoje, exibicoes: 1, cliques: 0 },
  });
  assert.equal(somarEvento(p, { anuncioId: 0, local: 'CARROSSEL', tipo: 'clique', dia: hoje }), p, 'id inválido');
  assert.equal(somarEvento(p, { anuncioId: 3, local: 'OUTRO', tipo: 'clique', dia: hoje }), p, 'local inválido');
});

test('métricas: só hoje e ontem ficam guardados', () => {
  const p = {
    a: { anuncioId: 1, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 1, cliques: 0 },
    b: { anuncioId: 1, local: 'CARROSSEL', dia: '2026-12-09', exibicoes: 1, cliques: 0 },
    c: { anuncioId: 1, local: 'CARROSSEL', dia: '2026-12-08', exibicoes: 1, cliques: 0 },
  };
  assert.deepEqual(Object.keys(limparVelhos(p, hoje)), ['a', 'b']);
  assert.deepEqual(Object.keys(limparVelhos(p, '2026-12-01')), [], 'virada de mês sem nada');
  assert.deepEqual(limparVelhos(null, hoje), {});
});

test('métricas: lote de até 50 linhas e 500 por contagem; o que chegou durante o envio continua', () => {
  let p = {};
  for (let i = 1; i <= 60; i++) p = somarEvento(p, { anuncioId: i, local: 'CARROSSEL', tipo: 'exibicao', dia: hoje });
  assert.equal(loteParaEnviar(p).length, 50);
  const grande = { x: { anuncioId: 1, local: 'TELA_CHEIA', dia: hoje, exibicoes: 700, cliques: 2 } };
  const lote = loteParaEnviar(grande);
  assert.equal(lote[0].exibicoes, MAX_CONTAGEM);
  // Enviou 500; durante o envio chegou mais 1 exibição.
  const depois = somarEvento({ '1|TELA_CHEIA|2026-12-10': grande.x }, { anuncioId: 1, local: 'TELA_CHEIA', tipo: 'exibicao', dia: hoje });
  assert.deepEqual(descontarEnviado(depois, lote), { '1|TELA_CHEIA|2026-12-10': { anuncioId: 1, local: 'TELA_CHEIA', dia: hoje, exibicoes: 201, cliques: 0 } });
  // Tudo enviado: a linha some.
  const um = somarEvento({}, { anuncioId: 2, local: 'CARROSSEL', tipo: 'clique', dia: hoje });
  assert.deepEqual(descontarEnviado(um, loteParaEnviar(um)), {});
});

test('métricas: dia de Brasília (vira à meia-noite de lá, não em UTC)', () => {
  assert.equal(diaDeBrasilia(new Date('2026-12-11T02:30:00Z')), '2026-12-10');
  assert.equal(diaDeBrasilia(new Date('2026-12-11T03:00:00Z')), '2026-12-11');
});
