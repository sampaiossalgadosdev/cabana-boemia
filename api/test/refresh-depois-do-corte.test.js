import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';
import { revogadoPeloCorte } from '../src/lib/tokens.js';

/**
 * Refresh revogado pelo corte das sessões ("sair de todos", senha trocada ou redefinida) e
 * apresentado depois por um aparelho que ainda não sabia: é só sessão encerrada. A API responde
 * 401 `SESSAO_ENCERRADA` ("Sessão encerrada. Faça login novamente."), sem o "por segurança" do
 * `REFRESH_REUTILIZADO` (o PDV mostra a mensagem na tela de login: seria alarme falso) e sem
 * revogar mais nada (no cliente, antes, derrubava também a sessão aberta depois do corte).
 * O reuso de verdade (refresh girado e usado de novo) continua `REFRESH_REUTILIZADO`.
 */
test('revogadoPeloCorte: criado antes e revogado até o corte', () => {
  const corte = new Date('2026-12-04T12:00:01.000Z');
  const t = (criado, revogado) => ({ criadoEm: new Date(criado), revogadoEm: revogado && new Date(revogado) });
  assert.equal(revogadoPeloCorte(t('2026-12-01T00:00:00Z', '2026-12-04T12:00:00.400Z'), corte), true);
  assert.equal(revogadoPeloCorte(t('2026-12-01T00:00:00Z', '2026-12-03T09:00:00Z'), corte), true); // girado antes: sessão já encerrada
  assert.equal(revogadoPeloCorte(t('2026-12-01T00:00:00Z', null), corte), false);
  assert.equal(revogadoPeloCorte(t('2026-12-04T12:00:05Z', '2026-12-04T12:00:09Z'), corte), false); // sessão de depois do corte
  assert.equal(revogadoPeloCorte(t('2026-12-01T00:00:00Z', '2026-12-04T12:00:09Z'), corte), false); // revogado depois (reuso)
  assert.equal(revogadoPeloCorte(t('2026-12-01T00:00:00Z', '2026-12-04T12:00:00Z'), null), false); // nunca houve corte
});

