import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { io as conectarSocket } from 'socket.io-client';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

describe('tempo real do app do garçom: sala do salão, só comandas, desligar derruba', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  const tk = {};
  let suco;

  async function api(metodo, rota, { corpo, token } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo && JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;

  async function conectar(auth) {
    const socket = conectarSocket(new URL(base).origin, { path: '/api/socket.io', auth, transports: ['websocket'], forceNew: true, reconnection: false });
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    return socket;
  }
  const proximo = (socket, evento, ms = 2000) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`sem ${evento}`)), ms);
      socket.once(evento, (d) => {
        clearTimeout(t);
        resolve(d);
      });
    });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarTempoReal } = await import('../src/lib/tempoReal.js');
    const { criarDono, criarAtendente } = await import('../src/services/usuario.service.js');
    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    await criarAtendente({ nome: 'Ana', email: 'ana@teste.com', senha: 'senha-da-ana', papel: 'GARCOM' });
    await criarAtendente({ nome: 'Bia', email: 'bia@teste.com', senha: 'senha-da-bia' });
    suco = await prisma.produto.findFirst({ where: { lojaId: 1, nome: 'Suco 300ml' } });
    await prisma.produto.update({ where: { id: suco.id }, data: { estoque: 50 } });

    servidor = http.createServer(criarApp({ log: false }));
    criarTempoReal(servidor);
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.dono = await login('dono@teste.com', 'senha-do-dono');
    tk.ana = await login('ana@teste.com', 'senha-da-ana');
    tk.bia = await login('bia@teste.com', 'senha-da-bia');
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('desligado: o socket do garçom é recusado', async () => {
    await assert.rejects(conectar({ token: tk.ana }), /SALAO_CELULAR_DESLIGADO/);
    await assert.rejects(conectar({ token: tk.bia, app: 'garcom' }), /SALAO_CELULAR_DESLIGADO/);
  });

  test('ligado: o PDV recebe o evento de sempre; o garçom recebe o resumo da comanda e nada de impressão', async () => {
    assert.equal((await api('PUT', '/retaguarda/salao-celular', { corpo: { ativo: true }, token: tk.dono })).status, 200);
    const garcom = await conectar({ token: tk.ana });
    const pdv = await conectar({ token: tk.bia });
    const impressoesNoGarcom = [];
    garcom.on('impressao:nova', (d) => impressoesNoGarcom.push(d));
    garcom.on('pedido:novo', (d) => impressoesNoGarcom.push(d));

    const noPdv = proximo(pdv, 'pedido:novo');
    const noGarcom = proximo(garcom, 'comanda:atualizada');
    const idEnvio = randomUUID();
    const aberta = await api('POST', '/garcom/comandas', { corpo: { idEnvio, nomeCliente: 'Lia' }, token: tk.ana });
    assert.equal(aberta.status, 201);
    assert.equal((await noPdv).nomeCliente, 'Lia');
    const resumo = await noGarcom;
    assert.equal(resumo.nomeCliente, 'Lia');
    assert.equal(resumo.abertaPor, 'Ana');
    assert.equal(resumo.recebimentos, undefined);
    assert.equal(resumo.itens, undefined);

    const atualizadaPdv = proximo(pdv, 'pedido:atualizado');
    const impressaoPdv = proximo(pdv, 'impressao:nova');
    const atualizadaGarcom = proximo(garcom, 'comanda:atualizada');
    const r = await api('POST', '/garcom/lancamentos', {
      corpo: { idEnvio: randomUUID(), comandaIdEnvio: idEnvio, itens: [{ produtoId: suco.id, quantidade: 2 }] },
      token: tk.ana,
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal((await atualizadaPdv).itens.length, 2);
    await impressaoPdv;
    assert.equal((await atualizadaGarcom).quantidadeItens, 2);
    // Impressão e pedido completo (com pagamentos) ficam só na sala da equipe.
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.deepEqual(impressoesNoGarcom, []);

    // Desligar avisa e derruba o garçom; o PDV continua.
    const aviso = proximo(garcom, 'salao:configurado');
    const caiu = proximo(garcom, 'disconnect');
    await api('PUT', '/retaguarda/salao-celular', { corpo: { ativo: false }, token: tk.dono });
    assert.deepEqual(await aviso, { ativo: false });
    await caiu;
    assert.ok(pdv.connected);
    pdv.close();
  });

  test('ADMIN não entra na sala do salão', async () => {
    await prisma.loja.update({ where: { id: 1 }, data: { salaoCelularAtivo: true } });
    const admin = await prisma.usuario.create({ data: { nome: 'Adm', email: 'adm@teste.com', senhaHash: (await prisma.usuario.findFirst()).senhaHash, papel: 'ADMIN' } });
    assert.ok(admin);
    const token = await login('adm@teste.com', 'senha-do-dono');
    await assert.rejects(conectar({ token, app: 'garcom', loja: 'cabana-boemia' }), /SEM_PERMISSAO/);
  });
});
