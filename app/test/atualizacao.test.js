/**
 * Controle de atualizações no app: a checagem (rede, erro da API, sem rede com a configuração
 * guardada), o "Mais tarde" (24 h ou build novo), o intervalo de 30 min, o entregador no meio da
 * entrega e os cabeçalhos X-App-Build / X-App-Plataforma em toda requisição.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ATIVIDADE_PLAY_STORE,
  CHAVE_CONFIG_ATUALIZACAO,
  ESPERA_MAIS_TARDE_MS,
  INTERVALO_CHECAGEM_MS,
  PACOTE_PLAY_STORE,
  abrirLoja,
  checarAtualizacao,
  configDaResposta,
  entregaEmAndamentoDaLista,
  gravarMaisTarde,
  lerMaisTarde,
  opcionalDispensado,
  precisaChecar,
  telaDaAtualizacao,
} from '../src/logica/atualizacao.js';
import { ErroApi, buscarAtualizacao, postarAgora, requisitar, usarIdentidadeDoApp } from '../src/lib/api.js';

const memoria = () => {
  const m = new Map();
  return { getItem: async (k) => m.get(k) ?? null, setItem: async (k, v) => void m.set(k, v), removeItem: async (k) => void m.delete(k), m };
};
const PLAY = 'https://play.google.com/store/apps/details?id=br.com.taaki.app';
const resposta = (campos) => ({ plataforma: 'android', modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null, mensagem: null, linkLoja: PLAY, ...campos });
const AGORA = Date.UTC(2026, 11, 13, 15, 0);

test('configDaResposta: confere e limpa o que veio da API', () => {
  assert.deepEqual(configDaResposta(resposta({ modo: 'OBRIGATORIA', buildMinimo: 6, mensagem: '  Pix novo ' })), {
    plataforma: 'android',
    modo: 'OBRIGATORIA',
    buildMinimo: 6,
    buildRecente: null,
    mensagem: 'Pix novo',
    linkLoja: PLAY,
  });
  assert.equal(configDaResposta(resposta({ modo: 'QUALQUER' })), null);
  assert.equal(configDaResposta(resposta({ plataforma: 'web' })), null);
  assert.equal(configDaResposta(null), null);
  assert.equal(configDaResposta(resposta({ linkLoja: 'javascript:alert(1)' })).linkLoja, null);
});

test('checagem com resposta: guarda a configuração (não o veredito)', async () => {
  const s = memoria();
  const r = await checarAtualizacao({ plataforma: 'android', buscar: async () => resposta({ modo: 'OBRIGATORIA', buildMinimo: 6 }), storage: s });
  assert.equal(r.somenteBloqueio, false);
  assert.equal(r.config.buildMinimo, 6);
  assert.deepEqual(JSON.parse(s.m.get(CHAVE_CONFIG_ATUALIZACAO)), r.config);
});

test('sem rede: vale a guardada, só para o bloqueio; depois de atualizar, libera sem rede', async () => {
  const s = memoria();
  await checarAtualizacao({ plataforma: 'android', buscar: async () => resposta({ modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8 }), storage: s });
  const semRede = await checarAtualizacao({
    plataforma: 'android',
    buscar: async () => {
      throw new TypeError('Network request failed');
    },
    storage: s,
  });
  assert.equal(semRede.somenteBloqueio, true);
  assert.equal(telaDaAtualizacao({ ...semRede, build: 5, agora: AGORA }), 'OBRIGATORIA');
  // Entre o mínimo e o recente: sem rede, o aviso opcional não aparece.
  assert.equal(telaDaAtualizacao({ ...semRede, build: 6, agora: AGORA }), null);
  // Atualizou (build 8): a mesma configuração guardada libera.
  assert.equal(telaDaAtualizacao({ ...semRede, build: 8, agora: AGORA }), null);
  // A guardada é de outra plataforma: nada.
  const ios = await checarAtualizacao({
    plataforma: 'ios',
    buscar: async () => {
      throw new TypeError('x');
    },
    storage: s,
  });
  assert.equal(ios.config, null);
});

test('erro da API (404 de uma API antiga, 500): segue normal, mesmo com uma guardada', async () => {
  const s = memoria();
  await checarAtualizacao({ plataforma: 'android', buscar: async () => resposta({ modo: 'OBRIGATORIA', buildMinimo: 6 }), storage: s });
  for (const status of [404, 500]) {
    const r = await checarAtualizacao({
      plataforma: 'android',
      buscar: async () => {
        throw new ErroApi(status, { mensagem: 'x' });
      },
      storage: s,
    });
    assert.deepEqual(r, { config: null, somenteBloqueio: false });
    assert.equal(telaDaAtualizacao({ ...r, build: 5, agora: AGORA }), null);
  }
});

test('opcional e "Mais tarde": 24 h, ou antes se o build mais recente mudar', async () => {
  const config = configDaResposta(resposta({ modo: 'OPCIONAL', buildRecente: 6 }));
  assert.equal(telaDaAtualizacao({ config, build: 5, agora: AGORA }), 'OPCIONAL');
  const s = memoria();
  await gravarMaisTarde({ em: AGORA, buildRecente: 6 }, s);
  const maisTarde = await lerMaisTarde(s);
  assert.equal(telaDaAtualizacao({ config, build: 5, maisTarde, agora: AGORA + 1000 }), null);
  assert.equal(telaDaAtualizacao({ config, build: 5, maisTarde, agora: AGORA + ESPERA_MAIS_TARDE_MS - 1 }), null);
  assert.equal(telaDaAtualizacao({ config, build: 5, maisTarde, agora: AGORA + ESPERA_MAIS_TARDE_MS }), 'OPCIONAL');
  // Build mais recente novo: volta a avisar na hora.
  const novo = { ...config, buildRecente: 7 };
  assert.equal(telaDaAtualizacao({ config: novo, build: 5, maisTarde, agora: AGORA + 1000 }), 'OPCIONAL');
  assert.equal(opcionalDispensado(null, 6, AGORA), false);
  assert.equal(await lerMaisTarde(memoria()), null);
});

test('"Mais tarde" não vale para a obrigatória; entre o mínimo e o recente, aviso opcional', () => {
  const config = configDaResposta(resposta({ modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8 }));
  const maisTarde = { em: AGORA, buildRecente: 8 };
  assert.equal(telaDaAtualizacao({ config, build: 5, maisTarde, agora: AGORA }), 'OBRIGATORIA');
  assert.equal(telaDaAtualizacao({ config, build: 7 }), 'OPCIONAL');
  assert.equal(telaDaAtualizacao({ config, build: 7, maisTarde, agora: AGORA }), null);
});

test('entregador: faixa no meio da entrega (ou sem saber), bloqueio quando terminar; sem aviso opcional entregando', () => {
  const obrig = configDaResposta(resposta({ modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8 }));
  const base = { config: obrig, agora: AGORA, papel: 'ENTREGADOR' };
  assert.equal(telaDaAtualizacao({ ...base, build: 5, entregaEmAndamento: true }), 'FAIXA_ENTREGADOR');
  assert.equal(telaDaAtualizacao({ ...base, build: 5, entregaEmAndamento: null }), 'FAIXA_ENTREGADOR');
  assert.equal(telaDaAtualizacao({ ...base, build: 5, entregaEmAndamento: false }), 'OBRIGATORIA');
  assert.equal(telaDaAtualizacao({ ...base, build: 7, entregaEmAndamento: true }), null);
  assert.equal(telaDaAtualizacao({ ...base, build: 7, entregaEmAndamento: false }), 'OPCIONAL');
  // Dono da loja e ADMIN: bloqueio direto.
  assert.equal(telaDaAtualizacao({ config: obrig, build: 5, papel: 'DONO', entregaEmAndamento: true }), 'OBRIGATORIA');
  // Lista do entregador: aceitos (inclusive o entregue com dinheiro pendente) = em andamento.
  assert.equal(entregaEmAndamentoDaLista(null), null);
  assert.equal(entregaEmAndamentoDaLista({ aceitos: [] }), false);
  assert.equal(entregaEmAndamentoDaLista({ aceitos: [{ pedidoId: 1, dinheiroPendente: true }] }), true);
});

test('silenciosa e sem link da loja: nada', () => {
  assert.equal(telaDaAtualizacao({ config: configDaResposta(resposta({ buildMinimo: 9, buildRecente: 9 })), build: 5 }), null);
  const semLink = configDaResposta(resposta({ modo: 'OBRIGATORIA', buildMinimo: 9, linkLoja: null }));
  assert.equal(telaDaAtualizacao({ config: semLink, build: 5 }), null);
  assert.equal(telaDaAtualizacao({ config: null, build: 5 }), null);
});

test('intervalo de 30 min entre checagens', () => {
  assert.equal(precisaChecar(null, AGORA), true);
  assert.equal(precisaChecar(AGORA, AGORA + INTERVALO_CHECAGEM_MS - 1), false);
  assert.equal(precisaChecar(AGORA, AGORA + INTERVALO_CHECAGEM_MS), true);
});

test('cabeçalhos X-App-Build e X-App-Plataforma em toda requisição (JSON e a foto do Agora); a checagem com 4 s', async () => {
  const chamadas = [];
  const fetch = async (url, opcoes) => {
    chamadas.push({ url, opcoes });
    return { ok: true, status: 200, text: async () => '{}' };
  };
  usarIdentidadeDoApp({ build: 5, plataforma: 'android' });
  try {
    await requisitar('GET', '/publico/lojas', { fetch });
    await postarAgora('tk', 'loja', new Uint8Array([1]), { fetch });
    await buscarAtualizacao('android', { fetch });
    for (const c of chamadas) {
      assert.equal(c.opcoes.headers['x-app-build'], '5');
      assert.equal(c.opcoes.headers['x-app-plataforma'], 'android');
    }
    assert.match(chamadas[2].url, /\/publico\/app\/atualizacao\?plataforma=android$/);
    // Sem identidade (web sem o build de teste): nenhum cabeçalho.
    usarIdentidadeDoApp({ build: null, plataforma: null });
    await requisitar('GET', '/publico/lojas', { fetch });
    assert.equal('x-app-build' in chamadas[3].opcoes.headers, false);
    assert.equal('x-app-plataforma' in chamadas[3].opcoes.headers, false);
  } finally {
    usarIdentidadeDoApp({});
  }
  // A checagem desiste em 4 s (o fetch que nunca responde vira erro de rede).
  const inicio = Date.now();
  await assert.rejects(
    buscarAtualizacao('android', {
      tempoLimiteMs: 50,
      fetch: (url, { signal }) =>
        new Promise((_, rejeitar) => signal.addEventListener('abort', () => rejeitar(Object.assign(new Error('abortado'), { name: 'AbortError' })))),
    }),
    TypeError,
  );
  assert.ok(Date.now() - inicio < 2000);
});

test('abrir a loja no Android: a Play Store pelo componente explícito (sem o seletor do Samsung)', async () => {
  const chamadas = [];
  const abrirIntent = async (acao, params) => void chamadas.push(['intent', acao, params]);
  const abrirUrl = async (url) => void chamadas.push(['url', url]);
  assert.equal(await abrirLoja({ plataforma: 'android', linkLoja: PLAY, abrirIntent, abrirUrl }), true);
  assert.deepEqual(chamadas, [
    [
      'intent',
      'android.intent.action.VIEW',
      { data: 'market://details?id=br.com.taaki.app', packageName: 'com.android.vending', className: 'com.google.android.finsky.activities.MarketDeepLinkHandlerActivity' },
    ],
  ]);
  assert.equal(PACOTE_PLAY_STORE, 'com.android.vending');
  assert.equal(ATIVIDADE_PLAY_STORE, 'com.google.android.finsky.activities.MarketDeepLinkHandlerActivity');
});

test('abrir a loja no Android sem a Play Store: o https do Play; sem nada, false', async () => {
  const urls = [];
  const semPlay = async () => {
    throw new Error('ActivityNotFoundException');
  };
  // Mesmo sem o link vindo da API, cai no https do Play.
  assert.equal(await abrirLoja({ plataforma: 'android', linkLoja: null, abrirIntent: semPlay, abrirUrl: async (u) => void urls.push(u) }), true);
  assert.deepEqual(urls, ['https://play.google.com/store/apps/details?id=br.com.taaki.app']);
  const falha = async () => {
    throw new Error('sem navegador');
  };
  assert.equal(await abrirLoja({ plataforma: 'android', linkLoja: PLAY, abrirIntent: semPlay, abrirUrl: falha }), false);
});

test('abrir a loja no iOS: o https da App Store direto, nunca o intent', async () => {
  const chamadas = [];
  const abrirIntent = async () => void chamadas.push('intent');
  const abrirUrl = async (u) => void chamadas.push(u);
  const ios = 'https://apps.apple.com/app/id6739012345';
  assert.equal(await abrirLoja({ plataforma: 'ios', linkLoja: ios, abrirIntent, abrirUrl }), true);
  assert.deepEqual(chamadas, [ios]);
  assert.equal(await abrirLoja({ plataforma: 'ios', linkLoja: null, abrirIntent, abrirUrl }), false);
  assert.equal(
    await abrirLoja({
      plataforma: 'ios',
      linkLoja: ios,
      abrirIntent,
      abrirUrl: async () => {
        throw new Error('x');
      },
    }),
    false,
  );
});
