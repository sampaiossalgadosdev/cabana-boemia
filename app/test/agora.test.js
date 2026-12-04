import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ErroApi } from '../src/lib/api.js';
import { MOTIVOS_DENUNCIA, fotoAnterior, mensagemAoPostar, proximaFoto, tamanhoReduzido, tempoDesde, textoDoLimite } from '../src/logica/agora.js';

test('foto reduzida para caber em 1080 × 1920 mantendo a proporção, nunca aumentando', () => {
  assert.deepEqual(tamanhoReduzido(3000, 4000), { largura: 1080, altura: 1440, reduzir: true });
  assert.deepEqual(tamanhoReduzido(1080, 3840), { largura: 540, altura: 1920, reduzir: true });
  assert.deepEqual(tamanhoReduzido(4000, 3000), { largura: 1080, altura: 810, reduzir: true });
  assert.deepEqual(tamanhoReduzido(800, 600), { largura: 800, altura: 600, reduzir: false });
  assert.equal(tamanhoReduzido(0, 0).reduzir, false);
});

test('visualizador: próxima e anterior; o tempo desde a postagem', () => {
  assert.equal(proximaFoto(0, 3), 1);
  assert.equal(proximaFoto(2, 3), null);
  assert.equal(fotoAnterior(0), 0);
  assert.equal(fotoAnterior(2), 1);
  const agora = new Date('2026-12-10T15:00:00Z');
  assert.equal(tempoDesde('2026-12-10T14:59:40Z', agora), 'agora');
  assert.equal(tempoDesde('2026-12-10T14:55:00Z', agora), 'há 5 min');
  assert.equal(tempoDesde('2026-12-10T12:00:00Z', agora), 'há 3 h');
});

test('motivos da denúncia iguais aos da API e as mensagens ao postar', () => {
  assert.deepEqual(MOTIVOS_DENUNCIA.map((m) => m.id), ['IMPROPRIO', 'ENGANOSO', 'OFENSIVO', 'OUTRO']);
  assert.match(mensagemAoPostar(new ErroApi(409, { codigo: 'LIMITE_AGORA', mensagem: 'A loja já tem 5 fotos no Agora. Apague uma para postar outra.' })), /já tem 5 fotos/);
  assert.match(mensagemAoPostar(new ErroApi(413, { codigo: 'IMAGEM_GRANDE' })), /grande demais/);
  assert.match(mensagemAoPostar(new TypeError('Network request failed')), /Sem conexão/);
  assert.equal(textoDoLimite(2), '2 de 5 no ar');
});
