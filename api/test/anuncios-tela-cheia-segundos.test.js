import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Verificação do lançamento: os segundos até liberar o X da tela cheia, configurados pelo
 * ADMIN em Configurações da plataforma, chegam ao app em GET /publico/anuncios (telaCheia).
 * O app usa esse número (`segundosDoX`, testado em app/test/tela-cheia.test.js).
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const local = (iso) => new Date(`${iso}-03:00`);

describe('tela cheia: segundos do X do admin até o app', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tkAdmin;
  let tkDono;
  const agora = local('2026-12-04T12:00');

  async function api(metodo, rota, { corpo, token, bruto } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (bruto) headers['content-type'] = 'image/png';
    else if (corpo !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: bruto ?? (corpo === undefined ? undefined : JSON.stringify(corpo)) });
    const texto = await res.text();
    return { status: res.status, headers: res.headers, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const usuarios = await import('../src/services/usuario.service.js');
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@teste.test', senha: 'senha-do-dono' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@teste.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@teste.test');
    servidor = criarApp({ log: false, relogio: () => agora }).listen(0);
    await new Promise((r) => servidor.once('listening', r));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tkAdmin = await login('admin@teste.test', 'senha-do-admin');
    tkDono = await login('dono@teste.test', 'senha-do-dono');

    // Um anúncio no ar (o app só pede a tela cheia com algum anúncio).
    const img = (await api('POST', '/plataforma/anuncios/imagens', { token: tkAdmin, bruto: PNG })).corpo.imagemId;
    const criado = await api('POST', '/plataforma/anuncios', {
      token: tkAdmin,
      corpo: {
        anuncianteNome: 'Açaí da Praça',
        anuncianteDocumento: '11222333000181',
        imagemId: img,
        destino: 'WHATSAPP',
        destinoWhatsapp: 'wa.me/5543988887777',
        inicio: '2026-12-01T00:00:00-03:00',
        fim: '2026-12-31T00:00:00-03:00',
        valorPagoCentavos: 0,
        naoDirigidoACriancas: true,
      },
    });
    assert.equal(criado.status, 201, JSON.stringify(criado.corpo));
  });

  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  const segundosNoApp = async () => (await api('GET', '/publico/anuncios')).corpo.telaCheia.segundos;

  test('padrão 3; o ADMIN muda para 5 e o app recebe 5; volta para 3 e o app recebe 3', async () => {
    assert.equal(await segundosNoApp(), 3);
    const cinco = await api('PUT', '/plataforma/configuracoes', { token: tkAdmin, corpo: { anuncioTelaCheiaSegundos: 5 } });
    assert.equal(cinco.status, 200, JSON.stringify(cinco.corpo));
    assert.equal((await api('GET', '/plataforma/configuracoes', { token: tkAdmin })).corpo.configuracao.anuncioTelaCheiaSegundos, 5);
    assert.equal(await segundosNoApp(), 5);
    assert.equal((await api('PUT', '/plataforma/configuracoes', { token: tkAdmin, corpo: { anuncioTelaCheiaSegundos: 3 } })).status, 200);
    assert.equal(await segundosNoApp(), 3);
  });

  test('fora de 1 a 15 ou não inteiro = 400 e nada muda; DONO = 403', async () => {
    for (const valor of [0, 16, 2.5, '5']) {
      const r = await api('PUT', '/plataforma/configuracoes', { token: tkAdmin, corpo: { anuncioTelaCheiaSegundos: valor } });
      assert.equal(r.status, 400, `valor ${JSON.stringify(valor)}`);
    }
    assert.equal((await api('PUT', '/plataforma/configuracoes', { token: tkDono, corpo: { anuncioTelaCheiaSegundos: 5 } })).status, 403);
    assert.equal(await segundosNoApp(), 3);
  });

  test('o WhatsApp como link wa.me curto foi guardado só com os dígitos e sai para o app como link com a mensagem', async () => {
    const [a] = (await api('GET', '/publico/anuncios')).corpo.anuncios;
    assert.deepEqual(a.destino, { tipo: 'LINK', url: 'https://wa.me/5543988887777?text=Vi%20seu%20an%C3%BAncio%20no%20Taaki%20Delivery', whatsapp: true });
    const salvo = await prisma.anuncio.findFirst();
    assert.equal(salvo.destinoWhatsapp, '5543988887777');
  });
});
