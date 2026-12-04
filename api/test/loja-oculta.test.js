import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/** Loja escondida da vitrine (a dos revisores das lojas de apps): fora de GET /publico/lojas, o resto igual. */
describe('loja escondida da vitrine', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  const api = async (metodo, rota, { corpo, token } = {}) => {
    const h = {};
    if (corpo !== undefined) h['content-type'] = 'application/json';
    if (token) h.authorization = `Bearer ${token}`;
    const r = await fetch(`${base}${rota}`, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const t = await r.text();
    return { status: r.status, corpo: t ? JSON.parse(t) : null };
  };

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { gerarHashSenha } = await import('../src/lib/senha.js');
    await prisma.usuario.create({ data: { nome: 'Admin', email: 'admin@teste.com', senhaHash: await gerarHashSenha('senha-do-admin'), papel: 'ADMIN' } });
    servidor = await new Promise((r) => {
      const s = criarApp({ log: false }).listen(0, () => r(s));
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
  });
  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  test('ADMIN cria a loja escondida e alterna; a vitrine não mostra, o slug continua respondendo', async () => {
    const admin = (await api('POST', '/auth/login', { corpo: { email: 'admin@teste.com', senha: 'senha-do-admin' } })).corpo.accessToken;
    const criada = await api('POST', '/plataforma/lojas', { token: admin, corpo: { slug: 'loja-revisao', nome: 'Loja Revisão', oculta: true } });
    assert.equal(criada.status, 201);
    assert.equal(criada.corpo.loja.oculta, true);
    const slugs = async () => (await api('GET', '/publico/lojas')).corpo.lojas.map((l) => l.slug);
    assert.deepEqual(await slugs(), ['cabana-boemia']);
    assert.equal((await api('GET', '/publico/lojas/loja-revisao/config')).status, 200);
    assert.equal((await api('GET', '/plataforma/lojas', { token: admin })).corpo.lojas.find((l) => l.slug === 'loja-revisao').oculta, true);

    const mostrar = await api('PATCH', `/plataforma/lojas/${criada.corpo.loja.id}`, { token: admin, corpo: { oculta: false } });
    assert.equal(mostrar.corpo.loja.oculta, false);
    assert.deepEqual((await slugs()).sort(), ['cabana-boemia', 'loja-revisao']);
    assert.equal((await api('PATCH', `/plataforma/lojas/${criada.corpo.loja.id}`, { token: admin, corpo: { oculta: 'sim' } })).status, 400);
  });
});
