import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILD_MAXIMO,
  LINK_MARKET_ANDROID,
  appStoreIdValido,
  decidirAtualizacao,
  errosDaVersaoApp,
  lerBuild,
  lerPlataforma,
  linkDaLoja,
} from '../src/atualizacao.js';

const ANDROID = linkDaLoja('android');

test('lerBuild: inteiro de 1 ao máximo do Play, também em texto', () => {
  assert.equal(lerBuild('5'), 5);
  assert.equal(lerBuild(5), 5);
  assert.equal(lerBuild(' 12 '), 12);
  assert.equal(lerBuild(BUILD_MAXIMO), BUILD_MAXIMO);
  for (const v of [null, undefined, '', '0', 0, -1, '5.1', 5.5, 'abc', '1e3', BUILD_MAXIMO + 1]) assert.equal(lerBuild(v), null, String(v));
});

test('lerPlataforma e links da loja', () => {
  assert.equal(lerPlataforma('ANDROID'), 'android');
  assert.equal(lerPlataforma('ios'), 'ios');
  assert.equal(lerPlataforma('web'), null);
  assert.equal(ANDROID, 'https://play.google.com/store/apps/details?id=br.com.taaki.app');
  assert.equal(LINK_MARKET_ANDROID, 'market://details?id=br.com.taaki.app');
  assert.equal(linkDaLoja('ios', '6739012345'), 'https://apps.apple.com/app/id6739012345');
  assert.equal(linkDaLoja('ios', null), null);
  assert.equal(linkDaLoja('ios', '12ab'), null);
  assert.equal(appStoreIdValido('123456'), true);
  assert.equal(appStoreIdValido('12345'), false);
});

test('decidir: silenciosa nunca mostra nada', () => {
  assert.equal(decidirAtualizacao({ modo: 'SILENCIOSA', buildMinimo: 9, buildRecente: 9, linkLoja: ANDROID }, 5), 'NENHUMA');
});

test('decidir: opcional abaixo do recente, nada a partir dele', () => {
  const c = { modo: 'OPCIONAL', buildMinimo: null, buildRecente: 6, linkLoja: ANDROID };
  assert.equal(decidirAtualizacao(c, 5), 'OPCIONAL');
  assert.equal(decidirAtualizacao(c, '5'), 'OPCIONAL');
  assert.equal(decidirAtualizacao(c, 6), 'NENHUMA');
  assert.equal(decidirAtualizacao(c, 7), 'NENHUMA');
  // Opcional com mínimo preenchido não bloqueia ninguém.
  assert.equal(decidirAtualizacao({ ...c, buildMinimo: 6 }, 3), 'OPCIONAL');
});

test('decidir: obrigatória bloqueia abaixo do mínimo e avisa entre o mínimo e o recente', () => {
  const c = { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8, linkLoja: ANDROID };
  assert.equal(decidirAtualizacao(c, 5), 'OBRIGATORIA');
  assert.equal(decidirAtualizacao(c, 6), 'OPCIONAL');
  assert.equal(decidirAtualizacao(c, 7), 'OPCIONAL');
  assert.equal(decidirAtualizacao(c, 8), 'NENHUMA');
  // Sem o recente: só bloqueia.
  assert.equal(decidirAtualizacao({ ...c, buildRecente: null }, 6), 'NENHUMA');
  assert.equal(decidirAtualizacao({ ...c, buildRecente: null }, 5), 'OBRIGATORIA');
});

test('decidir: sem build, sem configuração ou sem link para a loja = nada (nunca prende quem não tem como atualizar)', () => {
  const c = { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 6, linkLoja: ANDROID };
  assert.equal(decidirAtualizacao(c, null), 'NENHUMA');
  assert.equal(decidirAtualizacao(c, 'x'), 'NENHUMA');
  assert.equal(decidirAtualizacao(null, 5), 'NENHUMA');
  assert.equal(decidirAtualizacao({ ...c, linkLoja: null }, 5), 'NENHUMA');
});

test('cadastro: válido nos três modos', () => {
  assert.deepEqual(errosDaVersaoApp({ plataforma: 'android', modo: 'SILENCIOSA' }), {});
  assert.deepEqual(errosDaVersaoApp({ plataforma: 'android', modo: 'OPCIONAL', buildRecente: 6 }), {});
  assert.deepEqual(errosDaVersaoApp({ plataforma: 'android', modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 6, mensagem: 'Pix novo' }), {});
  assert.deepEqual(errosDaVersaoApp({ plataforma: 'ios', modo: 'OBRIGATORIA', buildMinimo: 6, appStoreId: '6739012345' }), {});
  // Silenciosa guarda os números para depois.
  assert.deepEqual(errosDaVersaoApp({ plataforma: 'ios', modo: 'SILENCIOSA', buildMinimo: 3, buildRecente: 4 }), {});
});

test('cadastro: obrigatória sem mínimo, opcional sem recente, recente menor que o mínimo', () => {
  assert.ok(errosDaVersaoApp({ plataforma: 'android', modo: 'OBRIGATORIA' }).buildMinimo);
  assert.ok(errosDaVersaoApp({ plataforma: 'android', modo: 'OPCIONAL' }).buildRecente);
  assert.ok(errosDaVersaoApp({ plataforma: 'android', modo: 'OBRIGATORIA', buildMinimo: 7, buildRecente: 6 }).buildRecente);
  assert.ok(errosDaVersaoApp({ plataforma: 'android', modo: 'SILENCIOSA', buildMinimo: 0 }).buildMinimo);
  assert.ok(errosDaVersaoApp({ plataforma: 'android', modo: 'OUTRO' }).modo);
  assert.ok(errosDaVersaoApp({ plataforma: 'android', modo: 'SILENCIOSA', mensagem: 'x'.repeat(201) }).mensagem);
});

test('cadastro: iOS precisa do ID da App Store para avisar ou bloquear; Android não tem ID', () => {
  assert.ok(errosDaVersaoApp({ plataforma: 'ios', modo: 'OPCIONAL', buildRecente: 6 }).appStoreId);
  assert.ok(errosDaVersaoApp({ plataforma: 'ios', modo: 'OBRIGATORIA', buildMinimo: 6 }).appStoreId);
  assert.ok(errosDaVersaoApp({ plataforma: 'ios', modo: 'SILENCIOSA', appStoreId: 'abc' }).appStoreId);
  assert.ok(errosDaVersaoApp({ plataforma: 'android', modo: 'SILENCIOSA', appStoreId: '123456' }).appStoreId);
});
