import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Agora (stories das lojas): o dono posta pela área da loja (até 5 no ar, 24 h), o cliente vê e
 * denuncia, o ADMIN modera (remove com motivo) e a faxina apaga o vencido (o denunciado ou removido,
 * 30 dias depois de sair do ar).
 */
describe('Agora (stories das lojas)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = new Date('2026-12-10T15:00:00Z');
  const relogio = () => agora;
  const HORA = 3600_000;
  let dono;
  let admin;
  let atendente;
  let donoOutra;

  // Bytes que passam pela checagem do tipo (assinatura do PNG/JPEG + enchimento).
  const png = (n = 2000) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(n)]);
  const jpeg = (n = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n)]);

  async function api(metodo, rota, { corpo, token, loja, arquivo, tipo = 'image/png' } = {}) {
    const h = {};
    if (corpo !== undefined) h['content-type'] = 'application/json';
    if (arquivo) h['content-type'] = tipo;
    if (token) h.authorization = `Bearer ${token}`;
    if (loja) h['x-loja'] = loja;
    const r = await fetch(`${base}${rota}`, { method: metodo, headers: h, body: arquivo ?? (corpo === undefined ? undefined : JSON.stringify(corpo)) });
    const ct = r.headers.get('content-type') ?? '';
    const corpoR = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, corpo: corpoR, headers: r.headers };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
  const postar = (token, arquivo = png(), opcoes = {}) => api('POST', '/retaguarda/agora', { token, arquivo, ...opcoes });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');
    const { gerarHashSenha } = await import('../src/lib/senha.js');
    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    const outra = await prisma.loja.create({ data: { slug: 'outra-loja', nome: 'Outra Loja' } });
    await criarDono({ nome: 'Dona Outra', email: 'outra@teste.com', senha: 'senha-da-outra', lojaId: outra.id });
    await prisma.usuario.create({ data: { nome: 'Admin', email: 'admin@teste.com', senhaHash: await gerarHashSenha('senha-do-admin'), papel: 'ADMIN' } });
    servidor = await new Promise((r) => {
      const s = criarApp({ log: false, relogio }).listen(0, () => r(s));
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    dono = await login('dono@teste.com', 'senha-do-dono');
    donoOutra = await login('outra@teste.com', 'senha-da-outra');
    admin = await login('admin@teste.com', 'senha-do-admin');
    await api('POST', '/usuarios', { token: dono, corpo: { nome: 'Ana', email: 'ana@teste.com', senha: 'senha-da-ana' } });
    atendente = await login('ana@teste.com', 'senha-da-ana');
  });
  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  test('dono posta: 201 com a imagem pública (cache curto); vitrine e config com temAgora; a lista da loja', async () => {
    const r = await postar(dono);
    assert.equal(r.status, 201);
    assert.match(r.corpo.agora.imagemUrl, /^\/api\/publico\/agora\/imagens\/\d+$/);
    assert.equal(new Date(r.corpo.agora.expiraEm) - new Date(r.corpo.agora.criadoEm), 24 * HORA);
    const img = await api('GET', r.corpo.agora.imagemUrl.replace('/api', ''));
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.equal(img.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(img.headers.get('x-content-type-options'), 'nosniff');

    const vitrine = (await api('GET', '/publico/lojas')).corpo.lojas;
    assert.equal(vitrine.find((l) => l.slug === 'cabana-boemia').temAgora, true);
    assert.equal(vitrine.find((l) => l.slug === 'outra-loja').temAgora, false);
    assert.equal((await api('GET', '/publico/lojas/cabana-boemia/config')).corpo.temAgora, true);
    const daLoja = await api('GET', '/publico/lojas/cabana-boemia/agora');
    assert.deepEqual(daLoja.corpo.agora.map((a) => a.id), [r.corpo.agora.id]);
    const doDono = await api('GET', '/retaguarda/agora', { token: dono });
    assert.equal(doDono.corpo.limite, 5);
    assert.equal(doDono.corpo.agora.length, 1);
  });

  test('foto inválida: vazia = 400, outro tipo = 415, mais de 600 KB = 413; atendente = 403; ADMIN sem loja = 400, com X-Loja posta na loja', async () => {
    assert.equal((await api('POST', '/retaguarda/agora', { token: dono, arquivo: Buffer.alloc(0) })).status, 400);
    const gif = await postar(dono, Buffer.from('GIF89a' + 'x'.repeat(100)));
    assert.equal(gif.status, 415);
    assert.equal(gif.corpo.erro.codigo, 'IMAGEM_INVALIDA');
    const grande = await postar(dono, png(600 * 1024));
    assert.equal(grande.status, 413);
    assert.equal((await postar(atendente)).status, 403);
    assert.equal((await postar(admin)).status, 400);
    const peloAdmin = await postar(admin, jpeg(), { loja: 'outra-loja', tipo: 'image/jpeg' });
    assert.equal(peloAdmin.status, 201);
    assert.equal((await api('GET', '/publico/lojas/outra-loja/agora')).corpo.agora.length, 1);
  });

  test('até 5 no ar por loja, também com envios ao mesmo tempo: o 6º = 409 LIMITE_AGORA', async () => {
    // A Cabana tem 1; 6 envios ao mesmo tempo: só 4 entram.
    const respostas = await Promise.all(Array.from({ length: 6 }, () => postar(dono)));
    assert.deepEqual(respostas.map((r) => r.status).sort(), [201, 201, 201, 201, 409, 409]);
    assert.equal(respostas.find((r) => r.status === 409).corpo.erro.codigo, 'LIMITE_AGORA');
    assert.equal((await api('GET', '/publico/lojas/cabana-boemia/agora')).corpo.agora.length, 5);
  });

  test('dono apaga a dele sem denúncia: some de vez (com a imagem); de outra loja = 404', async () => {
    const lista = (await api('GET', '/retaguarda/agora', { token: dono })).corpo.agora;
    const alvo = lista.at(-1);
    assert.equal((await api('DELETE', `/retaguarda/agora/${alvo.id}`, { token: donoOutra })).status, 404);
    assert.equal((await api('DELETE', `/retaguarda/agora/${alvo.id}`, { token: dono })).status, 204);
    assert.equal(await prisma.agora.count({ where: { id: alvo.id } }), 0);
    assert.equal(await prisma.imagemAgora.count({ where: { id: Number(alvo.imagemUrl.split('/').at(-1)) } }), 0);
    assert.equal((await api('DELETE', `/retaguarda/agora/${alvo.id}`, { token: dono })).status, 404);
  });

  test('denúncia: motivo obrigatório; vira UM alerta aberto para o ADMIN (as seguintes só somam); sem quem denunciou', async () => {
    const alvo = (await api('GET', '/publico/lojas/cabana-boemia/agora')).corpo.agora[0];
    assert.equal((await api('POST', `/publico/agora/${alvo.id}/denuncias`, { corpo: { motivo: 'QUALQUER' } })).status, 400);
    const r1 = await api('POST', `/publico/agora/${alvo.id}/denuncias`, { corpo: { motivo: 'IMPROPRIO', detalhe: '  foto de outra loja  ' } });
    assert.equal(r1.status, 202);
    assert.equal((await api('POST', `/publico/agora/${alvo.id}/denuncias`, { corpo: { motivo: 'OFENSIVO' } })).status, 202);
    const story = await prisma.agora.findUnique({ where: { id: alvo.id }, include: { denunciasDo: true } });
    assert.equal(story.denuncias, 2);
    assert.ok(story.denunciadoEm);
    assert.deepEqual(story.denunciasDo.map((d) => [d.motivo, d.detalhe]).sort(), [['IMPROPRIO', 'foto de outra loja'], ['OFENSIVO', null]]);
    assert.deepEqual(Object.keys(story.denunciasDo[0]).sort(), ['agoraId', 'criadoEm', 'detalhe', 'id', 'motivo']);
    const alertas = (await api('GET', '/plataforma/alertas', { token: admin })).corpo.abertos.filter((a) => a.tipo === 'AGORA_DENUNCIADO');
    assert.equal(alertas.length, 1);
    assert.equal(alertas[0].agoraId, alvo.id);
    assert.match(alertas[0].mensagem, /Cabana Boemia denunciada por um cliente \(Conteúdo impróprio\)/);
    assert.equal((await api('POST', '/publico/agora/999999/denuncias', { corpo: { motivo: 'OUTRO' } })).status, 404);
  });

  test('ADMIN modera: lista dos denunciados com os motivos, a foto em base64, remover com motivo (sai do ar, alerta resolvido); DONO = 403', async () => {
    assert.equal((await api('GET', '/plataforma/agora', { token: dono })).status, 403);
    const lista = (await api('GET', '/plataforma/agora', { token: admin })).corpo.agora;
    assert.equal(lista.length, 1);
    const alvo = lista[0];
    assert.equal(alvo.situacao, 'NO_AR');
    assert.equal(alvo.denuncias, 2);
    assert.equal(alvo.loja.slug, 'cabana-boemia');
    assert.equal(alvo.postadoPor, 'Dono');
    assert.deepEqual(alvo.motivosDenuncia.map((m) => m.nome).sort(), ['Conteúdo impróprio', 'Ofensivo']);
    const img = await api('GET', `/plataforma/agora/${alvo.id}/imagem`, { token: admin });
    assert.equal(img.corpo.mime, 'image/png');
    assert.equal(Buffer.from(img.corpo.base64, 'base64')[1], 0x50);

    assert.equal((await api('POST', `/plataforma/agora/${alvo.id}/remover`, { token: admin, corpo: { motivo: 'x' } })).status, 400);
    assert.equal((await api('POST', `/plataforma/agora/${alvo.id}/remover`, { token: admin, corpo: { motivo: 'Foto de outra loja' } })).status, 204);
    assert.equal((await api('POST', `/plataforma/agora/${alvo.id}/remover`, { token: admin, corpo: { motivo: 'De novo' } })).corpo.erro.codigo, 'AGORA_REMOVIDO');
    const story = await prisma.agora.findUnique({ where: { id: alvo.id } });
    const imagemId = story.imagemId;
    assert.equal((await api('GET', `/publico/agora/imagens/${imagemId}`)).status, 404, 'a imagem pública some na hora');
    assert.equal((await api('GET', '/publico/lojas/cabana-boemia/agora')).corpo.agora.some((a) => a.id === alvo.id), false);
    assert.equal((await api('GET', '/plataforma/alertas', { token: admin })).corpo.abertos.some((a) => a.agoraId === alvo.id), false);
    const removidos = (await api('GET', '/plataforma/agora?filtro=removidos', { token: admin })).corpo.agora;
    assert.deepEqual(removidos.map((r) => [r.id, r.situacao, r.motivoRemocao, r.removidoPor]), [[alvo.id, 'REMOVIDO', 'Foto de outra loja', 'Admin']]);
    // A foto continua guardada para o ADMIN.
    assert.equal((await api('GET', `/plataforma/agora/${alvo.id}/imagem`, { token: admin })).status, 200);
    assert.equal((await api('GET', '/plataforma/agora?filtro=qualquer', { token: admin })).status, 400);
  });

  test('dono apaga a denunciada: sai do ar mas fica guardada para o ADMIN ("Apagado pela loja")', async () => {
    const alvo = (await api('GET', '/retaguarda/agora', { token: dono })).corpo.agora[0];
    await api('POST', `/publico/agora/${alvo.id}/denuncias`, { corpo: { motivo: 'ENGANOSO' } });
    assert.equal((await api('DELETE', `/retaguarda/agora/${alvo.id}`, { token: dono })).status, 204);
    const s = await prisma.agora.findUnique({ where: { id: alvo.id } });
    assert.equal(s.motivoRemocao, 'Apagado pela loja');
    assert.equal((await api('GET', '/publico/lojas/cabana-boemia/agora')).corpo.agora.some((a) => a.id === alvo.id), false);
  });

  test('vence em 24 h: sai da vitrine, da lista e a imagem some; a faxina apaga o vencido sem denúncia e guarda o denunciado/removido 30 dias', async () => {
    const { limpar } = await import('../src/services/agora.service.js');
    const antes = await prisma.agora.findMany({ select: { id: true, denunciadoEm: true, removidoEm: true, imagemId: true } });
    const comuns = antes.filter((a) => !a.denunciadoEm && !a.removidoEm);
    const guardados = antes.filter((a) => a.denunciadoEm || a.removidoEm);
    assert.ok(comuns.length >= 3 && guardados.length === 2);

    agora = new Date(agora.getTime() + 24 * HORA + 1000);
    assert.equal((await api('GET', '/publico/lojas/cabana-boemia/agora')).corpo.agora.length, 0);
    assert.equal((await api('GET', '/publico/lojas')).corpo.lojas.every((l) => !l.temAgora), true);
    assert.equal((await api('GET', `/publico/agora/imagens/${comuns[0].imagemId}`)).status, 404);
    assert.equal((await api('POST', `/publico/agora/${comuns[0].id}/denuncias`, { corpo: { motivo: 'OUTRO' } })).status, 404);

    assert.equal(await limpar(agora), comuns.length);
    assert.equal(await prisma.agora.count(), 2);
    assert.equal(await prisma.imagemAgora.count(), 2);
    // Vencidos com denúncia ainda aparecem para o ADMIN (no filtro dos denunciados, se não removidos).
    assert.equal(await limpar(new Date(agora.getTime() + 28 * 24 * HORA)), 0); // removidos há 29 dias (o relógio já andou 24 h)
    assert.equal(await limpar(new Date(agora.getTime() + 31 * 24 * HORA)), 2);
    assert.equal(await prisma.agora.count(), 0);
    assert.equal(await prisma.imagemAgora.count(), 0);
    // O alerta da denúncia fica (sem o story).
    assert.ok((await prisma.alertaPlataforma.count({ where: { tipo: 'AGORA_DENUNCIADO', agoraId: null } })) >= 1);
  });

  test('denúncias por IP: depois de 10 em 1 hora = 429', async () => {
    const r = await postar(dono);
    let ultimo;
    for (let i = 0; i < 12; i++) ultimo = await api('POST', `/publico/agora/${r.corpo.agora.id}/denuncias`, { corpo: { motivo: 'OUTRO' } });
    assert.equal(ultimo.status, 429);
  });

  test('visualizações: só o total, só enquanto no ar, só o dono vê; sem login; por IP depois de 60 em 10 min = 429', async () => {
    const r = await postar(dono);
    assert.equal(r.corpo.agora.visualizacoes, 0);
    const id = r.corpo.agora.id;
    for (let i = 0; i < 3; i++) {
      const v = await api('POST', `/publico/agora/${id}/visualizacao`);
      assert.equal(v.status, 202);
      assert.deepEqual(v.corpo, { contada: true });
      assert.equal(v.headers.get('cache-control'), 'no-store');
    }
    // O dono vê o total; o cliente não recebe o número.
    const doDono = (await api('GET', '/retaguarda/agora', { token: dono })).corpo.agora.find((a) => a.id === id);
    assert.equal(doDono.visualizacoes, 3);
    const publico = (await api('GET', '/publico/lojas/cabana-boemia/agora')).corpo.agora.find((a) => a.id === id);
    assert.equal('visualizacoes' in publico, false);
    assert.equal((await prisma.agora.findUnique({ where: { id } })).visualizacoes, 3);
    // Inexistente ou fora do ar: ignorada sem erro.
    assert.deepEqual((await api('POST', '/publico/agora/999999/visualizacao')).corpo, { contada: false });
    await api('DELETE', `/retaguarda/agora/${id}`, { token: dono });
    assert.deepEqual((await api('POST', `/publico/agora/${id}/visualizacao`)).corpo, { contada: false });
    assert.equal((await api('POST', '/publico/agora/abc/visualizacao')).status, 400);
    let ultimo;
    for (let i = 0; i < 60; i++) ultimo = await api('POST', `/publico/agora/${id}/visualizacao`);
    assert.equal(ultimo.status, 429);
    assert.equal(ultimo.corpo.erro.codigo, 'MUITAS_TENTATIVAS');
  });
});
