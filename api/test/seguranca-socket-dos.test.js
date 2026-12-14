/**
 * Auditoria de segurança (C1): DoS pré-autenticação no Socket.IO.
 * - GHSA-v775-f652-7rv6 (engine.io < 6.6.12): um upgrade num caminho que não é do engine.io, seguido de RST,
 *   derrubava o processo ("Unhandled 'error' event"). Ataque reproduzido em scripts/seguranca/ataques/03-socketio.mjs.
 * - GHSA-c8pq-854x-25q2 (engine.io < 6.6.13) e GHSA-37g9-w4hg-h9qr (ws < 8.23.0): esgotamento de memória; a
 *   trava de versão abaixo impede voltar a uma versão vulnerável.
 * Sem banco: só o servidor HTTP com o Socket.IO da API.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { criarTempoReal } from '../src/lib/tempoReal.js';

const require = createRequire(import.meta.url);
/** Versão do pacote resolvido a partir de `de` (sobe até o package.json com o nome; alguns não exportam o package.json). */
function versao(pacote, de) {
  let dir = path.dirname(require.resolve(pacote, { paths: [de] }));
  for (;;) {
    const arq = path.join(dir, 'package.json');
    if (existsSync(arq)) {
      const pj = JSON.parse(readFileSync(arq, 'utf8'));
      if (pj.name === pacote) return pj.version;
    }
    const pai = path.dirname(dir);
    if (pai === dir) throw new Error(`package.json de ${pacote} não encontrado`);
    dir = pai;
  }
}
const maiorOuIgual = (v, minimo) => {
  const a = v.split('.').map(Number);
  const b = minimo.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

test('engine.io e ws do runtime da API estão nas versões corrigidas', () => {
  const dirSocketIo = require.resolve('socket.io');
  const engine = versao('engine.io', dirSocketIo);
  const dirEngine = require.resolve('engine.io', { paths: [dirSocketIo] });
  const ws = versao('ws', dirEngine);
  assert.ok(maiorOuIgual(engine, '6.6.13'), `engine.io ${engine} < 6.6.13 (GHSA-v775, GHSA-c8pq)`);
  assert.ok(maiorOuIgual(ws, '8.23.0'), `ws ${ws} < 8.23.0 (GHSA-37g9)`);
});

test('upgrade fora do caminho do Socket.IO seguido de RST não derruba o processo', async () => {
  const servidor = http.createServer((req, res) => res.end('vivo'));
  const io = criarTempoReal(servidor);
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const { port } = servidor.address();
  const naoTratados = [];
  const aoErro = (err) => naoTratados.push(err);
  process.on('uncaughtException', aoErro);
  try {
    for (let i = 0; i < 5; i++) {
      await new Promise((ok) => {
        const s = net.connect(port, '127.0.0.1', () => {
          s.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
          setTimeout(() => {
            s.resetAndDestroy();
            ok();
          }, 10);
        });
        s.on('error', () => {});
      });
    }
    await new Promise((ok) => setTimeout(ok, 1500)); // passa do timeout de 1 s do engine.io
    const r = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(await r.text(), 'vivo');
    assert.deepEqual(naoTratados.map((e) => e.message), [], 'erro não tratado do engine.io');
  } finally {
    process.off('uncaughtException', aoErro);
    io.close();
    await new Promise((ok) => servidor.close(() => ok()));
  }
});
