import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

// PNG 1×1 válido.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const DOIS_DIAS = 2 * 24 * 60 * 60 * 1000;

describe('foto do produto enviada do computador', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  const tk = {};
  let cabana;

  async function api(metodo, rota, { token, bytes, tipo = 'image/png', cabecalhos = {} } = {}) {
    const headers = { ...(token && { authorization: `Bearer ${token}` }), ...cabecalhos };
    if (bytes !== undefined) headers['content-type'] = tipo;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: bytes });
    const texto = await res.text();
    const json = (res.headers.get('content-type') ?? '').includes('json') && texto ? JSON.parse(texto) : null;
    return { status: res.status, corpo: json };
  }
  const login = async (email, senha) => {
    const res = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, senha }),
    });
    return (await res.json()).accessToken;
  };
  const enviar = (token, bytes, tipo, cabecalhos) => api('POST', '/retaguarda/produtos/imagens', { token, bytes, tipo, cabecalhos });
  const idDe = (url) => Number(url.split('/').pop());
  const existe = async (id) => (await prisma.imagemLoja.count({ where: { id } })) === 1;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const usuarios = await import('../src/services/usuario.service.js');
    await usuarios.criarDono({ nome: 'Dono Cabana', email: 'dono@cabana.test', senha: 'senha-do-dono' });
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@cabana.test', senha: 'senha-da-ana' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@teste.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@teste.test');
    servidor = http.createServer(criarApp({ log: false }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.dono = await login('dono@cabana.test', 'senha-do-dono');
    tk.ana = await login('ana@cabana.test', 'senha-da-ana');
    tk.admin = await login('admin@teste.test', 'senha-do-admin');
    cabana = await prisma.loja.findUnique({ where: { slug: 'cabana-boemia' } });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('dono envia a foto: 201 com o caminho, a imagem é servida e o produto salva com ela', async () => {
    const r = await enviar(tk.dono, PNG);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.match(r.corpo.imagemUrl, /^\/api\/publico\/imagens\/\d+$/);
    const img = await prisma.imagemLoja.findUnique({ where: { id: idDe(r.corpo.imagemUrl) } });
    assert.equal(img.lojaId, cabana.id);
    assert.equal(img.mime, 'image/png');

    const publica = await fetch(`${new URL(base).origin}${r.corpo.imagemUrl}`);
    assert.equal(publica.status, 200);
    assert.equal(publica.headers.get('content-type'), 'image/png');

    const produto = await prisma.produto.findFirst({
      where: { lojaId: cabana.id, tipoPreco: 'UNIDADE', controlaEstoque: false, insumos: { none: {} } },
      include: { turnos: true },
      orderBy: { id: 'asc' },
    });
    const corpo = {
      nome: produto.nome,
      descricao: produto.descricao,
      categoriaId: produto.categoriaId,
      tipoPreco: produto.tipoPreco,
      precoCentavos: produto.precoCentavos,
      ativo: produto.ativo,
      vendidoNoSite: produto.vendidoNoSite,
      controlaEstoque: false,
      estoqueMinimo: null,
      ordem: produto.ordem,
      turnoIds: produto.turnos.map((t) => t.turnoId),
      insumos: [],
      imagemUrl: r.corpo.imagemUrl,
    };
    const salvo = await fetch(`${base}/retaguarda/produtos/${produto.id}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${tk.dono}`, 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    assert.equal(salvo.status, 200, await salvo.clone().text());
    assert.equal((await prisma.produto.findUnique({ where: { id: produto.id } })).imagemUrl, r.corpo.imagemUrl);
  });

  test('arquivo inválido: SVG 415, vazio 400, grande 413; atendente 403; sem login 401', async () => {
    assert.equal((await enviar(tk.dono, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml')).status, 415);
    const vazio = await enviar(tk.dono, Buffer.alloc(0));
    assert.equal(vazio.status, 400);
    assert.match(vazio.corpo.erro.mensagem, /foto/);
    const grande = await enviar(tk.dono, Buffer.concat([PNG, Buffer.alloc(501 * 1024)]));
    assert.equal(grande.status, 413);
    assert.equal((await enviar(tk.ana, PNG)).status, 403);
    assert.equal((await enviar(undefined, PNG)).status, 401);
  });

  test('ADMIN envia pela loja escolhida (X-Loja); sem loja = 400', async () => {
    assert.equal((await enviar(tk.admin, PNG)).status, 400);
    const r = await enviar(tk.admin, PNG, 'image/png', { 'x-loja': 'cabana-boemia' });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal((await prisma.imagemLoja.findUnique({ where: { id: idDe(r.corpo.imagemUrl) } })).lojaId, cabana.id);
  });

  test('foto enviada e não usada some depois de 24 h; a usada, a recente e a logo ficam', async () => {
    const usada = (await enviar(tk.dono, PNG)).corpo.imagemUrl;
    const abandonada = (await enviar(tk.dono, PNG)).corpo.imagemUrl;
    const recente = (await enviar(tk.dono, PNG)).corpo.imagemUrl;
    const produto = await prisma.produto.findFirst({ where: { lojaId: cabana.id }, orderBy: { id: 'desc' } });
    await prisma.produto.update({ where: { id: produto.id }, data: { imagemUrl: usada } });
    const velho = new Date(Date.now() - DOIS_DIAS);
    await prisma.imagemLoja.updateMany({ where: { id: { in: [idDe(usada), idDe(abandonada)] } }, data: { criadoEm: velho } });
    const logoId = cabana.logoUrl?.startsWith('/api/publico/imagens/') ? idDe(cabana.logoUrl) : null;
    if (logoId) await prisma.imagemLoja.update({ where: { id: logoId }, data: { criadoEm: velho } });

    const nova = await enviar(tk.dono, PNG);
    assert.equal(nova.status, 201);
    assert.equal(await existe(idDe(abandonada)), false, 'enviada há 2 dias e nunca usada: apagada');
    assert.equal(await existe(idDe(usada)), true, 'foto de produto: fica');
    assert.equal(await existe(idDe(recente)), true, 'enviada agora (o dono ainda pode salvar): fica');
    assert.equal(await existe(idDe(nova.corpo.imagemUrl)), true);
    if (logoId) assert.equal(await existe(logoId), true, 'logo da loja: fica');
  });
});
