import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';
import { calcularTurnoAtivoComInicio } from '../src/services/turno.service.js';
import {
  bloqueioDoProduto,
  calcularPendencias,
  dataDeReferencia,
  erroInsumoPendente,
  estoqueDepois,
  listarMarcados,
} from '../src/services/insumoDiario.service.js';

const local = (iso) => new Date(`${iso}-03:00`);

// ───────── Regras puras ─────────

describe('insumos do dia: regras puras', () => {
  const noite = { id: 1, nome: 'Lanches', horarios: [{ diaSemana: 5, inicio: '19:00', fim: '00:00' }] }; // sexta
  const almoco = { id: 2, nome: 'Almoço', horarios: [{ diaSemana: 5, inicio: '11:00', fim: '14:00' }] };

  test('marcados: todos os insumos marcados em ordem de nome, com o pendente indicado', () => {
    const insumos = [
      { id: 9, nome: 'Massa de pizza', estoque: 4 },
      { id: 7, nome: 'Pão de lanche', estoque: 0 },
      { id: 8, nome: 'Pão de cachorro-quente', estoque: 12 },
    ];
    assert.deepEqual(listarMarcados(insumos, [{ id: 7 }]), [
      { id: 9, nome: 'Massa de pizza', estoque: 4, pendente: false },
      { id: 8, nome: 'Pão de cachorro-quente', estoque: 12, pendente: false },
      { id: 7, nome: 'Pão de lanche', estoque: 0, pendente: true },
    ]);
    assert.deepEqual(listarMarcados([], []), []);
  });

  test('turno ativo com o instante de início; o que passa da meia-noite começa no dia anterior', () => {
    const r = calcularTurnoAtivoComInicio([almoco, noite], local('2026-11-13T20:30'));
    assert.equal(r.turno.id, 1);
    assert.equal(r.inicioEm.toISOString(), local('2026-11-13T19:00').toISOString());
    const madrugada = calcularTurnoAtivoComInicio([noite], local('2026-11-13T23:59'));
    assert.equal(madrugada.inicioEm.toISOString(), local('2026-11-13T19:00').toISOString());
    assert.equal(calcularTurnoAtivoComInicio([almoco, noite], local('2026-11-13T15:00')), null);
    // Turno que cruza a meia-noite de verdade (19:00–02:00): à 01:00 de sábado começou na sexta.
    const tarde = { id: 3, nome: 'Tarde', horarios: [{ diaSemana: 5, inicio: '19:00', fim: '02:00' }] };
    const r2 = calcularTurnoAtivoComInicio([tarde], local('2026-11-14T01:00'));
    assert.equal(r2.inicioEm.toISOString(), local('2026-11-13T19:00').toISOString());
  });

  test('data de referência: dia operacional do início do turno; fora de turno, o de agora', () => {
    const inicioEm = local('2026-11-13T19:00');
    assert.equal(dataDeReferencia({ inicioEm }, local('2026-11-14T01:00'), 4), '2026-11-13');
    // 00:30 sem turno (o da noite acabou à meia-noite): ainda é o dia operacional de sexta.
    assert.equal(dataDeReferencia(null, local('2026-11-14T00:30'), 4), '2026-11-13');
    assert.equal(dataDeReferencia(null, local('2026-11-14T10:30'), 4), '2026-11-14');
    // Virada às 12 e almoço às 11:00: o turno e a contagem das 10:30 ficam no mesmo dia.
    assert.equal(dataDeReferencia({ inicioEm: local('2026-11-14T11:00') }, local('2026-11-14T11:30'), 12), '2026-11-13');
    assert.equal(dataDeReferencia(null, local('2026-11-14T10:30'), 12), '2026-11-13');
  });

  test('estoque depois: SUBSTITUIR define, SOMAR adiciona; sem tipo lança', () => {
    assert.equal(estoqueDepois(10, 'SUBSTITUIR', 3), 3);
    assert.equal(estoqueDepois(10, 'SOMAR', 3), 13);
    assert.equal(estoqueDepois(0, 'SUBSTITUIR', 0), 0);
    assert.throws(() => estoqueDepois(10, undefined, 3));
  });

  test('pendências agrupadas por insumo, sem os informados; bloqueio do produto pela ficha técnica', () => {
    const pao = { id: 7, nome: 'Pão de lanche', estoque: 0 };
    const massa = { id: 9, nome: 'Massa de pizza', estoque: 4 };
    const usos = [
      { insumo: pao, produto: { id: 2, nome: 'X-Salada' } },
      { insumo: pao, produto: { id: 1, nome: 'X-Burguer' } },
      { insumo: massa, produto: { id: 3, nome: 'Pizza' } },
    ];
    const pendentes = calcularPendencias(usos, [9]);
    assert.deepEqual(pendentes, [{ id: 7, nome: 'Pão de lanche', estoque: 0, produtos: [{ id: 1, nome: 'X-Burguer' }, { id: 2, nome: 'X-Salada' }] }]);
    assert.deepEqual(bloqueioDoProduto({ insumos: [{ insumoId: 7 }] }, pendentes), [{ id: 7, nome: 'Pão de lanche' }]);
    assert.deepEqual(bloqueioDoProduto({ insumos: [{ insumoId: 9 }] }, pendentes), []);
    assert.deepEqual(bloqueioDoProduto({ insumos: [] }, pendentes), []);
  });

  test('mensagem do 409: o cliente vê "indisponível"; a equipe vê qual insumo informar', () => {
    const b = [{ produtoId: 1, nome: 'X-Burguer', insumos: [{ id: 7, nome: 'Pão de lanche' }] }];
    assert.equal(erroInsumoPendente(b, { cliente: true }).message, 'Indisponível agora: X-Burguer. Remova do pedido para continuar.');
    const e = erroInsumoPendente(b);
    assert.equal(e.status, 409);
    assert.equal(e.codigo, 'INSUMO_PENDENTE');
    assert.equal(e.message, 'Bloqueado até informar o estoque de hoje de Pão de lanche: X-Burguer.');
  });
});

