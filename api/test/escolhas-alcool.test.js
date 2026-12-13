import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

const local = (iso) => new Date(`${iso}-03:00`);
const SABADO_20H = local('2026-11-14T20:00'); // turno Lanches aberto

/**
 * Outras escolhas do produto (grupos com mínimo e máximo, acréscimo por opção, além da escolha que
 * define o preço) e bebida alcoólica (categoria marcada: o app e o site exigem a declaração de 18+,
 * gravada no pedido; o PDV não pergunta; o pedido leva o aviso de conferir o documento).
 */
describe('outras escolhas e bebida alcoólica', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tokenDono;
  let tokenCliente;
  let cliente;
  let endereco;
  let suco;
  let xBacon;
  let categoriaId;
  let turnoIds;

  async function api(metodo, rota, { corpo, token = tokenDono } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  const produtoNovo = (nome, extra = {}) => ({
    nome,
    descricao: '',
    categoriaId,
    tipoPreco: 'UNIDADE',
    precoCentavos: 0,
    ativo: true,
    turnoIds,
    insumos: [],
    ...extra,
  });

  const pedirApp = (itens, totalEsperadoCentavos, extra = {}) =>
    api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: { itens, enderecoId: endereco.id, formaPagamento: 'PIX', totalEsperadoCentavos, origem: 'APP', ...extra },
    });

  const ESCOLHAS = [
    { titulo: 'Açúcar', minimo: 1, maximo: 1, itens: [{ nome: 'Com açúcar', precoCentavos: 0 }, { nome: 'Sem açúcar', precoCentavos: 0 }, { nome: 'Adoçante', precoCentavos: 50 }] },
    { titulo: 'Extras', minimo: 0, maximo: 2, itens: [{ nome: 'Gelo', precoCentavos: 0 }, { nome: 'Hortelã', precoCentavos: 100 }, { nome: 'Gengibre', precoCentavos: 150 }] },
  ];
  const grupo = (titulo) => suco.escolhas.find((g) => g.titulo === titulo);
  const esc = (titulo, nome) => grupo(titulo).itens.find((o) => o.nome === nome).id;
  const jarra = () => suco.opcoes.itens.find((o) => o.nome === 'Jarra').id;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');

    xBacon = await prisma.produto.findFirst({ where: { nome: 'X-Bacon' } });
    categoriaId = xBacon.categoriaId;
    turnoIds = (await prisma.produtoTurno.findMany({ where: { produtoId: xBacon.id } })).map((t) => t.turnoId);
    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    cliente = await prisma.cliente.create({ data: { googleId: 'esc-1', nome: 'Ana', email: 'ana@ex.com', telefone: '43999990001' } });
    endereco = await prisma.endereco.create({
      data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua A', numero: '1', bairroId: centro.id, principal: true },
    });
    tokenCliente = gerarTokenCliente(cliente);
    await criarDono({ nome: 'Dono', email: 'dono-esc@teste.com', senha: 'senha-do-dono' });
    await prisma.loja.update({ where: { id: 1 }, data: { salaoCelularAtivo: true } });

    servidor = http.createServer(criarApp({ log: false, relogio: () => SABADO_20H }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tokenDono = (await api('POST', '/auth/login', { corpo: { email: 'dono-esc@teste.com', senha: 'senha-do-dono' }, token: null })).corpo.accessToken;
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('retaguarda: cria com a opção de preço e duas outras escolhas; recusa pizza, quilo e regra inválida', async () => {
    const r = await api('POST', '/retaguarda/produtos', {
      corpo: produtoNovo('Suco de Abacaxi', {
        opcoes: { titulo: 'Tamanho', itens: [{ nome: 'Copo', precoCentavos: 1000 }, { nome: 'Jarra', precoCentavos: 2000 }] },
        escolhas: ESCOLHAS,
      }),
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    suco = r.corpo.produto;
    assert.deepEqual(
      suco.escolhas.map((g) => [g.titulo, g.minimo, g.maximo, g.ativo, g.itens.map((o) => [o.nome, o.precoCentavos])]),
      [
        ['Açúcar', 1, 1, true, [['Com açúcar', 0], ['Sem açúcar', 0], ['Adoçante', 50]]],
        ['Extras', 0, 2, true, [['Gelo', 0], ['Hortelã', 100], ['Gengibre', 150]]],
      ],
    );

    const recusa = async (corpo) => (await api('POST', '/retaguarda/produtos', { corpo })).corpo.erro.codigo;
    const um = [{ titulo: 'Molho', minimo: 0, maximo: 1, itens: [{ nome: 'Barbecue', precoCentavos: 0 }] }];
    assert.equal(await recusa(produtoNovo('Pizza X', { pizza: 'SALGADA', escolhas: um })), 'ESCOLHAS_INVALIDAS');
    assert.equal(await recusa(produtoNovo('Quilo X', { tipoPreco: 'POR_KG', precoCentavos: 5000, escolhas: um })), 'ESCOLHAS_INVALIDAS');
    const maximoDemais = [{ titulo: 'Molho', minimo: 0, maximo: 2, itens: [{ nome: 'Barbecue', precoCentavos: 0 }] }];
    assert.equal(await recusa(produtoNovo('Máximo', { precoCentavos: 1000, escolhas: maximoDemais })), 'VALIDACAO');
    const minimoMaior = [{ titulo: 'Molho', minimo: 2, maximo: 1, itens: [{ nome: 'A', precoCentavos: 0 }, { nome: 'B', precoCentavos: 0 }] }];
    assert.equal(await recusa(produtoNovo('Mínimo', { precoCentavos: 1000, escolhas: minimoMaior })), 'VALIDACAO');
  });

  test('cardápios: público, PDV e garçom trazem as escolhas ativas; sem escolhas = []', async () => {
    const esperado = suco.escolhas.map((g) => ({ id: g.id, titulo: g.titulo, minimo: g.minimo, maximo: g.maximo, itens: g.itens.map(({ id, nome, precoCentavos }) => ({ id, nome, precoCentavos })) }));
    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo.categorias.flatMap((c) => c.produtos);
    assert.deepEqual(pub.find((p) => p.id === suco.id).escolhas, esperado);
    assert.ok(pub.filter((p) => p.id !== suco.id).every((p) => Array.isArray(p.escolhas) && !p.escolhas.length), 'sem escolhas = []');
    const eq = (await api('GET', '/equipe/cardapio')).corpo.categorias.flatMap((c) => c.produtos);
    assert.deepEqual(eq.find((p) => p.id === suco.id).escolhas, esperado);
    const gar = (await api('GET', '/garcom/cardapio')).corpo.categorias.flatMap((c) => c.produtos);
    assert.equal(gar.find((p) => p.id === suco.id).escolhas.length, 2);
  });

  test('pedido do app: mínimo e máximo conferidos, acréscimo do banco somado e o nome com as escolhas', async () => {
    const semAcucar = await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: jarra() }], 2500);
    assert.equal(semAcucar.status, 422);
    assert.equal(semAcucar.corpo.erro.codigo, 'ESCOLHA_OBRIGATORIA');
    assert.equal(semAcucar.corpo.erro.mensagem, 'Escolha 1 em "Açúcar" de "Suco de Abacaxi".');
    const tresExtras = [esc('Açúcar', 'Sem açúcar'), esc('Extras', 'Gelo'), esc('Extras', 'Hortelã'), esc('Extras', 'Gengibre')];
    assert.equal((await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: jarra(), escolhas: tresExtras }], 1)).corpo.erro.codigo, 'ESCOLHAS_DEMAIS');
    const doisAcucares = [esc('Açúcar', 'Sem açúcar'), esc('Açúcar', 'Adoçante')];
    assert.equal((await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: jarra(), escolhas: doisAcucares }], 1)).corpo.erro.codigo, 'ESCOLHAS_DEMAIS');
    assert.equal((await pedirApp([{ produtoId: xBacon.id, quantidade: 1, escolhas: [esc('Extras', 'Gelo')] }], 1)).corpo.erro.codigo, 'ESCOLHA_INVALIDA');

    // 2 × (Jarra 20,00 + Adoçante 0,50 + Hortelã 1,00) + taxa 5,00 = 48,00. Ordem do corpo não importa.
    const escolhas = [esc('Extras', 'Hortelã'), esc('Açúcar', 'Adoçante')];
    const ok = await pedirApp([{ produtoId: suco.id, quantidade: 2, opcaoId: jarra(), escolhas }], 4800);
    assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
    const [item] = ok.corpo.pedido.itens;
    assert.equal(item.nome, 'Suco de Abacaxi (Jarra, Adoçante, Hortelã)');
    assert.deepEqual([item.precoUnitarioCentavos, item.totalCentavos], [2150, 4300]);
    assert.deepEqual(item.escolhas.map((e) => [e.grupo, e.nome, e.precoCentavos]), [['Açúcar', 'Adoçante', 50], ['Extras', 'Hortelã', 100]]);
    assert.equal(ok.corpo.pedido.temBebidaAlcoolica, false);

    // Total velho: 409 com o acréscimo de agora de cada escolha.
    const velho = await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: jarra(), escolhas }], 2000);
    assert.equal(velho.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.deepEqual(velho.corpo.erro.detalhes.itens[0].escolhas.map((g) => g.titulo), ['Açúcar', 'Extras']);
  });

  test('retaguarda: opção vendida que sai fica desativada; grupo vendido que sai fica desativado e some do cardápio', async () => {
    const form = (escolhas) => ({ ...produtoNovo(suco.nome), opcoes: { titulo: 'Tamanho', itens: suco.opcoes.itens.map(({ id, nome, precoCentavos }) => ({ id, nome, precoCentavos })) }, escolhas });
    const acucar = grupo('Açúcar');
    const adocante = esc('Açúcar', 'Adoçante');
    const semAdocante = await api('PUT', `/retaguarda/produtos/${suco.id}`, {
      corpo: form([{ id: acucar.id, titulo: 'Açúcar', minimo: 1, maximo: 1, itens: acucar.itens.filter((o) => o.id !== adocante).map(({ id, nome, precoCentavos }) => ({ id, nome, precoCentavos })) }]),
    });
    assert.equal(semAdocante.status, 200, JSON.stringify(semAdocante.corpo));
    const g = semAdocante.corpo.produto.escolhas;
    assert.deepEqual(g.map((x) => [x.titulo, x.ativo]), [['Açúcar', true], ['Extras', false]], 'Extras tinha Hortelã vendida: desativado');
    assert.deepEqual(g[0].itens.map((o) => [o.nome, o.ativo]), [['Com açúcar', true], ['Sem açúcar', true], ['Adoçante', false]]);
    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo.categorias.flatMap((c) => c.produtos);
    assert.deepEqual(pub.find((p) => p.id === suco.id).escolhas.map((x) => x.titulo), ['Açúcar']);
    assert.equal((await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: jarra(), escolhas: [adocante] }], 2050)).corpo.erro.codigo, 'ESCOLHA_INDISPONIVEL');
    // Sem `escolhas` no PUT (cliente antigo): não mexe.
    const semCampo = await api('PUT', `/retaguarda/produtos/${suco.id}`, { corpo: { ...form(undefined), escolhas: undefined } });
    assert.equal(semCampo.corpo.produto.escolhas.length, 2);
    suco = semCampo.corpo.produto;
  });

  test('comanda: lança com escolhas, as unidades novas copiam; linha com escolhas diferentes = 422; garçom recusa sem a escolha', async () => {
    const comanda = (await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'Mesa 3' } })).corpo.comanda;
    const sem = esc('Açúcar', 'Sem açúcar');
    const com = esc('Açúcar', 'Com açúcar');
    await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: suco.id, opcaoId: jarra(), escolhas: [sem] } });
    const r = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: suco.id, opcaoId: jarra(), escolhas: [com] } });
    const [a, b] = r.corpo.comanda.itens;
    assert.equal((await api('PATCH', `/equipe/comandas/${comanda.id}/itens/quantidade`, { corpo: { itemIds: [a.id, b.id], quantidade: 3 } })).corpo.erro.codigo, 'LINHA_INVALIDA');
    const mais = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/quantidade`, { corpo: { itemIds: [a.id], quantidade: 2 } });
    assert.equal(mais.status, 200, JSON.stringify(mais.corpo));
    const semAcucar = mais.corpo.comanda.itens.filter((i) => i.escolhas.some((e) => e.nome === 'Sem açúcar'));
    assert.equal(semAcucar.length, 2);
    assert.ok(semAcucar.every((i) => i.nome === 'Suco de Abacaxi (Jarra, Sem açúcar)'));

    const aberta = (await api('POST', '/garcom/comandas', { corpo: { idEnvio: randomUUID(), nomeCliente: 'Mesa 8' } })).corpo.comanda;
    const g = await api('POST', '/garcom/lancamentos', {
      corpo: {
        idEnvio: randomUUID(),
        comandaId: aberta.id,
        itens: [
          { produtoId: suco.id, quantidade: 1, opcaoId: jarra() },
          { produtoId: suco.id, quantidade: 1, opcaoId: jarra(), escolhas: [sem] },
        ],
      },
    });
    assert.equal(g.status, 201, JSON.stringify(g.corpo));
    assert.deepEqual(g.corpo.envio.recusados.map((x) => x.codigo), ['ESCOLHA_OBRIGATORIA']);
    const itens = (await api('GET', `/garcom/comandas/${aberta.id}`)).corpo.comanda.itens;
    assert.deepEqual(itens.map((i) => [i.nome, i.escolhas.map((e) => e.nome)]), [['Suco de Abacaxi (Jarra, Sem açúcar)', ['Sem açúcar']]]);
  });

  test('bebida alcoólica: categoria marcada; app e site exigem a declaração (gravada); PDV não pergunta; aviso no pedido e na impressão', async () => {
    const cat = await api('POST', '/retaguarda/categorias', { corpo: { nome: 'Cervejas', alcoolica: true } });
    assert.equal(cat.status, 201, JSON.stringify(cat.corpo));
    assert.equal(cat.corpo.categoria.alcoolica, true);
    const criado = await api('POST', '/retaguarda/produtos', { corpo: produtoNovo('Skol lata', { categoriaId: cat.corpo.categoria.id, precoCentavos: 600 }) });
    assert.equal(criado.status, 201, JSON.stringify(criado.corpo));
    const skol = criado.corpo.produto;

    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo.categorias.flatMap((c) => c.produtos);
    assert.equal(pub.find((p) => p.id === skol.id).alcoolico, true);
    assert.ok(pub.filter((p) => p.id !== skol.id).every((p) => p.alcoolico === false));
    // Campo de observação: a categoria decide (padrão: aparece).
    assert.ok(pub.every((p) => p.aceitaObservacao === true));
    const semObs = await api('PATCH', `/retaguarda/categorias/${cat.corpo.categoria.id}`, { corpo: { aceitaObservacao: false } });
    assert.equal(semObs.corpo.categoria.aceitaObservacao, false);
    const pub2 = (await api('GET', '/publico/cardapio', { token: null })).corpo.categorias.flatMap((c) => c.produtos);
    assert.equal(pub2.find((p) => p.id === skol.id).aceitaObservacao, false);
    await api('PATCH', `/retaguarda/categorias/${cat.corpo.categoria.id}`, { corpo: { aceitaObservacao: true } });
    const eq = (await api('GET', '/equipe/cardapio')).corpo.categorias.flatMap((c) => c.produtos);
    assert.equal(eq.find((p) => p.id === skol.id).alcoolico, true);

    // 2 × 6,00 + taxa 5,00 = 17,00.
    const itens = [{ produtoId: skol.id, quantidade: 2 }];
    const semDeclarar = await pedirApp(itens, 1700);
    assert.equal(semDeclarar.status, 422);
    assert.equal(semDeclarar.corpo.erro.codigo, 'MAIORIDADE_NAO_CONFIRMADA');
    assert.equal((await pedirApp(itens, 1700, { origem: undefined, maioridadeConfirmada: false })).corpo.erro.codigo, 'MAIORIDADE_NAO_CONFIRMADA', 'site também');
    assert.equal(await prisma.produto.findUnique({ where: { id: skol.id } }).then((p) => p.estoque), null, 'nada baixado');

    const ok = await pedirApp(itens, 1700, { maioridadeConfirmada: true });
    assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
    assert.equal(ok.corpo.pedido.temBebidaAlcoolica, true);
    const gravado = await prisma.pedido.findUnique({ where: { id: ok.corpo.pedido.id } });
    assert.equal(gravado.maioridadeDeclaradaEm.getTime(), SABADO_20H.getTime());

    // PDV (WhatsApp): não pergunta, mas marca o aviso; sem a declaração do cliente.
    const pdv = await api('POST', '/equipe/pedidos', {
      corpo: { clienteId: cliente.id, enderecoId: endereco.id, itens, formaPagamento: 'DINHEIRO' },
    });
    assert.equal(pdv.status, 201, JSON.stringify(pdv.corpo));
    assert.equal(pdv.corpo.pedido.temBebidaAlcoolica, true);
    assert.equal((await prisma.pedido.findUnique({ where: { id: pdv.corpo.pedido.id } })).maioridadeDeclaradaEm, null);

    // A fila de impressão leva o aviso (o ticket imprime "conferir documento na entrega").
    const fila = (await api('POST', '/equipe/impressoes/reservar', { corpo: { agente: 'pdv-teste', ilhas: true, documentos: 5 } })).corpo;
    const doPedido = fila.trabalhos.find((t) => t.tipo === 'PEDIDO' && t.pedido?.id === ok.corpo.pedido.id && !t.ilha);
    assert.equal(doPedido.pedido.temBebidaAlcoolica, true);
  });
});
