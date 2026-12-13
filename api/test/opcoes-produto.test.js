import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

const local = (iso) => new Date(`${iso}-03:00`);
const SABADO_20H = local('2026-11-14T20:00'); // turno Lanches aberto

/**
 * Opções do produto (escolha obrigatória com preço por opção, ex.: suco Copo R$ 10 / Jarra R$ 20):
 * cadastro na retaguarda, cardápios, preço do item SEMPRE o da opção no banco, nome do item com a
 * opção, comanda (as unidades novas copiam a opção), garçom e o reajuste em lote.
 */
describe('opções do produto: cadastro, cardápio e preço no servidor', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tokenDono;
  let tokenCliente;
  let endereco;
  let suco; // produto com Copo/Jarra
  let fanta; // Laranja/Uva, mesmo preço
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

  const pedirApp = (itens, totalEsperadoCentavos) =>
    api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: { itens, enderecoId: endereco.id, formaPagamento: 'PIX', totalEsperadoCentavos, origem: 'APP' },
    });

  const opcao = (produto, nome) => produto.opcoes.itens.find((o) => o.nome === nome);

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
    const cliente = await prisma.cliente.create({ data: { googleId: 'op-1', nome: 'Ana', email: 'ana@ex.com', telefone: '43999990001' } });
    endereco = await prisma.endereco.create({
      data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua A', numero: '1', bairroId: centro.id, principal: true },
    });
    tokenCliente = gerarTokenCliente(cliente);
    await criarDono({ nome: 'Dono', email: 'dono-op@teste.com', senha: 'senha-do-dono' });
    await prisma.loja.update({ where: { id: 1 }, data: { salaoCelularAtivo: true } });

    servidor = http.createServer(criarApp({ log: false, relogio: () => SABADO_20H }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tokenDono = (await api('POST', '/auth/login', { corpo: { email: 'dono-op@teste.com', senha: 'senha-do-dono' }, token: null })).corpo.accessToken;
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('retaguarda: cria com opções (o preço do produto é o menor), recusa pizza, quilo e cadastro inválido', async () => {
    const r = await api('POST', '/retaguarda/produtos', {
      corpo: produtoNovo('Suco de Abacaxi', { opcoes: { titulo: 'Tamanho', itens: [{ nome: 'Copo', precoCentavos: 1000 }, { nome: 'Jarra', precoCentavos: 2000 }] } }),
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    suco = r.corpo.produto;
    assert.equal(suco.precoCentavos, 1000, 'o menor das opções');
    assert.deepEqual(suco.opcoes.titulo, 'Tamanho');
    assert.deepEqual(suco.opcoes.itens.map((o) => [o.nome, o.precoCentavos, o.ativo]), [['Copo', 1000, true], ['Jarra', 2000, true]]);

    fanta = (
      await api('POST', '/retaguarda/produtos', {
        corpo: produtoNovo('Fanta 2L', { opcoes: { titulo: 'Sabor', itens: [{ nome: 'Laranja', precoCentavos: 1200 }, { nome: 'Uva', precoCentavos: 1200 }] } }),
      })
    ).corpo.produto;

    const recusa = async (corpo) => (await api('POST', '/retaguarda/produtos', { corpo })).corpo.erro.codigo;
    const doisItens = { titulo: 'Tamanho', itens: [{ nome: 'P', precoCentavos: 100 }] };
    assert.equal(await recusa(produtoNovo('Pizza X', { pizza: 'SALGADA', opcoes: doisItens })), 'OPCOES_INVALIDAS');
    assert.equal(await recusa(produtoNovo('Quilo X', { tipoPreco: 'POR_KG', precoCentavos: 5000, opcoes: doisItens })), 'OPCOES_INVALIDAS');
    assert.equal(await recusa(produtoNovo('Sem título', { opcoes: { titulo: ' ', itens: [{ nome: 'P', precoCentavos: 100 }] } })), 'VALIDACAO');
    assert.equal(await recusa(produtoNovo('Repetida', { opcoes: { titulo: 'T', itens: [{ nome: 'P', precoCentavos: 100 }, { nome: 'p', precoCentavos: 200 }] } })), 'VALIDACAO');
    assert.equal(await recusa(produtoNovo('Preço zero', { opcoes: { titulo: 'T', itens: [{ nome: 'P', precoCentavos: 0 }] } })), 'VALIDACAO');
  });

  test('cardápios: o público e o do PDV trazem as opções ativas; o garçom também', async () => {
    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo;
    const doPublico = pub.categorias.flatMap((c) => c.produtos).find((p) => p.id === suco.id);
    assert.deepEqual(doPublico.opcoes, { titulo: 'Tamanho', itens: [{ id: opcao(suco, 'Copo').id, nome: 'Copo', precoCentavos: 1000 }, { id: opcao(suco, 'Jarra').id, nome: 'Jarra', precoCentavos: 2000 }] });
    assert.equal(doPublico.precoCentavos, 1000);
    const semOpcoes = pub.categorias.flatMap((c) => c.produtos).filter((p) => p.id !== suco.id && p.id !== fanta.id);
    assert.ok(semOpcoes.length && semOpcoes.every((p) => p.opcoes === null), 'produto sem opções = null');

    const eq = (await api('GET', '/equipe/cardapio')).corpo;
    assert.equal(eq.categorias.flatMap((c) => c.produtos).find((p) => p.id === fanta.id).opcoes.titulo, 'Sabor');
    const gar = (await api('GET', '/garcom/cardapio')).corpo;
    assert.equal(gar.categorias.flatMap((c) => c.produtos).find((p) => p.id === suco.id).opcoes.itens.length, 2);
  });

  test('pedido do app: a escolha é obrigatória, o preço é o da opção e o nome do item leva a opção', async () => {
    const semEscolha = await pedirApp([{ produtoId: suco.id, quantidade: 1 }], 1500);
    assert.equal(semEscolha.status, 422);
    assert.equal(semEscolha.corpo.erro.codigo, 'OPCAO_OBRIGATORIA');
    assert.equal(semEscolha.corpo.erro.mensagem, 'Escolha tamanho de "Suco de Abacaxi".');

    const deOutro = await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: opcao(fanta, 'Uva').id }], 1700);
    assert.equal(deOutro.corpo.erro.codigo, 'OPCAO_INDISPONIVEL');
    const semOpcoes = await pedirApp([{ produtoId: xBacon.id, quantidade: 1, opcaoId: opcao(suco, 'Copo').id }], 1);
    assert.equal(semOpcoes.corpo.erro.codigo, 'OPCAO_INVALIDA');

    // 2 jarras + 1 copo + taxa 5 = 55,00. O preço do corpo nunca é lido.
    const itens = [
      { produtoId: suco.id, quantidade: 2, opcaoId: opcao(suco, 'Jarra').id, precoCentavos: 1 },
      { produtoId: suco.id, quantidade: 1, opcaoId: opcao(suco, 'Copo').id },
    ];
    const ok = await pedirApp(itens, 5500);
    assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
    assert.deepEqual(
      ok.corpo.pedido.itens.map((i) => [i.nome, i.quantidade, i.precoUnitarioCentavos, i.totalCentavos, i.opcao?.nome]),
      [
        ['Suco de Abacaxi (Jarra)', 2, 2000, 4000, 'Jarra'],
        ['Suco de Abacaxi (Copo)', 1, 1000, 1000, 'Copo'],
      ],
    );

    // Total que o app viu com o preço velho: 409 com o preço de agora de cada opção.
    const velho = await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: opcao(suco, 'Jarra').id }], 2400);
    assert.equal(velho.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.deepEqual(velho.corpo.erro.detalhes.itens[0].opcoes.map((o) => [o.nome, o.precoCentavos]), [['Copo', 1000], ['Jarra', 2000]]);
  });

  test('retaguarda: editar troca nomes e preços; opção já vendida que sai da lista fica desativada', async () => {
    const form = (nome, opcoes) => ({ ...produtoNovo(nome), opcoes });
    // Trocar os nomes de lugar (opções nunca vendidas): os ids ficam, sem esbarrar no nome único.
    const teste = (await api('POST', '/retaguarda/produtos', { corpo: form('Suco de Teste', { titulo: 'Tamanho', itens: [{ nome: 'Copo', precoCentavos: 1000 }, { nome: 'Jarra', precoCentavos: 2000 }] }) })).corpo.produto;
    const [c, j] = teste.opcoes.itens;
    const trocado = await api('PUT', `/retaguarda/produtos/${teste.id}`, {
      corpo: form('Suco de Teste', { titulo: 'Tamanho', itens: [{ id: j.id, nome: 'Copo', precoCentavos: 900 }, { id: c.id, nome: 'Jarra', precoCentavos: 1900 }] }),
    });
    assert.equal(trocado.status, 200, JSON.stringify(trocado.corpo));
    assert.deepEqual(trocado.corpo.produto.opcoes.itens.map((o) => [o.id, o.nome, o.precoCentavos]), [[j.id, 'Copo', 900], [c.id, 'Jarra', 1900]]);
    assert.equal(trocado.corpo.produto.precoCentavos, 900);
    // Nunca vendida que sai da lista: apagada.
    await api('PUT', `/retaguarda/produtos/${teste.id}`, { corpo: form('Suco de Teste', { titulo: 'Tamanho', itens: [{ id: j.id, nome: 'Copo', precoCentavos: 900 }] }) });
    assert.equal(await prisma.opcaoProduto.count({ where: { id: c.id } }), 0);

    // A Jarra do suco já foi vendida: tirada da lista, fica desativada (o pedido aponta para ela).
    const copo = opcao(suco, 'Copo');
    const jarra = opcao(suco, 'Jarra');
    const semJarra = await api('PUT', `/retaguarda/produtos/${suco.id}`, { corpo: form(suco.nome, { titulo: 'Tamanho', itens: [{ id: copo.id, nome: 'Copo', precoCentavos: 1000 }] }) });
    assert.deepEqual(semJarra.corpo.produto.opcoes.itens.map((o) => [o.id, o.nome, o.ativo]), [[copo.id, 'Copo', true], [jarra.id, 'Jarra', false]]);
    assert.equal((await pedirApp([{ produtoId: suco.id, quantidade: 1, opcaoId: jarra.id }], 2500)).corpo.erro.codigo, 'OPCAO_INDISPONIVEL');
    // Volta pelo nome (sem id): a mesma opção, reativada.
    const volta = await api('PUT', `/retaguarda/produtos/${suco.id}`, {
      corpo: form(suco.nome, { titulo: 'Tamanho', itens: [{ id: copo.id, nome: 'Copo', precoCentavos: 1000 }, { nome: 'Jarra', precoCentavos: 2000 }] }),
    });
    assert.deepEqual(volta.corpo.produto.opcoes.itens.map((o) => [o.id, o.nome, o.ativo]), [[copo.id, 'Copo', true], [jarra.id, 'Jarra', true]]);
    // Outra opção fica com o nome da vendida que saiu: a vendida vira "Jarra (antiga N)".
    const tomou = await api('PUT', `/retaguarda/produtos/${suco.id}`, { corpo: form(suco.nome, { titulo: 'Tamanho', itens: [{ id: copo.id, nome: 'Jarra', precoCentavos: 1000 }] }) });
    assert.equal(tomou.status, 200, JSON.stringify(tomou.corpo));
    assert.deepEqual(tomou.corpo.produto.opcoes.itens.map((o) => [o.id, o.nome, o.ativo]), [[copo.id, 'Jarra', true], [jarra.id, `Jarra (antiga ${jarra.id})`, false]]);
    const normal = await api('PUT', `/retaguarda/produtos/${suco.id}`, {
      corpo: form(suco.nome, { titulo: 'Tamanho', itens: [{ id: copo.id, nome: 'Copo', precoCentavos: 1000 }, { id: jarra.id, nome: 'Jarra', precoCentavos: 2000 }] }),
    });
    assert.deepEqual(normal.corpo.produto.opcoes.itens.map((o) => [o.id, o.nome, o.ativo]), [[copo.id, 'Copo', true], [jarra.id, 'Jarra', true]]);
    // Sem `opcoes` no PUT (cliente antigo): não mexe, e o preço continua o menor.
    const semCampo = await api('PUT', `/retaguarda/produtos/${suco.id}`, { corpo: { ...produtoNovo(suco.nome), precoCentavos: 999 } });
    assert.equal(semCampo.corpo.produto.precoCentavos, 1000);
    assert.equal(semCampo.corpo.produto.opcoes.itens.length, 2);
    suco = normal.corpo.produto;
  });

  test('todas as opções desativadas: o produto sai dos cardápios', async () => {
    const outro = (
      await api('POST', '/retaguarda/produtos', {
        corpo: produtoNovo('Suco de Uva', { opcoes: { titulo: 'Tamanho', itens: [{ nome: 'Copo', precoCentavos: 1000 }] } }),
      })
    ).corpo.produto;
    await prisma.opcaoProduto.updateMany({ where: { produtoId: outro.id }, data: { ativo: false } });
    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo;
    assert.equal(pub.categorias.flatMap((c) => c.produtos).some((p) => p.id === outro.id), false);
    const eq = (await api('GET', '/equipe/cardapio')).corpo;
    assert.equal(eq.categorias.flatMap((c) => c.produtos).some((p) => p.id === outro.id), false);
  });

  test('comanda: lança com a opção; as unidades novas copiam a opção; linha com opções diferentes = 422', async () => {
    const comanda = (await api('POST', '/equipe/comandas', { corpo: { nomeCliente: 'Mesa 2' } })).corpo.comanda;
    const semEscolha = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: fanta.id } });
    assert.equal(semEscolha.corpo.erro.codigo, 'OPCAO_OBRIGATORIA');
    await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: fanta.id, opcaoId: opcao(fanta, 'Uva').id } });
    const r = await api('POST', `/equipe/comandas/${comanda.id}/itens`, { corpo: { produtoId: fanta.id, opcaoId: opcao(fanta, 'Laranja').id } });
    const [uva, laranja] = r.corpo.comanda.itens;
    assert.deepEqual([uva.nome, laranja.nome], ['Fanta 2L (Uva)', 'Fanta 2L (Laranja)']);

    const mista = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/quantidade`, { corpo: { itemIds: [uva.id, laranja.id], quantidade: 3 } });
    assert.equal(mista.corpo.erro.codigo, 'LINHA_INVALIDA');
    const mais = await api('PATCH', `/equipe/comandas/${comanda.id}/itens/quantidade`, { corpo: { itemIds: [uva.id], quantidade: 3 } });
    assert.equal(mais.status, 200, JSON.stringify(mais.corpo));
    const uvas = mais.corpo.comanda.itens.filter((i) => i.opcao?.nome === 'Uva');
    assert.equal(uvas.length, 3, 'as novas unidades copiaram a Uva');
    assert.ok(uvas.every((i) => i.nome === 'Fanta 2L (Uva)' && i.precoUnitarioCentavos === 1200));
    assert.equal(mais.corpo.comanda.totalCentavos, 4 * 1200);
  });

  test('garçom: linha sem a escolha volta recusada e a outra entra', async () => {
    const idAbrir = randomUUID();
    const comanda = (await api('POST', '/garcom/comandas', { corpo: { idEnvio: idAbrir, nomeCliente: 'Mesa 9' } })).corpo.comanda;
    const r = await api('POST', '/garcom/lancamentos', {
      corpo: {
        idEnvio: randomUUID(),
        comandaId: comanda.id,
        itens: [
          { produtoId: suco.id, quantidade: 1 },
          { produtoId: suco.id, quantidade: 1, opcaoId: opcao(suco, 'Jarra').id },
        ],
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo.envio.recusados.map((x) => x.codigo), ['OPCAO_OBRIGATORIA']);
    assert.equal(r.corpo.envio.aceitos.length, 1);
    const itens = (await api('GET', `/garcom/comandas/${comanda.id}`)).corpo.comanda.itens;
    assert.deepEqual(itens.map((i) => [i.nome, i.opcao?.nome]), [['Suco de Abacaxi (Jarra)', 'Jarra']]);
  });

  test('dica da observação: a categoria guarda (vazio = a padrão) e o cardápio público manda em cada produto', async () => {
    const r = await api('PATCH', `/retaguarda/categorias/${categoriaId}`, { corpo: { dicaObservacao: '  Ex.: sem açúcar, com gelo  ' } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.categoria.dicaObservacao, 'Ex.: sem açúcar, com gelo');
    const pub = (await api('GET', '/publico/cardapio', { token: null })).corpo;
    const daCategoria = pub.categorias.find((c) => c.id === categoriaId).produtos;
    assert.ok(daCategoria.length && daCategoria.every((p) => p.dicaObservacao === 'Ex.: sem açúcar, com gelo'));
    assert.equal((await api('PATCH', `/retaguarda/categorias/${categoriaId}`, { corpo: { dicaObservacao: 'x'.repeat(61) } })).status, 400);
    const limpa = await api('PATCH', `/retaguarda/categorias/${categoriaId}`, { corpo: { dicaObservacao: '' } });
    assert.equal(limpa.corpo.categoria.dicaObservacao, null, 'vazio = a padrão do app');
  });

  test('alterar em lote: +10% reajusta cada opção e o preço do produto', async () => {
    const precos = (await api('GET', `/retaguarda/produtos/${suco.id}`)).corpo.produto;
    const r = await api('POST', '/retaguarda/produtos/lote', {
      corpo: {
        produtoIds: [suco.id],
        alteracao: { campo: 'PRECO', modo: 'PERCENTUAL', direcao: 'AUMENTAR', valor: 1000, precosNovos: [{ produtoId: suco.id, precoCentavos: 1100 }] },
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const depois = (await api('GET', `/retaguarda/produtos/${suco.id}`)).corpo.produto;
    assert.equal(depois.precoCentavos, 1100);
    assert.deepEqual(depois.opcoes.itens.map((o) => [o.nome, o.precoCentavos]), [['Copo', 1100], ['Jarra', 2200]]);
    assert.equal(precos.opcoes.itens.length, 2);
  });
});
