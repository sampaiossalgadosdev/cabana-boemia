import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RODADA_VAZIA, ajustarRodada, consumir, gravarRodada, lerRodada, novaRodada, proximoDaRodada } from '../src/logica/rodada.js';
import { usarArmazenamento } from '../src/logica/armazenamento.js';
import { CARROSSEL_AVANCO_MS, CARROSSEL_PAUSA_ARRASTO_MS, esperaDoCarrossel, rolagemDoCliente, sequenciaDaRodada } from '../src/logica/anuncios.js';

/** Gerador determinístico (para os testes repetirem). */
function semente(s = 42) {
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

test('rodada: todos aparecem uma vez antes de repetir e nunca o mesmo seguido (1000 rodadas)', () => {
  const ids = [1, 2, 3, 4, 5];
  const aleatorio = semente(7);
  let estado = RODADA_VAZIA;
  const saida = [];
  for (let i = 0; i < ids.length * 1000; i++) {
    const r = proximoDaRodada(estado, ids, aleatorio);
    saida.push(r.id);
    estado = r.estado;
  }
  for (let k = 0; k < saida.length; k += ids.length) {
    assert.deepEqual([...saida.slice(k, k + ids.length)].sort(), ids, `rodada ${k / ids.length}`);
  }
  for (let k = 1; k < saida.length; k++) assert.notEqual(saida[k], saida[k - 1], `repetiu na posição ${k}`);
  // e a ordem muda entre as rodadas (não é sempre a mesma)
  const ordens = new Set();
  for (let k = 0; k < 50 * ids.length; k += ids.length) ordens.add(saida.slice(k, k + ids.length).join());
  assert.ok(ordens.size > 10);
});

test('rodada: com 2 anúncios alterna; com 1 repete; sem nenhum = null', () => {
  let estado = RODADA_VAZIA;
  const saida = [];
  for (let i = 0; i < 20; i++) {
    const r = proximoDaRodada(estado, [8, 9], semente(i));
    saida.push(r.id);
    estado = r.estado;
  }
  for (let k = 1; k < saida.length; k++) assert.notEqual(saida[k], saida[k - 1]);
  assert.equal(proximoDaRodada(RODADA_VAZIA, [3]).id, 3);
  assert.equal(proximoDaRodada({ fila: [], vistos: [], ultimo: 3 }, [3]).id, 3);
  assert.equal(proximoDaRodada(RODADA_VAZIA, []).id, null);
});

test('rodada nova nunca começa com o último da anterior', () => {
  for (let s = 0; s < 200; s++) assert.notEqual(novaRodada([1, 2, 3], 2, semente(s))[0], 2);
});

test('ajustar: tira quem saiu do ar, põe o novo na rodada atual, mantém quem já apareceu fora', () => {
  const estado = { fila: [3, 4], vistos: [1, 2], ultimo: 2 };
  const r = ajustarRodada(estado, [2, 3, 4, 6], semente(3));
  assert.deepEqual([...r.fila].sort(), [3, 4, 6], 'o 6 entra nesta rodada');
  assert.deepEqual(r.vistos, [2], 'o 1 saiu do ar');
  assert.equal(r.ultimo, 2);
  // tudo visto e um anúncio novo: só ele falta nesta rodada
  assert.deepEqual(ajustarRodada({ fila: [], vistos: [1, 2], ultimo: 2 }, [1, 2, 5]).fila, [5]);
  // estado estragado = começa do zero
  assert.deepEqual([...ajustarRodada({ fila: 'x', vistos: null }, [1, 2]).fila].sort(), [1, 2]);
});

test('consumir: id fora da fila não muda; fim da rodada sorteia a próxima', () => {
  const e = { fila: [5], vistos: [4], ultimo: 4 };
  assert.equal(consumir(e, 4, [4, 5]), e);
  const fim = consumir(e, 5, [4, 5], semente(1));
  assert.deepEqual(fim, { fila: [4, 5], vistos: [], ultimo: 5 });
});

test('rodada guardada por local (continua na próxima abertura); dado estragado = vazia', async () => {
  const mem = new Map();
  usarArmazenamento({ getItem: async (k) => mem.get(k) ?? null, setItem: async (k, v) => mem.set(k, v), removeItem: async (k) => mem.delete(k) });
  await gravarRodada('CARROSSEL', { fila: [2], vistos: [1], ultimo: 1 });
  assert.deepEqual(await lerRodada('CARROSSEL'), { fila: [2], vistos: [1], ultimo: 1 });
  assert.deepEqual(await lerRodada('TELA_CHEIA'), RODADA_VAZIA, 'locais separados');
  mem.set('delivery-abatia:anuncios:rodada:tela_cheia:v1', '{estragado');
  assert.deepEqual(await lerRodada('TELA_CHEIA'), RODADA_VAZIA);
  usarArmazenamento(null);
});

test('carrossel: 3 s normal, parado segurando, 15 s depois de arrastar, nada fora de vista', () => {
  const base = { ativo: true, segurando: false, quantidade: 3, arrastadoEm: null, agora: 100_000 };
  assert.equal(esperaDoCarrossel(base), CARROSSEL_AVANCO_MS);
  assert.equal(CARROSSEL_AVANCO_MS, 3000);
  assert.equal(esperaDoCarrossel({ ...base, segurando: true }), null);
  assert.equal(esperaDoCarrossel({ ...base, ativo: false }), null);
  assert.equal(esperaDoCarrossel({ ...base, quantidade: 1 }), null);
  assert.equal(esperaDoCarrossel({ ...base, arrastadoEm: 100_000 }), CARROSSEL_PAUSA_ARRASTO_MS);
  assert.equal(esperaDoCarrossel({ ...base, arrastadoEm: 96_000 }), 11_000);
  assert.equal(esperaDoCarrossel({ ...base, arrastadoEm: 80_000 }), CARROSSEL_AVANCO_MS, 'passou dos 15 s');
});

test('sequência do carrossel: posição na rodada (bolinhas) e chave única', () => {
  const c = { n: 0 };
  const a = sequenciaDaRodada({ fila: [3, 1], vistos: [2], ultimo: 2 }, c);
  assert.deepEqual(a.map((x) => [x.id, x.pos]), [[3, 1], [1, 2]]);
  const b = sequenciaDaRodada({ fila: [2, 3, 1], vistos: [], ultimo: 1 }, c);
  assert.deepEqual(b.map((x) => x.pos), [0, 1, 2]);
  assert.equal(new Set([...a, ...b].map((x) => x.chave)).size, 5);
});

// Carrossel parando 15 s sozinho (testes no aparelho, 06 a 08/12/2026): o próprio avanço era
// contado como arrasto.
test('carrossel: no aparelho a rolagem nunca é arrasto (o dedo vem dos eventos de arrastar); na web só fora do avanço automático', () => {
  const auto = { alvo: 600, ate: 10_000 };
  // Android/iPhone: avanço, encaixe depois do alvo e sequência crescendo: nada disso para o carrossel.
  for (const caso of [
    { x: 300, ultimoX: 0, auto, agora: 9_000 },
    { x: 598, ultimoX: 600, auto: null, agora: 20_000 },
    { x: 600, ultimoX: 600, auto: null, agora: 20_000 },
  ]) {
    assert.equal(rolagemDoCliente({ web: false, ...caso }), false, JSON.stringify(caso));
  }
  // Web: dentro da janela do avanço não conta, mesmo já no alvo (o encaixe rola de novo).
  assert.equal(rolagemDoCliente({ web: true, x: 600, ultimoX: 590, auto, agora: 9_500 }), false);
  assert.equal(rolagemDoCliente({ web: true, x: 601, ultimoX: 600, auto, agora: 9_999 }), false);
  // Web: evento sem deslocamento não conta; deslocamento fora da janela conta.
  assert.equal(rolagemDoCliente({ web: true, x: 600, ultimoX: 600.4, auto: null, agora: 20_000 }), false);
  assert.equal(rolagemDoCliente({ web: true, x: 450, ultimoX: 600, auto, agora: 10_000 }), true);
  assert.equal(rolagemDoCliente({ web: true, x: 450, ultimoX: 600, auto: null, agora: 20_000 }), true);
});
