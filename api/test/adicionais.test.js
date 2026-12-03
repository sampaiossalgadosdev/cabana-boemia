import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

const local = (iso) => new Date(`${iso}-03:00`);
const SABADO_20H = local('2026-11-14T20:00'); // turno Lanches aberto

/**
 * Adicionais: cadastro na retaguarda, vínculo com o produto, cardápios e o
 * preço do item em todos os canais. O preço sai SEMPRE do banco, por unidade
 * do item: (preço + Σ adicional × qtd) × quantidade.
 */
describe('adicionais: cadastro, vínculo, cardápio e preço no servidor', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tokenDono;
  let cliente;
  let tokenCliente;
  let endereco;
  const p = {};
  const ad = {};

  async function api(metodo, rota, { corpo, token = tokenDono } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  /** Corpo do formulário do produto (PUT) a partir do GET, com mudanças. */
  async function formulario(produtoId, mudancas = {}) {
    const { produto } = (await api('GET', `/retaguarda/produtos/${produtoId}`)).corpo;
    return {
      nome: produto.nome,
      descricao: produto.descricao,
      categoriaId: produto.categoria.id,
      tipoPreco: produto.tipoPreco,
      precoCentavos: produto.precoCentavos,
      ativo: produto.ativo,
      vendidoNoSite: produto.vendidoNoSite,
      sugerirNaSacola: produto.sugerirNaSacola,
      controlaEstoque: produto.controlaEstoque,
      estoqueMinimo: produto.estoqueMinimo,
      ordem: produto.ordem,
      turnoIds: produto.turnos.map((t) => t.id),
      insumos: produto.insumos.map((i) => ({ insumoId: i.insumoId, quantidade: i.quantidade })),
      ...mudancas,
    };
  }

  const pedirApp = (itens, totalEsperadoCentavos, extra = {}) =>
    api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: { itens, enderecoId: endereco.id, formaPagamento: 'PIX', totalEsperadoCentavos, origem: 'APP', ...extra },
    });

  const estoqueInsumo = async (nome) => (await prisma.insumo.findUnique({ where: { lojaId_nome: { lojaId: 1, nome } } })).estoque;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');

    for (const prod of await prisma.produto.findMany()) p[prod.nome] = prod;
    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    cliente = await prisma.cliente.create({ data: { googleId: 'ad-1', nome: 'Ana', email: 'ana@ex.com', telefone: '43999990001' } });
    endereco = await prisma.endereco.create({ data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua A', numero: '1', bairroId: centro.id, principal: true } });
    tokenCliente = gerarTokenCliente(cliente);
    await criarDono({ nome: 'Dono', email: 'dono-ad@teste.com', senha: 'senha-do-dono' });

    servidor = http.createServer(criarApp({ log: false, relogio: () => SABADO_20H }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tokenDono = (await api('POST', '/auth/login', { corpo: { email: 'dono-ad@teste.com', senha: 'senha-do-dono' }, token: null })).corpo.accessToken;
  });

  beforeEach(async () => {
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.produto.updateMany({ where: { controlaEstoque: true }, data: { estoque: 50 } });
    await prisma.insumo.updateMany({ data: { estoque: 50 } });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('retaguarda: cria, recusa nome repetido e preço negativo, aceita preço zero, edita e desativa', async () => {
    const criar = (corpo) => api('POST', '/retaguarda/adicionais', { corpo });
    const bacon = await criar({ nome: 'Bacon extra', precoCentavos: 300 });
    assert.equal(bacon.status, 201, JSON.stringify(bacon.corpo));
    assert.deepEqual(
      { ...bacon.corpo.adicional, id: undefined },
      { id: undefined, nome: 'Bacon extra', precoCentavos: 300, ativo: true, ordem: 0 },
    );
    ad.bacon = bacon.corpo.adicional;
    ad.ovo = (await criar({ nome: 'Ovo', precoCentavos: 200, ordem: 1 })).corpo.adicional;
    ad.molho = (await criar({ nome: 'Molho da casa', precoCentavos: 0, ordem: 2 })).corpo.adicional;
    ad.cheddar = (await criar({ nome: 'Cheddar', precoCentavos: 250, ordem: 3 })).corpo.adicional;
    assert.equal(ad.molho.precoCentavos, 0, 'grátis é aceito');

    assert.equal((await criar({ nome: 'Bacon extra', precoCentavos: 100 })).corpo.erro.codigo, 'NOME_EM_USO');
    assert.equal((await criar({ nome: 'Negativo', precoCentavos: -1 })).status, 400);
    assert.equal((await criar({ nome: '  ', precoCentavos: 100 })).status, 400);

    const editado = await api('PATCH', `/retaguarda/adicionais/${ad.cheddar.id}`, { corpo: { precoCentavos: 280 } });
    assert.equal(editado.corpo.adicional.precoCentavos, 280);
    assert.equal((await api('PATCH', '/retaguarda/adicionais/999999', { corpo: { ativo: false } })).status, 404);

    const lista = (await api('GET', '/retaguarda/adicionais')).corpo.adicionais;
    assert.deepEqual(lista.map((a) => [a.nome, a.quantidadeProdutos]), [['Bacon extra', 0], ['Ovo', 0], ['Molho da casa', 0], ['Cheddar', 0]]);
  });

  test('retaguarda: liga adicionais ao produto, ausente não mexe, outra loja e prato por kg recusados', async () => {
    const idsXBacon = [ad.bacon.id, ad.ovo.id, ad.molho.id, ad.cheddar.id];
    const put = await api('PUT', `/retaguarda/produtos/${p['X-Bacon'].id}`, { corpo: await formulario(p['X-Bacon'].id, { adicionalIds: idsXBacon }) });
    assert.equal(put.status, 200, JSON.stringify(put.corpo));
    assert.deepEqual(put.corpo.produto.adicionais.map((a) => a.nome), ['Bacon extra', 'Ovo', 'Molho da casa', 'Cheddar']);

    // Sem `adicionalIds` no PUT (cliente antigo): mantém os vínculos.
    const semCampo = await api('PUT', `/retaguarda/produtos/${p['X-Bacon'].id}`, { corpo: await formulario(p['X-Bacon'].id, { descricao: 'Nova' }) });
    assert.equal(semCampo.corpo.produto.adicionais.length, 4);
    // X-Burguer só com bacon (para testar adicional de outro produto).
    await api('PUT', `/retaguarda/produtos/${p['X-Burguer'].id}`, { corpo: await formulario(p['X-Burguer'].id, { adicionalIds: [ad.bacon.id] }) });

    const outraLoja = await prisma.loja.create({ data: { slug: 'outra-ad', nome: 'Outra' } });
    const deFora = await prisma.adicional.create({ data: { lojaId: outraLoja.id, nome: 'Bacon de fora', precoCentavos: 1 } });
    ad.deFora = deFora;
    const r = await api('PUT', `/retaguarda/produtos/${p['X-Bacon'].id}`, { corpo: await formulario(p['X-Bacon'].id, { adicionalIds: [deFora.id] }) });
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'ADICIONAL_INVALIDO');
    assert.equal((await api('PATCH', `/retaguarda/adicionais/${deFora.id}`, { corpo: { ativo: false } })).status, 404, 'de outra loja = inexistente');

    const kg = p['Prato por kg'];
    await prisma.produto.update({ where: { id: kg.id }, data: { precoCentavos: 5990 } });
    const kgR = await api('PUT', `/retaguarda/produtos/${kg.id}`, { corpo: await formulario(kg.id, { ativo: true, adicionalIds: [ad.bacon.id] }) });
    assert.equal(kgR.corpo.erro.codigo, 'POR_KG_SEM_ADICIONAIS');

    const lista = (await api('GET', '/retaguarda/adicionais')).corpo.adicionais;
    assert.equal(lista.find((a) => a.id === ad.bacon.id).quantidadeProdutos, 2);
  });

  test('cardápios (público e do PDV) trazem só os adicionais ativos do produto, na ordem do dono', async () => {
    await api('PATCH', `/retaguarda/adicionais/${ad.cheddar.id}`, { corpo: { ativo: false } });
    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo;
    const xb = pub.categorias.flatMap((c) => c.produtos).find((x) => x.id === p['X-Bacon'].id);
    assert.deepEqual(xb.adicionais, [
      { id: ad.bacon.id, nome: 'Bacon extra', precoCentavos: 300 },
      { id: ad.ovo.id, nome: 'Ovo', precoCentavos: 200 },
      { id: ad.molho.id, nome: 'Molho da casa', precoCentavos: 0 },
    ]);
    const salada = pub.categorias.flatMap((c) => c.produtos).find((x) => x.nome === 'X-Salada');
    assert.deepEqual(salada.adicionais, [], 'produto sem adicionais = lista vazia');

    const equipe = (await api('GET', '/equipe/cardapio')).corpo;
    const xbEq = equipe.categorias.flatMap((c) => c.produtos).find((x) => x.id === p['X-Bacon'].id);
    assert.deepEqual(xbEq.adicionais.map((a) => a.nome), ['Bacon extra', 'Ovo', 'Molho da casa']);
  });

  test('pedido do app: (preço + adicionais por unidade) × quantidade, snapshot gravado, adicionais não baixam estoque', async () => {
    const paes = await estoqueInsumo('Pão de lanche');
    // 3 X-Bacon (1600) com 2x bacon (300) e 1x ovo (200) = (1600 + 800) × 3 = 7200; + taxa 500.
    const itens = [
      {
        produtoId: p['X-Bacon'].id,
        quantidade: 3,
        observacao: 'sem cebola',
        // Preço e nome vindos do cliente são descartados: valem os do banco.
        adicionais: [
          { adicionalId: ad.bacon.id, quantidade: 2, precoCentavos: 1, precoUnitarioCentavos: 1, nome: 'Grátis' },
          { adicionalId: ad.ovo.id, quantidade: 1 },
          { adicionalId: ad.molho.id, quantidade: 3 },
        ],
      },
      { produtoId: p['X-Salada'].id, quantidade: 1 },
    ];
    const salada = p['X-Salada'].precoCentavos;
    const r = await pedirApp(itens, 7200 + salada + 500);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const { pedido } = r.corpo;
    assert.equal(pedido.subtotalCentavos, 7200 + salada);
    assert.equal(pedido.totalCentavos, 7200 + salada + 500);
    const [xb, xs] = pedido.itens;
    assert.equal(xb.precoUnitarioCentavos, 1600, 'o preço da unidade continua o do produto');
    assert.equal(xb.totalCentavos, 7200);
    assert.deepEqual(xb.adicionais, [
      { adicionalId: ad.bacon.id, nome: 'Bacon extra', precoUnitarioCentavos: 300, quantidade: 2 },
      { adicionalId: ad.ovo.id, nome: 'Ovo', precoUnitarioCentavos: 200, quantidade: 1 },
      { adicionalId: ad.molho.id, nome: 'Molho da casa', precoUnitarioCentavos: 0, quantidade: 3 },
    ]);
    assert.deepEqual(xs.adicionais, []);
    assert.equal(await estoqueInsumo('Pão de lanche'), paes - 4, 'só os pães dos lanches; adicional não baixa');

    // Snapshot: mudar o nome e o preço depois não muda o pedido.
    await api('PATCH', `/retaguarda/adicionais/${ad.bacon.id}`, { corpo: { precoCentavos: 400 } });
    const hist = (await api('GET', '/cliente/pedidos', { token: tokenCliente })).corpo.pedidos.find((x) => x.id === pedido.id);
    assert.equal(hist.itens[0].adicionais[0].precoUnitarioCentavos, 300);
    assert.equal(hist.itens[0].totalCentavos, 7200);
    await api('PATCH', `/retaguarda/adicionais/${ad.bacon.id}`, { corpo: { precoCentavos: 300 } });
  });

  test('total esperado com o preço antigo do adicional = 409 PRECO_ALTERADO com os preços novos, sem baixar estoque', async () => {
    await api('PATCH', `/retaguarda/adicionais/${ad.bacon.id}`, { corpo: { precoCentavos: 350 } });
    const paes = await estoqueInsumo('Pão de lanche');
    const itens = [{ produtoId: p['X-Bacon'].id, quantidade: 2, adicionais: [{ adicionalId: ad.bacon.id, quantidade: 1 }] }];
    const r = await pedirApp(itens, (1600 + 300) * 2 + 500);
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.equal(r.corpo.erro.detalhes.totalCentavos, (1600 + 350) * 2 + 500);
    const det = r.corpo.erro.detalhes.itens.find((i) => i.produtoId === p['X-Bacon'].id);
    assert.deepEqual(det.adicionais.find((a) => a.id === ad.bacon.id), { id: ad.bacon.id, nome: 'Bacon extra', precoCentavos: 350 });
    assert.equal(await estoqueInsumo('Pão de lanche'), paes);
    await api('PATCH', `/retaguarda/adicionais/${ad.bacon.id}`, { corpo: { precoCentavos: 300 } });
  });

  test('adicional inativo, de outro produto ou de outra loja = 409 ADICIONAL_INDISPONIVEL; limites e repetidos = 400', async () => {
    const paes = await estoqueInsumo('Pão de lanche');
    const tentar = (adicionalId, produto = 'X-Bacon') =>
      pedirApp([{ produtoId: p[produto].id, quantidade: 1, adicionais: [{ adicionalId, quantidade: 1 }] }], 99999);

    const inativo = await tentar(ad.cheddar.id); // desativado no teste do cardápio
    assert.equal(inativo.status, 409);
    assert.equal(inativo.corpo.erro.codigo, 'ADICIONAL_INDISPONIVEL');
    assert.match(inativo.corpo.erro.mensagem, /X-Bacon/);
    assert.equal((await tentar(ad.ovo.id, 'X-Burguer')).corpo.erro.codigo, 'ADICIONAL_INDISPONIVEL', 'ovo não está no X-Burguer');
    assert.equal((await tentar(ad.deFora.id)).corpo.erro.codigo, 'ADICIONAL_INDISPONIVEL');
    assert.equal((await tentar(987654)).corpo.erro.codigo, 'ADICIONAL_INDISPONIVEL');
    assert.equal(await estoqueInsumo('Pão de lanche'), paes, 'recusado antes de baixar estoque');

    const corpo = (adicionais) => [{ produtoId: p['X-Bacon'].id, quantidade: 1, adicionais }];
    assert.equal((await pedirApp(corpo([{ adicionalId: ad.bacon.id, quantidade: 11 }]), 1)).status, 400, 'máximo 10');
    assert.equal((await pedirApp(corpo([{ adicionalId: ad.bacon.id, quantidade: 0 }]), 1)).status, 400);
    const rep = await pedirApp(corpo([{ adicionalId: ad.bacon.id, quantidade: 1 }, { adicionalId: ad.bacon.id, quantidade: 1 }]), 1);
    assert.equal(rep.status, 400);
    const muitos = Array.from({ length: 21 }, (_, i) => ({ adicionalId: i + 1, quantidade: 1 }));
    assert.equal((await pedirApp(corpo(muitos), 1)).status, 400, 'até 20 diferentes');
  });

  test('prévia do app soma os adicionais; pedido sem adicionais continua igual (site sem origem)', async () => {
    const itens = [{ produtoId: p['X-Bacon'].id, quantidade: 2, adicionais: [{ adicionalId: ad.ovo.id, quantidade: 2 }] }];
    const previa = await api('POST', '/cliente/pedidos/previa', { token: tokenCliente, corpo: { itens, enderecoId: endereco.id, origem: 'APP' } });
    assert.equal(previa.status, 200, JSON.stringify(previa.corpo));
    assert.equal(previa.corpo.previa.subtotalCentavos, (1600 + 400) * 2);

    const site = await api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: { itens: [{ produtoId: p['X-Bacon'].id, quantidade: 2 }], enderecoId: endereco.id, formaPagamento: 'PIX', totalEsperadoCentavos: 3200 + 500 },
    });
    assert.equal(site.status, 201, JSON.stringify(site.corpo));
    assert.equal(site.corpo.pedido.canal, 'SITE');
    assert.equal(site.corpo.pedido.itens[0].totalCentavos, 3200);
    assert.deepEqual(site.corpo.pedido.itens[0].adicionais, []);
  });

  test('delivery do PDV (WhatsApp) aceita adicionais pelo mesmo cálculo', async () => {
    const r = await api('POST', '/equipe/pedidos', {
      corpo: {
        clienteId: cliente.id,
        enderecoId: endereco.id,
        formaPagamento: 'DINHEIRO',
        itens: [{ produtoId: p['X-Burguer'].id, quantidade: 2, adicionais: [{ adicionalId: ad.bacon.id, quantidade: 1 }] }],
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pedido.itens[0].totalCentavos, (1200 + 300) * 2);
    assert.equal(r.corpo.pedido.subtotalCentavos, 3000);
  });

  describe('comanda do salão', () => {
    let comanda;
    const linhaDe = (c, produtoId) => c.itens.filter((i) => i.produtoId === produtoId);

    before(async () => {
      comanda = (await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'Mesa ad' } })).corpo.comanda;
    });

    test('lançar com adicionais; trocar os adicionais de algumas unidades; quantidade copia os da linha', async () => {
      const xb = p['X-Bacon'].id;
      let r = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: xb, adicionais: [{ adicionalId: ad.bacon.id, quantidade: 2 }] } });
      assert.equal(r.status, 201, JSON.stringify(r.corpo));
      assert.equal(r.corpo.comanda.totalCentavos, 1600 + 600);
      for (let i = 0; i < 2; i += 1) r = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: xb } });
      const ids = linhaDe(r.corpo.comanda, xb).map((i) => i.id);
      assert.equal(r.corpo.comanda.totalCentavos, 2200 + 3200);

      // As duas sem adicional ganham 1 ovo cada.
      r = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/adicionais`, {
        corpo: { itemIds: ids.slice(1), adicionais: [{ adicionalId: ad.ovo.id, quantidade: 1 }] },
      });
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      assert.equal(r.corpo.comanda.totalCentavos, 2200 + 1800 * 2);
      assert.deepEqual(linhaDe(r.corpo.comanda, xb).map((i) => i.adicionais.map((a) => a.nome)), [['Bacon extra'], ['Ovo'], ['Ovo']]);

      // Subir a linha "com ovo" para 3: a unidade nova vem com o ovo.
      r = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/quantidade`, { corpo: { itemIds: ids.slice(1), quantidade: 3 } });
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      const linha = linhaDe(r.corpo.comanda, xb);
      assert.equal(linha.length, 4);
      assert.deepEqual(linha[3].adicionais.map((a) => [a.nome, a.quantidade]), [['Ovo', 1]]);
      assert.equal(r.corpo.comanda.totalCentavos, 2200 + 1800 * 3);

      // Lista vazia tira os adicionais.
      r = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/adicionais`, { corpo: { itemIds: [ids[0]], adicionais: [] } });
      assert.equal(r.corpo.comanda.totalCentavos, 1600 + 1800 * 3);
    });

    test('adicional inativo, prato por kg e linha de produtos diferentes são recusados sem mudar nada', async () => {
      const antes = (await api('GET', `/equipe/comandas/${comanda.id}`)).corpo.comanda;
      const xbIds = linhaDe(antes, p['X-Bacon'].id).map((i) => i.id);
      const inativo = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/adicionais`, {
        corpo: { itemIds: xbIds, adicionais: [{ adicionalId: ad.cheddar.id, quantidade: 1 }] },
      });
      assert.equal(inativo.status, 409);
      assert.equal(inativo.corpo.erro.codigo, 'ADICIONAL_INDISPONIVEL');

      const kg = await api('POST', `/equipe/comandas/${comanda.id}/itens`, {
        corpo: { produtoId: p['Prato por kg'].id, pesoGramas: 400, adicionais: [{ adicionalId: ad.bacon.id, quantidade: 1 }] },
      });
      assert.equal(kg.status, 422);
      assert.equal(kg.corpo.erro.codigo, 'ADICIONAL_INVALIDO');

      const salada = (await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: p['X-Salada'].id } })).corpo.comanda;
      const misturada = [xbIds[0], linhaDe(salada, p['X-Salada'].id)[0].id];
      const mist = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/adicionais`, { corpo: { itemIds: misturada, adicionais: [] } });
      assert.equal(mist.corpo.erro.codigo, 'LINHA_INVALIDA');

      const depois = (await api('GET', `/equipe/comandas/${comanda.id}`)).corpo.comanda;
      assert.equal(depois.totalCentavos, antes.totalCentavos + p['X-Salada'].precoCentavos);
    });
  });
});
