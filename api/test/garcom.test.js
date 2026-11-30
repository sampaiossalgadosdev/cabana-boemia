import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const local = (iso) => new Date(`${iso}-03:00`);
const SEXTA_20H = local('2026-11-13T20:00');

describe('salão pelo celular (app Taaki Garçom): permissão, loja, interruptor, idempotência e estoque', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  const tk = {};
  const p = {};
  let bacon;
  let outra;
  let agora = SEXTA_20H;

  async function api(metodo, rota, { corpo, token = tk.garcom } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha }, token: null })).corpo.accessToken;

  async function abrir(nomeCliente = 'João', { token = tk.garcom, idEnvio = randomUUID() } = {}) {
    const r = await api('POST', '/garcom/comandas', { corpo: { idEnvio, nomeCliente, mesaRotulo: '4' }, token });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.comanda;
  }
  const lancar = (corpo, token = tk.garcom) => api('POST', '/garcom/lancamentos', { corpo: { idEnvio: randomUUID(), ...corpo }, token });
  const estoque = async (nome) => (await prisma.produto.findFirst({ where: { lojaId: 1, nome } })).estoque;
  const pao = async () => (await prisma.insumo.findFirst({ where: { lojaId: 1, nome: 'Pão de lanche' } })).estoque;
  const ligar = (ativo, token = tk.dono) => api('PUT', '/retaguarda/salao-celular', { corpo: { ativo }, token });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarAtendente, criarDono } = await import('../src/services/usuario.service.js');
    for (const prod of await prisma.produto.findMany({ where: { lojaId: 1 } })) p[prod.nome] = prod;
    bacon = await prisma.adicional.create({ data: { lojaId: 1, nome: 'Bacon extra', precoCentavos: 300 } });
    await prisma.produtoAdicional.create({ data: { produtoId: p['X-Burguer'].id, adicionalId: bacon.id } });

    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    await criarAtendente({ nome: 'Bia', email: 'bia@teste.com', senha: 'senha-da-bia' });
    outra = await prisma.loja.create({ data: { slug: 'outra-loja', nome: 'Outra Loja', salaoCelularAtivo: true } });
    await criarAtendente({ nome: 'Zé', email: 'ze@teste.com', senha: 'senha-do-ze', papel: 'GARCOM', lojaId: outra.id });
    const admin = await criarDono({ nome: 'Admin', email: 'admin@teste.com', senha: 'senha-do-admin' });
    await prisma.usuario.update({ where: { id: admin.id }, data: { papel: 'ADMIN', lojaId: null } });

    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.dono = await login('dono@teste.com', 'senha-do-dono');
    tk.bia = await login('bia@teste.com', 'senha-da-bia');
    tk.ze = await login('ze@teste.com', 'senha-do-ze');
    tk.admin = await login('admin@teste.com', 'senha-do-admin');
    // O dono cria o garçom pela rota da equipe (retaguarda › Equipe).
    const criado = await api('POST', '/usuarios', { corpo: { nome: 'Ana', email: 'ana@teste.com', senha: 'senha-da-ana', papel: 'GARCOM' }, token: tk.dono });
    assert.equal(criado.status, 201);
    assert.equal(criado.corpo.usuario.papel, 'GARCOM');
    tk.garcom = await login('ana@teste.com', 'senha-da-ana');
    assert.equal((await ligar(true)).status, 200);
  });

  beforeEach(async () => {
    agora = SEXTA_20H;
    await prisma.loja.update({ where: { id: 1 }, data: { salaoCelularAtivo: true } });
    await prisma.produto.updateMany({ where: { lojaId: 1, nome: { not: 'Prato por kg' } }, data: { ativo: true } });
    await prisma.produto.updateMany({ where: { lojaId: 1, controlaEstoque: true }, data: { estoque: 50 } });
    await prisma.insumo.updateMany({ data: { estoque: 50 } });
    await prisma.adicional.update({ where: { id: bacon.id }, data: { ativo: true } });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('permissão: garçom, atendente e dono entram no app; garçom não entra no PDV nem na retaguarda; ADMIN não entra', async () => {
    for (const quem of ['garcom', 'bia', 'dono']) {
      const r = await api('GET', '/garcom/inicio', { token: tk[quem] });
      assert.equal(r.status, 200, quem);
      assert.equal(r.corpo.ativo, true);
      assert.equal(r.corpo.loja.id, 1);
    }
    assert.equal((await api('GET', '/garcom/inicio', { token: tk.admin })).status, 403);
    assert.equal((await api('GET', '/garcom/comandas', { token: null })).status, 401);
    assert.equal((await api('GET', '/equipe/comandas')).status, 403, 'garçom fora das rotas do PDV');
    assert.equal((await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'X' } })).status, 403);
    assert.equal((await api('GET', '/retaguarda/config')).status, 403, 'garçom fora da retaguarda');
    assert.equal((await api('PUT', '/retaguarda/salao-celular', { corpo: { ativo: false } })).status, 403);
    assert.equal((await ligar(false, tk.bia)).status, 403, 'só o dono liga e desliga');
    // O dono gerencia o garçom como um atendente.
    const ana = await prisma.usuario.findUnique({ where: { email: 'ana@teste.com' } });
    assert.equal((await api('PATCH', `/usuarios/${ana.id}/senha`, { corpo: { senha: 'outra-senha-ana' }, token: tk.dono })).status, 204);
    tk.garcom = await login('ana@teste.com', 'outra-senha-ana');
  });

  test('recurso desligado: as rotas recusam (403) e o /inicio diz que está desligado', async () => {
    assert.deepEqual((await ligar(false)).corpo, { ativo: false });
    assert.equal((await api('GET', '/garcom/inicio')).corpo.ativo, false);
    for (const [m, rota, corpo] of [
      ['GET', '/garcom/comandas'],
      ['GET', '/garcom/cardapio'],
      ['POST', '/garcom/comandas', { idEnvio: randomUUID(), nomeCliente: 'X' }],
      ['POST', '/garcom/lancamentos', { idEnvio: randomUUID(), comandaId: 1, itens: [{ produtoId: 1, quantidade: 1 }] }],
    ]) {
      const r = await api(m, rota, { corpo });
      assert.equal(r.status, 403, rota);
      assert.equal(r.corpo.erro.codigo, 'SALAO_CELULAR_DESLIGADO');
    }
    assert.deepEqual((await api('GET', '/retaguarda/salao-celular', { token: tk.dono })).corpo, { ativo: false });
    assert.equal((await ligar(true)).status, 200);
    assert.equal((await api('GET', '/garcom/comandas')).status, 200);
  });

  test('cardápio do garçom: sem prato por peso e sem dados do delivery', async () => {
    await prisma.produto.update({ where: { id: p['Prato por kg'].id }, data: { ativo: true, precoCentavos: 5990 } });
    const r = await api('GET', '/garcom/cardapio');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.porKg, undefined);
    assert.equal(r.corpo.freteGratis, undefined);
    const nomes = r.corpo.categorias.flatMap((c) => c.produtos.map((x) => x.nome));
    assert.ok(nomes.includes('X-Burguer'));
    assert.ok(!nomes.includes('Prato por kg'));
    const x = r.corpo.categorias.flatMap((c) => c.produtos).find((x) => x.nome === 'X-Burguer');
    assert.deepEqual(x.adicionais.map((a) => a.nome), ['Bacon extra']);
  });

  test('lançar: preço e adicionais do servidor, uma unidade por item, baixa de estoque e OP só do lote com "Garçom"', async () => {
    const c = await abrir('Carlos');
    assert.equal(c.abertaPor, 'Ana');
    // Um item lançado no balcão e ainda não enviado: o lote do garçom não o leva à cozinha.
    const pdv = await api('POST', `/equipe/comandas/${c.id}/itens`, { corpo: { produtoId: p['Suco 300ml'].id }, token: tk.bia });
    assert.equal(pdv.status, 201);
    const paoAntes = await pao();

    const r = await lancar({
      comandaId: c.id,
      itens: [
        // precoCentavos e totalCentavos do celular são ignorados.
        { produtoId: p['X-Burguer'].id, quantidade: 3, observacao: 'sem cebola', adicionais: [{ adicionalId: bacon.id, quantidade: 2 }], precoCentavos: 1 },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.envio.aceitos.length, 1);
    assert.equal(r.corpo.envio.aceitos[0].itemIds.length, 3);
    assert.deepEqual(r.corpo.envio.recusados, []);
    assert.equal(await pao(), paoAntes - 3);

    const itens = await prisma.itemPedido.findMany({ where: { pedidoId: c.id, produtoId: p['X-Burguer'].id }, include: { adicionais: true } });
    assert.equal(itens.length, 3);
    for (const i of itens) {
      assert.equal(i.quantidade, 1);
      assert.equal(i.totalCentavos, 1200 + 2 * 300);
      assert.equal(i.origemLancamento, 'GARCOM');
      assert.equal(i.observacao, 'sem cebola');
      assert.ok(i.enviadoCozinhaEm, 'foi para a cozinha');
      assert.ok(i.lancadoPorId);
    }
    const pedido = await prisma.pedido.findUnique({ where: { id: c.id } });
    assert.equal(pedido.totalCentavos, 3 * 1800 + 700);
    const suco = await prisma.itemPedido.findFirst({ where: { pedidoId: c.id, produtoId: p['Suco 300ml'].id } });
    assert.equal(suco.enviadoCozinhaEm, null, 'o item do balcão continua a enviar');
    assert.equal(suco.origemLancamento, 'PDV');

    // Garçom vê quem lançou e a situação da cozinha.
    const vista = (await api('GET', `/garcom/comandas/${c.id}`)).corpo.comanda;
    const x = vista.itens.find((i) => i.produtoId === p['X-Burguer'].id);
    assert.equal(x.lancadoPor, 'Ana');
    assert.equal(x.cozinha, 'ENVIADO', 'loja sem impressora salva: só "enviado"');
    assert.equal(vista.itens.find((i) => i.produtoId === p['Suco 300ml'].id).cozinha, 'NAO_ENVIADO');
    assert.equal(vista.itens.find((i) => i.produtoId === p['Suco 300ml'].id).lancadoPor, 'Bia');
    assert.equal(vista.recebimentos, undefined, 'sem pagamentos');

    // PDV: a comanda mostra quem lançou e de onde; a OP do lote sai com "garcom".
    const doPdv = (await api('GET', `/equipe/comandas/${c.id}`, { token: tk.bia })).corpo.comanda;
    assert.equal(doPdv.abertaPor, 'Ana');
    assert.deepEqual([...new Set(doPdv.itens.map((i) => `${i.origemLancamento}:${i.lancadoPor}`))].sort(), ['GARCOM:Ana', 'PDV:Bia']);
    const reserva = await api('POST', '/equipe/impressoes/reservar', { corpo: { agente: 'pdv-teste', ilhas: true, documentos: 3 }, token: tk.bia });
    const op = reserva.corpo.trabalhos.find((t) => t.pedidoId === c.id && t.tipo === 'PEDIDO');
    assert.ok(op, 'OP na fila do PDV');
    assert.equal(op.garcom, true);
    assert.equal(op.usuario.nome, 'Ana');
    assert.equal(op.pedido.itens.length, 3, 'só os itens do lote');
  });

  test('idempotência: o mesmo envio duas vezes (seguidas e ao mesmo tempo) lança uma vez só', async () => {
    const idAbrir = randomUUID();
    const [a, b] = await Promise.all([
      api('POST', '/garcom/comandas', { corpo: { idEnvio: idAbrir, nomeCliente: 'Duplicada' } }),
      api('POST', '/garcom/comandas', { corpo: { idEnvio: idAbrir, nomeCliente: 'Duplicada' } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 201]);
    assert.equal(a.corpo.comanda.id, b.corpo.comanda.id);
    assert.equal(await prisma.pedido.count({ where: { nomeCliente: 'Duplicada' } }), 1);

    const comandaId = a.corpo.comanda.id;
    const paoAntes = await pao();
    const corpo = { idEnvio: randomUUID(), comandaId, itens: [{ produtoId: p['X-Burguer'].id, quantidade: 2 }] };
    const primeiro = await api('POST', '/garcom/lancamentos', { corpo });
    const repetido = await api('POST', '/garcom/lancamentos', { corpo });
    assert.equal(primeiro.status, 201);
    assert.equal(repetido.status, 200);
    assert.equal(repetido.corpo.repetido, true);
    assert.deepEqual(repetido.corpo.envio, primeiro.corpo.envio, 'mesmo resultado');
    assert.equal(await pao(), paoAntes - 2);

    const corpo2 = { idEnvio: randomUUID(), comandaId, itens: [{ produtoId: p['Refrigerante Lata'].id, quantidade: 1 }] };
    const lataAntes = await estoque('Refrigerante Lata');
    const juntos = await Promise.all([1, 2, 3].map(() => api('POST', '/garcom/lancamentos', { corpo: corpo2 })));
    assert.deepEqual(juntos.map((r) => r.status).sort(), [200, 200, 201]);
    assert.equal(await estoque('Refrigerante Lata'), lataAntes - 1);
    assert.equal(await prisma.itemPedido.count({ where: { envioGarcomId: corpo2.idEnvio } }), 1);
    assert.equal(await prisma.itemPedido.count({ where: { pedidoId: comandaId } }), 3);
    assert.equal(await prisma.trabalhoImpressao.count({ where: { pedidoId: comandaId, itens: { some: { itemPedido: { envioGarcomId: corpo2.idEnvio } } } } }), 1, 'uma OP só');
  });

  test('esgotado: recusa só a linha sem estoque (sem baixar nada dela) e lança o resto; tudo recusado = 409 guardado', async () => {
    const c = await abrir('Mesa 9');
    await prisma.produto.update({ where: { id: p['Refrigerante Lata'].id }, data: { estoque: 1 } });
    const paoAntes = await pao();
    const r = await lancar({
      comandaId: c.id,
      itens: [
        { produtoId: p['Refrigerante Lata'].id, quantidade: 2 },
        { produtoId: p['X-Burguer'].id, quantidade: 1 },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo.envio.aceitos.map((a) => a.indice), [1]);
    assert.deepEqual(r.corpo.envio.recusados.map((x) => [x.indice, x.codigo, x.motivo]), [[0, 'ESTOQUE_INSUFICIENTE', 'Só 1 disponível']]);
    assert.equal(r.corpo.envio.recusados[0].disponivel, 1);
    assert.equal(await estoque('Refrigerante Lata'), 1, 'a linha recusada não baixou nada');
    assert.equal(await pao(), paoAntes - 1);

    // Prato por peso e adicional desativado: recusados com o motivo.
    await prisma.produto.update({ where: { id: p['Prato por kg'].id }, data: { ativo: true, precoCentavos: 5990 } });
    await prisma.adicional.update({ where: { id: bacon.id }, data: { ativo: false } });
    const idEnvio = randomUUID();
    const corpo = {
      idEnvio,
      comandaId: c.id,
      itens: [
        { produtoId: p['Refrigerante Lata'].id, quantidade: 5 },
        { produtoId: p['Prato por kg'].id, quantidade: 1 },
        { produtoId: p['X-Burguer'].id, quantidade: 1, adicionais: [{ adicionalId: bacon.id, quantidade: 1 }] },
      ],
    };
    const todos = await api('POST', '/garcom/lancamentos', { corpo });
    assert.equal(todos.status, 409);
    assert.equal(todos.corpo.erro.codigo, 'LOTE_RECUSADO');
    assert.deepEqual(todos.corpo.erro.detalhes.envio.recusados.map((x) => x.codigo), ['ESTOQUE_INSUFICIENTE', 'POR_KG_SO_NO_BALCAO', 'ADICIONAL_INDISPONIVEL']);
    const repetido = await api('POST', '/garcom/lancamentos', { corpo });
    assert.equal(repetido.status, 409);
    assert.deepEqual(repetido.corpo.erro.detalhes.envio, todos.corpo.erro.detalhes.envio);
    assert.equal(await prisma.itemPedido.count({ where: { envioGarcomId: idEnvio } }), 0);
  });

  test('comanda aberta offline: os itens acham a comanda pelo id do envio que a abriu', async () => {
    const idAbrir = randomUUID();
    const c = await abrir('Offline', { idEnvio: idAbrir });
    const r = await lancar({ comandaIdEnvio: idAbrir, itens: [{ produtoId: p['Suco 300ml'].id, quantidade: 1 }] });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.comanda.id, c.id);
    assert.equal((await lancar({ comandaIdEnvio: randomUUID(), itens: [{ produtoId: p['Suco 300ml'].id, quantidade: 1 }] })).status, 404);
  });

  test('garçom e PDV na mesma comanda ao mesmo tempo: só inserções, nada sobrescrito', async () => {
    const c = await abrir('Concorrência');
    const lotes = [1, 2, 3, 4].map(() => lancar({ comandaId: c.id, itens: [{ produtoId: p['X-Burguer'].id, quantidade: 2 }] }));
    const doPdv = [1, 2, 3].map(() => api('POST', `/equipe/comandas/${c.id}/itens`, { corpo: { produtoId: p['Suco 300ml'].id }, token: tk.bia }));
    const rs = await Promise.all([...lotes, ...doPdv]);
    assert.ok(rs.every((r) => r.status === 201), JSON.stringify(rs.map((r) => r.status)));
    const itens = await prisma.itemPedido.findMany({ where: { pedidoId: c.id, canceladoEm: null } });
    assert.equal(itens.length, 8 + 3);
    const pedido = await prisma.pedido.findUnique({ where: { id: c.id } });
    assert.equal(pedido.totalCentavos, 8 * 1200 + 3 * 700);
  });

  test('comanda finalizada no PDV: o lançamento é recusado (409) e nada é gravado', async () => {
    const c = await abrir('Fechada');
    await lancar({ comandaId: c.id, itens: [{ produtoId: p['Suco 300ml'].id, quantidade: 1 }] });
    assert.equal((await api('POST', '/equipe/caixa/abrir', { corpo: { valorInicialCentavos: 0 }, token: tk.bia })).status, 201);
    assert.equal((await api('POST', `/equipe/comandas/${c.id}/fechar`, { corpo: { formaPagamento: 'PIX' }, token: tk.bia })).status, 200);
    const idEnvio = randomUUID();
    const r = await api('POST', '/garcom/lancamentos', { corpo: { idEnvio, comandaId: c.id, itens: [{ produtoId: p['Suco 300ml'].id, quantidade: 1 }] } });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'PEDIDO_ENCERRADO');
    assert.equal(await prisma.envioGarcom.count({ where: { id: idEnvio } }), 0);
    assert.ok(!(await api('GET', '/garcom/comandas')).corpo.comandas.some((x) => x.id === c.id), 'sai da lista');
  });

  test('estoque insuficiente na linha: "Só N disponíveis" (também pelo insumo e com o que as linhas anteriores já levaram)', async () => {
    const c = await abrir('Disponível');
    await prisma.produto.update({ where: { id: p['Refrigerante Lata'].id }, data: { estoque: 2 } });
    await prisma.insumo.updateMany({ where: { lojaId: 1, nome: 'Pão de lanche' }, data: { estoque: 3 } });
    const r = await lancar({
      comandaId: c.id,
      itens: [
        { produtoId: p['Refrigerante Lata'].id, quantidade: 3 },
        { produtoId: p['X-Burguer'].id, quantidade: 2 },
        // O pão é dividido entre os lanches: depois de 2 X-Burguer sobra 1.
        { produtoId: p['X-Salada'].id, quantidade: 2 },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo.envio.recusados.map((x) => [x.indice, x.motivo, x.disponivel]), [
      [0, 'Só 2 disponíveis', 2],
      [2, 'Só 1 disponível', 1],
    ]);
    await prisma.produto.update({ where: { id: p['Refrigerante Lata'].id }, data: { estoque: 0 } });
    const zero = await lancar({ comandaId: c.id, itens: [{ produtoId: p['Refrigerante Lata'].id, quantidade: 1 }, { produtoId: p['Suco 300ml'].id, quantidade: 1 }] });
    assert.deepEqual(zero.corpo.envio.recusados.map((x) => [x.motivo, x.disponivel]), [['Esgotado', 0]]);
  });

  test('PDV da loja: conectado pela reserva do agente nos últimos 75 s; só avisa em loja que usa impressão', async () => {
    await prisma.impressoraLoja.deleteMany({ where: { lojaId: 1 } });
    await prisma.loja.update({ where: { id: 1 }, data: { agenteVistoEm: null } });
    // Sem impressora salva no servidor: a loja não usa impressão (o app não mostra aviso nenhum).
    let pdv = (await api('GET', '/garcom/pdv')).corpo;
    assert.deepEqual(pdv, { usaImpressao: false, conectado: false, vistoEm: null });

    await prisma.impressoraLoja.create({ data: { lojaId: 1, tipo: 'USB', nomeWindows: 'Térmica', largura: 48, tabela: 'cp860' } });
    pdv = (await api('GET', '/garcom/inicio')).corpo.pdv;
    assert.equal(pdv.usaImpressao, true);
    assert.equal(pdv.conectado, false, 'nunca teve agente');

    // O agente do PDV reserva: conectado; a outra loja não é afetada.
    assert.equal((await api('POST', '/equipe/impressoes/reservar', { corpo: { agente: 'pdv-a', ilhas: true, documentos: 3 }, token: tk.bia })).status, 200);
    assert.equal((await api('GET', '/garcom/pdv')).corpo.conectado, true);
    assert.equal((await api('GET', '/garcom/pdv', { token: tk.ze })).corpo.conectado, false);
    agora = new Date(SEXTA_20H.getTime() + 75_000);
    assert.equal((await api('GET', '/garcom/pdv')).corpo.conectado, true, '75 s ainda conta');
    agora = new Date(SEXTA_20H.getTime() + 76_000);
    assert.equal((await api('GET', '/garcom/pdv')).corpo.conectado, false, 'sem reserva há mais de 75 s');
    await prisma.impressoraLoja.deleteMany({ where: { lojaId: 1 } });
  });

  test('o agente voltando avisa o app na hora (salao:pdv); reserva seguida não regrava a presença', async () => {
    const { aoEmitirParaEquipe } = await import('../src/lib/eventos.js');
    const eventos = [];
    const parar = aoEmitirParaEquipe((evento, dados, lojaId) => evento === 'salao:pdv' && eventos.push({ dados, lojaId }));
    try {
      await prisma.loja.update({ where: { id: 1 }, data: { agenteVistoEm: new Date(SEXTA_20H.getTime() - 10 * 60_000) } });
      const reservar = () => api('POST', '/equipe/impressoes/reservar', { corpo: { agente: 'pdv-a', ilhas: true, documentos: 3 }, token: tk.bia });
      await reservar();
      agora = new Date(SEXTA_20H.getTime() + 5_000);
      await reservar();
      assert.equal(eventos.length, 1, 'só quando voltou');
      assert.equal(eventos[0].lojaId, 1);
      assert.equal(eventos[0].dados.conectado, true);
      const loja = await prisma.loja.findUnique({ where: { id: 1 } });
      assert.equal(loja.agenteVistoEm.getTime(), SEXTA_20H.getTime(), 'a segunda reserva (5 s depois) não grava');
    } finally {
      parar();
    }
  });

  test('"Não imprimiu": OP pendente há mais de 2 min (só em loja que usa impressão), no item e na lista; impresso some', async () => {
    await prisma.impressoraLoja.deleteMany({ where: { lojaId: 1 } });
    const c = await abrir('Cozinha atrasada');
    await lancar({ comandaId: c.id, itens: [{ produtoId: p['X-Burguer'].id, quantidade: 1 }] });
    // Do balcão também conta (a cozinha é a mesma).
    await api('POST', `/equipe/comandas/${c.id}/itens`, { corpo: { produtoId: p['Suco 300ml'].id }, token: tk.bia });
    await api('POST', `/equipe/comandas/${c.id}/enviar`, { token: tk.bia });
    agora = new Date(SEXTA_20H.getTime() + 3 * 60_000);
    // Loja sem impressora salva: nada de alerta (seria falso para sempre).
    let vista = (await api('GET', `/garcom/comandas/${c.id}`)).corpo.comanda;
    assert.deepEqual([...new Set(vista.itens.map((i) => i.cozinha))], ['ENVIADO']);
    assert.equal((await api('GET', '/garcom/comandas')).corpo.comandas.find((x) => x.id === c.id).naoImprimiu, false);

    await prisma.impressoraLoja.create({ data: { lojaId: 1, tipo: 'USB', nomeWindows: 'Térmica', largura: 48, tabela: 'cp860' } });
    agora = SEXTA_20H;
    vista = (await api('GET', `/garcom/comandas/${c.id}`)).corpo.comanda;
    assert.deepEqual([...new Set(vista.itens.map((i) => i.cozinha))], ['AGUARDANDO_IMPRESSAO']);
    assert.equal((await api('GET', '/garcom/comandas')).corpo.comandas.find((x) => x.id === c.id).naoImprimiu, false);
    agora = new Date(SEXTA_20H.getTime() + 2 * 60_000 + 1000);
    vista = (await api('GET', `/garcom/comandas/${c.id}`)).corpo.comanda;
    assert.deepEqual([...new Set(vista.itens.map((i) => i.cozinha))], ['NAO_IMPRIMIU'], 'garçom e balcão');
    assert.equal((await api('GET', '/garcom/comandas')).corpo.comandas.find((x) => x.id === c.id).naoImprimiu, true);

    // O PDV imprime: some o alerta.
    for (const t of await prisma.trabalhoImpressao.findMany({ where: { pedidoId: c.id, tipo: 'PEDIDO' } })) {
      await api('POST', `/equipe/impressoes/${t.id}/confirmar`, { corpo: { agente: 'pdv-a' }, token: tk.bia });
    }
    vista = (await api('GET', `/garcom/comandas/${c.id}`)).corpo.comanda;
    assert.deepEqual([...new Set(vista.itens.map((i) => i.cozinha))], ['IMPRESSO']);
    assert.equal((await api('GET', '/garcom/comandas')).corpo.comandas.find((x) => x.id === c.id).naoImprimiu, false);
    await prisma.impressoraLoja.deleteMany({ where: { lojaId: 1 } });
  });

  test('isolamento: o garçom de outra loja não vê nem lança nas comandas desta, e o id de envio não cruza lojas', async () => {
    const c = await abrir('Da Cabana');
    assert.equal((await api('GET', `/garcom/comandas/${c.id}`, { token: tk.ze })).status, 404);
    assert.ok(!(await api('GET', '/garcom/comandas', { token: tk.ze })).corpo.comandas.some((x) => x.id === c.id));
    const r = await lancar({ comandaId: c.id, itens: [{ produtoId: p['Suco 300ml'].id, quantidade: 1 }] }, tk.ze);
    assert.equal(r.status, 404);
    const idEnvio = randomUUID();
    await abrir('Mesa', { idEnvio });
    const cruzado = await api('POST', '/garcom/comandas', { corpo: { idEnvio, nomeCliente: 'Mesa' }, token: tk.ze });
    assert.equal(cruzado.status, 409);
    assert.equal(cruzado.corpo.erro.codigo, 'CHAVE_EM_USO');
    // Produto desta loja na comanda da outra = recusado como indisponível.
    const dele = await abrir('Do Zé', { token: tk.ze });
    const r2 = await lancar({ comandaId: dele.id, itens: [{ produtoId: p['Suco 300ml'].id, quantidade: 1 }] }, tk.ze);
    assert.equal(r2.status, 409);
    assert.equal(r2.corpo.erro.detalhes.envio.recusados[0].codigo, 'PRODUTO_INDISPONIVEL');
  });
});
