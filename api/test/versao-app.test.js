import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Controle de atualizações do app: o ADMIN escolhe o modo por plataforma
 * (PUT /plataforma/versoes-app/:plataforma) e o app lê a dele sem login
 * (GET /publico/app/atualizacao?plataforma=). O app manda X-App-Build e X-App-Plataforma em
 * toda requisição: a API só aceita (nada gravado nem recusado).
 */
describe('controle de atualizações do app', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tkAdmin;
  let tkDono;
  const ORIGEM = 'https://painel.exemplo.test';

  async function api(metodo, rota, { corpo, token, headers: extras = {} } = {}) {
    const headers = { ...extras };
    if (token) headers.authorization = `Bearer ${token}`;
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, headers: res.headers, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
  const salvar = (plataforma, corpo, token = tkAdmin) => api('PUT', `/plataforma/versoes-app/${plataforma}`, { token, corpo });
  const doApp = (plataforma) => api('GET', `/publico/app/atualizacao?plataforma=${plataforma}`);

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const usuarios = await import('../src/services/usuario.service.js');
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@teste.test', senha: 'senha-do-dono' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@teste.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@teste.test');
    servidor = criarApp({ log: false, corsOrigins: [ORIGEM] }).listen(0);
    await new Promise((r) => servidor.once('listening', r));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tkAdmin = await login('admin@teste.test', 'senha-do-admin');
    tkDono = await login('dono@teste.test', 'senha-do-dono');
  });

  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  test('a migration cria as duas plataformas em SILENCIOSA', async () => {
    const linhas = await prisma.versaoApp.findMany({ orderBy: { plataforma: 'asc' } });
    assert.deepEqual(
      linhas.map((l) => [l.plataforma, l.modo, l.buildMinimo, l.buildRecente, l.appStoreId]),
      [
        ['ANDROID', 'SILENCIOSA', null, null, null],
        ['IOS', 'SILENCIOSA', null, null, null],
      ],
    );
    const a = await doApp('android');
    assert.equal(a.status, 200);
    assert.equal(a.headers.get('cache-control'), 'no-cache');
    assert.deepEqual(a.corpo, {
      plataforma: 'android',
      modo: 'SILENCIOSA',
      buildMinimo: null,
      buildRecente: null,
      mensagem: null,
      linkLoja: 'https://play.google.com/store/apps/details?id=br.com.taaki.app',
    });
    const i = await doApp('ios');
    assert.equal(i.corpo.linkLoja, null); // sem o ID da App Store
    assert.equal((await doApp('web')).status, 400);
    assert.equal((await api('GET', '/publico/app/atualizacao')).status, 400);
  });

  test('só o ADMIN: dono = 403, sem login = 401', async () => {
    assert.equal((await api('GET', '/plataforma/versoes-app', { token: tkDono })).status, 403);
    assert.equal((await salvar('android', { modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null }, tkDono)).status, 403);
    assert.equal((await api('GET', '/plataforma/versoes-app')).status, 401);
  });

  test('ADMIN grava a obrigatória no Android e o app recebe; quem alterou fica registrado', async () => {
    const r = await salvar('android', { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 7, mensagem: '  Pix mais rápido  ' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.versao.modo, 'OBRIGATORIA');
    assert.equal(r.corpo.versao.mensagem, 'Pix mais rápido');
    assert.deepEqual(r.corpo.versao.atualizadoPor, { nome: 'Plataforma' });
    const a = await doApp('android');
    assert.deepEqual(
      { modo: a.corpo.modo, buildMinimo: a.corpo.buildMinimo, buildRecente: a.corpo.buildRecente, mensagem: a.corpo.mensagem },
      { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 7, mensagem: 'Pix mais rápido' },
    );
    assert.equal('atualizadoPor' in a.corpo, false);
    const lista = await api('GET', '/plataforma/versoes-app', { token: tkAdmin });
    assert.deepEqual(
      lista.corpo.versoes.map((v) => [v.plataforma, v.modo]),
      [
        ['android', 'OBRIGATORIA'],
        ['ios', 'SILENCIOSA'],
      ],
    );
  });

  test('validações: obrigatória sem mínimo, opcional sem recente, recente menor, iOS sem o ID, ID no Android', async () => {
    const casos = [
      ['android', { modo: 'OBRIGATORIA', buildMinimo: null, buildRecente: null }, 'buildMinimo'],
      ['android', { modo: 'OPCIONAL', buildMinimo: null, buildRecente: null }, 'buildRecente'],
      ['android', { modo: 'OBRIGATORIA', buildMinimo: 8, buildRecente: 7 }, 'buildRecente'],
      ['android', { modo: 'SILENCIOSA', buildMinimo: 0, buildRecente: null }, 'buildMinimo'],
      ['android', { modo: 'SILENCIOSA', buildMinimo: 2.5, buildRecente: null }, 'buildMinimo'],
      ['android', { modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null, appStoreId: '123456' }, 'appStoreId'],
      ['ios', { modo: 'OPCIONAL', buildMinimo: null, buildRecente: 6 }, 'appStoreId'],
      ['ios', { modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null, appStoreId: 'abc123' }, 'appStoreId'],
      ['android', { modo: 'NADA', buildMinimo: null, buildRecente: null }, 'modo'],
      ['android', { modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null, mensagem: 'x'.repeat(201) }, 'mensagem'],
    ];
    for (const [plataforma, corpo, campo] of casos) {
      const r = await salvar(plataforma, corpo);
      assert.equal(r.status, 400, `${JSON.stringify(corpo)} → ${JSON.stringify(r.corpo)}`);
      assert.equal(r.corpo.erro.codigo, 'VALIDACAO');
      assert.ok(
        r.corpo.erro.detalhes.some((d) => d.campo === campo),
        `${JSON.stringify(corpo)}: ${JSON.stringify(r.corpo.erro.detalhes)}`,
      );
    }
    assert.equal((await api('PUT', '/plataforma/versoes-app/web', { token: tkAdmin, corpo: { modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null } })).status, 400);
    // Nada mudou no Android (continua a obrigatória do teste anterior).
    assert.equal((await doApp('android')).corpo.modo, 'OBRIGATORIA');
  });

  test('iOS com o ID da App Store: o link sai para o app; vazio volta a null', async () => {
    const r = await salvar('ios', { modo: 'OPCIONAL', buildMinimo: null, buildRecente: 6, appStoreId: ' 6739012345 ' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const i = await doApp('ios');
    assert.equal(i.corpo.linkLoja, 'https://apps.apple.com/app/id6739012345');
    assert.equal(i.corpo.modo, 'OPCIONAL');
    // Silenciosa sem o ID: aceito, e o link some.
    const s = await salvar('ios', { modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null, appStoreId: '' });
    assert.equal(s.status, 200, JSON.stringify(s.corpo));
    assert.equal((await doApp('ios')).corpo.linkLoja, null);
  });

  test('o banco recusa por CHECK o que a validação recusa (defesa extra)', async () => {
    await assert.rejects(prisma.versaoApp.update({ where: { plataforma: 'ANDROID' }, data: { modo: 'OPCIONAL', buildRecente: null } }));
    await assert.rejects(prisma.versaoApp.update({ where: { plataforma: 'IOS' }, data: { modo: 'OBRIGATORIA', buildMinimo: 5, appStoreId: null } }));
    await assert.rejects(prisma.versaoApp.update({ where: { plataforma: 'ANDROID' }, data: { appStoreId: '123456' } }));
  });

  test('cabeçalhos X-App-Build e X-App-Plataforma: aceitos (também no CORS), nada recusado', async () => {
    const r = await api('GET', '/publico/app/atualizacao?plataforma=android', { headers: { 'x-app-build': '5', 'x-app-plataforma': 'android' } });
    assert.equal(r.status, 200);
    const estranho = await api('GET', '/publico/lojas', { headers: { 'x-app-build': 'abc', 'x-app-plataforma': 'outra' } });
    assert.equal(estranho.status, 200);
    const pre = await fetch(`${base}/publico/lojas`, {
      method: 'OPTIONS',
      headers: { origin: ORIGEM, 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-app-build,x-app-plataforma' },
    });
    assert.ok(pre.status === 204 || pre.status === 200, String(pre.status));
    const permitidos = (pre.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    assert.ok(permitidos.includes('x-app-build') && permitidos.includes('x-app-plataforma'), permitidos);
  });
});
