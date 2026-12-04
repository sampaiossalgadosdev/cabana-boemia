import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atualizarVitrineEmVista, INTERVALO_VITRINE_MS } from '../src/logica/lojas.js';

/** Relógio e AppState de mentira: avançar o tempo dispara os intervalos ligados. */
function cenario({ naFrente = true } = {}) {
  let agora = 0;
  let proximoId = 1;
  const intervalos = new Map();
  const timers = {
    setInterval: (f, ms) => {
      const id = proximoId++;
      intervalos.set(id, { f, ms, prox: agora + ms });
      return id;
    },
    clearInterval: (id) => intervalos.delete(id),
  };
  const estado = { naFrente, ouvinte: null, ouvindo: false };
  const buscas = [];
  const opcoes = {
    atualizar: () => buscas.push(agora),
    naFrente: () => estado.naFrente,
    ouvirPlano: (f) => {
      estado.ouvinte = f;
      estado.ouvindo = true;
      return () => {
        estado.ouvindo = false;
      };
    },
    timers,
  };
  const avancar = (ms) => {
    const fim = agora + ms;
    for (;;) {
      const prox = [...intervalos.values()].sort((a, b) => a.prox - b.prox)[0];
      if (!prox || prox.prox > fim) break;
      agora = prox.prox;
      prox.prox += prox.ms;
      prox.f();
    }
    agora = fim;
  };
  const mudarPlano = (frente) => {
    estado.naFrente = frente;
    estado.ouvinte?.(frente);
  };
  return { opcoes, buscas, avancar, mudarPlano, intervalos, estado };
}

test('a vitrine em vista é atualizada a cada ~15 s', () => {
  assert.equal(INTERVALO_VITRINE_MS, 15_000);
  const c = cenario();
  atualizarVitrineEmVista({ ...c.opcoes, imediato: false });
  c.avancar(61_000);
  assert.deepEqual(c.buscas, [15_000, 30_000, 45_000, 60_000]);
});

test('voltar o foco para o Início atualiza na hora e segue a cada 15 s', () => {
  const c = cenario();
  atualizarVitrineEmVista(c.opcoes);
  c.avancar(31_000);
  assert.deepEqual(c.buscas, [0, 15_000, 30_000]);
});

test('saiu de vista (outra aba, página da loja por cima): para', () => {
  const c = cenario();
  const parar = atualizarVitrineEmVista(c.opcoes);
  c.avancar(16_000);
  parar();
  c.avancar(60_000);
  assert.deepEqual(c.buscas, [0, 15_000]);
  assert.equal(c.intervalos.size, 0);
  assert.equal(c.estado.ouvindo, false);
});

test('app em segundo plano não busca; volta a contar quando o app volta para a frente', () => {
  const c = cenario();
  atualizarVitrineEmVista({ ...c.opcoes, imediato: false });
  c.avancar(16_000); // 15 s
  c.mudarPlano(false);
  c.avancar(120_000);
  assert.deepEqual(c.buscas, [15_000]);
  c.mudarPlano(true); // a busca da volta é do LojasProvider; aqui só volta a contar
  c.avancar(15_000);
  assert.deepEqual(c.buscas, [15_000, 151_000]);
});

test('em foco com o app em segundo plano não busca até voltar; nunca liga dois intervalos', () => {
  const c = cenario({ naFrente: false });
  atualizarVitrineEmVista(c.opcoes);
  c.avancar(40_000);
  assert.deepEqual(c.buscas, []);
  c.mudarPlano(true);
  c.mudarPlano(true);
  assert.equal(c.intervalos.size, 1);
  c.avancar(15_000);
  assert.deepEqual(c.buscas, [55_000]);
});
