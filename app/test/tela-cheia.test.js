import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faltaParaOX, segundosDoX, textoDaAcao } from '../src/logica/anuncios.js';

test('tela cheia: segundos do X vêm da API (1 a 15), senão 3', () => {
  assert.equal(segundosDoX({ segundos: 5 }), 5);
  assert.equal(segundosDoX({ segundos: 15 }), 15);
  assert.equal(segundosDoX({ segundos: 0 }), 3);
  assert.equal(segundosDoX({ segundos: 16 }), 3);
  assert.equal(segundosDoX({ segundos: '5' }), 3);
  assert.equal(segundosDoX(undefined), 3, 'API antiga sem o campo');
});

test('tela cheia: contagem regressiva até liberar o X', () => {
  assert.equal(faltaParaOX(null, 0, 3), 3, 'imagem ainda não apareceu');
  assert.equal(faltaParaOX(1000, 1000, 3), 3);
  assert.equal(faltaParaOX(1000, 1001, 3), 3);
  assert.equal(faltaParaOX(1000, 2001, 3), 2);
  assert.equal(faltaParaOX(1000, 3999, 3), 1);
  assert.equal(faltaParaOX(1000, 4000, 3), 0);
  assert.equal(faltaParaOX(1000, 9000, 3), 0);
});

test('tela cheia: texto do botão pelo destino', () => {
  assert.equal(textoDaAcao({ acao: { tipo: 'link', url: 'https://wa.me/1', whatsapp: true } }), 'Falar no WhatsApp');
  assert.equal(textoDaAcao({ acao: { tipo: 'link', url: 'https://x.example.com', whatsapp: false } }), 'Saiba mais');
  assert.equal(textoDaAcao({ acao: { tipo: 'loja', caminho: '/loja/x' } }), 'Ver a loja');
  assert.equal(textoDaAcao({ acao: { tipo: 'nenhum' } }), null);
});