describe('refresh apresentado depois do corte das sessões', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let dono;
  let admin;

  async function api(metodo, rota, { corpo, token, cabecalhos = {} } = {}) {
    const h = { ...cabecalhos };
    if (corpo !== undefined) h['content-type'] = 'application/json';
    if (token) h.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo;
  const renovar = (refreshToken) => api('POST', '/auth/refresh', { corpo: { refreshToken } });
  const depoisDoCorte = () => new Promise((r) => setTimeout(r, 1100)); // o corte é o próximo segundo cheio

  function esperarEncerrada(r, msg) {
    assert.equal(r.status, 401, msg);
    assert.equal(r.corpo.erro.codigo, 'SESSAO_ENCERRADA', msg);
    assert.equal(r.corpo.erro.mensagem.includes('segurança'), false, msg);
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');
    const { gerarHashSenha } = await import('../src/lib/senha.js');
    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    dono = await prisma.usuario.findUnique({ where: { email: 'dono@teste.com' } });
    admin = await prisma.usuario.create({ data: { nome: 'Admin', email: 'admin@teste.com', senhaHash: await gerarHashSenha('senha-do-admin'), papel: 'ADMIN' } });
    servidor = http.createServer(criarApp({ log: false }));
    await new Promise((r) => servidor.listen(0, r));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
  });

  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  test('equipe, "sair de todos": o PDV que renova depois leva SESSAO_ENCERRADA; quem entrou depois continua', async () => {
    const app = await login('dono@teste.com', 'senha-do-dono');
    const pdv = await login('dono@teste.com', 'senha-do-dono');
    assert.equal((await api('POST', '/auth/sair-de-todos', { token: app.accessToken })).status, 204);
    esperarEncerrada(await renovar(pdv.refreshToken), 'PDV');
    esperarEncerrada(await renovar(app.refreshToken), 'o próprio aparelho');

    await depoisDoCorte();
    const novo = await login('dono@teste.com', 'senha-do-dono');
    esperarEncerrada(await renovar(pdv.refreshToken), 'PDV de novo, depois do login novo');
    const r = await renovar(novo.refreshToken);
    assert.equal(r.status, 200, 'a sessão aberta depois do corte não cai');
  });

  test('equipe, senha trocada e senha redefinida pelo ADMIN: os outros aparelhos levam SESSAO_ENCERRADA', async () => {
    await depoisDoCorte();
    const este = await login('dono@teste.com', 'senha-do-dono');
    const outro = await login('dono@teste.com', 'senha-do-dono');
    const troca = await api('PUT', '/auth/senha', { token: este.accessToken, corpo: { senhaAtual: 'senha-do-dono', senhaNova: 'senha-nova-1' } });
    assert.equal(troca.status, 200);
    esperarEncerrada(await renovar(outro.refreshToken), 'senha trocada');
    assert.equal((await renovar(troca.corpo.refreshToken)).status, 200, 'quem trocou continua');

    await depoisDoCorte();
    const tkAdmin = (await login('admin@teste.com', 'senha-do-admin')).accessToken;
    const doDono = await login('dono@teste.com', 'senha-nova-1');
    const lojaId = dono.lojaId;
    assert.equal((await api('PUT', `/plataforma/lojas/${lojaId}/donos/${dono.id}/senha`, { token: tkAdmin, corpo: { senha: 'senha-nova-2' } })).status, 204);
    esperarEncerrada(await renovar(doDono.refreshToken), 'senha redefinida pelo ADMIN');
  });

  test('equipe, reuso de verdade (refresh girado usado de novo fora da tolerância) continua REFRESH_REUTILIZADO', async () => {
    await depoisDoCorte();
    const s = await login('dono@teste.com', 'senha-nova-2');
    assert.equal((await renovar(s.refreshToken)).status, 200);
    await prisma.refreshToken.updateMany({ where: { usuarioId: dono.id, substituidoPorId: { not: null } }, data: { revogadoEm: new Date(Date.now() - 5 * 60 * 1000) } });
    const reuso = await renovar(s.refreshToken);
    assert.equal(reuso.status, 401);
    assert.equal(reuso.corpo.erro.codigo, 'REFRESH_REUTILIZADO');
  });

  test('cliente do app, "sair de todos": SESSAO_ENCERRADA e a sessão aberta depois do corte NÃO cai', async () => {
    const { entrarComGoogle } = await import('../src/services/cliente.service.js');
    const um = await entrarComGoogle({ googleId: 'g-corte', email: 'corte@ex.com', nome: 'Ana' }, { comRefresh: true });
    const dois = await entrarComGoogle({ googleId: 'g-corte', email: 'corte@ex.com', nome: 'Ana' }, { comRefresh: true });
    assert.equal((await api('POST', '/cliente/sair-de-todos', { token: um.token })).status, 204);
    const r1 = await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: dois.refreshToken } });
    esperarEncerrada(r1, 'cliente');

    await depoisDoCorte();
    const tres = await entrarComGoogle({ googleId: 'g-corte', email: 'corte@ex.com', nome: 'Ana' }, { comRefresh: true });
    // O aparelho antigo acorda e tenta renovar: antes revogava TODOS os refresh do cliente.
    esperarEncerrada(await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: um.refreshToken } }), 'cliente, aparelho antigo');
    const r3 = await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: tres.refreshToken } });
    assert.equal(r3.status, 200, 'a sessão nova continua');
  });

  test('cliente do app, reuso de verdade continua REFRESH_REUTILIZADO e revoga todos', async () => {
    const { entrarComGoogle } = await import('../src/services/cliente.service.js');
    await depoisDoCorte();
    const s = await entrarComGoogle({ googleId: 'g-reuso', email: 'reuso@ex.com', nome: 'Bia' }, { comRefresh: true });
    const outra = await entrarComGoogle({ googleId: 'g-reuso', email: 'reuso@ex.com', nome: 'Bia' }, { comRefresh: true });
    assert.equal((await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: s.refreshToken } })).status, 200);
    const reuso = await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: s.refreshToken } });
    assert.equal(reuso.corpo.erro.codigo, 'REFRESH_REUTILIZADO');
    assert.equal((await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: outra.refreshToken } })).status, 401);
  });
});
