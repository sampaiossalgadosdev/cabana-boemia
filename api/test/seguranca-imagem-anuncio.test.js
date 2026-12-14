/**
 * Auditoria de segurança (B7): /api/publico/anuncios/imagens/:id servia qualquer imagem de anúncio
 * pelo id em sequência, também a de anúncio agendado (a peça de um anunciante antes do lançamento),
 * encerrado, desativado ou recém-enviada e nunca usada. Ataque em scripts/seguranca/ataques/.
 *
 * Agora a rota pública só serve a imagem (2:1 ou vertical) de um anúncio no ar; o ADMIN vê todas
 * pela rota da plataforma (a retaguarda usa essa).
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const HORA = 3600_000;

describe('segurança: imagem de anúncio só no ar', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tkAdmin;
  let admin;

  const get = (caminho, token) =>
    fetch(`${base}${caminho}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { criarDono, promoverAAdmin } = await import('../src/services/usuario.service.js');
    admin = await criarDono({ nome: 'Admin', email: 'admin-b7@teste.com', senha: 'senha-do-admin-b7' });
    await promoverAAdmin('admin-b7@teste.com');
    await new Promise((ok) => {
      servidor = criarApp({ log: false }).listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'admin-b7@teste.com', senha: 'senha-do-admin-b7' }),
    });
    tkAdmin = (await login.json()).accessToken;
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    await prisma.$disconnect();
  });

  const anuncio = (imagemId, inicio, fim, extra = {}) =>
    prisma.anuncio.create({
      data: {
        anuncianteNome: 'Anunciante', anuncianteDocumento: '52998224725', imagemId, destino: 'NENHUM',
        inicio, fim, valorPagoCentavos: 0, naoDirigidoACriancas: true, criadoPorId: admin.id, ...extra,
      },
    });

  test('imagem solta, de anúncio agendado, encerrado ou desativado = 404; no ar = 200; o ADMIN vê todas', async () => {
    const agora = Date.now();
    const imagem = async () => (await prisma.imagemAnuncio.create({ data: { mime: 'image/png', dados: PNG } })).id;
    const solta = await imagem();
    const agendada = await imagem();
    const encerrada = await imagem();
    const desativada = await imagem();
    const noAr = await imagem();
    const vertical = await imagem();
    await anuncio(agendada, new Date(agora + 24 * HORA), new Date(agora + 48 * HORA));
    await anuncio(encerrada, new Date(agora - 48 * HORA), new Date(agora - 24 * HORA));
    await anuncio(desativada, new Date(agora - HORA), new Date(agora + HORA), { ativo: false });
    await anuncio(noAr, new Date(agora - HORA), new Date(agora + HORA), { imagemVerticalId: vertical });

    for (const id of [solta, agendada, encerrada, desativada]) {
      assert.equal((await get(`/publico/anuncios/imagens/${id}`)).status, 404, `imagem ${id}`);
    }
    for (const id of [noAr, vertical]) {
      const r = await get(`/publico/anuncios/imagens/${id}`);
      assert.equal(r.status, 200);
      assert.ok(PNG.equals(Buffer.from(await r.arrayBuffer())));
    }
    const adm = await get(`/plataforma/anuncios/imagens/${agendada}`, tkAdmin);
    assert.equal(adm.status, 200);
    const corpo = await adm.json();
    assert.equal(corpo.mime, 'image/png');
    assert.ok(PNG.equals(Buffer.from(corpo.base64, 'base64')));
    assert.equal((await get(`/plataforma/anuncios/imagens/${agendada}`)).status, 401);
  });
});
