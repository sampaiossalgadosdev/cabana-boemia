import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { io as conectarSocket } from 'socket.io-client';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Sessões da equipe (login de parceiro, Etapa 1): sair de todos os aparelhos, trocar a própria
 * senha e o ADMIN redefinindo a senha do dono. Encerrar = refresh revogados e o access já emitido
 * recusado na hora (`Usuario.sessoesValidasDesde`), inclusive no tempo real.
 */
describe('sessões da equipe', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;

  async function api(metodo, rota, { corpo, token, headers = {} } = {}) {
    const h = { ...headers };
    if (corpo !== undefined) h['content-type'] = 'application/json';
    if (token) h.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = (email, senha) => api('POST', '/auth/login', { corpo: { email, senha } });

  async function conectar(token, auth = {}) {
    const socket = conectarSocket(new URL(base).origin, {
      path: '/api/socket.io',
      auth: { token, ...auth },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return socket;
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { criarTempoReal } = await import('../src/lib/tempoReal.js');
    const { criarDono } = await import('../src/services/usuario.service.js');
    const { gerarHashSenha } = await import('../src/lib/senha.js');
    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    await criarDono({ nome: 'Outra Dona', email: 'outra@teste.com', senha: 'senha-da-outra' });
    await prisma.usuario.create({ data: { nome: 'Admin', email: 'admin@teste.com', senhaHash: await gerarHashSenha('senha-do-admin'), papel: 'ADMIN' } });
    await prisma.usuario.create({
      data: { nome: 'Edu Entregador', email: 'edu@teste.com', senhaHash: await gerarHashSenha('senha-do-edu'), papel: 'ENTREGADOR', entregador: {
          create: {
            telefone: '43999990001',
            chavePix: 'edu@pix',
            dataNascimento: new Date('1990-01-01'),
            cnhCategoria: 'A',
            cnhPrimeiraHabilitacao: new Date('2015-01-01'),
          },
        },
      },
    });

    servidor = http.createServer(criarApp({ log: false }));
    criarTempoReal(servidor);
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('sair de todos: o access e o refresh de todos os aparelhos caem na hora, o socket cai e a reconexão é recusada; entrar de novo funciona', async () => {
    const pdv = (await login('dono@teste.com', 'senha-do-dono')).corpo;
    const celular = (await login('dono@teste.com', 'senha-do-dono')).corpo;
    const socket = await conectar(pdv.accessToken);
    try {
      const caiu = new Promise((resolve) => socket.once('disconnect', resolve));
      const r = await api('POST', '/auth/sair-de-todos', { token: celular.accessToken });
      assert.equal(r.status, 204);
      assert.equal(await caiu, 'io server disconnect');

      for (const s of [pdv, celular]) {
        const me = await api('GET', '/auth/me', { token: s.accessToken });
        assert.equal(me.status, 401);
        assert.equal(me.corpo.erro.codigo, 'SESSAO_ENCERRADA');
        assert.equal((await api('POST', '/auth/refresh', { corpo: { refreshToken: s.refreshToken } })).status, 401);
      }
      await assert.rejects(conectar(pdv.accessToken), /NAO_AUTENTICADO/);

      // Entrar de novo logo em seguida (no mesmo segundo do corte) já vale.
      const nova = (await login('dono@teste.com', 'senha-do-dono')).corpo;
      assert.equal((await api('GET', '/auth/me', { token: nova.accessToken })).status, 200);
      const renovada = await api('POST', '/auth/refresh', { corpo: { refreshToken: nova.refreshToken } });
      assert.equal(renovada.status, 200);
      assert.equal((await api('GET', '/auth/me', { token: renovada.corpo.accessToken })).status, 200);
      (await conectar(renovada.corpo.accessToken)).close();
    } finally {
      socket.close();
    }
  });

  test('sair de todos sem login = 401', async () => {
    assert.equal((await api('POST', '/auth/sair-de-todos')).status, 401);
  });

  test('trocar a própria senha: senha atual errada = 422 (a sessão continua), curta = 400; certa = os outros aparelhos caem e este recebe sessão nova', async () => {
    const outro = (await login('outra@teste.com', 'senha-da-outra')).corpo;
    const este = (await login('outra@teste.com', 'senha-da-outra')).corpo;

    const errada = await api('PUT', '/auth/senha', { token: este.accessToken, corpo: { senhaAtual: 'nao-e-esta', senhaNova: 'senha-nova-123' } });
    assert.equal(errada.status, 422);
    assert.equal(errada.corpo.erro.codigo, 'SENHA_ATUAL_INCORRETA');
    assert.equal((await api('GET', '/auth/me', { token: este.accessToken })).status, 200);

    const curta = await api('PUT', '/auth/senha', { token: este.accessToken, corpo: { senhaAtual: 'senha-da-outra', senhaNova: '123' } });
    assert.equal(curta.status, 400);

    const ok = await api('PUT', '/auth/senha', { token: este.accessToken, corpo: { senhaAtual: 'senha-da-outra', senhaNova: 'senha-nova-123' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.corpo.usuario.email, 'outra@teste.com');
    assert.equal((await api('GET', '/auth/me', { token: ok.corpo.accessToken })).status, 200);
    const renovada = await api('POST', '/auth/refresh', { corpo: { refreshToken: ok.corpo.refreshToken } });
    assert.equal(renovada.status, 200);

    // O aparelho antigo (e o access antigo deste) caem.
    assert.equal((await api('GET', '/auth/me', { token: outro.accessToken })).status, 401);
    assert.equal((await api('GET', '/auth/me', { token: este.accessToken })).status, 401);
    assert.equal((await api('POST', '/auth/refresh', { corpo: { refreshToken: outro.refreshToken } })).status, 401);

    assert.equal((await login('outra@teste.com', 'senha-da-outra')).status, 401);
    assert.equal((await login('outra@teste.com', 'senha-nova-123')).status, 200);
  });

  test('trocar a senha: 5 senhas atuais erradas em seguida = 429', async () => {
    const s = (await login('outra@teste.com', 'senha-nova-123')).corpo;
    let ultimo;
    for (let i = 0; i < 6; i++) {
      ultimo = await api('PUT', '/auth/senha', { token: s.accessToken, corpo: { senhaAtual: `errada-${i}`, senhaNova: 'outra-senha-123' } });
    }
    assert.equal(ultimo.status, 429);
    assert.equal(ultimo.corpo.erro.codigo, 'MUITAS_TENTATIVAS');
  });

  test('ADMIN redefine a senha do dono: lista os donos, as sessões do dono caem; dono de outra loja ou que não é dono = 404; DONO = 403', async () => {
    const admin = (await login('admin@teste.com', 'senha-do-admin')).corpo;
    const loja2 = await prisma.loja.create({ data: { slug: 'loja-dois', nome: 'Loja Dois' } });
    const { criarDono } = await import('../src/services/usuario.service.js');
    const dona2 = await criarDono({ nome: 'Dona Dois', email: 'dona2@teste.com', senha: 'senha-da-dona2' });
    const sessaoDona2 = (await login('dona2@teste.com', 'senha-da-dona2')).corpo;

    const lista = await api('GET', `/plataforma/lojas/${loja2.id}/donos`, { token: admin.accessToken });
    assert.equal(lista.status, 200);
    assert.deepEqual([], lista.corpo.donos, 'a Dona Dois foi criada na loja padrão (sem lojaId)');
    await prisma.usuario.update({ where: { id: dona2.id }, data: { lojaId: loja2.id } });
    const lista2 = await api('GET', `/plataforma/lojas/${loja2.id}/donos`, { token: admin.accessToken });
    assert.deepEqual(
      lista2.corpo.donos.map((d) => [d.email, d.ativo, d.senhaHash]),
      [['dona2@teste.com', true, undefined]],
    );

    const r = await api('PUT', `/plataforma/lojas/${loja2.id}/donos/${dona2.id}/senha`, { token: admin.accessToken, corpo: { senha: 'senha-redefinida' } });
    assert.equal(r.status, 204);
    assert.equal((await api('GET', '/auth/me', { token: sessaoDona2.accessToken })).corpo.erro.codigo, 'SESSAO_ENCERRADA');
    assert.equal((await api('POST', '/auth/refresh', { corpo: { refreshToken: sessaoDona2.refreshToken } })).status, 401);
    assert.equal((await login('dona2@teste.com', 'senha-redefinida')).status, 200);

    // Dono de outra loja (a padrão) pela loja 2, o ADMIN e senha curta.
    const donoCabana = await prisma.usuario.findUnique({ where: { email: 'dono@teste.com' } });
    assert.equal((await api('PUT', `/plataforma/lojas/${loja2.id}/donos/${donoCabana.id}/senha`, { token: admin.accessToken, corpo: { senha: 'senha-redefinida' } })).status, 404);
    const adminU = await prisma.usuario.findUnique({ where: { email: 'admin@teste.com' } });
    assert.equal((await api('PUT', `/plataforma/lojas/1/donos/${adminU.id}/senha`, { token: admin.accessToken, corpo: { senha: 'senha-redefinida' } })).status, 404);
    assert.equal((await api('PUT', `/plataforma/lojas/${loja2.id}/donos/${dona2.id}/senha`, { token: admin.accessToken, corpo: { senha: 'curta' } })).status, 400);
    assert.equal((await api('GET', '/plataforma/lojas/999999/donos', { token: admin.accessToken })).status, 404);

    const dono = (await login('dono@teste.com', 'senha-do-dono')).corpo;
    assert.equal((await api('GET', `/plataforma/lojas/${loja2.id}/donos`, { token: dono.accessToken })).status, 403);
    assert.equal((await api('PUT', `/plataforma/lojas/${loja2.id}/donos/${dona2.id}/senha`, { token: dono.accessToken, corpo: { senha: 'senha-redefinida' } })).status, 403);
  });

  test('redefinir acesso do entregador (ADMIN) e trocar a senha do atendente (dono) cortam também o access na hora', async () => {
    const admin = (await login('admin@teste.com', 'senha-do-admin')).corpo;
    const edu = (await login('edu@teste.com', 'senha-do-edu')).corpo;
    const eduU = await prisma.usuario.findUnique({ where: { email: 'edu@teste.com' } });
    assert.equal((await api('GET', '/entregador/eu', { token: edu.accessToken })).status, 200);
    assert.equal((await api('PUT', `/plataforma/entregadores/${eduU.id}/senha`, { token: admin.accessToken, corpo: { senha: 'senha-nova-edu' } })).status, 204);
    assert.equal((await api('GET', '/entregador/eu', { token: edu.accessToken })).status, 401);
    assert.equal((await login('edu@teste.com', 'senha-nova-edu')).status, 200);

    const dono = (await login('dono@teste.com', 'senha-do-dono')).corpo;
    const criado = await api('POST', '/usuarios', { token: dono.accessToken, corpo: { nome: 'Ana', email: 'ana@teste.com', senha: 'senha-da-ana' } });
    const ana = (await login('ana@teste.com', 'senha-da-ana')).corpo;
    assert.equal((await api('GET', '/auth/me', { token: ana.accessToken })).status, 200);
    const troca = await api('PATCH', `/usuarios/${criado.corpo.usuario.id}/senha`, { token: dono.accessToken, corpo: { senha: 'senha-nova-ana' } });
    assert.equal(troca.status, 204);
    assert.equal((await api('GET', '/auth/me', { token: ana.accessToken })).status, 401);
  });
});
