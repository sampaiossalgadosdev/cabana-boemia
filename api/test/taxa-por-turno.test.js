import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

const local = (iso) => new Date(`${iso}-03:00`);
const SABADO_12H = local('2026-11-14T12:00'); // Almoço (11:00–14:00, criado no teste)
const SABADO_16H = local('2026-11-14T16:00'); // nenhum turno
const SABADO_20H = local('2026-11-14T20:00'); // Lanches

/**
 * Taxa de entrega por turno (ex.: grátis na cidade no almoço, a taxa normal na Vila Rural e no
 * lanche) e a exclusão de turno pela retaguarda.
 */
describe('taxa de entrega por turno e excluir turno', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = SABADO_12H;
  let tokenDono;
  let tokenAtendente;
  let tokenCliente;
  let cliente;
  let endereco;
  let enderecoVila;
  let centro;
  let vila;
  let fora;
  let almoco;
  let lanches;
  let lata;

  async function api(metodo, rota, { corpo, token = tokenDono } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers,
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const taxaDe = (lista, bairro) => lista.find((b) => b.id === bairro.id)?.taxaCentavos;
  const pedirApp = (end, totalEsperadoCentavos) =>
    api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: {
        itens: [{ produtoId: lata.id, quantidade: 1 }],
        enderecoId: end.id,
        formaPagamento: 'PIX',
        totalEsperadoCentavos,
        origem: 'APP',
      },
    });
  const pedirPdv = (extra = {}) =>
    api('POST', '/equipe/pedidos', {
      token: tokenAtendente,
      corpo: {
        clienteId: cliente.id,
        enderecoId: endereco.id,
        itens: [{ produtoId: lata.id, quantidade: 1 }],
        formaPagamento: 'DINHEIRO',
        ...extra,
      },
    });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const { criarApp } = await import('../src/app.js');
    const usuarios = await import('../src/services/usuario.service.js');

    almoco = await prisma.turno.findFirst({
      where: { lojaId: 1, nome: 'Almoço' },
    });
    lanches = await prisma.turno.findFirst({
      where: { lojaId: 1, nome: 'Lanches' },
    });
    await prisma.horarioTurno.create({
      data: {
        turnoId: almoco.id,
        diaSemana: 6,
        inicio: '11:00',
        fim: '14:00',
      },
    });
    lata = await prisma.produto.findFirst({
      where: { lojaId: 1, nome: 'Refrigerante Lata' },
    });

    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    vila = await criarBairro(prisma, {
      nome: 'Vila Rural',
      taxaCentavos: 800,
    });
    // Bairro de outra cidade que a loja não ligou: fora dos bairros da loja.
    const cidadeFora = await prisma.cidade.create({ data: { nome: 'Cidade Fora' } });
    fora = await prisma.bairro.create({
      data: { nome: 'Sítio Fora da Área', cidadeId: cidadeFora.id },
    });

    cliente = await prisma.cliente.create({
      data: {
        googleId: 'turno-1',
        nome: 'Ana',
        email: 'ana@ex.com',
        telefone: '43999990001',
      },
    });
    const comuns = {
      complemento: 'Casa verde',
      referencia: 'Perto da igreja',
      clienteId: cliente.id,
      rua: 'Rua A',
      numero: '1',
    };
    endereco = await prisma.endereco.create({
      data: { ...comuns, bairroId: centro.id, principal: true },
    });
    enderecoVila = await prisma.endereco.create({
      data: { ...comuns, bairroId: vila.id },
    });
    tokenCliente = gerarTokenCliente(cliente);

    await usuarios.criarDono({
      nome: 'Dono',
      email: 'dono-turno@teste.com',
      senha: 'senha-do-dono',
    });
    await usuarios.criarAtendente({
      nome: 'Bia',
      email: 'bia-turno@teste.com',
      senha: 'senha-da-bia',
    });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) =>
      (
        await api('POST', '/auth/login', {
          corpo: { email, senha },
          token: null,
        })
      ).corpo.accessToken;
    tokenDono = await login('dono-turno@teste.com', 'senha-do-dono');
    tokenAtendente = await login('bia-turno@teste.com', 'senha-da-bia');
  });

  beforeEach(async () => {
    agora = SABADO_12H;
    await prisma.produto.updateMany({
      where: { controlaEstoque: true },
      data: { estoque: 50 },
    });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('retaguarda: grátis na cidade no almoço; a Vila Rural fica com a taxa da área; validações', async () => {
    const r = await api('PUT', `/retaguarda/bairros/turnos/${almoco.id}`, {
      corpo: { taxas: [{ bairroId: centro.id, taxaCentavos: 0 }] },
    });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const doCentro = r.corpo.bairros.find((b) => b.id === centro.id);
    assert.equal(doCentro.taxaCentavos, 500, 'a taxa da área não muda');
    assert.deepEqual(doCentro.taxasPorTurno, [{ turnoId: almoco.id, taxaCentavos: 0 }]);
    assert.deepEqual(r.corpo.bairros.find((b) => b.id === vila.id).taxasPorTurno, []);

    const lista = (await api('GET', '/retaguarda/bairros')).corpo.bairros;
    assert.deepEqual(lista.find((b) => b.id === centro.id).taxasPorTurno, [{ turnoId: almoco.id, taxaCentavos: 0 }]);

    const foraDaArea = await api('PUT', `/retaguarda/bairros/turnos/${almoco.id}`, {
      corpo: { taxas: [{ bairroId: fora.id, taxaCentavos: 0 }] },
    });
    assert.equal(foraDaArea.status, 422);
    assert.equal(foraDaArea.corpo.erro.codigo, 'BAIRRO_FORA_DA_AREA');
    const repetido = await api('PUT', `/retaguarda/bairros/turnos/${almoco.id}`, {
      corpo: {
        taxas: [
          { bairroId: centro.id, taxaCentavos: 0 },
          { bairroId: centro.id, taxaCentavos: 100 },
        ],
      },
    });
    assert.equal(repetido.status, 400);
    assert.equal(
      (
        await api('PUT', `/retaguarda/bairros/turnos/${almoco.id}`, {
          corpo: { taxas: [{ bairroId: centro.id, taxaCentavos: -1 }] },
        })
      ).status,
      400,
    );

    const outraLoja = await prisma.loja.create({
      data: { slug: 'outra-turno', nome: 'Outra' },
    });
    const turnoDeFora = await prisma.turno.create({
      data: { lojaId: outraLoja.id, nome: 'Noite' },
    });
    assert.equal(
      (
        await api('PUT', `/retaguarda/bairros/turnos/${turnoDeFora.id}`, {
          corpo: { taxas: [] },
        })
      ).status,
      404,
      'turno de outra loja',
    );
    assert.equal(
      (
        await api('PUT', `/retaguarda/bairros/turnos/${almoco.id}`, {
          corpo: { taxas: [] },
          token: tokenAtendente,
        })
      ).status,
      403,
    );

    // Nada mudou com os erros.
    assert.equal(await prisma.taxaTurno.count(), 1);
  });

  test('lista de bairros do app, do site e do PDV: a taxa do turno ativo (fora de turno, a da área)', async () => {
    agora = SABADO_12H;
    let pub = (await api('GET', '/publico/bairros', { token: null })).corpo.bairros;
    assert.equal(taxaDe(pub, centro), 0);
    assert.equal(taxaDe(pub, vila), 800);
    assert.equal(taxaDe((await api('GET', '/equipe/bairros', { token: tokenAtendente })).corpo.bairros, centro), 0);
    const enderecos = (await api('GET', '/cliente/enderecos', { token: tokenCliente })).corpo.enderecos;
    assert.equal(enderecos.find((e) => e.id === endereco.id).bairro.taxaCentavos, 0, 'endereço do cliente visto pela loja');

    agora = SABADO_20H;
    pub = (await api('GET', '/publico/bairros', { token: null })).corpo.bairros;
    assert.equal(taxaDe(pub, centro), 500);
    agora = SABADO_16H;
    assert.equal(taxaDe((await api('GET', '/equipe/bairros', { token: tokenAtendente })).corpo.bairros, centro), 500);
  });

  test('pedido do app: grátis no almoço, a taxa da Vila Rural no almoço e a do Centro no lanche', async () => {
    agora = SABADO_12H;
    const almocoCentro = await pedirApp(endereco, 500);
    assert.equal(almocoCentro.status, 201, JSON.stringify(almocoCentro.corpo));
    assert.equal(almocoCentro.corpo.pedido.taxaEntregaCentavos, 0);
    const almocoVila = await pedirApp(enderecoVila, 1300);
    assert.equal(almocoVila.status, 201, JSON.stringify(almocoVila.corpo));
    assert.equal(almocoVila.corpo.pedido.taxaEntregaCentavos, 800);

    // O cliente viu a taxa do almoço e enviou já no lanche: 409 com a taxa nova.
    agora = SABADO_20H;
    const mudou = await pedirApp(endereco, 500);
    assert.equal(mudou.status, 409);
    assert.equal(mudou.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.equal(mudou.corpo.erro.detalhes.taxaBairroCentavos, 500);
    const lanche = await pedirApp(endereco, 1000);
    assert.equal(lanche.status, 201, JSON.stringify(lanche.corpo));
    assert.equal(lanche.corpo.pedido.taxaEntregaCentavos, 500);
  });

  test('PDV: fora de turno vale a da área; encomenda vale o turno do horário marcado', async () => {
    agora = SABADO_16H;
    const foraDeTurno = await pedirPdv();
    assert.equal(foraDeTurno.status, 201, JSON.stringify(foraDeTurno.corpo));
    assert.equal(foraDeTurno.corpo.pedido.taxaEntregaCentavos, 500);

    agora = local('2026-11-14T10:00');
    const paraOAlmoco = await pedirPdv({
      encomenda: true,
      agendadoPara: local('2026-11-14T12:30').toISOString(),
    });
    assert.equal(paraOAlmoco.status, 201, JSON.stringify(paraOAlmoco.corpo));
    assert.equal(paraOAlmoco.corpo.pedido.taxaEntregaCentavos, 0);

    agora = SABADO_12H;
    const paraALanche = await pedirPdv({
      encomenda: true,
      agendadoPara: local('2026-11-14T20:30').toISOString(),
    });
    assert.equal(paraALanche.status, 201, JSON.stringify(paraALanche.corpo));
    assert.equal(paraALanche.corpo.pedido.taxaEntregaCentavos, 500);

    // Taxa digitada no PDV continua valendo mais que a do turno.
    const digitada = await pedirPdv({ taxaEntregaCentavos: 300 });
    assert.equal(digitada.corpo.pedido.taxaEntregaCentavos, 300);
  });

  test('aviso ao PDV na troca de turno (só nas lojas com taxa por turno)', async () => {
    const { iniciarAvisoDeTrocaDeTurno } = await import('../src/services/bairro.service.js');
    const { aoEmitirParaEquipe } = await import('../src/lib/eventos.js');
    const avisos = [];
    const parar = aoEmitirParaEquipe((evento, dados, lojaId) => {
      if (evento === 'cardapio:atualizado') avisos.push([lojaId, dados.origem]);
    });
    let relogio = SABADO_12H;
    const aviso = iniciarAvisoDeTrocaDeTurno({
      rotina: false,
      relogio: () => relogio,
    });
    await aviso.conferir();
    await aviso.conferir();
    assert.deepEqual(avisos, [], 'a primeira passada só guarda o turno; sem troca, nada');
    relogio = SABADO_16H;
    await aviso.conferir();
    assert.deepEqual(avisos, [[1, 'bairros']]);
    parar();
  });

  test('loja com motoboy próprio cadastra um local novo (sítio) com a taxa dela, só para ela', async () => {
    const usuarios = await import('../src/services/usuario.service.js');
    const criar = (corpo, token = tokenDono) => api('POST', '/retaguarda/bairros', { corpo, token });

    const r = await criar({ nome: '  Sítio  São João ', taxaCentavos: 1500 });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.bairro.nome, 'Sítio São João');
    assert.equal(r.corpo.bairro.taxaCentavos, 1500);
    const local = await prisma.bairro.findFirst({ where: { nome: 'Sítio São João' } });
    assert.ok(local?.ativo);
    assert.equal(local.lojaId, 1, 'o local é da loja que criou');
    const daCidade = (await api('GET', '/publico/bairros-da-cidade', { token: null })).corpo.bairros;
    assert.ok(!daCidade.some((b) => b.id === local.id), 'fora da lista da cidade do cliente');
    assert.equal(taxaDe((await api('GET', '/publico/bairros', { token: null })).corpo.bairros, local), 1500, 'no checkout da loja, sim');

    // De novo, com outra grafia: usa o mesmo local (muda a taxa).
    const repetido = await criar({ nome: 'sitio sao joao', taxaCentavos: 1600 });
    assert.equal(repetido.status, 201, JSON.stringify(repetido.corpo));
    assert.equal(repetido.corpo.bairro.id, local.id);
    assert.equal(repetido.corpo.bairro.taxaCentavos, 1600);
    // O local se desliga (o bairro do Taaki, não).
    assert.equal((await api('PATCH', `/retaguarda/bairros/${local.id}`, { corpo: { ativo: false } })).status, 200);
    assert.equal(taxaDe((await api('GET', '/publico/bairros', { token: null })).corpo.bairros, local), undefined);
    assert.equal((await api('PATCH', `/retaguarda/bairros/${local.id}`, { corpo: { ativo: true } })).status, 200);
    assert.equal((await api('PATCH', `/retaguarda/bairros/${local.id}`, { corpo: { taxaCentavos: null } })).status, 422, 'o local precisa de valor');

    // Outra loja não vê o local da primeira: nem nas opções, nem pelo id; o mesmo nome vira o dela.
    const outra = await prisma.loja.create({ data: { slug: 'lanches-do-sitio', nome: 'Lanches do Sítio' } });
    await usuarios.criarDono({ nome: 'Zé', email: 'ze-sitio@teste.com', senha: 'senha-do-ze', lojaId: outra.id });
    const tokenZe = (await api('POST', '/auth/login', { corpo: { email: 'ze-sitio@teste.com', senha: 'senha-do-ze' }, token: null })).corpo.accessToken;
    const opcoesZe = (await api('GET', '/retaguarda/bairros', { token: tokenZe })).corpo.bairros;
    assert.ok(!opcoesZe.some((b) => b.id === local.id), 'o local da outra loja não aparece');
    assert.ok(opcoesZe.some((b) => b.id === centro.id), 'os bairros da cidade aparecem');
    const peloId = await api('PATCH', `/retaguarda/bairros/${local.id}`, { corpo: { taxaCentavos: 2000 }, token: tokenZe });
    assert.equal(peloId.status, 404);
    const doZe = await criar({ nome: 'SÍTIO SÃO JOÃO', taxaCentavos: 2000 }, tokenZe);
    assert.equal(doZe.status, 201, JSON.stringify(doZe.corpo));
    assert.notEqual(doZe.corpo.bairro.id, local.id, 'um local para cada loja');
    assert.equal((await prisma.bairro.findUnique({ where: { id: doZe.corpo.bairro.id } })).lojaId, outra.id);
    assert.equal(await prisma.bairro.count({ where: { nome: { contains: 'Jo', mode: 'insensitive' } } }), 2);
    // Nome de um bairro DA CIDADE: a loja usa o da cidade (não cria um local).
    const doCentro = await criar({ nome: 'centro', taxaCentavos: 700 }, tokenZe);
    assert.equal(doCentro.status, 201, JSON.stringify(doCentro.corpo));
    assert.equal(doCentro.corpo.bairro.id, centro.id);

    // Desativado na cidade (pelo ADMIN): só o ADMIN reativa.
    await prisma.bairro.create({ data: { nome: 'Sítio Velho', ativo: false, cidadeId: (await prisma.cidade.findFirst({ where: { sede: true } })).id } });
    const desativado = await criar({ nome: 'sítio velho', taxaCentavos: 100 });
    assert.equal(desativado.status, 422);
    assert.equal(desativado.corpo.erro.codigo, 'BAIRRO_INVALIDO');

    // Só pelo nome.
    assert.equal((await criar({ taxaCentavos: 100 })).status, 400);
    assert.equal((await criar({ nome: 'X', taxaCentavos: 100 })).status, 400, 'nome curto demais');
    assert.equal((await criar({ nome: 'Atendente', taxaCentavos: 100 }, tokenAtendente)).status, 403);

    // Loja híbrida: só os bairros do Taaki.
    await prisma.loja.update({ where: { id: outra.id }, data: { modoEntrega: 'HIBRIDO' } });
    const hibrida = await criar({ nome: 'Sítio da Híbrida', taxaCentavos: 100 }, tokenZe);
    assert.equal(hibrida.status, 409);
    assert.equal(hibrida.corpo.erro.codigo, 'LOCAL_SO_MOTOBOY_PROPRIO');
    assert.ok(!(await api('GET', '/retaguarda/bairros', { token: tokenZe })).corpo.bairros.some((b) => b.local), 'o local da híbrida não vale');
    // Loja com os entregadores do Taaki usa a tabela do Taaki: não cadastra (e nada é criado na cidade).
    await prisma.loja.update({ where: { id: outra.id }, data: { modoEntrega: 'PLATAFORMA' } });
    const taaki = await criar({ nome: 'Sítio da Plataforma', taxaCentavos: 100 }, tokenZe);
    assert.equal(taaki.status, 409);
    assert.equal(taaki.corpo.erro.codigo, 'TABELA_DO_TAAKI');
    assert.equal(await prisma.bairro.count({ where: { nome: 'Sítio da Plataforma' } }), 0);
  });

  test('excluir turno: a prévia lista os produtos que só estão nele; os produtos ficam, o resto vai junto', async () => {
    const criado = await api('POST', '/retaguarda/turnos', {
      corpo: { nome: 'Café da manhã' },
    });
    assert.equal(criado.status, 201);
    const cafe = criado.corpo.turno;
    await api('PUT', `/retaguarda/turnos/${cafe.id}/horarios`, {
      corpo: { horarios: [{ diaSemana: 1, inicio: '07:00', fim: '10:00' }] },
    });
    await api('PUT', `/retaguarda/bairros/turnos/${cafe.id}`, {
      corpo: { taxas: [{ bairroId: centro.id, taxaCentavos: 200 }] },
    });
    const categoria = await prisma.categoria.findFirst({
      where: { lojaId: 1 },
    });
    const pao = await prisma.produto.create({
      data: {
        lojaId: 1,
        categoriaId: categoria.id,
        nome: 'Pão na chapa',
        precoCentavos: 600,
        turnos: { create: { turnoId: cafe.id } },
      },
    });
    // Nos dois turnos: não aparece na prévia.
    await prisma.produtoTurno.create({
      data: { produtoId: lata.id, turnoId: cafe.id },
    });

    assert.equal(
      (
        await api('GET', `/retaguarda/turnos/${cafe.id}/exclusao`, {
          token: tokenAtendente,
        })
      ).status,
      403,
    );
    const previa = await api('GET', `/retaguarda/turnos/${cafe.id}/exclusao`);
    assert.equal(previa.status, 200);
    assert.deepEqual(previa.corpo, {
      turno: { id: cafe.id, nome: 'Café da manhã' },
      produtos: [{ id: pao.id, nome: 'Pão na chapa', ativo: true }],
    });

    const excluido = await api('DELETE', `/retaguarda/turnos/${cafe.id}`);
    assert.equal(excluido.status, 200, JSON.stringify(excluido.corpo));
    assert.deepEqual(excluido.corpo.produtosSemTurno, [{ id: pao.id, nome: 'Pão na chapa', ativo: true }]);

    assert.equal(await prisma.turno.count({ where: { id: cafe.id } }), 0);
    assert.equal(await prisma.horarioTurno.count({ where: { turnoId: cafe.id } }), 0);
    assert.equal(await prisma.taxaTurno.count({ where: { turnoId: cafe.id } }), 0);
    assert.equal(await prisma.produtoTurno.count({ where: { turnoId: cafe.id } }), 0);
    assert.ok(await prisma.produto.findUnique({ where: { id: pao.id } }), 'o produto não é apagado');
    assert.ok(await prisma.produtoTurno.findFirst({ where: { produtoId: lata.id } }), 'a lata continua nos outros turnos');
    assert.ok(await prisma.taxaTurno.findFirst({ where: { turnoId: almoco.id } }), 'a taxa do almoço continua');

    assert.equal((await api('DELETE', `/retaguarda/turnos/${cafe.id}`)).status, 404, 'já excluído');
    const deFora = await prisma.turno.findFirst({ where: { nome: 'Noite' } });
    assert.equal((await api('DELETE', `/retaguarda/turnos/${deFora.id}`)).status, 404, 'de outra loja');
    assert.equal(
      (
        await api('DELETE', `/retaguarda/turnos/${almoco.id}`, {
          token: tokenAtendente,
        })
      ).status,
      403,
    );
  });
});
