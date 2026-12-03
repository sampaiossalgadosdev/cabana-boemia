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

test('tela cheia: a vertical primeiro, depois a faixa 2:1; a API antiga (sem o campo) usa a faixa', async () => {
  const { anunciosParaMostrar, imagensDaTelaCheia } = await import('../src/logica/anuncios.js');
  const base = 'https://api.taakidelivery.com.br/api';
  const [com, sem] = anunciosParaMostrar(
    [
      { id: 1, anunciante: 'A', imagemUrl: '/api/publico/anuncios/imagens/1', imagemVerticalUrl: '/api/publico/anuncios/imagens/2', destino: { tipo: 'NENHUM' } },
      { id: 2, anunciante: 'B', imagemUrl: '/api/publico/anuncios/imagens/3', destino: { tipo: 'NENHUM' } },
    ],
    base,
  );
  assert.deepEqual(imagensDaTelaCheia(com), [
    { url: 'https://api.taakidelivery.com.br/api/publico/anuncios/imagens/2', vertical: true },
    { url: 'https://api.taakidelivery.com.br/api/publico/anuncios/imagens/1', vertical: false },
  ]);
  assert.deepEqual(imagensDaTelaCheia(sem), [{ url: 'https://api.taakidelivery.com.br/api/publico/anuncios/imagens/3', vertical: false }]);
});
