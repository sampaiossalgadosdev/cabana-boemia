import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

const local = (iso) => new Date(`${iso}-03:00`);
const SABADO_20H = local('2026-11-14T20:00'); // turno Lanches aberto

// JPEG mínimo (só o começo importa para o tipo; o CHECK é de tamanho e mime).
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);

/**
 * Pizza: tamanhos e bordas da loja, sabor salgado/doce e o "Monte sua pizza". O preço sai
 * SEMPRE do tamanho no banco (+ a borda naquele tamanho); o corpo nunca traz preço.
 */
describe('pizza: tamanhos, bordas, meio a meio e preço no servidor', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tokenDono;
  let tokenCliente;
  let endereco;
  let turnoIds;
  let catSalgadas;
  let catDoces;
  const t = {}; // tamanhos por nome
  const b = {}; // bordas por nome
  const s = {}; // produtos de pizza por nome

  async function api(metodo, rota, { corpo, token = tokenDono } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  const produto = (nome, pizza, categoriaId, extra = {}) => ({
    nome,
    descricao: 'Molho, mussarela e orégano',
    categoriaId,
    tipoPreco: 'UNIDADE',
    precoCentavos: 0,
    ativo: true,
    turnoIds,
    insumos: [],
    pizza,
    ...extra,
  });

  const TAXA = 500;
  const pedirApp = (itens, totalEsperadoCentavos) =>
    api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: { itens, enderecoId: endereco.id, formaPagamento: 'DINHEIRO', totalEsperadoCentavos, origem: 'APP' },
    });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');

    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: TAXA });
    const cliente = await prisma.cliente.create({ data: { googleId: 'pz-1', nome: 'Bia', email: 'bia@ex.com', telefone: '43999990002' } });
    endereco = await prisma.endereco.create({
      data: { complemento: 'Casa azul', referencia: 'Perto da praça', clienteId: cliente.id, rua: 'Rua B', numero: '2', bairroId: centro.id, principal: true },
    });
    tokenCliente = gerarTokenCliente(cliente);
    await criarDono({ nome: 'Dono', email: 'dono-pz@teste.com', senha: 'senha-do-dono' });
    turnoIds = (await prisma.turno.findMany({ where: { lojaId: 1 } })).map((x) => x.id);

    servidor = http.createServer(criarApp({ log: false, relogio: () => SABADO_20H }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tokenDono = (await api('POST', '/auth/login', { corpo: { email: 'dono-pz@teste.com', senha: 'senha-do-dono' }, token: null })).corpo.accessToken;
  });

  beforeEach(async () => {
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.tamanhoPizza.updateMany({ data: { ativo: true } });
    await prisma.bordaPizza.updateMany({ data: { ativo: true } });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('retaguarda: tamanhos e bordas com validação; nome repetido = 409', async () => {
    const tamanhos = [
      ['Broto', 3500, 4, 1, 600],
      ['Média', 4500, 6, 2, 800],
      ['Grande', 6500, 8, 2, 1000],
      ['Gigante', 8000, 12, 3, 1200],
      ['Big', 10000, 16, 4, 1600],
    ];
    for (const [ordem, [nome, precoCentavos, fatias, maxSabores, bordaPrecoCentavos]] of tamanhos.entries()) {
      const r = await api('POST', '/retaguarda/pizza/tamanhos', { corpo: { nome, precoCentavos, fatias, maxSabores, bordaPrecoCentavos, ordem } });
      assert.equal(r.status, 201, JSON.stringify(r.corpo));
      t[nome] = r.corpo.tamanho;
    }
    const criar = (corpo) => api('POST', '/retaguarda/pizza/tamanhos', { corpo });
    assert.equal((await criar({ nome: 'Grátis', precoCentavos: 0, fatias: 4, maxSabores: 1, bordaPrecoCentavos: 0 })).status, 400);
    assert.equal((await criar({ nome: 'Sete', precoCentavos: 100, fatias: 4, maxSabores: 7, bordaPrecoCentavos: 0 })).status, 400);
    assert.equal((await criar({ nome: 'Broto', precoCentavos: 100, fatias: 4, maxSabores: 1, bordaPrecoCentavos: 0 })).corpo.erro.codigo, 'NOME_EM_USO');
    assert.equal((await api('PATCH', '/retaguarda/pizza/tamanhos/999999', { corpo: { ativo: false } })).status, 404);

    for (const nome of ['Catupiry', 'Chocolate ao leite', 'Cheddar']) {
      b[nome] = (await api('POST', '/retaguarda/pizza/bordas', { corpo: { nome } })).corpo.borda;
    }
    assert.equal((await api('POST', '/retaguarda/pizza/bordas', { corpo: { nome: 'Catupiry' } })).corpo.erro.codigo, 'NOME_EM_USO');
    const lista = (await api('GET', '/retaguarda/pizza')).corpo;
    assert.deepEqual(lista.tamanhos.map((x) => x.nome), ['Broto', 'Média', 'Grande', 'Gigante', 'Big']);
    assert.deepEqual(lista.bordas.map((x) => x.nome), ['Catupiry', 'Chocolate ao leite', 'Cheddar']);
  });

  test('cadastro do produto: sabor e "Monte sua pizza" sem preço próprio, sem estoque nem adicionais, um Monte só', async () => {
    catSalgadas = (await api('POST', '/retaguarda/categorias', { corpo: { nome: 'Pizzas Salgadas' } })).corpo.categoria.id;
    catDoces = (await api('POST', '/retaguarda/categorias', { corpo: { nome: 'Pizzas Doces' } })).corpo.categoria.id;
    const criar = (corpo) => api('POST', '/retaguarda/produtos', { corpo });
    for (const [nome, tipo, cat] of [
      ['06 · Calabresa', 'SALGADA', catSalgadas],
      ['17 · Portuguesa', 'SALGADA', catSalgadas],
      ['03 · Atum', 'SALGADA', catSalgadas],
      ['62 · Brigadeiro', 'DOCE', catDoces],
      ['63 · Prestígio', 'DOCE', catDoces],
      ['Monte sua pizza', 'MONTAR', catSalgadas],
    ]) {
      const r = await criar(produto(nome, tipo, cat, { precoCentavos: 999 }));
      assert.equal(r.status, 201, JSON.stringify(r.corpo));
      assert.equal(r.corpo.produto.pizza, tipo);
      assert.equal(r.corpo.produto.precoCentavos, 0, 'o preço da pizza é o do tamanho');
      s[nome] = r.corpo.produto;
    }
    assert.equal((await criar(produto('Outro Monte', 'MONTAR', catSalgadas))).corpo.erro.codigo, 'MONTAR_EM_USO');
    assert.equal((await criar(produto('Com estoque', 'SALGADA', catSalgadas, { controlaEstoque: true }))).corpo.erro.codigo, 'PIZZA_SEM_ESTOQUE');
    assert.equal((await criar(produto('Por kg', 'SALGADA', catSalgadas, { tipoPreco: 'POR_KG' }))).corpo.erro.codigo, 'PIZZA_POR_UNIDADE');
    const adicional = (await api('POST', '/retaguarda/adicionais', { corpo: { nome: 'Bacon pz', precoCentavos: 300 } })).corpo.adicional;
    assert.equal((await criar(produto('Com adicional', 'SALGADA', catSalgadas, { adicionalIds: [adicional.id] }))).corpo.erro.codigo, 'PIZZA_SEM_ADICIONAIS');

    // Alterar em lote: o reajuste e os adicionais recusam pizza; ativar não exige preço.
    const lote = (alteracao) => api('POST', '/retaguarda/produtos/lote', { corpo: { produtoIds: [s['06 · Calabresa'].id], alteracao } });
    const reajuste = await lote({ campo: 'PRECO', modo: 'PERCENTUAL', direcao: 'AUMENTAR', valor: 1000, precosNovos: [{ produtoId: s['06 · Calabresa'].id, precoCentavos: 0 }] });
    assert.equal(reajuste.corpo.erro.codigo, 'PIZZA_SEM_PRECO');
    assert.equal((await lote({ campo: 'ADICIONAIS', acao: 'INCLUIR', adicionalIds: [adicional.id] })).corpo.erro.codigo, 'PIZZA_SEM_ADICIONAIS');
    await prisma.produto.update({ where: { id: s['06 · Calabresa'].id }, data: { ativo: false } });
    assert.equal((await lote({ campo: 'ATIVO', valor: true })).status, 200);
  });

  test('cardápio público e do PDV: tipo da pizza e os tamanhos/bordas ativos com a faixa de preço', async () => {
    await prisma.bordaPizza.update({ where: { id: b.Cheddar.id }, data: { ativo: false } });
    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo;
    assert.deepEqual(pub.pizzaria.faixa, { minCentavos: 3500, maxCentavos: 10000 });
    assert.deepEqual(pub.pizzaria.tamanhos[2], { id: t.Grande.id, nome: 'Grande', precoCentavos: 6500, fatias: 8, maxSabores: 2, bordaPrecoCentavos: 1000 });
    assert.deepEqual(pub.pizzaria.bordas.map((x) => x.nome), ['Catupiry', 'Chocolate ao leite'], 'borda inativa fica de fora');
    const produtos = pub.categorias.flatMap((c) => c.produtos);
    assert.equal(produtos.find((x) => x.id === s['62 · Brigadeiro'].id).pizza, 'DOCE');
    assert.equal(produtos.find((x) => x.id === s['Monte sua pizza'].id).pizza, 'MONTAR');
    assert.ok(produtos.filter((x) => !x.pizza).every((x) => x.pizza === null));

    const pdv = (await api('GET', '/equipe/cardapio')).corpo;
    assert.equal(pdv.pizzaria.tamanhos.length, 5);
    assert.equal(pdv.categorias.flatMap((c) => c.produtos).find((x) => x.id === s['06 · Calabresa'].id).pizza, 'SALGADA');

    // Nenhum tamanho ativo: as pizzas somem (não há como pedir).
    await prisma.tamanhoPizza.updateMany({ data: { ativo: false } });
    const semTamanho = (await api('GET', '/publico/cardapio', { token: null })).corpo;
    assert.equal(semTamanho.pizzaria, null);
    assert.ok(!semTamanho.categorias.flatMap((c) => c.produtos).some((x) => x.pizza));
  });

  test('pedido do app: sabor por tamanho e meio a meio com borda; preço e snapshot do banco', async () => {
    const calabresa = s['06 · Calabresa'].id;
    const portuguesa = s['17 · Portuguesa'].id;
    // Sabor do card: Grande, sem borda, sem mandar os sabores (vale o do card).
    const umSabor = { produtoId: calabresa, quantidade: 1, pizza: { tamanhoId: t.Grande.id } };
    // Monte: Grande, 1/2 Calabresa + 1/2 Portuguesa, borda Catupiry, 2 pizzas = (6500 + 1000) × 2.
    const meio = {
      produtoId: s['Monte sua pizza'].id,
      quantidade: 2,
      observacao: 'sem cebola',
      pizza: { tamanhoId: t.Grande.id, sabores: [calabresa, portuguesa], bordaId: b.Catupiry.id },
    };
    const r = await pedirApp([umSabor, meio], 6500 + 15000 + TAXA);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const [i1, i2] = r.corpo.pedido.itens;
    assert.equal(i1.nome, 'Pizza Grande (8 fatias)');
    assert.equal(i1.precoUnitarioCentavos, 6500);
    assert.equal(i1.totalCentavos, 6500);
    assert.deepEqual(i1.pizza, {
      tamanhoId: t.Grande.id,
      tamanho: 'Grande',
      fatias: 8,
      sabores: [{ produtoId: calabresa, nome: '06 · Calabresa' }],
      bordaId: null,
      borda: null,
      bordaPrecoCentavos: null,
    });
    assert.equal(i2.totalCentavos, 15000);
    assert.deepEqual(i2.pizza.sabores.map((x) => x.nome), ['06 · Calabresa', '17 · Portuguesa']);
    assert.equal(i2.pizza.borda, 'Catupiry');
    assert.equal(i2.pizza.bordaPrecoCentavos, 1000);
    assert.equal(r.corpo.pedido.totalCentavos, 22000);

    // O dono muda o preço depois: o pedido guarda o da compra.
    await prisma.tamanhoPizza.update({ where: { id: t.Grande.id }, data: { precoCentavos: 7000 } });
    const pedido = (await api('GET', '/cliente/pedidos', { token: tokenCliente })).corpo.pedidos[0];
    assert.equal(pedido.itens[1].totalCentavos, 15000);
    await prisma.tamanhoPizza.update({ where: { id: t.Grande.id }, data: { precoCentavos: 6500 } });

    // Total diferente do que o app viu = 409 com o preço de agora do tamanho (fora dos itens).
    const caro = await pedirApp([umSabor], 1 + TAXA);
    assert.equal(caro.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.deepEqual(caro.corpo.erro.detalhes.tamanhosPizza, [{ id: t.Grande.id, precoCentavos: 6500, bordaPrecoCentavos: 1000 }]);
    assert.deepEqual(caro.corpo.erro.detalhes.itens, []);
  });

  test('validação: tamanho obrigatório, máximo de sabores, sem mistura, sem repetir, tamanho/borda/sabor ativos', async () => {
    const calabresa = s['06 · Calabresa'].id;
    const montar = s['Monte sua pizza'].id;
    const erro = async (item) => {
      const r = await pedirApp([item], 1);
      return [r.status, r.corpo?.erro?.codigo];
    };
    assert.deepEqual(await erro({ produtoId: calabresa, quantidade: 1 }), [422, 'PIZZA_INCOMPLETA']);
    assert.deepEqual(await erro({ produtoId: montar, quantidade: 1, pizza: { tamanhoId: t.Grande.id } }), [422, 'PIZZA_INCOMPLETA']);
    const tres = [calabresa, s['17 · Portuguesa'].id, s['03 · Atum'].id];
    assert.deepEqual(await erro({ produtoId: montar, quantidade: 1, pizza: { tamanhoId: t.Grande.id, sabores: tres } }), [422, 'SABORES_DEMAIS']);
    assert.deepEqual(await erro({ produtoId: montar, quantidade: 1, pizza: { tamanhoId: t.Broto.id, sabores: tres.slice(0, 2) } }), [422, 'SABORES_DEMAIS']);
    assert.deepEqual(
      await erro({ produtoId: montar, quantidade: 1, pizza: { tamanhoId: t.Grande.id, sabores: [calabresa, s['62 · Brigadeiro'].id] } }),
      [422, 'PIZZA_MISTURADA'],
    );
    assert.deepEqual(await erro({ produtoId: montar, quantidade: 1, pizza: { tamanhoId: t.Grande.id, sabores: [calabresa, calabresa] } }), [422, 'SABOR_REPETIDO']);
    assert.deepEqual(await erro({ produtoId: calabresa, quantidade: 1, pizza: { tamanhoId: t.Grande.id, sabores: [s['03 · Atum'].id] } }), [422, 'SABOR_INVALIDO']);
    const xBurger = (await prisma.produto.findFirst({ where: { lojaId: 1, pizza: null, tipoPreco: 'UNIDADE', turnos: { some: {} } } })).id;
    assert.deepEqual(await erro({ produtoId: xBurger, quantidade: 1, pizza: { tamanhoId: t.Grande.id } }), [422, 'PIZZA_INVALIDA']);
    assert.deepEqual(await erro({ produtoId: montar, quantidade: 1, pizza: { tamanhoId: t.Grande.id, sabores: [calabresa, xBurger] } }), [422, 'SABOR_INVALIDO']);
    assert.deepEqual(
      await erro({ produtoId: calabresa, quantidade: 1, pizza: { tamanhoId: t.Grande.id }, adicionais: [{ adicionalId: 1, quantidade: 1 }] }),
      [422, 'ADICIONAL_INVALIDO'],
    );

    await prisma.tamanhoPizza.update({ where: { id: t.Grande.id }, data: { ativo: false } });
    assert.deepEqual(await erro({ produtoId: calabresa, quantidade: 1, pizza: { tamanhoId: t.Grande.id } }), [409, 'TAMANHO_INDISPONIVEL']);
    await prisma.tamanhoPizza.update({ where: { id: t.Grande.id }, data: { ativo: true } });
    await prisma.bordaPizza.update({ where: { id: b.Catupiry.id }, data: { ativo: false } });
    assert.deepEqual(await erro({ produtoId: calabresa, quantidade: 1, pizza: { tamanhoId: t.Grande.id, bordaId: b.Catupiry.id } }), [409, 'BORDA_INDISPONIVEL']);
    // Sabor do meio a meio fora do cardápio: 409 como qualquer produto.
    await prisma.produto.update({ where: { id: s['17 · Portuguesa'].id }, data: { disponivelHoje: false } });
    assert.deepEqual(
      await erro({ produtoId: montar, quantidade: 1, pizza: { tamanhoId: t.Grande.id, sabores: [calabresa, s['17 · Portuguesa'].id] } }),
      [409, 'PRODUTO_INDISPONIVEL'],
    );
    // Tamanho de outra loja não existe nesta.
    const outraLoja = await prisma.loja.create({ data: { slug: 'outra-pz', nome: 'Outra' } });
    const deFora = await prisma.tamanhoPizza.create({ data: { lojaId: outraLoja.id, nome: 'Grande', precoCentavos: 1, fatias: 8, maxSabores: 2, bordaPrecoCentavos: 0 } });
    assert.deepEqual(await erro({ produtoId: calabresa, quantidade: 1, pizza: { tamanhoId: deFora.id } }), [409, 'TAMANHO_INDISPONIVEL']);
  });

  test('comanda do salão: lança meio a meio, "mais" copia a pizza da linha e pizza não tem adicionais', async () => {
    await prisma.caixa.create({ data: { lojaId: 1, abertoPorId: (await prisma.usuario.findFirst()).id, valorInicialCentavos: 0 } }).catch(() => {});
    const comanda = (await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'Mesa da pizza' } })).corpo.comanda;
    const pizza = { tamanhoId: t.Gigante.id, sabores: [s['62 · Brigadeiro'].id, s['63 · Prestígio'].id], bordaId: b['Chocolate ao leite'].id };
    const r = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: s['Monte sua pizza'].id, pizza } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.comanda.totalCentavos, 8000 + 1200);
    const itemId = r.corpo.comanda.itens[0].id;

    const mais = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/quantidade`, { corpo: { itemIds: [itemId], quantidade: 3 } });
    assert.equal(mais.status, 200, JSON.stringify(mais.corpo));
    assert.equal(mais.corpo.comanda.totalCentavos, 9200 * 3);
    for (const i of mais.corpo.comanda.itens) {
      assert.deepEqual(i.pizza.sabores.map((x) => x.nome), ['62 · Brigadeiro', '63 · Prestígio']);
      assert.equal(i.pizza.borda, 'Chocolate ao leite');
    }
    const adicionais = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/adicionais`, { corpo: { itemIds: [itemId], adicionais: [] } });
    assert.equal(adicionais.corpo.erro.codigo, 'ADICIONAL_INVALIDO');
    // Mistura na comanda também é recusada.
    const mistura = await api('POST', `/equipe/comandas/${comanda.id}/itens`, {
      corpo: { produtoId: s['Monte sua pizza'].id, pizza: { tamanhoId: t.Big.id, sabores: [s['06 · Calabresa'].id, s['62 · Brigadeiro'].id] } },
    });
    assert.equal(mistura.corpo.erro.codigo, 'PIZZA_MISTURADA');
  });

  test('site do garçom: pizzas no catálogo e lançadas como no PDV (preço do banco, sabores, borda, recusas)', async () => {
    assert.equal((await api('PUT', '/retaguarda/salao-celular', { corpo: { ativo: true } })).status, 200);
    const { corpo: cardapio } = await api('GET', '/garcom/cardapio');
    const pizzas = cardapio.categorias.flatMap((c) => c.produtos).filter((x) => x.pizza);
    assert.ok(pizzas.some((x) => x.pizza === 'MONTAR'), 'o "Monte sua pizza" aparece');
    assert.ok(cardapio.categorias.some((c) => c.nome === 'Pizzas Doces'), 'categoria só de pizza aparece');
    assert.deepEqual(cardapio.pizzaria.tamanhos.map((x) => x.nome), ['Broto', 'Média', 'Grande', 'Gigante', 'Big']);
    assert.ok(cardapio.pizzaria.bordas.some((x) => x.nome === 'Catupiry'));

    const uuid = () => crypto.randomUUID();
    const aberta = await api('POST', '/garcom/comandas', { corpo: { idEnvio: uuid(), nomeCliente: 'Mesa da pizza' } });
    assert.equal(aberta.status, 201, JSON.stringify(aberta.corpo));
    const comandaId = aberta.corpo.comanda.id;
    const lancar = (itens, idEnvio = uuid()) => api('POST', '/garcom/lancamentos', { corpo: { idEnvio, comandaId, itens } });

    // Monte (Gigante, 2 sabores, Catupiry) × 2 + sabor do card (Broto) + uma mistura doce/salgado (recusada).
    // O corpo traz um "precoCentavos" de mentira: o zod descarta e o preço é o do banco.
    const idEnvio = uuid();
    const r = await lancar(
      [
        { produtoId: s['Monte sua pizza'].id, quantidade: 2, precoCentavos: 1, pizza: { tamanhoId: t.Gigante.id, sabores: [s['06 · Calabresa'].id, s['17 · Portuguesa'].id], bordaId: b.Catupiry.id } },
        { produtoId: s['03 · Atum'].id, quantidade: 1, observacao: 'sem cebola', pizza: { tamanhoId: t.Broto.id } },
        { produtoId: s['Monte sua pizza'].id, quantidade: 1, pizza: { tamanhoId: t.Big.id, sabores: [s['06 · Calabresa'].id, s['62 · Brigadeiro'].id] } },
      ],
      idEnvio,
    );
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo.envio.aceitos.map((a) => a.indice), [0, 1]);
    assert.deepEqual(r.corpo.envio.recusados.map((x) => [x.indice, x.codigo]), [[2, 'PIZZA_MISTURADA']]);
    // (8000 + 1200) × 2 + 3500
    assert.equal(r.corpo.comanda.totalCentavos, 18400 + 3500);
    const gigantes = r.corpo.comanda.itens.filter((i) => i.pizza?.tamanho === 'Gigante');
    assert.equal(gigantes.length, 2, 'uma unidade por item, como o toque no PDV');
    for (const i of gigantes) {
      assert.equal(i.nome, 'Pizza Gigante (12 fatias)');
      assert.equal(i.totalCentavos, 9200);
      assert.deepEqual(i.pizza.sabores.map((x) => x.nome), ['06 · Calabresa', '17 · Portuguesa']);
      assert.equal(i.pizza.borda, 'Catupiry');
      assert.equal(i.origemLancamento, 'GARCOM');
    }
    const broto = r.corpo.comanda.itens.find((i) => i.pizza?.tamanho === 'Broto');
    assert.deepEqual(broto.pizza.sabores.map((x) => x.nome), ['03 · Atum']);
    assert.equal(broto.observacao, 'sem cebola');

    // Repetir o mesmo envio não lança de novo.
    const repetido = await lancar([{ produtoId: s['03 · Atum'].id, quantidade: 1, pizza: { tamanhoId: t.Broto.id } }], idEnvio);
    assert.equal(repetido.status, 200);
    assert.equal(repetido.corpo.comanda.totalCentavos, 21900);

    // A OP de cada ilha foi para a cozinha com a pizza (o PDV 0.3.20+ imprime os sabores e a borda).
    const ops = await prisma.trabalhoImpressao.findMany({ where: { pedidoId: comandaId, tipo: 'PEDIDO' }, include: { itens: true } });
    assert.equal(ops.flatMap((o) => o.itens).length, 3, 'OP com as 3 pizzas aceitas');

    // Sabor fora do ar, tamanho desativado e sabor com mais sabores que o tamanho = recusados.
    await prisma.produto.update({ where: { id: s['17 · Portuguesa'].id }, data: { ativo: false } });
    await prisma.tamanhoPizza.update({ where: { id: t.Média.id }, data: { ativo: false } });
    const ruins = await lancar([
      { produtoId: s['Monte sua pizza'].id, quantidade: 1, pizza: { tamanhoId: t.Grande.id, sabores: [s['06 · Calabresa'].id, s['17 · Portuguesa'].id] } },
      { produtoId: s['06 · Calabresa'].id, quantidade: 1, pizza: { tamanhoId: t.Média.id } },
      { produtoId: s['Monte sua pizza'].id, quantidade: 1, pizza: { tamanhoId: t.Broto.id, sabores: [s['06 · Calabresa'].id, s['03 · Atum'].id] } },
      { produtoId: s['Monte sua pizza'].id, quantidade: 1 },
    ]);
    assert.equal(ruins.status, 409);
    assert.equal(ruins.corpo.erro.codigo, 'LOTE_RECUSADO');
    assert.deepEqual(
      ruins.corpo.erro.detalhes.envio.recusados.map((x) => x.codigo),
      ['PRODUTO_INDISPONIVEL', 'TAMANHO_INDISPONIVEL', 'SABORES_DEMAIS', 'PIZZA_INCOMPLETA'],
    );
    assert.match(ruins.corpo.erro.detalhes.envio.recusados[0].motivo, /17 · Portuguesa/);
    await api('PUT', '/retaguarda/salao-celular', { corpo: { ativo: false } });
  });

  test('foto do produto guardada no banco: só da própria loja, e a faxina das imagens não apaga', async () => {
    const foto = await prisma.imagemLoja.create({ data: { lojaId: 1, mime: 'image/jpeg', dados: JPEG } });
    const solta = await prisma.imagemLoja.create({ data: { lojaId: 1, mime: 'image/jpeg', dados: JPEG } });
    const outra = await prisma.loja.findUnique({ where: { slug: 'outra-pz' } });
    const deOutra = await prisma.imagemLoja.create({ data: { lojaId: outra.id, mime: 'image/jpeg', dados: JPEG } });
    const { produto: atual } = (await api('GET', `/retaguarda/produtos/${s['06 · Calabresa'].id}`)).corpo;
    const corpo = (imagemUrl) =>
      produto(atual.nome, 'SALGADA', atual.categoria.id, { imagemUrl, descricao: atual.descricao });
    const ok = await api('PUT', `/retaguarda/produtos/${atual.id}`, { corpo: corpo(`/api/publico/imagens/${foto.id}`) });
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
    assert.equal(ok.corpo.produto.imagemUrl, `/api/publico/imagens/${foto.id}`);
    const errada = await api('PUT', `/retaguarda/produtos/${atual.id}`, { corpo: corpo(`/api/publico/imagens/${deOutra.id}`) });
    assert.equal(errada.corpo.erro.codigo, 'IMAGEM_INVALIDA');
    assert.equal((await api('PUT', `/retaguarda/produtos/${atual.id}`, { corpo: corpo('/outra/coisa.jpg') })).status, 400);

    const { limparImagensDaLoja } = await import('../src/services/identidade.service.js');
    await limparImagensDaLoja(await prisma.loja.findUnique({ where: { id: 1 } }));
    assert.ok(await prisma.imagemLoja.findUnique({ where: { id: foto.id } }), 'a foto do produto continua');
    assert.equal(await prisma.imagemLoja.findUnique({ where: { id: solta.id } }), null, 'a solta foi apagada');
  });

  test('impressão: pedido com pizza só vai ao PDV que entende pizza (documentos >= 5)', async () => {
    await prisma.trabalhoImpressao.updateMany({ data: { status: 'IMPRESSO', impressoEm: SABADO_20H } });
    const r = await pedirApp([{ produtoId: s['03 · Atum'].id, quantidade: 1, pizza: { tamanhoId: t.Broto.id, bordaId: b.Catupiry.id } }], 4100 + TAXA);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const reservar = (agente, documentos) => api('POST', '/equipe/impressoes/reservar', { corpo: { agente, ilhas: true, documentos } });
    assert.deepEqual((await reservar('pdv-antigo', 4)).corpo.trabalhos, [], 'o PDV 0.3.19 não pega');
    const novo = (await reservar('pdv-novo', 5)).corpo.trabalhos;
    assert.equal(novo.length, 1);
    assert.deepEqual(novo[0].pedido.itens[0].pizza.sabores.map((x) => x.nome), ['03 · Atum']);
    assert.equal(novo[0].pedido.itens[0].pizza.borda, 'Catupiry');
  });
});
