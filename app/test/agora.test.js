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

test('lista do dono: postado, sai do ar e as visualizações', async () => {
  const { textoPostado, textoSaiDoAr, textoVisualizacoes } = await import('../src/logica/agora.js');
  const agora = new Date('2026-12-13T15:00:00Z');
  assert.equal(textoPostado('2026-12-13T12:00:00Z', agora), 'Postado há 3 h');
  assert.equal(textoPostado('2026-12-13T14:59:50Z', agora), 'Postado agora');
  assert.equal(textoSaiDoAr('2026-12-14T12:00:00Z', agora), 'Sai do ar em 21 h');
  assert.equal(textoSaiDoAr('2026-12-13T15:40:00Z', agora), 'Sai do ar em 40 min');
  assert.equal(textoSaiDoAr('2026-12-13T15:00:20Z', agora), 'Sai do ar em menos de 1 min');
  assert.equal(textoVisualizacoes(0), 'Nenhuma visualização');
  assert.equal(textoVisualizacoes(undefined), 'Nenhuma visualização');
  assert.equal(textoVisualizacoes(1), '1 visualização');
  assert.equal(textoVisualizacoes(12), '12 visualizações');
});

test('visualização: uma vez por aparelho; sem rede tenta de novo; o registro esquece o que saiu do ar', async () => {
  const { contarVisualizacao, vistosValidos, CHAVE_VISTOS, GUARDA_VISTO_MS } = await import('../src/logica/agora.js');
  const dados = new Map();
  const storage = { getItem: async (k) => dados.get(k) ?? null, setItem: async (k, v) => dados.set(k, v), removeItem: async (k) => dados.delete(k) };
  const enviados = [];
  let semRede = false;
  const enviar = async (id) => {
    if (semRede) throw new TypeError('Network request failed');
    enviados.push(id);
  };
  const agora = Date.parse('2026-12-13T15:00:00Z');

  assert.equal(await contarVisualizacao(7, { enviar, storage, agora }), true);
  assert.equal(await contarVisualizacao(7, { enviar, storage, agora: agora + 60_000 }), false);
  // Duas chamadas ao mesmo tempo mandam uma só.
  const [a, b] = await Promise.all([contarVisualizacao(8, { enviar, storage, agora }), contarVisualizacao(8, { enviar, storage, agora })]);
  assert.deepEqual([a, b].sort(), [false, true]);
  assert.deepEqual(enviados, [7, 8]);
  // Sem rede: não grava, e na próxima vez manda.
  semRede = true;
  assert.equal(await contarVisualizacao(9, { enviar, storage, agora }), false);
  semRede = false;
  assert.equal(await contarVisualizacao(9, { enviar, storage, agora }), true);
  // Só ids e datas no aparelho; o vencido sai do registro.
  const salvo = JSON.parse(dados.get(CHAVE_VISTOS));
  assert.deepEqual(Object.keys(salvo).sort(), ['7', '8', '9']);
  assert.deepEqual(vistosValidos(salvo, agora + GUARDA_VISTO_MS + 1), {});
  assert.deepEqual(vistosValidos({ 1: 'x', 2: agora }, agora), { 2: agora });
  assert.deepEqual(vistosValidos(null), {});
  // Registro corrompido: começa de novo sem quebrar.
  dados.set(CHAVE_VISTOS, '{quebrado');
  assert.equal(await contarVisualizacao(10, { enviar, storage, agora }), true);
});

test('toques do visualizador: voltar na primeira recomeça; segurar é pausa, não toque', async () => {
  const { aoVoltar, SEGURAR_PARA_PAUSAR_MS, TEMPO_POR_FOTO_MS } = await import('../src/logica/agora.js');
  assert.deepEqual(aoVoltar(2), { indice: 1, recomecar: false });
  assert.deepEqual(aoVoltar(0), { indice: 0, recomecar: true });
  assert.ok(SEGURAR_PARA_PAUSAR_MS > 0 && SEGURAR_PARA_PAUSAR_MS < TEMPO_POR_FOTO_MS);
});

test('ocultar o Agora de uma loja: fica no aparelho, sem repetir; mostrar de novo; dado estragado vira lista vazia', async () => {
  const { CHAVE_OCULTAS, agoraVisivel, definirOculta, lerOcultas, ocultasValidas } = await import('../src/logica/agora.js');
  const dados = new Map();
  const storage = { getItem: async (k) => dados.get(k) ?? null, setItem: async (k, v) => dados.set(k, v), removeItem: async (k) => dados.delete(k) };
  assert.deepEqual(await lerOcultas(storage), []);
  assert.deepEqual(await definirOculta('top-pizza', true, { storage }), ['top-pizza']);
  assert.deepEqual(await definirOculta('top-pizza', true, { storage }), ['top-pizza'], 'sem repetir');
  assert.deepEqual(await definirOculta('parada', true, { storage }), ['top-pizza', 'parada']);
  assert.deepEqual(JSON.parse(dados.get(CHAVE_OCULTAS)), ['top-pizza', 'parada']);
  assert.deepEqual(await definirOculta('top-pizza', false, { storage }), ['parada']);
  // Anel: só com foto no ar e sem estar oculto.
  assert.equal(agoraVisivel(true, 'top-pizza', ['parada']), true);
  assert.equal(agoraVisivel(true, 'parada', ['parada']), false);
  assert.equal(agoraVisivel(false, 'top-pizza', []), false);
  assert.equal(agoraVisivel(true, 'top-pizza', undefined), true);
  // Dado estragado no aparelho.
  dados.set(CHAVE_OCULTAS, '{nao e json');
  assert.deepEqual(await lerOcultas(storage), []);
  assert.deepEqual(ocultasValidas(['a', 'a', '', 3, null, 'b']), ['a', 'b']);
  assert.deepEqual(ocultasValidas('a'), []);
});
