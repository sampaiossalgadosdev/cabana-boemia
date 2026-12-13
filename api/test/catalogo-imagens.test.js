import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Banco de imagens da plataforma (fotos dos produtos de marca): cadastro no deploy pelo JSON
 * (idempotente pela chave, atualiza o que mudou), busca pelo nome normalizado, a rota pública da
 * foto, a sugestão na retaguarda, o cadastro do produto aceitando a foto e o JSON de loja nova
 * aplicando a foto e a descrição pelo nome.
 */
describe('banco de imagens: cadastro, busca, rota e uso no produto', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tokenDono;
  let normalizarTermo;
  let semearCatalogoImagens;

  async function api(metodo, rota, { corpo, token = tokenDono } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const tipo = res.headers.get('content-type') ?? '';
    return { status: res.status, headers: res.headers, corpo: tipo.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    ({ normalizarTermo } = await import('../src/services/catalogoImagem.service.js'));
    ({ semearCatalogoImagens } = await import('../scripts/semear-catalogo-imagens.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');
    await criarDono({ nome: 'Dono', email: 'dono-cat@teste.com', senha: 'senha-do-dono' });
    servidor = http.createServer(criarApp({ log: false }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tokenDono = (await api('POST', '/auth/login', { corpo: { email: 'dono-cat@teste.com', senha: 'senha-do-dono' }, token: null })).corpo.accessToken;
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('o nome do produto vira o mesmo termo, com ou sem hífen, acento, espaço e "litros"', () => {
    for (const nome of ['Coca-Cola 2L', 'coca cola 2 litros', 'COCA-COLA 2 L', 'Coca Cola 2lts']) assert.equal(normalizarTermo(nome), 'cocacola2l', nome);
    assert.equal(normalizarTermo('Tropí Cola 2L'), 'tropicola2l');
    assert.equal(normalizarTermo('Fanta Lata 350 ml'), 'fantalata350ml');
    assert.equal(normalizarTermo('Coca-Cola 1 Litro'), 'cocacola1l');
  });

  test('o JSON de verdade: 16 fotos criadas, rodar de novo não muda nada, cada foto até 500 KB', async () => {
    const quieto = { log: () => {}, avisar: () => {} };
    const r = await semearCatalogoImagens({ prisma, ...quieto });
    assert.equal(r.length, 16);
    assert.ok(r.every((x) => x.resultado === 'CRIADA'), JSON.stringify(r));
    const r2 = await semearCatalogoImagens({ prisma, ...quieto });
    assert.ok(r2.every((x) => x.resultado === 'IGUAL'));
    const fotos = await prisma.imagemCatalogo.findMany();
    assert.equal(fotos.length, 16);
    assert.ok(fotos.every((f) => f.dados.length <= 500 * 1024 && f.mime === 'image/jpeg' && /^https:\/\//.test(f.fonte)));
    const coca = fotos.find((f) => f.chave === 'coca-cola-2l');
    assert.ok(coca.termos.includes('cocacola2l') && coca.termos.includes('cocacolaoriginal2litros'.replace('litros', 'l')));
  });

  test('mudou a descrição ou a imagem: atualiza na mesma chave (o id da foto não muda)', async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'catalogo-'));
    try {
      const real = JSON.parse(fs.readFileSync(path.join(API, 'prisma/catalogo-imagens/catalogo.json'), 'utf8'));
      const coca = { ...real.find((e) => e.chave === 'coca-cola-2l'), descricao: 'Descrição nova.' };
      fs.copyFileSync(path.join(API, 'prisma/catalogo-imagens/coca-cola-2l.jpg'), path.join(pasta, 'coca-cola-2l.jpg'));
      const ruim = { ...coca, chave: 'sem-fonte', fonte: 'http://inseguro.com/a.jpg' };
      fs.writeFileSync(path.join(pasta, 'catalogo.json'), JSON.stringify([coca, ruim]));
      const antes = await prisma.imagemCatalogo.findUnique({ where: { chave: 'coca-cola-2l' } });
      const avisos = [];
      const r = await semearCatalogoImagens({ prisma, pasta, log: () => {}, avisar: (m) => avisos.push(m) });
      assert.deepEqual(r.map((x) => x.resultado), ['ATUALIZADA', 'ERRO']);
      assert.match(avisos[0], /\*\*\* \[catalogo-imagens\] ERRO NA IMAGEM sem-fonte/);
      const depois = await prisma.imagemCatalogo.findUnique({ where: { chave: 'coca-cola-2l' } });
      assert.equal(depois.id, antes.id);
      assert.equal(depois.descricao, 'Descrição nova.');
      assert.equal(await prisma.imagemCatalogo.count({ where: { chave: 'sem-fonte' } }), 0);
    } finally {
      fs.rmSync(pasta, { recursive: true, force: true });
    }
  });

  test('rota pública da foto (cache de 1 dia, nosniff) e a sugestão da retaguarda pelo nome', async () => {
    const coca = await prisma.imagemCatalogo.findUnique({ where: { chave: 'coca-cola-2l' } });
    const foto = await api('GET', `/publico/catalogo/imagens/${coca.id}`, { token: null });
    assert.equal(foto.status, 200);
    assert.equal(foto.headers.get('content-type'), 'image/jpeg');
    assert.equal(foto.headers.get('cache-control'), 'public, max-age=86400');
    assert.equal(foto.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(foto.corpo.length, coca.dados.length);
    assert.equal((await api('GET', '/publico/catalogo/imagens/999999', { token: null })).status, 404);

    const s = await api('GET', `/retaguarda/catalogo-imagens/sugestao?nome=${encodeURIComponent('Coca Cola 2 litros')}`);
    assert.deepEqual(s.corpo.sugestao, { id: coca.id, nome: 'Coca-Cola Original 2 litros', descricao: coca.descricao, imagemUrl: `/api/publico/catalogo/imagens/${coca.id}` });
    assert.equal((await api('GET', '/retaguarda/catalogo-imagens/sugestao?nome=X-Bacon')).corpo.sugestao, null);
    assert.equal((await api('GET', '/retaguarda/catalogo-imagens/sugestao?nome=Coca', { token: null })).status, 401);
  });

  test('o produto aceita a foto do banco (que existe) e recusa um id que não existe', async () => {
    const xBacon = await prisma.produto.findFirst({ where: { nome: 'X-Bacon' }, include: { turnos: true } });
    const coca = await prisma.imagemCatalogo.findUnique({ where: { chave: 'coca-cola-2l' } });
    const corpo = (imagemUrl) => ({
      nome: 'Coca-Cola 2L (teste)',
      descricao: '',
      categoriaId: xBacon.categoriaId,
      tipoPreco: 'UNIDADE',
      precoCentavos: 1500,
      ativo: true,
      turnoIds: xBacon.turnos.map((t) => t.turnoId),
      insumos: [],
      imagemUrl,
    });
    const ok = await api('POST', '/retaguarda/produtos', { corpo: corpo(`/api/publico/catalogo/imagens/${coca.id}`) });
    assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
    assert.equal(ok.corpo.produto.imagemUrl, `/api/publico/catalogo/imagens/${coca.id}`);
    const naoExiste = await api('POST', '/retaguarda/produtos', { corpo: { ...corpo('/api/publico/catalogo/imagens/999999'), nome: 'Outro' } });
    assert.equal(naoExiste.corpo.erro.codigo, 'IMAGEM_INVALIDA');
  });

  test('loja nova por JSON: produto sem foto ganha só a foto do banco pelo nome (a descrição fica a do JSON)', async () => {
    const { semearLojasNovas } = await import('../scripts/semear-lojas-novas.js');
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'lojas-novas-'));
    try {
      const dados = {
        loja: { slug: 'bar-teste', nome: 'Bar Teste' },
        catalogo: [
          {
            categoria: 'Bebidas',
            produtos: [
              { nome: 'Coca-Cola 2L', precoCentavos: 1500 },
              { nome: 'Brahma Lata', descricao: 'Gelada.', precoCentavos: 500 },
              { nome: 'Skol Lata', precoCentavos: 500, imagemUrl: 'https://exemplo.com/skol.jpg' },
              { nome: 'Suco da Casa', precoCentavos: 800 },
            ],
          },
        ],
      };
      fs.writeFileSync(path.join(pasta, 'bar.json'), JSON.stringify(dados));
      const r = await semearLojasNovas({ prisma, pasta, log: () => {}, avisar: () => {} });
      assert.equal(r[0].resultado, 'CRIADA', JSON.stringify(r));
      const loja = await prisma.loja.findUnique({ where: { slug: 'bar-teste' } });
      const p = Object.fromEntries((await prisma.produto.findMany({ where: { lojaId: loja.id } })).map((x) => [x.nome, x]));
      const coca = await prisma.imagemCatalogo.findUnique({ where: { chave: 'coca-cola-2l' } });
      const brahma = await prisma.imagemCatalogo.findUnique({ where: { chave: 'brahma-chopp-lata-350ml' } });
      assert.equal(p['Coca-Cola 2L'].imagemUrl, `/api/publico/catalogo/imagens/${coca.id}`);
      assert.equal(p['Coca-Cola 2L'].descricao, '', 'a descrição do banco não é aplicada');
      assert.equal(p['Brahma Lata'].imagemUrl, `/api/publico/catalogo/imagens/${brahma.id}`);
      assert.equal(p['Brahma Lata'].descricao, 'Gelada.', 'com descrição: a do JSON');
      assert.equal(p['Skol Lata'].imagemUrl, 'https://exemplo.com/skol.jpg', 'com foto: a do JSON');
      assert.equal(p['Suco da Casa'].imagemUrl, null);
    } finally {
      fs.rmSync(pasta, { recursive: true, force: true });
    }
  });
});
