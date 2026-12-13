import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  COR_FUNDO_ABERTURA,
  DURACAO_PINGO_MS,
  DURACAO_RISCO_MS,
  DURACAO_TOTAL_MS,
  ESPERA_FINAL_MS,
  LARGURA_LOGO_ABERTURA,
  aberturaPendente,
  alturaDaLogo,
  marcarAbertura,
  modoDaAbertura,
  podeSair,
  reiniciarProcessoParaTeste,
} from '../src/logica/abertura.js';
import { PECAS_LOGO } from '../src/marca/pecasLogo.js';
import { lerPecas } from '../../shared/scripts/gerar-marca.mjs';
import config from '../app.config.js';

/** Animação de abertura: quando aparece e se combina com o splash nativo. */

test('abre do zero (processo novo): mostra; voltar do segundo plano no mesmo processo: não', () => {
  reiniciarProcessoParaTeste();
  assert.equal(aberturaPendente(), true, 'processo novo');
  marcarAbertura();
  // o app foi para o segundo plano e voltou: o módulo continua carregado
  assert.equal(aberturaPendente(), false);
  assert.equal(modoDaAbertura({ primeiraVez: aberturaPendente() }), 'nenhuma');
  // a tela raiz montou de novo no mesmo processo: também não
  assert.equal(aberturaPendente(), false);
  // o sistema matou o processo e o app abriu de novo: mostra
  reiniciarProcessoParaTeste();
  assert.equal(modoDaAbertura({ primeiraVez: aberturaPendente() }), 'animada');
});

test('perfis: cliente e dono veem; entregador não (nem pela notificação do chamado)', () => {
  assert.equal(modoDaAbertura({ primeiraVez: true, papel: null }), 'animada', 'cliente ou sem login');
  assert.equal(modoDaAbertura({ primeiraVez: true, papel: 'DONO' }), 'animada');
  assert.equal(modoDaAbertura({ primeiraVez: true, papel: 'ADMIN' }), 'animada');
  assert.equal(modoDaAbertura({ primeiraVez: true, papel: 'ENTREGADOR' }), 'nenhuma');
});

test('Reduzir movimento: a logo final parada', () => {
  assert.equal(modoDaAbertura({ primeiraVez: true, reduzirMovimento: true }), 'estatica');
  assert.equal(modoDaAbertura({ primeiraVez: true, papel: 'ENTREGADOR', reduzirMovimento: true }), 'nenhuma');
});

test('sai só com a animação terminada E o app pronto (carregamento não atrasa nem corta)', () => {
  assert.equal(podeSair({ animacaoTerminou: false, pronto: true }), false, 'carregou antes: espera a animação');
  assert.equal(podeSair({ animacaoTerminou: true, pronto: false }), false, 'demorou: segura o último quadro');
  assert.equal(podeSair({ animacaoTerminou: true, pronto: true }), true);
});

test('tempos: risco ~1 s, pingo ~250 ms, meio segundo parado depois do pingo, total ~2 s', () => {
  assert.equal(DURACAO_RISCO_MS, 1000);
  assert.equal(DURACAO_PINGO_MS, 250);
  assert.equal(ESPERA_FINAL_MS, 500);
  assert.ok(DURACAO_TOTAL_MS >= 1500 && DURACAO_TOTAL_MS <= 2100, String(DURACAO_TOTAL_MS));
});

test('splash nativo = primeiro quadro: mesma largura, mesmo fundo, mesma proporção', () => {
  const splash = config.plugins.find((p) => Array.isArray(p) && p[0] === 'expo-splash-screen')[1];
  assert.equal(splash.imageWidth, LARGURA_LOGO_ABERTURA);
  assert.equal(splash.backgroundColor, COR_FUNDO_ABERTURA);
  assert.equal(config.android.adaptiveIcon.backgroundColor, COR_FUNDO_ABERTURA);
  // cabe no círculo de 192 dp do Android 12+ (a largura é calculada pelo gerador; aqui, o limite grosso)
  assert.ok(LARGURA_LOGO_ABERTURA > 120 && LARGURA_LOGO_ABERTURA <= 192);
  // splash.png tem a proporção do viewBox da animação
  const png = fs.readFileSync(new URL('../assets/splash.png', import.meta.url));
  const largura = png.readUInt32BE(16), altura = png.readUInt32BE(20);
  assert.ok(Math.abs(altura / largura - alturaDaLogo(1)) < 0.002, `${largura}x${altura}`);
});

test('peças da animação = as do SVG da marca (gerado, nunca editado à mão)', () => {
  const svg = fs.readFileSync(new URL('../../shared/assets/brand/taaki-logo.svg', import.meta.url), 'utf8');
  const p = lerPecas(svg);
  for (const peca of ['risco', 'barra', 'delivery', 'taaki', 'pingo', 'traco', 'larguraTraco', 'comprimentoTraco']) {
    assert.equal(PECAS_LOGO[peca], p[peca], peca);
  }
  assert.equal(PECAS_LOGO.viewBox, p.viewBox.join(' '));
});
