import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { io as conectarSocket } from 'socket.io-client';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Verificação do lançamento: sessões abertas ANTES do deploy do login de parceiro
 * (`Usuario.sessoesValidasDesde` nulo, refresh antigo, access com `iat` de antes) continuam
 * valendo: na API, na renovação e no tempo real. Só "sair de todos" ou trocar a senha corta.
 */
describe('sessões de antes do deploy continuam válidas', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let dono;

  async function api(metodo, rota, { corpo, token } = {}) {
    const h = {};
    if (corpo !== undefined) h['content-type'] = 'application/json';
    if (token) h.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  function conectar(token) {
    const socket = conectarSocket(new URL(base).origin, { path: '/api/socket.io', auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', (e) => {
        socket.close();
        reject(e);
      });
    });
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { criarTempoReal } = await import('../src/lib/tempoReal.js');
    const { criarDono } = await import('../src/services/usuario.service.js');
    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    dono = await prisma.usuario.findUnique({ where: { email: 'dono@teste.com' } });
    servidor = http.createServer(criarApp({ log: false }));
    criarTempoReal(servidor);
    await new Promise((r) => servidor.listen(0, r));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
  });

  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  test('a coluna nasce vazia para quem já existia (nenhum corte)', async () => {
    assert.equal(dono.sessoesValidasDesde, null);
  });

  test('access emitido 14 min antes (iat antigo) vale na API e no socket; refresh de 20 dias atrás renova', async () => {
    const { gerarAccessToken } = await import('../src/lib/tokens.js');
    const antigo = gerarAccessToken(dono, { iat: Date.now() - 14 * 60 * 1000 } /* ms */);
    assert.equal((await api('GET', '/auth/me', { token: antigo })).status, 200);
    const socket = await conectar(antigo);
    socket.close();

    // Refresh "de antes do deploy": login normal com as datas recuadas.
    const login = (await api('POST', '/auth/login', { corpo: { email: 'dono@teste.com', senha: 'senha-do-dono' } })).corpo;
    const vinteDias = new Date(Date.now() - 20 * 24 * 3600 * 1000);
    await prisma.refreshToken.updateMany({ where: { usuarioId: dono.id }, data: { criadoEm: vinteDias } });
    const renovado = await api('POST', '/auth/refresh', { corpo: { refreshToken: login.refreshToken } });
    assert.equal(renovado.status, 200, JSON.stringify(renovado.corpo));
    assert.equal((await api('GET', '/auth/me', { token: renovado.corpo.accessToken })).status, 200);
  });

  test('depois do "sair de todos" o mesmo access antigo cai (o corte só vale daí em diante)', async () => {
    const { gerarAccessToken } = await import('../src/lib/tokens.js');
    const antigo = gerarAccessToken(dono, { iat: Date.now() - 60 * 1000 });
    const atual = (await api('POST', '/auth/login', { corpo: { email: 'dono@teste.com', senha: 'senha-do-dono' } })).corpo.accessToken;
    assert.equal((await api('POST', '/auth/sair-de-todos', { token: atual })).status, 204);
    const r = await api('GET', '/auth/me', { token: antigo });
    assert.equal(r.status, 401);
    assert.equal(r.corpo.erro.codigo, 'SESSAO_ENCERRADA');
  });
});
