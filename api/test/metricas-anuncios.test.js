import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Métricas dos anúncios: o app manda em lote (POST /publico/anuncios/eventos),
 * só contagens por anúncio, dia (Brasília) e local; o ADMIN vê por período.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const local = (iso) => new Date(`${iso}-03:00`);

describe('métricas dos anúncios', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = local('2026-12-10T12:00');
  let tkAdmin;
  let tkDono;
  let a1;
  let a2;
  let futuro;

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
  const eventos = (lista) => api('POST', '/publico/anuncios/eventos', { corpo: { eventos: lista } });

  async function criarAnuncio(campos) {
    const img = await api('POST', '/plataforma/anuncios/imagens', { token: tkAdmin, bruto: PNG });
    const r = await api('POST', '/plataforma/anuncios', {
      token: tkAdmin,
      corpo: {
        anuncianteNome: 'Anunciante',
        anuncianteDocumento: '11.222.333/0001-81',
        imagemId: img.corpo.imagemId,
        destino: 'WHATSAPP',
        destinoWhatsapp: '43999990000',
        inicio: '2026-12-01T00:00:00-03:00',
        fim: '2026-12-31T00:00:00-03:00',
        valorPagoCentavos: 10000,
        naoDirigidoACriancas: true,
        ...campos,
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.anuncio;
  }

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
    a1 = await criarAnuncio({ anuncianteNome: 'Açaí da Praça' });
    a2 = await criarAnuncio({ anuncianteNome: 'Padaria Sol' });
    futuro = await criarAnuncio({ anuncianteNome: 'Futuro', inicio: '2027-01-01T00:00:00-03:00', fim: '2027-02-01T00:00:00-03:00' });
  });

  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  test('lote: soma por anúncio, dia e local; hoje e ontem valem; o resto é ignorado sem erro', async () => {
    const r = await eventos([
      { anuncioId: a1.id, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 3, cliques: 1 },
      { anuncioId: a1.id, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 2, cliques: 0 }, // repetido no lote: soma
      { anuncioId: a1.id, local: 'TELA_CHEIA', dia: '2026-12-09', exibicoes: 1, cliques: 1 }, // ontem
      { anuncioId: a2.id, local: 'CARROSSEL', dia: '2026-12-08', exibicoes: 9, cliques: 9 }, // anteontem: fora
      { anuncioId: futuro.id, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 4, cliques: 0 }, // não programado hoje
      { anuncioId: 99999, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 4, cliques: 0 }, // não existe
      { anuncioId: a2.id, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 0, cliques: 0 }, // nada
    ]);
    assert.equal(r.status, 202, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo, { aceitos: 2 });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    // Segundo envio soma no que já havia.
    await eventos([{ anuncioId: a1.id, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 5, cliques: 2 }]);
    const linhas = await prisma.metricaAnuncio.findMany({ orderBy: [{ dia: 'asc' }, { local: 'asc' }] });
    assert.deepEqual(
      linhas.map((l) => [l.anuncioId, l.dia.toISOString().slice(0, 10), l.local, l.exibicoes, l.cliques]),
      [
        [a1.id, '2026-12-09', 'TELA_CHEIA', 1, 1],
        [a1.id, '2026-12-10', 'CARROSSEL', 10, 3],
      ],
    );
    // Nada que identifique a pessoa: a tabela só tem as contagens.
    assert.deepEqual(Object.keys(linhas[0]).sort(), ['anuncioId', 'atualizadoEm', 'cliques', 'dia', 'exibicoes', 'local']);
  });

  test('lote: validação (vazio, mais de 50 linhas, contagem acima de 500, local e dia inválidos)', async () => {
    const linha = { anuncioId: a1.id, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 1, cliques: 0 };
    for (const lista of [[], Array.from({ length: 51 }, () => linha), [{ ...linha, exibicoes: 501 }], [{ ...linha, cliques: -1 }], [{ ...linha, local: 'X' }], [{ ...linha, dia: '10/12/2026' }]]) {
      assert.equal((await eventos(lista)).status, 400, JSON.stringify(lista).slice(0, 80));
    }
  });

  test('somas ao mesmo tempo não se perdem', async () => {
    await Promise.all(
      Array.from({ length: 10 }, () =>
        eventos([
          { anuncioId: a2.id, local: 'TELA_CHEIA', dia: '2026-12-10', exibicoes: 1, cliques: 1 },
          { anuncioId: a1.id, local: 'TELA_CHEIA', dia: '2026-12-10', exibicoes: 1, cliques: 0 },
        ]),
      ),
    );
    const l = await prisma.metricaAnuncio.findUnique({ where: { anuncioId_dia_local: { anuncioId: a2.id, dia: new Date('2026-12-10T00:00:00Z'), local: 'TELA_CHEIA' } } });
    assert.equal(l.exibicoes, 10);
    assert.equal(l.cliques, 10);
  });

  test('relatório do ADMIN: por anúncio e local no período, dia a dia de um anúncio; DONO = 403', async () => {
    const r = await api('GET', '/plataforma/anuncios/metricas?de=2026-12-01&ate=2026-12-10', { token: tkAdmin });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const doA1 = r.corpo.anuncios.find((a) => a.anuncioId === a1.id);
    assert.deepEqual(doA1.carrossel, { exibicoes: 10, cliques: 3 });
    assert.deepEqual(doA1.telaCheia, { exibicoes: 11, cliques: 1 });
    assert.deepEqual(doA1.total, { exibicoes: 21, cliques: 4 });
    assert.equal(doA1.anunciante, 'Açaí da Praça');
    assert.ok(!r.corpo.anuncios.some((a) => a.anuncioId === futuro.id), 'fora do período');
    // Só o dia 9: a tela cheia de ontem.
    const dia9 = await api('GET', '/plataforma/anuncios/metricas?de=2026-12-09&ate=2026-12-09', { token: tkAdmin });
    assert.deepEqual(dia9.corpo.anuncios.find((a) => a.anuncioId === a1.id).total, { exibicoes: 1, cliques: 1 });
    // Dia a dia de um anúncio.
    const um = await api('GET', `/plataforma/anuncios/metricas?de=2026-12-01&ate=2026-12-10&anuncioId=${a1.id}`, { token: tkAdmin });
    assert.deepEqual(
      um.corpo.dias.map((d) => [d.dia, d.carrossel.exibicoes, d.telaCheia.exibicoes]),
      [
        ['2026-12-09', 0, 1],
        ['2026-12-10', 10, 10],
      ],
    );
    assert.equal((await api('GET', '/plataforma/anuncios/metricas?de=2026-12-10&ate=2026-12-01', { token: tkAdmin })).status, 400);
    assert.equal((await api('GET', '/plataforma/anuncios/metricas?de=2025-01-01&ate=2026-12-10', { token: tkAdmin })).status, 400, 'mais de 366 dias');
    assert.equal((await api('GET', '/plataforma/anuncios/metricas?de=2026-12-01&ate=2026-12-10&anuncioId=99999', { token: tkAdmin })).status, 404);
    assert.equal((await api('GET', '/plataforma/anuncios/metricas?de=2026-12-01&ate=2026-12-10', { token: tkDono })).status, 403);
  });

  test('limite de envios por IP: depois de 30 em 10 minutos = 429', async () => {
    // Os testes anteriores já mandaram alguns; completa até passar do limite.
    let ultimo;
    for (let i = 0; i < 31; i++) ultimo = await eventos([{ anuncioId: a1.id, local: 'CARROSSEL', dia: '2026-12-10', exibicoes: 1, cliques: 0 }]);
    assert.equal(ultimo.status, 429);
    assert.equal(ultimo.corpo.erro.codigo, 'MUITAS_TENTATIVAS');
  });
});
