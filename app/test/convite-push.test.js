/**
 * Convite das notificações (antes da pergunta do sistema, que só tem uma chance): depois do pedido
 * enviado em qualquer loja; "Agora não" pergunta de novo só no próximo pedido e no máximo mais uma
 * vez; "Permitir" não convida mais; com a permissão já dada ou negada no sistema, não convida.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAVE_CONVITE,
  ESTADO_INICIAL,
  MAX_RECUSAS_CONVITE,
  TEXTO_CONVITE,
  aposAgoraNao,
  aposPermitir,
  deveConvidar,
  gravarConvite,
  lerConvite,
} from '../src/logica/convitePush.js';

const memoria = () => {
  const m = new Map();
  return { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => void m.set(k, v), removeItem: async (k) => void m.delete(k), m };
};
const naoPerguntou = { status: 'undetermined', canAskAgain: true };

test('texto do convite (o que o dono aprovou)', () => {
  assert.equal(TEXTO_CONVITE.titulo, 'Quer ser avisado quando a loja aceitar seu pedido?');
  assert.equal(TEXTO_CONVITE.permitir, 'Permitir');
  assert.equal(TEXTO_CONVITE.agoraNao, 'Agora não');
});

test('primeiro pedido: convida; "Agora não" duas vezes (em pedidos diferentes) e não convida mais', () => {
  let e = { ...ESTADO_INICIAL };
  assert.equal(deveConvidar(e, naoPerguntou, 10), true);
  e = aposAgoraNao(e, 10);
  assert.equal(deveConvidar(e, naoPerguntou, 10), false, 'no mesmo pedido não pergunta de novo');
  assert.equal(deveConvidar(e, naoPerguntou, 11), true, 'pergunta de novo depois do próximo pedido');
  e = aposAgoraNao(e, 11);
  assert.equal(e.recusas, MAX_RECUSAS_CONVITE);
  assert.equal(deveConvidar(e, naoPerguntou, 12), false, 'no máximo mais uma vez');
});

test('"Permitir" não convida mais; permissão já dada ou negada no sistema (sem nova chance) também não', () => {
  assert.equal(deveConvidar(aposPermitir({ ...ESTADO_INICIAL }, 10), naoPerguntou, 11), false);
  assert.equal(deveConvidar({ ...ESTADO_INICIAL }, { status: 'granted', canAskAgain: true }, 10), false);
  assert.equal(deveConvidar({ ...ESTADO_INICIAL }, { status: 'denied', canAskAgain: false }, 10), false);
  assert.equal(deveConvidar({ ...ESTADO_INICIAL }, null, 10), false, 'sem push no build (Expo Go, web)');
});

test('estado guardado no aparelho; lixo ou ausente = o inicial', async () => {
  const s = memoria();
  assert.deepEqual(await lerConvite(s), ESTADO_INICIAL);
  await gravarConvite(aposAgoraNao({ ...ESTADO_INICIAL }, 7), s);
  assert.deepEqual(await lerConvite(s), { recusas: 1, permitiu: false, ultimoPedidoId: 7 });
  s.m.set(CHAVE_CONVITE, '{lixo');
  assert.deepEqual(await lerConvite(s), ESTADO_INICIAL);
  s.m.set(CHAVE_CONVITE, JSON.stringify({ recusas: -3, permitiu: 'sim', ultimoPedidoId: 'x' }));
  assert.deepEqual(await lerConvite(s), ESTADO_INICIAL);
});