// ───────── API ─────────

describe('insumos do dia: pendência, bloqueio em todos os canais, informe e isolamento', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora;
  const tk = {};
  const p = {};
  let pao;
  let lanches;
  let almoco;
  let cliente;
  let endereco;
  let tokenCliente;
  let outra;
  let paoOutra;

  async function api(metodo, rota, { corpo, token = tk.dono } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha }, token: null })).corpo.accessToken;
  const pendentes = async (token = tk.bia) => (await api('GET', '/equipe/insumos/pendentes', { token })).corpo;
  const informar = (informes, token = tk.bia) => api('POST', '/equipe/insumos/informes', { corpo: { informes }, token });
  const nomesNoCardapio = async () =>
    (await api('GET', '/publico/lojas/cabana-boemia/cardapio', { token: null })).corpo.categorias.flatMap((c) => c.produtos.map((x) => x.nome));
  const pedirApp = (produto) =>
    api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: {
        itens: [{ produtoId: produto.id, quantidade: 1 }],
        enderecoId: endereco.id,
        formaPagamento: 'PIX',
        totalEsperadoCentavos: produto.precoCentavos + 500,
        origem: 'APP',
        chaveIdempotencia: randomUUID(),
      },
    });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarAtendente, criarDono } = await import('../src/services/usuario.service.js');
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');

    for (const prod of await prisma.produto.findMany({ where: { lojaId: 1 } })) p[prod.nome] = prod;
    pao = await prisma.insumo.findUnique({ where: { lojaId_nome: { lojaId: 1, nome: 'Pão de lanche' } } });
    lanches = await prisma.turno.findFirst({ where: { lojaId: 1, nome: 'Lanches' } });
    almoco = await prisma.turno.findFirst({ where: { lojaId: 1, nome: 'Almoço' } });
    // Almoço de sexta e sábado, só com bebida (nada que use pão). Lanches do seed: sexta e sábado 19:00–00:00.
    await prisma.horarioTurno.createMany({
      data: [5, 6].map((diaSemana) => ({ turnoId: almoco.id, diaSemana, inicio: '11:00', fim: '14:00' })),
    });
    await prisma.produtoTurno.deleteMany({ where: { turnoId: almoco.id, produto: { insumos: { some: { insumoId: pao.id } } } } });
    await prisma.produtoTurno.upsert({
      where: { produtoId_turnoId: { produtoId: p['Refrigerante Lata'].id, turnoId: almoco.id } },
      create: { produtoId: p['Refrigerante Lata'].id, turnoId: almoco.id },
      update: {},
    });

    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    cliente = await prisma.cliente.create({ data: { googleId: 'ins-1', nome: 'Ana', email: 'ana@ex.com', telefone: '43999990001' } });
    endereco = await prisma.endereco.create({ data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua A', numero: '1', bairroId: centro.id, principal: true } });
    tokenCliente = gerarTokenCliente(cliente);

    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    await criarAtendente({ nome: 'Bia', email: 'bia@teste.com', senha: 'senha-da-bia' });
    // Outra loja, com o próprio pão marcado e o turno aberto no mesmo horário.
    outra = await prisma.loja.create({ data: { slug: 'outra-loja', nome: 'Outra Loja', salaoCelularAtivo: true } });
    paoOutra = await prisma.insumo.create({ data: { lojaId: outra.id, nome: 'Pão de lanche', estoque: 50, informarTodoDia: true } });
    const catOutra = await prisma.categoria.create({ data: { lojaId: outra.id, nome: 'Lanches', ordem: 1 } });
    const turnoOutra = await prisma.turno.create({
      data: { lojaId: outra.id, nome: 'Noite', horarios: { create: [{ diaSemana: 5, inicio: '18:00', fim: '23:00' }] } },
    });
    await prisma.produto.create({
      data: {
        lojaId: outra.id,
        categoriaId: catOutra.id,
        nome: 'X-Outra',
        precoCentavos: 1500,
        disponivelHoje: true,
        turnos: { create: [{ turnoId: turnoOutra.id }] },
        insumos: { create: [{ insumoId: paoOutra.id, quantidade: 1 }] },
      },
    });
    await criarAtendente({ nome: 'Zé', email: 'ze@teste.com', senha: 'senha-do-ze', lojaId: outra.id });

    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.dono = await login('dono@teste.com', 'senha-do-dono');
    tk.bia = await login('bia@teste.com', 'senha-da-bia');
    tk.ze = await login('ze@teste.com', 'senha-do-ze');
    await prisma.loja.update({ where: { id: 1 }, data: { salaoCelularAtivo: true } });
  });

  beforeEach(async () => {
    agora = local('2026-11-13T20:00'); // sexta, turno Lanches
    await prisma.informeInsumo.deleteMany({});
    await prisma.loja.update({ where: { id: 1 }, data: { horaViradaDia: 4 } });
    await prisma.produto.updateMany({ where: { lojaId: 1, nome: { not: 'Prato por kg' } }, data: { ativo: true, disponivelHoje: true } });
    await prisma.produto.updateMany({ where: { controlaEstoque: true }, data: { estoque: 50 } });
    await prisma.insumo.updateMany({ data: { estoque: 50 } });
    await prisma.insumo.update({ where: { id: pao.id }, data: { informarTodoDia: true } });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('turno da noite com lanches gera a pendência do pão; almoço sem lanche não gera', async () => {
    const noite = await pendentes();
    assert.equal(noite.turno.nome, 'Lanches');
    assert.equal(noite.dataRef, '2026-11-13');
    assert.deepEqual(noite.pendentes.map((x) => x.nome), ['Pão de lanche']);
    assert.ok(noite.pendentes[0].produtos.some((x) => x.nome === 'X-Burguer'));
    assert.equal(noite.pendentes[0].estoque, 50);
    assert.deepEqual(noite.marcados, [{ id: pao.id, nome: 'Pão de lanche', estoque: 50, pendente: true }]);

    agora = local('2026-11-13T12:00');
    const meioDia = await pendentes();
    assert.equal(meioDia.turno.nome, 'Almoço');
    assert.deepEqual(meioDia.pendentes, [], 'almoço sem lanche não pergunta de pão');
    assert.deepEqual(meioDia.marcados.map((x) => [x.nome, x.pendente]), [['Pão de lanche', false]], 'marcado aparece mesmo sem pendência');
    // E nada bloqueado no almoço (a comanda do salão vende lanche fora do turno dele).
    const comanda = (await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'Almoço' }, token: tk.bia })).corpo.comanda;
    assert.equal((await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: p['X-Burguer'].id }, token: tk.bia })).status, 201);

    agora = local('2026-11-13T16:00');
    const fora = await pendentes();
    assert.equal(fora.turno, null);
    assert.deepEqual(fora.pendentes, [], 'sem turno ativo não há pendência');
  });

  test('insumo não marcado ou produto desligado hoje não gera pendência', async () => {
    await prisma.insumo.update({ where: { id: pao.id }, data: { informarTodoDia: false } });
    assert.deepEqual((await pendentes()).pendentes, []);
    await prisma.insumo.update({ where: { id: pao.id }, data: { informarTodoDia: true } });
    await prisma.produto.updateMany({ where: { lojaId: 1, insumos: { some: { insumoId: pao.id } } }, data: { disponivelHoje: false } });
    assert.deepEqual((await pendentes()).pendentes, [], 'dono desligou todos os lanches hoje: não pergunta de pão');
  });

  test('produto bloqueado some do cardápio público já na requisição seguinte; o informe libera', async () => {
    await prisma.insumo.update({ where: { id: pao.id }, data: { informarTodoDia: false } });
    assert.ok((await nomesNoCardapio()).includes('X-Burguer'));
    // A pendência começa (marcado no meio do turno): a requisição seguinte já não mostra.
    await prisma.insumo.update({ where: { id: pao.id }, data: { informarTodoDia: true } });
    const nomes = await nomesNoCardapio();
    assert.ok(!nomes.includes('X-Burguer'));
    assert.ok(!nomes.includes('X-Salada'));
    assert.ok(nomes.includes('Refrigerante Lata'), 'o resto da loja vende normal');
    assert.ok(nomes.includes('Pizza Calabresa'));

    const r = await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 30 }]);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo.pendentes, []);
    assert.ok((await nomesNoCardapio()).includes('X-Burguer'));
  });

  test('SUBSTITUIR e SOMAR com estoque antes e depois, histórico e informe registrados', async () => {
    const dia = new Date('2026-11-13T00:00:00.000Z');
    const ultimaAntes = (await prisma.movimentacaoEstoque.aggregate({ _max: { id: true } }))._max.id ?? 0;
    const r1 = await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 12 }]);
    assert.equal(r1.status, 201);
    assert.equal(r1.corpo.dataRef, '2026-11-13');
    assert.deepEqual(
      r1.corpo.informes.map(({ insumoId, tipo, quantidade, estoqueAntes, estoqueDepois }) => ({ insumoId, tipo, quantidade, estoqueAntes, estoqueDepois })),
      [{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 12, estoqueAntes: 50, estoqueDepois: 12 }],
    );
    const r2 = await informar([{ insumoId: pao.id, tipo: 'SOMAR', quantidade: 8 }]);
    assert.equal(r2.corpo.informes[0].estoqueAntes, 12);
    assert.equal(r2.corpo.informes[0].estoqueDepois, 20);
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque, 20);

    const bia = await prisma.usuario.findUnique({ where: { email: 'bia@teste.com' } });
    const informes = await prisma.informeInsumo.findMany({ where: { insumoId: pao.id }, orderBy: { id: 'asc' } });
    assert.equal(informes.length, 2);
    for (const i of informes) {
      assert.equal(i.lojaId, 1);
      assert.equal(i.usuarioId, bia.id);
      assert.equal(i.dataRef.toISOString(), dia.toISOString());
      assert.equal(i.criadoEm.toISOString(), agora.toISOString());
    }
    const movs = await prisma.movimentacaoEstoque.findMany({ where: { insumoId: pao.id, motivo: 'Informe do dia', id: { gt: ultimaAntes } }, orderBy: { id: 'asc' } });
    assert.deepEqual(movs.map((m) => [m.tipo, m.quantidade]), [['AJUSTE', -38], ['ENTRADA', 8]]);
    // O CHECK do banco também garante a coerência.
    await assert.rejects(
      prisma.informeInsumo.create({
        data: { lojaId: 1, insumoId: pao.id, dataRef: dia, tipo: 'SOMAR', quantidade: 1, estoqueAntes: 5, estoqueDepois: 9 },
      }),
    );
  });

  test('informe sem tipo, com tipo inválido, decimal, negativo ou repetido é recusado (nada gravado)', async () => {
    for (const informe of [
      { insumoId: pao.id, quantidade: 5 },
      { insumoId: pao.id, tipo: 'AJUSTAR', quantidade: 5 },
      { insumoId: pao.id, tipo: 'SOMAR', quantidade: 1.5 },
      { insumoId: pao.id, tipo: 'SOMAR', quantidade: -1 },
    ]) {
      const r = await informar([informe]);
      assert.equal(r.status, 400, JSON.stringify(informe));
      assert.equal(r.corpo.erro.codigo, 'VALIDACAO');
    }
    assert.equal((await informar([])).status, 400);
    assert.equal((await informar([{ insumoId: pao.id, tipo: 'SOMAR', quantidade: 1 }, { insumoId: pao.id, tipo: 'SOMAR', quantidade: 1 }])).status, 400);
    assert.equal(await prisma.informeInsumo.count(), 0);
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque, 50);
  });

  test('vários insumos de uma vez; insumo de outra loja = 422 e nada muda', async () => {
    const cachorro = await prisma.insumo.findUnique({ where: { lojaId_nome: { lojaId: 1, nome: 'Pão de cachorro-quente' } } });
    const r = await informar([
      { insumoId: cachorro.id, tipo: 'SUBSTITUIR', quantidade: 4 },
      { insumoId: pao.id, tipo: 'SOMAR', quantidade: 0 },
    ]);
    assert.equal(r.status, 201);
    assert.deepEqual(r.corpo.informes.map((i) => i.insumoId), [pao.id, cachorro.id].sort((a, b) => a - b));
    assert.deepEqual(r.corpo.pendentes, [], 'SOMAR 0 também conta como informe do dia');

    const alheio = await informar([
      { insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 1 },
      { insumoId: paoOutra.id, tipo: 'SUBSTITUIR', quantidade: 1 },
    ]);
    assert.equal(alheio.status, 422);
    assert.equal(alheio.corpo.erro.codigo, 'INSUMO_INVALIDO');
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque, 50);
    assert.equal((await prisma.insumo.findUnique({ where: { id: paoOutra.id } })).estoque, 50);
  });

  test('pedido do app e do site com produto bloqueado é recusado (409 INSUMO_PENDENTE) sem baixar estoque', async () => {
    for (const origem of ['APP', undefined]) {
      const r = await api('POST', '/cliente/pedidos', {
        token: tokenCliente,
        corpo: {
          itens: [{ produtoId: p['X-Burguer'].id, quantidade: 1 }, { produtoId: p['Refrigerante Lata'].id, quantidade: 1 }],
          enderecoId: endereco.id,
          formaPagamento: 'PIX',
          totalEsperadoCentavos: p['X-Burguer'].precoCentavos + p['Refrigerante Lata'].precoCentavos + 500,
          ...(origem ? { origem } : {}),
        },
      });
      assert.equal(r.status, 409, JSON.stringify(r.corpo));
      assert.equal(r.corpo.erro.codigo, 'INSUMO_PENDENTE');
      assert.equal(r.corpo.erro.mensagem, 'Indisponível agora: X-Burguer. Remova do pedido para continuar.');
      assert.deepEqual(r.corpo.erro.detalhes, [{ produtoId: p['X-Burguer'].id, nome: 'X-Burguer', insumos: [{ id: pao.id, nome: 'Pão de lanche' }] }]);
    }
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque, 50);
    assert.equal(await prisma.pedido.count({ where: { clienteId: cliente.id } }), 0);
    // Produto sem pão passa normal.
    assert.equal((await pedirApp(p['Refrigerante Lata'])).status, 201);
    // O informe libera.
    await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 10 }]);
    assert.equal((await pedirApp(p['X-Burguer'])).status, 201);
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque, 9);
  });

  test('PDV: delivery e comanda (lançar e aumentar a quantidade) recusados; a mensagem diz o insumo', async () => {
    const cli = (await api('POST', '/equipe/clientes', { corpo: { nome: 'Carlos', telefone: '43999990009' }, token: tk.bia })).corpo.cliente;
    const delivery = await api('POST', '/equipe/pedidos', {
      token: tk.bia,
      corpo: {
        clienteId: cli.id,
        itens: [{ produtoId: p['X-Bacon'].id, quantidade: 1 }],
        formaPagamento: 'DINHEIRO',
        encomenda: true,
        agendadoPara: local('2026-11-13T21:00').toISOString(),
        retirarNoBalcao: true,
      },
    });
    assert.equal(delivery.status, 409, JSON.stringify(delivery.corpo));
    assert.equal(delivery.corpo.erro.codigo, 'INSUMO_PENDENTE');
    assert.equal(delivery.corpo.erro.mensagem, 'Bloqueado até informar o estoque de hoje de Pão de lanche: X-Bacon.');

    const comanda = (await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'Mesa 1' }, token: tk.bia })).corpo.comanda;
    const lancar = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: p['X-Burguer'].id }, token: tk.bia });
    assert.equal(lancar.status, 409);
    assert.equal(lancar.corpo.erro.codigo, 'INSUMO_PENDENTE');
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque, 50);

    // Lançado com o pão informado; a pendência volta no dia seguinte e "mais um" é recusado.
    await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 20 }]);
    const ok = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: p['X-Burguer'].id }, token: tk.bia });
    assert.equal(ok.status, 201);
    agora = local('2026-11-14T20:00');
    const itemIds = ok.corpo.comanda.itens.filter((i) => !i.canceladoEm).map((i) => i.id);
    const mais = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/quantidade`, { corpo: { itemIds, quantidade: 2 }, token: tk.bia });
    assert.equal(mais.status, 409, JSON.stringify(mais.corpo));
    assert.equal(mais.corpo.erro.codigo, 'INSUMO_PENDENTE');
  });

  test('garçom: a linha bloqueada é recusada e o resto do lote entra; tudo bloqueado = LOTE_RECUSADO', async () => {
    const comanda = (await api('POST', '/garcom/comandas', { corpo: { idEnvio: randomUUID(), nomeCliente: 'João' } })).corpo.comanda;
    const r = await api('POST', '/garcom/lancamentos', {
      corpo: {
        idEnvio: randomUUID(),
        comandaId: comanda.id,
        itens: [{ produtoId: p['X-Burguer'].id, quantidade: 2 }, { produtoId: p['Refrigerante Lata'].id, quantidade: 1 }],
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo.envio.aceitos.map((a) => a.nome), ['Refrigerante Lata']);
    const [recusa] = r.corpo.envio.recusados;
    assert.equal(recusa.codigo, 'INSUMO_PENDENTE');
    assert.equal(recusa.motivo, 'Bloqueado: falta informar o estoque de hoje de Pão de lanche');
    assert.deepEqual(recusa.insumos, [{ id: pao.id, nome: 'Pão de lanche' }]);

    const tudo = await api('POST', '/garcom/lancamentos', {
      corpo: { idEnvio: randomUUID(), comandaId: comanda.id, itens: [{ produtoId: p['X-Salada'].id, quantidade: 1 }] },
    });
    assert.equal(tudo.status, 409);
    assert.equal(tudo.corpo.erro.codigo, 'LOTE_RECUSADO');
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque, 50);
  });

  test('cardápio do PDV e do garçom marcam o bloqueio e o insumo', async () => {
    for (const rota of ['/equipe/cardapio', '/garcom/cardapio']) {
      const c = (await api('GET', rota)).corpo;
      const todos = c.categorias.flatMap((cat) => cat.produtos);
      const x = todos.find((y) => y.nome === 'X-Burguer');
      assert.equal(x.bloqueado, true, rota);
      assert.deepEqual(x.bloqueadoPorInsumo, [{ id: pao.id, nome: 'Pão de lanche' }]);
      const pizza = todos.find((y) => y.nome === 'Pizza Calabresa');
      assert.equal(pizza.bloqueado, false);
      assert.deepEqual(pizza.bloqueadoPorInsumo, []);
    }
    await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 5 }]);
    const x = (await api('GET', '/equipe/cardapio')).corpo.categorias.flatMap((c) => c.produtos).find((y) => y.nome === 'X-Burguer');
    assert.equal(x.bloqueado, false);
  });

  test('uma pergunta por dia: turno que passa da meia-noite fica no dia em que começou; a sobra das 00:30 não vale para o dia seguinte', async () => {
    assert.equal((await pendentes()).pendentes.length, 1);
    await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 30 }]);
    agora = local('2026-11-13T23:30');
    assert.deepEqual((await pendentes()).pendentes, []);
    // Sábado 00:30: o turno de sexta acabou à meia-noite. Ajuste agora é sobra da noite (dia de sexta).
    agora = local('2026-11-14T00:30');
    const madrugada = await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 6 }]);
    assert.equal(madrugada.corpo.dataRef, '2026-11-13');
    // Sábado no almoço (sem lanche): nada. Sábado à noite: pergunta de novo, uma vez.
    agora = local('2026-11-14T12:00');
    assert.deepEqual((await pendentes()).pendentes, []);
    agora = local('2026-11-14T19:30');
    const sabado = await pendentes();
    assert.equal(sabado.dataRef, '2026-11-14');
    assert.equal(sabado.pendentes.length, 1);
    await informar([{ insumoId: pao.id, tipo: 'SOMAR', quantidade: 10 }]);
    agora = local('2026-11-14T23:50');
    assert.deepEqual((await pendentes()).pendentes, []);
  });

  test('turno que cruza a meia-noite: o informe da 01:00 é do dia em que o turno começou', async () => {
    await prisma.horarioTurno.updateMany({ where: { turnoId: lanches.id, diaSemana: 5 }, data: { fim: '02:00' } });
    try {
      agora = local('2026-11-14T01:00');
      const r = await pendentes();
      assert.equal(r.turno.nome, 'Lanches');
      assert.equal(r.dataRef, '2026-11-13');
      const inf = await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 9 }]);
      assert.equal(inf.corpo.dataRef, '2026-11-13');
      agora = local('2026-11-13T22:00');
      assert.deepEqual((await pendentes()).pendentes, [], 'o mesmo informe vale para o turno inteiro');
    } finally {
      await prisma.horarioTurno.updateMany({ where: { turnoId: lanches.id, diaSemana: 5 }, data: { fim: '00:00' } });
    }
  });

  test('virada às 12 com almoço às 11: a contagem das 10:30 vale para o almoço', async () => {
    await prisma.loja.update({ where: { id: 1 }, data: { horaViradaDia: 12 } });
    await prisma.produtoTurno.create({ data: { produtoId: p['X-Burguer'].id, turnoId: almoco.id } });
    try {
      agora = local('2026-11-14T10:30');
      const r = await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 15 }]);
      assert.equal(r.corpo.dataRef, '2026-11-13');
      agora = local('2026-11-14T11:30');
      const almocoAgora = await pendentes();
      assert.equal(almocoAgora.turno.nome, 'Almoço');
      assert.deepEqual(almocoAgora.pendentes, []);
    } finally {
      await prisma.produtoTurno.delete({ where: { produtoId_turnoId: { produtoId: p['X-Burguer'].id, turnoId: almoco.id } } });
    }
  });

  test('isolamento: cada loja vê e informa só as próprias pendências', async () => {
    const minha = await pendentes();
    assert.deepEqual(minha.pendentes.map((x) => x.id), [pao.id]);
    const dela = await pendentes(tk.ze);
    assert.deepEqual(dela.pendentes.map((x) => x.id), [paoOutra.id]);
    assert.deepEqual(minha.marcados.map((x) => x.id), [pao.id], 'marcados só da própria loja');
    assert.deepEqual(dela.marcados.map((x) => x.id), [paoOutra.id]);
    const resposta = await informar([{ insumoId: pao.id, tipo: 'SOMAR', quantidade: 0 }]);
    assert.deepEqual(resposta.corpo.marcados.map((x) => [x.id, x.pendente]), [[pao.id, false]], 'a resposta do informe traz os marcados');
    await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 3 }]);
    assert.deepEqual((await pendentes(tk.ze)).pendentes.map((x) => x.id), [paoOutra.id], 'o informe da Cabana não libera a outra loja');
    assert.equal((await informar([{ insumoId: pao.id, tipo: 'SOMAR', quantidade: 1 }], tk.ze)).status, 422);
    const cardapioOutra = (await api('GET', '/publico/lojas/outra-loja/cardapio', { token: null })).corpo;
    assert.deepEqual(cardapioOutra.categorias, []);
  });

  test('retaguarda: "Estoque atual" no cadastro conta como informe (SUBSTITUIR); Entrada e Ajuste antigos não', async () => {
    const entrada = await api('POST', '/retaguarda/estoque/entrada', { corpo: { insumoId: pao.id, quantidade: 5 } });
    assert.equal(entrada.status, 201);
    const ajuste = await api('POST', '/retaguarda/estoque/ajuste', { corpo: { insumoId: pao.id, saldoContado: 40, motivo: 'contagem' } });
    assert.equal(ajuste.status, 201, JSON.stringify(ajuste.corpo));
    assert.equal((await pendentes()).pendentes.length, 1, 'Entrada e Ajuste não contam');

    const semEstoque = await api('PUT', `/retaguarda/insumos/${pao.id}`, { corpo: { nome: 'Pão de lanche', estoqueMinimo: 0 } });
    assert.equal(semEstoque.status, 200);
    assert.equal(semEstoque.corpo.insumo.informarTodoDia, true, 'ausente = não mexe');
    assert.equal((await pendentes()).pendentes.length, 1, 'sem "estoque" no corpo: não é informe');

    const comEstoque = await api('PUT', `/retaguarda/insumos/${pao.id}`, { corpo: { nome: 'Pão de lanche', estoqueMinimo: 0, estoque: 25, estoqueCarregado: 40 } });
    assert.equal(comEstoque.status, 200);
    assert.equal(comEstoque.corpo.insumo.estoque, 25);
    assert.deepEqual((await pendentes()).pendentes, []);
    const [informe] = await prisma.informeInsumo.findMany({ where: { insumoId: pao.id } });
    assert.equal(informe.tipo, 'SUBSTITUIR');
    assert.equal(informe.estoqueAntes, 40);

    const novo = await api('POST', '/retaguarda/insumos', { corpo: { nome: 'Massa de pizza', informarTodoDia: true, estoque: 7 } });
    assert.equal(novo.status, 201, JSON.stringify(novo.corpo));
    assert.equal(novo.corpo.insumo.estoque, 7);
    assert.equal(novo.corpo.insumo.informarTodoDia, true);
    assert.equal(await prisma.informeInsumo.count({ where: { insumoId: novo.corpo.insumo.id } }), 1);
    const r = await api('POST', '/retaguarda/insumos/informes', { corpo: { informes: [{ insumoId: novo.corpo.insumo.id, tipo: 'SOMAR', quantidade: 3 }] } });
    assert.equal(r.status, 201);
    assert.equal(r.corpo.informes[0].estoqueDepois, 10);
  });

  test('retaguarda: venda no meio da edição; só o nome não informa; número novo com estoque mudado = 409 ESTOQUE_MUDOU e nada muda', async () => {
    // O dono abre o formulário com 40; enquanto isso vendem 10 (o pão já foi informado hoje).
    await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 40 }]);
    const carregado = 40;
    const comanda = (await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'Mesa 9' }, token: tk.bia })).corpo.comanda;
    const venda = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: p['X-Burguer'].id, quantidade: 10 }, token: tk.bia });
    assert.equal(venda.status, 201, JSON.stringify(venda.corpo));
    const pao30 = async () => (await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque;
    assert.equal(await pao30(), 30);
    const informesAntes = await prisma.informeInsumo.count({ where: { insumoId: pao.id } });

    // Mudou só o nome: a tela não manda o estoque. Nada de informe e o 30 fica.
    const soNome = await api('PUT', `/retaguarda/insumos/${pao.id}`, { corpo: { nome: 'Pão de lanche (brioche)' } });
    assert.equal(soNome.status, 200);
    assert.equal(soNome.corpo.insumo.estoque, 30);
    assert.equal(await prisma.informeInsumo.count({ where: { insumoId: pao.id } }), informesAntes);

    // Editou o número com o 40 carregado: o banco está em 30 = 409, nada muda (nem o nome).
    const conflito = await api('PUT', `/retaguarda/insumos/${pao.id}`, {
      corpo: { nome: 'Pão de lanche', estoque: 45, estoqueCarregado: carregado },
    });
    assert.equal(conflito.status, 409);
    assert.equal(conflito.corpo.erro.codigo, 'ESTOQUE_MUDOU');
    assert.deepEqual(conflito.corpo.erro.detalhes, { estoque: 30 });
    assert.match(conflito.corpo.erro.mensagem, /mudou para 30/);
    assert.equal(await pao30(), 30);
    assert.equal((await prisma.insumo.findUnique({ where: { id: pao.id } })).nome, 'Pão de lanche (brioche)');
    assert.equal(await prisma.informeInsumo.count({ where: { insumoId: pao.id } }), informesAntes);

    // Estoque sem o valor carregado = 400 (cliente antigo ou corpo montado à mão).
    assert.equal((await api('PUT', `/retaguarda/insumos/${pao.id}`, { corpo: { nome: 'Pão de lanche', estoque: 45 } })).status, 400);

    // A tela recarregou (30) e o dono salva de novo: vale.
    const ok = await api('PUT', `/retaguarda/insumos/${pao.id}`, { corpo: { nome: 'Pão de lanche', estoque: 45, estoqueCarregado: 30 } });
    assert.equal(ok.status, 200);
    assert.equal(ok.corpo.insumo.estoque, 45);
    assert.equal(await prisma.informeInsumo.count({ where: { insumoId: pao.id, estoqueAntes: 30, estoqueDepois: 45 } }), 1);
  });

  test('aviso em tempo real: quando a pendência começa (rotina e "disponível hoje" religado) e após o informe', async () => {
    const { aoEmitirParaEquipe } = await import('../src/lib/eventos.js');
    const { iniciarMonitorDePendencias } = await import('../src/services/insumoDiario.service.js');
    const avisos = [];
    const pararEscuta = aoEmitirParaEquipe((evento, dados, lojaId) => {
      if (evento === 'cardapio:atualizado') avisos.push({ lojaId, origem: dados.origem });
    });
    const monitor = iniciarMonitorDePendencias({ rotina: false, relogio: () => agora, log: { warn: (m) => assert.fail(m) } });
    const insumos = () => avisos.filter((a) => a.origem === 'insumos');
    try {
      // Antes do turno: nada pendente. O turno começa: a rotina percebe e avisa (cada loja, a dela).
      agora = local('2026-11-13T17:00');
      await monitor.conferirTodas();
      assert.deepEqual(insumos(), []);
      agora = local('2026-11-13T19:01');
      await monitor.conferirTodas();
      assert.deepEqual(insumos().map((a) => a.lojaId).sort(), [1, outra.id].sort());
      await monitor.conferirTodas();
      assert.equal(insumos().length, 2, 'sem mudança, sem aviso repetido');

      // Informe: o próprio informe avisa (uma vez).
      avisos.length = 0;
      await informar([{ insumoId: pao.id, tipo: 'SUBSTITUIR', quantidade: 2 }]);
      await monitor.conferirLoja(1);
      assert.deepEqual(insumos(), [{ lojaId: 1, origem: 'insumos' }]);

      // Dono desliga todos os lanches e religa um no meio do turno de outro dia: o aviso sai na hora.
      agora = local('2026-11-14T19:30');
      await prisma.produto.updateMany({ where: { lojaId: 1, insumos: { some: { insumoId: pao.id } } }, data: { disponivelHoje: false } });
      await monitor.conferirLoja(1);
      avisos.length = 0;
      const religar = await api('PATCH', `/retaguarda/produtos/${p['X-Burguer'].id}/disponivel-hoje`, { corpo: { disponivelHoje: true } });
      assert.equal(religar.status, 200);
      await monitor.conferirLoja(1); // espera a conferência disparada pelo evento
      assert.deepEqual(avisos.map((a) => a.origem), ['cardapio-do-dia', 'insumos']);
      assert.ok(!(await nomesNoCardapio()).includes('X-Burguer'), 'religado, mas bloqueado até o informe');
    } finally {
      monitor.parar();
      pararEscuta();
    }
  });
});
