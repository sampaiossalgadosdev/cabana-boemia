import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { io as conectarSocket } from 'socket.io-client';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

/**
 * Verificação do lançamento: a loja escondida (a dos revisores das lojas de apps) não aparece
 * na vitrine, mas funciona inteira: o dono entra (como no app), vê a loja, o cardápio público
 * pelo slug responde, o cliente faz o pedido pelo app, o dono recebe em tempo real, posta no
 * Agora e vê o relatório do dia. Postar no Agora não a faz aparecer na vitrine.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const local = (iso) => new Date(`${iso}-03:00`);
const AGORA = local('2026-12-04T12:00'); // sexta

describe('loja escondida: o dono entra e tudo funciona', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tkAdmin;
  let tkDono;
  let tkCliente;
  let loja;
  let produto;
  let endereco;

  async function api(metodo, rota, { corpo, token, bruto, cabecalhos = {} } = {}) {
    const h = { ...cabecalhos };
    if (token) h.authorization = `Bearer ${token}`;
    if (bruto) h['content-type'] = 'image/png';
    else if (corpo !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(`${base}${rota}`, { method: metodo, headers: h, body: bruto ?? (corpo === undefined ? undefined : JSON.stringify(corpo)) });
    const texto = await res.text();
    return { status: res.status, corpo: texto && (res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(texto) : texto };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { criarTempoReal } = await import('../src/lib/tempoReal.js');
    const { gerarHashSenha } = await import('../src/lib/senha.js');
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    await prisma.usuario.create({ data: { nome: 'Admin', email: 'admin@teste.com', senhaHash: await gerarHashSenha('senha-do-admin'), papel: 'ADMIN' } });
    servidor = http.createServer(criarApp({ log: false, relogio: () => AGORA }));
    criarTempoReal(servidor);
    await new Promise((r) => servidor.listen(0, r));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tkAdmin = (await login('admin@teste.com', 'senha-do-admin')).accessToken;

    // O ADMIN cria a loja escondida e o dono dela, como na retaguarda.
    const criada = await api('POST', '/plataforma/lojas', { token: tkAdmin, corpo: { slug: 'loja-revisao', nome: 'Loja Revisão', oculta: true, turnos: ['Dia todo'] } });
    assert.equal(criada.status, 201, JSON.stringify(criada.corpo));
    loja = criada.corpo.loja;
    const dono = await api('POST', `/plataforma/lojas/${loja.id}/dono`, { token: tkAdmin, corpo: { nome: 'Dono Revisão', email: 'dono@revisao.test', senha: 'senha-do-dono' } });
    assert.equal(dono.status, 201, JSON.stringify(dono.corpo));

    // Cardápio mínimo (o dono faria na retaguarda): turno o dia todo, um lanche, a área de entrega.
    const turno = await prisma.turno.findFirst({ where: { lojaId: loja.id } });
    await prisma.horarioTurno.createMany({ data: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ turnoId: turno.id, diaSemana: d, inicio: '00:00', fim: '23:59' })) });
    const cat = await prisma.categoria.create({ data: { lojaId: loja.id, nome: 'Lanches' } });
    produto = await prisma.produto.create({ data: { lojaId: loja.id, nome: 'X-Revisão', categoriaId: cat.id, precoCentavos: 2000, disponivelHoje: true } });
    await prisma.produtoTurno.create({ data: { produtoId: produto.id, turnoId: turno.id } });
    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 400, lojaId: loja.id });

    const cliente = await prisma.cliente.create({ data: { googleId: 'g-revisor', nome: 'Revisor', email: 'revisor@ex.com', telefone: '43999990009' } });
    endereco = await prisma.endereco.create({ data: { clienteId: cliente.id, rua: 'Rua A', numero: '1', complemento: 'Casa azul', referencia: 'Perto da praça', bairroId: centro.id, principal: true } });
    tkCliente = gerarTokenCliente(cliente);
  });

  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await prisma?.$disconnect();
  });

  test('fora da vitrine (logo, a busca do app também não acha), mas o slug responde', async () => {
    const vitrine = (await api('GET', '/publico/lojas')).corpo.lojas;
    assert.equal(vitrine.some((l) => l.slug === 'loja-revisao'), false);
    const cardapio = await api('GET', '/publico/lojas/loja-revisao/cardapio');
    assert.equal(cardapio.status, 200);
    assert.equal(cardapio.corpo.aberto, true);
    assert.deepEqual(cardapio.corpo.categorias.flatMap((c) => c.produtos.map((p) => p.nome)), ['X-Revisão']);
    assert.equal((await api('GET', '/publico/lojas/loja-revisao/config')).status, 200);
  });

  test('o dono entra (login de parceiro), vê a loja dele, recebe o pedido do app em tempo real, posta no Agora e vê o relatório', async () => {
    const sessao = await login('dono@revisao.test', 'senha-do-dono');
    assert.equal(sessao.usuario.papel, 'DONO');
    assert.equal(sessao.usuario.loja.slug, 'loja-revisao');
    tkDono = sessao.accessToken;
    assert.equal((await api('GET', '/equipe/loja', { token: tkDono })).corpo.loja.slug, 'loja-revisao');

    // Tempo real da área da loja (o app conecta só com o token).
    const socket = conectarSocket(new URL(base).origin, { path: '/api/socket.io', auth: { token: tkDono }, transports: ['websocket'], forceNew: true, reconnection: false });
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    const novo = new Promise((resolve) => socket.once('pedido:novo', resolve));

    const pedido = await api('POST', '/cliente/pedidos', {
      token: tkCliente,
      corpo: { lojaSlug: 'loja-revisao', origem: 'APP', itens: [{ produtoId: produto.id, quantidade: 1 }], enderecoId: endereco.id, formaPagamento: 'PIX', totalEsperadoCentavos: 2400 },
    });
    assert.equal(pedido.status, 201, JSON.stringify(pedido.corpo));
    assert.equal(pedido.corpo.pedido.loja.slug, 'loja-revisao');
    const evento = await novo;
    assert.equal((evento.pedido ?? evento).id, pedido.corpo.pedido.id);
    socket.close();

    const lista = (await api('GET', '/equipe/pedidos?status=todos', { token: tkDono })).corpo.pedidos;
    assert.deepEqual(lista.map((p) => p.id), [pedido.corpo.pedido.id]);

    // Agora: posta e aparece na página da loja; a vitrine continua sem a loja.
    const foto = await api('POST', '/retaguarda/agora', { token: tkDono, bruto: PNG });
    assert.equal(foto.status, 201, JSON.stringify(foto.corpo));
    assert.equal((await api('GET', '/publico/lojas/loja-revisao/agora')).corpo.agora.length, 1);
    assert.equal((await api('GET', '/publico/lojas/loja-revisao/config')).corpo.temAgora, true);
    assert.equal((await api('GET', '/publico/lojas')).corpo.lojas.some((l) => l.slug === 'loja-revisao'), false);

    // Caixa, finalizar e relatório do dia (o Início da área da loja).
    assert.equal((await api('POST', '/equipe/caixa/abrir', { token: tkDono, corpo: { valorInicialCentavos: 0 } })).status, 201);
    assert.equal((await api('PATCH', `/equipe/pedidos/${pedido.corpo.pedido.id}/finalizar`, { token: tkDono, corpo: { formaPagamento: 'PIX' } })).status, 200);
    const rel = await api('GET', '/retaguarda/relatorios/dia?data=hoje', { token: tkDono });
    assert.equal(rel.status, 200, JSON.stringify(rel.corpo));
    assert.equal(rel.corpo.totalCentavos, 2400);
    assert.equal(rel.corpo.quantidadePedidos, 1);
  });

  test('o ADMIN abre a loja escondida pelo X-Loja e vê os mesmos dados', async () => {
    const x = { 'x-loja': 'loja-revisao' };
    const doDono = (await api('GET', '/retaguarda/relatorios/dia?data=hoje', { token: tkDono })).corpo;
    const doAdmin = (await api('GET', '/retaguarda/relatorios/dia?data=hoje', { token: tkAdmin, cabecalhos: x })).corpo;
    assert.deepEqual(doAdmin, doDono);
    const listas = await Promise.all([
      api('GET', '/equipe/pedidos?status=todos', { token: tkDono }),
      api('GET', '/equipe/pedidos?status=todos', { token: tkAdmin, cabecalhos: x }),
    ]);
    assert.deepEqual(listas[1].corpo, listas[0].corpo);
  });
});
