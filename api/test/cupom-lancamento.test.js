/**
 * Cupom de lançamento (Etapa 5 dos entregadores): configuração do ADMIN, direito por telefone e
 * por conta (verificado ou não), período, 7% dos produtos até o teto, teto total com trava, total
 * certo no Pix, no cartão e no dinheiro, split com a taxa do Taaki intacta, cancelado devolvendo o
 * cupom, nada no livro-razão e o relatório por loja. Mercado Pago sempre FALSO aqui.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki, entregadorOnline } from './helpers/banco.js';
import { manifestoDoWebhook } from '../src/lib/mercadoPago.js';
import { lancamentosDaFinalizacao } from '../src/services/livroRazao.service.js';

const CHAVE_HEX = 'ef'.repeat(32);
const SEGREDO_WEBHOOK = 'segredo-do-webhook-do-cupom';
const TOKEN_LOJA = 'APP_USR-token-da-loja-cupom';
const CONTA_MP = '777000';
const SABADO_20H = new Date('2026-11-14T20:00:00-03:00');
const INICIO = new Date('2026-11-14T00:00:00-03:00');
const FIM = new Date('2026-11-16T00:00:00-03:00');
const PINO_LOJA = { latitude: -23.3049, longitude: -50.3133 };

const tsDe = (instante) => String(Math.floor(instante.getTime() / 1000));
function assinar({ dataId, requestId, ts }) {
  const v1 = createHmac('sha256', SEGREDO_WEBHOOK).update(manifestoDoWebhook({ dataId, requestId, ts })).digest('hex');
  return `ts=${ts},v1=${v1}`;
}

test('livro-razão: o cupom não gera lançamento; a taxa da loja ao Taaki é a cheia', () => {
  const p = {
    origemTaxaEntrega: 'TABELA_TAAKI',
    valorEntregadorCentavos: 500,
    valorPlataformaEntregaCentavos: 0,
    origemFreteGratis: 'NENHUM',
    meioOnline: null,
    descontoCentavos: 210,
    cupomLancamentoCentavos: 210,
  };
  assert.deepEqual(lancamentosDaFinalizacao(p), [{ tipo: 'TAXA_ENTREGA_DINHEIRO', valorCentavos: 500 }]);
  assert.deepEqual(lancamentosDaFinalizacao({ ...p, origemTaxaEntrega: null, valorEntregadorCentavos: null, taxaEntregaCheiaCentavos: 500 }), []);
});

describe('cupom de lançamento na API', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tk = {};
  let produto;
  let centro;
  let agora = SABADO_20H;
  let pagamentos;
  const ENV_ANTES = {};
  const ENV = {
    PAGAMENTO_ONLINE_ATIVO: 'sim',
    TOKEN_ENCRYPTION_KEY: CHAVE_HEX,
    MP_WEBHOOK_SECRET: SEGREDO_WEBHOOK,
    CAMPANHA_TELEFONE_SECRET: 'campanha-de-teste-com-mais-de-32-caracteres!',
    MP_CLIENT_ID: 'APP',
    MP_CLIENT_SECRET: 'segredo',
    MP_REDIRECT_URI: 'https://api.taakidelivery.com.br/api/mercadopago/oauth/retorno',
    MP_STATE_SECRET: 'state-de-teste-com-mais-de-32-caracteres!!',
    CAMPANHA_FRETE_GRATIS_ATIVA: '',
  };

  const mp = {
    chamadas: [],
    pagamentos: new Map(),
    preferencias: [],
    proximoId: 70000,
    async criarPix(token, dados) {
      mp.chamadas.push({ tipo: 'criarPix', token, dados });
      const id = String(mp.proximoId++);
      const r = {
        id,
        status: 'pending',
        statusDetail: 'pending_waiting_transfer',
        valorCentavos: dados.valorCentavos,
        comissaoCentavos: dados.comissaoCentavos > 0 ? dados.comissaoCentavos : null,
        valorReembolsadoCentavos: 0,
        referenciaExterna: String(dados.pedidoId),
        collectorId: CONTA_MP,
        qrCode: `pix-${id}`,
        qrCodeBase64: 'iVBOR',
        expiraEm: null,
        aprovadoEm: null,
      };
      mp.pagamentos.set(id, r);
      return { ...r };
    },
    async criarPreferencia(token, dados) {
      mp.chamadas.push({ tipo: 'criarPreferencia', token, dados });
      const id = `pref-${mp.proximoId++}`;
      mp.preferencias.push({ id, dados });
      return { id, checkoutUrl: `https://mp.teste/checkout?pref_id=${id}` };
    },
    async consultarPagamento(token, id) {
      return { ...mp.pagamentos.get(String(id)) };
    },
    async buscarPagamentosDoPedido() {
      return [];
    },
    async cancelarPagamento(token, id) {
      return { ...mp.pagamentos.get(String(id)) };
    },
    async expirarPreferencia() {},
  };
  const chamadasDe = (tipo) => mp.chamadas.filter((c) => c.tipo === tipo);

  const mapas = {
    async distanciaDoPedido({ loja, destino }) {
      return {
        latitudeLoja: loja?.latitude ?? null,
        longitudeLoja: loja?.longitude ?? null,
        latitudeEntrega: destino?.latitude ?? null,
        longitudeEntrega: destino?.longitude ?? null,
        distanciaMetros: null,
        distanciaOrigem: null,
      };
    },
  };

  async function api(metodo, rota, { token, corpo, headers = {} } = {}) {
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(corpo !== undefined && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const bruto = await res.text();
    return { status: res.status, corpo: bruto ? JSON.parse(bruto) : null };
  }

  let seq = 0;
  /** Cliente do app com endereço; `telefone` repetido simula a segunda conta. */
  async function novoCliente({ telefone, verificado = true } = {}) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    seq += 1;
    const tel = telefone ?? `43988${String(100000 + seq).slice(-6)}`;
    const cliente = await prisma.cliente.create({
      data: {
        nome: `Cliente ${seq}`,
        email: `cupom${seq}@teste.com`,
        telefone: tel,
        ...(verificado && { telefoneVerificado: true, telefoneVerificadoEm: new Date() }),
      },
    });
    const endereco = await prisma.endereco.create({
      data: { clienteId: cliente.id, rua: 'Rua A', numero: '10', complemento: 'Casa verde', referencia: 'Igreja', bairroId: centro.id, principal: true },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const itens = (quantidade = 1) => [{ produtoId: produto.id, quantidade }];
  const previa = (c, { quantidade = 1, retirar = false, origem = 'APP' } = {}) =>
    api('POST', '/cliente/pedidos/previa', {
      token: c.token,
      corpo: { itens: itens(quantidade), ...(retirar ? { retirarNoBalcao: true } : { enderecoId: c.endereco.id }), ...(origem && { origem }) },
    });

  /** Pedido do app com o total da prévia (o que o app faz). */
  async function pedir(c, { quantidade = 1, forma = 'DINHEIRO', online, total, retirar = false, origem = 'APP' } = {}) {
    const p = await previa(c, { quantidade, retirar, origem });
    assert.equal(p.status, 200, JSON.stringify(p.corpo));
    const corpo = {
      itens: itens(quantidade),
      ...(retirar ? { retirarNoBalcao: true } : { enderecoId: c.endereco.id }),
      totalEsperadoCentavos: total ?? p.corpo.previa.totalCentavos,
      ...(origem && { origem }),
      ...(online ? { pagamentoOnline: online } : { formaPagamento: forma }),
    };
    return { previa: p.corpo.previa, r: await api('POST', '/cliente/pedidos', { token: c.token, corpo }) };
  }

  const config = (corpo) => api('PUT', '/plataforma/cupom-lancamento', { token: tk.admin, corpo });
  const cupomDoCliente = async (c) => (await api('GET', '/cliente/cupom-lancamento', { token: c.token })).corpo;
  const sete = (sub) => Math.min(300, Math.floor((sub * 7 + 50) / 100));

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      ENV_ANTES[k] = process.env[k];
      process.env[k] = v;
    }
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    await entregadorOnline(prisma);
    const { criarApp } = await import('../src/app.js');
    const { criarAtendente, criarDono } = await import('../src/services/usuario.service.js');
    const { criarServicoPagamentos } = await import('../src/services/pagamento.service.js');
    const { criarServicoConexaoMp } = await import('../src/services/conexaoMp.service.js');
    const { cifrar } = await import('../src/lib/cifra.js');

    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer' } });
    await prisma.produto.update({ where: { id: produto.id }, data: { precoCentavos: 3000 } });
    produto = await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 5000 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    await criarAtendente({ nome: 'Bia', email: 'bia@teste.com', senha: 'senha-da-bia' });
    const dono = await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });
    const admin = await criarDono({ nome: 'Admin', email: 'admin@teste.com', senha: 'senha-do-admin' });
    await prisma.usuario.update({ where: { id: admin.id }, data: { papel: 'ADMIN', lojaId: null } });
    assert.ok(dono);
    await prisma.conexaoMercadoPago.create({
      data: { lojaId: 1, mpUserId: CONTA_MP, accessTokenCifrado: cifrar(TOKEN_LOJA, Buffer.from(CHAVE_HEX, 'hex')), status: 'CONECTADA' },
    });
    const silencioso = { warn: () => {} };
    pagamentos = criarServicoPagamentos({ mercadoPago: mp, log: silencioso });
    const conexaoMp = criarServicoConexaoMp({ mercadoPago: mp, log: silencioso, pagamentos });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora, mapas, pagamentos, conexaoMp }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
    tk.bia = await login('bia@teste.com', 'senha-da-bia');
    tk.dono = await login('dono@teste.com', 'senha-do-dono');
    tk.admin = await login('admin@teste.com', 'senha-do-admin');
    assert.equal((await api('POST', '/equipe/caixa/abrir', { token: tk.bia, corpo: { valorInicialCentavos: 0 } })).status, 201);
  });

  beforeEach(async () => {
    agora = SABADO_20H;
    mp.chamadas = [];
    process.env.CAMPANHA_FRETE_GRATIS_ATIVA = '';
    await prisma.loja.update({
      where: { id: 1 },
      data: { modoEntrega: 'PLATAFORMA', ...PINO_LOJA, pagamentoOnlineAtivo: true, aceitaRetirada: true, freteGratisAtivo: false, freteGratisMinimoCentavos: null },
    });
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 500, percentualEntregador: 100 });
    const r = await config({
      ativo: true,
      inicio: INICIO.toISOString(),
      fim: FIM.toISOString(),
      percentual: 7,
      tetoCentavos: 300,
      exigirVerificado: true,
      orcamentoCentavos: null,
    });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve) ?? resolve());
    for (const [k, v] of Object.entries(ENV_ANTES)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test('configuração: padrões, ligar exige o período, faixas conferidas; só o ADMIN', async () => {
    const g = await api('GET', '/plataforma/cupom-lancamento', { token: tk.admin });
    assert.equal(g.status, 200);
    assert.equal(g.corpo.segredoOk, true);
    assert.equal(g.corpo.configuracao.percentual, 7);
    assert.equal(g.corpo.configuracao.tetoCentavos, 300);
    assert.equal(g.corpo.configuracao.exigirVerificado, true);
    assert.equal(g.corpo.configuracao.orcamentoCentavos, null);
    assert.equal((await api('GET', '/plataforma/cupom-lancamento', { token: tk.dono })).status, 403);
    assert.equal((await config({ percentual: 51 })).status, 400);
    assert.equal((await config({ percentual: 7.5 })).status, 400);
    assert.equal((await config({ tetoCentavos: 5001 })).status, 400);
    assert.equal((await config({ orcamentoCentavos: 0 })).status, 400);
    const semData = await config({ inicio: null });
    assert.equal(semData.status, 422);
    assert.equal(semData.corpo.erro.codigo, 'CUPOM_INVALIDO');
    assert.equal((await config({ fim: INICIO.toISOString() })).status, 422);
    // Sem o segredo do telefone o cupom não liga.
    await config({ ativo: false });
    const antes = process.env.CAMPANHA_TELEFONE_SECRET;
    process.env.CAMPANHA_TELEFONE_SECRET = '';
    const sem = await config({ ativo: true });
    process.env.CAMPANHA_TELEFONE_SECRET = antes;
    assert.equal(sem.status, 422);
    assert.equal(sem.corpo.erro.codigo, 'CUPOM_SEM_SEGREDO');
  });

  test('7% dos produtos abaixo do teto, só sobre os produtos; total certo em dinheiro; taxa e entregador intactos', async () => {
    const c = await novoCliente();
    assert.deepEqual((await cupomDoCliente(c)).cupom, {
      nome: 'Cupom de lançamento: 7% de desconto, até R$ 3',
      percentual: 7,
      tetoCentavos: 300,
      restanteCentavos: null,
    });
    const { previa: pv, r } = await pedir(c);
    assert.equal(pv.cupom.descontoCentavos, 210);
    assert.equal(pv.cupom.nome, 'Cupom de lançamento: 7% de desconto, até R$ 3');
    assert.equal(pv.taxaEntregaCentavos, 500);
    assert.equal(pv.descontoCentavos, 210);
    assert.equal(pv.totalCentavos, 3000 + 500 - 210);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const p = r.corpo.pedido;
    assert.equal(p.totalCentavos, 3290);
    assert.equal(p.descontoCentavos, 210);
    assert.equal(p.taxaEntregaCentavos, 500);
    assert.deepEqual(p.cupomLancamento, { descontoCentavos: 210, percentual: 7, tetoCentavos: 300, nome: 'Cupom de lançamento: 7% de desconto, até R$ 3' });
    const banco = await prisma.pedido.findUnique({ where: { id: p.id }, include: { usoCupom: true } });
    assert.equal(banco.cupomLancamentoCentavos, 210);
    assert.equal(banco.cupomPercentual, 7);
    assert.equal(banco.cupomTetoCentavos, 300);
    assert.equal(banco.valorEntregadorCentavos, 500, 'o ganho do entregador não muda');
    assert.equal(banco.taxaEntregaCheiaCentavos, 500);
    assert.equal(banco.usoCupom.clienteId, c.cliente.id);
    // A equipe vê o cupom (PDV e a fila de impressão).
    const daEquipe = (await api('GET', '/equipe/pedidos?dataRef=2026-11-14&status=todos', { token: tk.bia })).corpo.pedidos.find((x) => x.id === p.id);
    assert.equal(daEquipe.cupomLancamento.descontoCentavos, 210);
    // Segunda compra da mesma conta: nada.
    assert.equal((await cupomDoCliente(c)).cupom, null);
    const { previa: pv2 } = await pedir(c);
    assert.equal(pv2.cupom, null);
    assert.equal(pv2.totalCentavos, 3500);
  });

  test('teto de R$ 3,00 por pedido e retirada no balcão também vale', async () => {
    const { previa: pv, r } = await pedir(await novoCliente(), { quantidade: 2 });
    assert.equal(pv.cupom.descontoCentavos, 300, '7% de R$ 60,00 = R$ 4,20, limitado a R$ 3,00');
    assert.equal(r.corpo.pedido.totalCentavos, 6000 + 500 - 300);
    const ret = await pedir(await novoCliente(), { retirar: true });
    assert.equal(ret.r.status, 201, JSON.stringify(ret.r.corpo));
    assert.equal(ret.r.corpo.pedido.cupomLancamento.descontoCentavos, 210);
    assert.equal(ret.r.corpo.pedido.totalCentavos, 2790);
    assert.equal(sete(1050), 74);
  });

  test('direito por telefone: a segunda conta com o mesmo telefone não ganha (verificado ou não)', async () => {
    const tel = '43977000001';
    const a = await novoCliente({ telefone: tel });
    assert.equal((await pedir(a)).r.corpo.pedido.cupomLancamento.descontoCentavos, 210);
    // O telefone passou para outra conta (a primeira perdeu a verificação).
    await prisma.cliente.update({ where: { id: a.cliente.id }, data: { telefoneVerificado: false, telefoneVerificadoEm: null } });
    const b = await novoCliente({ telefone: tel });
    assert.equal((await cupomDoCliente(b)).cupom, null);
    const { previa: pv } = await pedir(b);
    assert.equal(pv.cupom, null);

    // Sem exigir verificação: telefone informado (mesmo hash) e uma vez por conta.
    assert.equal((await config({ exigirVerificado: false })).status, 200);
    const tel2 = '43977000002';
    const x = await novoCliente({ telefone: tel2, verificado: false });
    assert.equal((await pedir(x)).r.corpo.pedido.cupomLancamento.descontoCentavos, 210);
    const y = await novoCliente({ telefone: tel2, verificado: false });
    assert.equal((await pedir(y)).previa.cupom, null, 'mesmo telefone digitado');
  });

  test('exigir telefone verificado: sem verificação não ganha e a prévia pede para verificar; desligado, ganha', async () => {
    const c = await novoCliente({ verificado: false });
    assert.deepEqual(await cupomDoCliente(c), { cupom: null, verificarTelefone: true });
    const pv = (await previa(c)).corpo.previa;
    assert.equal(pv.cupom, null);
    assert.equal(pv.verificarTelefoneCupom, true);
    assert.equal(pv.campanha.disponivelSeVerificar, false);
    await config({ exigirVerificado: false });
    assert.equal((await cupomDoCliente(c)).verificarTelefone, false);
    assert.equal((await previa(c)).corpo.previa.cupom.descontoCentavos, 210);
  });

  test('pedido cancelado não consome o cupom; compra anterior do app ou do site conta; a do PDV não', async () => {
    const c = await novoCliente();
    const { r } = await pedir(c);
    const id = r.corpo.pedido.id;
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: tk.bia })).status, 200);
    assert.equal(await prisma.usoCupomLancamento.count({ where: { pedidoId: id } }), 0);
    assert.ok((await cupomDoCliente(c)).cupom, 'o cupom voltou');
    assert.equal((await pedir(c)).r.corpo.pedido.cupomLancamento.descontoCentavos, 210);

    // Compra anterior pelo site (mesma conta): não é a primeira.
    const s = await novoCliente();
    const site = await pedir(s, { origem: null });
    assert.equal(site.r.status, 201, JSON.stringify(site.r.corpo));
    assert.equal(site.r.corpo.pedido.cupomLancamento, null, 'o site não tem cupom');
    assert.equal((await cupomDoCliente(s)).cupom, null);

    // Compra anterior pelo PDV (WhatsApp) com o mesmo telefone: continua com direito.
    const w = await novoCliente();
    // A loja acha a conta pelo telefone e digita o endereço (o da conta só aparece depois de um pedido nela).
    const noPdv = await prisma.endereco.create({ data: { clienteId: w.cliente.id, lojaId: 1, rua: 'Rua do PDV', numero: '1', bairroId: w.endereco.bairroId, principal: true } });
    await prisma.clienteLoja.create({ data: { clienteId: w.cliente.id, lojaId: 1 } });
    const pdv = await api('POST', '/equipe/pedidos', {
      token: tk.bia,
      corpo: { clienteId: w.cliente.id, enderecoId: noPdv.id, itens: itens(), formaPagamento: 'DINHEIRO' },
    });
    assert.equal(pdv.status, 201, JSON.stringify(pdv.corpo));
    assert.equal(pdv.corpo.pedido.cupomLancamento, null);
    assert.ok((await cupomDoCliente(w)).cupom);
  });

  test('fora do período não aplica; o período acaba com o pedido em andamento = 409 com o total novo', async () => {
    const c = await novoCliente();
    agora = new Date(INICIO.getTime() - 1000);
    assert.equal((await cupomDoCliente(c)).cupom, null);
    assert.equal((await previa(c)).corpo.previa.cupom, null);
    agora = SABADO_20H;
    const pv = (await previa(c)).corpo.previa;
    assert.equal(pv.cupom.descontoCentavos, 210);
    // O período acaba às 20:01 (fim exclusivo) com o checkout aberto.
    await config({ fim: new Date(SABADO_20H.getTime() + 60_000).toISOString() });
    agora = new Date(SABADO_20H.getTime() + 60_000);
    const r = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: pv.totalCentavos, origem: 'APP', formaPagamento: 'DINHEIRO' },
    });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.equal(r.corpo.erro.detalhes.totalCentavos, 3500);
    assert.equal(r.corpo.erro.detalhes.cupom, null);
    assert.equal(r.corpo.erro.detalhes.descontoCentavos, 0);
    // Desligado também não aplica.
    agora = SABADO_20H;
    await config({ ativo: false });
    assert.equal((await previa(c)).corpo.previa.cupom, null);
  });

  test('Pix: valor cobrado com o desconto, comissão = a taxa do Taaki; aprovado mantém o cupom', async () => {
    const c = await novoCliente();
    const { r } = await pedir(c, { online: 'PIX' });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const [pix] = chamadasDe('criarPix');
    assert.equal(pix.dados.valorCentavos, 3290);
    assert.equal(pix.dados.comissaoCentavos, 500, 'a parte do Taaki (taxa) não muda; a da loja é que diminui');
    const pg = await prisma.pagamento.findFirst({ where: { pedidoId: r.corpo.pedido.id } });
    assert.equal(pg.valorTotalCentavos, 3290);
    assert.equal(pg.valorPlataformaCentavos, 500);
    // Aprovação pelo webhook.
    const id = pg.mpPaymentId;
    Object.assign(mp.pagamentos.get(id), { status: 'approved', statusDetail: 'accredited', aprovadoEm: agora.toISOString() });
    const requestId = `req-${++seq}`;
    const w = await api('POST', `/mercadopago/webhook?data.id=${id}&type=payment`, {
      corpo: { id: Number(`${Date.now()}${seq}`.slice(-12)), type: 'payment', action: 'payment.updated', user_id: Number(CONTA_MP), data: { id } },
      headers: { 'x-signature': assinar({ dataId: id, requestId, ts: tsDe(agora) }), 'x-request-id': requestId },
    });
    assert.equal(w.status, 200);
    await pagamentos.aguardarProcessamentos();
    const p = await prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id } });
    assert.equal(p.status, 'CONFIRMADO');
    assert.equal(p.cupomLancamentoCentavos, 210);
    assert.equal(await prisma.lancamentoLoja.count({ where: { pedidoId: p.id } }), 0, 'nada no livro-razão');
  });

  test('cartão: a preferência leva o total com o desconto e a comissão = taxa', async () => {
    const { r } = await pedir(await novoCliente(), { online: 'CARTAO', quantidade: 2 });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const [pref] = chamadasDe('criarPreferencia');
    assert.equal(pref.dados.valorCentavos, 6000 + 500 - 300);
    assert.equal(pref.dados.comissaoCentavos, 500);
  });

  test('expirado não consome o cupom', async () => {
    const c = await novoCliente();
    const { r } = await pedir(c, { online: 'PIX' });
    agora = new Date(agora.getTime() + 16 * 60 * 1000);
    await api('POST', `/cliente/pedidos/${r.corpo.pedido.id}/desistir-pagamento`, { token: c.token });
    const p = await prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id } });
    assert.equal(p.status, 'EXPIRADO');
    assert.equal(await prisma.usoCupomLancamento.count({ where: { pedidoId: p.id } }), 0);
    agora = SABADO_20H;
    assert.ok((await cupomDoCliente(c)).cupom);
  });

  test('campanha e cupom ligados juntos: vale o cupom (frete não é perdoado)', async () => {
    process.env.CAMPANHA_FRETE_GRATIS_ATIVA = 'sim';
    const { r } = await pedir(await novoCliente());
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const p = await prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id }, include: { usoCampanha: true } });
    assert.equal(p.origemFreteGratis, 'NENHUM');
    assert.equal(p.usoCampanha, null);
    assert.equal(p.cupomLancamentoCentavos, 210);
  });

  test('teto total: o último ganha só o que sobra, depois para; duas compras ao mesmo tempo não passam do teto', async () => {
    const { gastoTotal } = await import('../src/services/cupomLancamento.service.js');
    const gasto = await gastoTotal();
    await config({ orcamentoCentavos: gasto + 300 });
    const [a, b] = [await novoCliente(), await novoCliente()];
    // As prévias com 210 cada; os dois enviam ao mesmo tempo.
    const [pa, pb] = [(await previa(a)).corpo.previa, (await previa(b)).corpo.previa];
    assert.equal(pa.cupom.descontoCentavos, 210);
    const corpo = (c, pv) => ({ itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: pv.totalCentavos, origem: 'APP', formaPagamento: 'DINHEIRO' });
    const [ra, rb] = await Promise.all([
      api('POST', '/cliente/pedidos', { token: a.token, corpo: corpo(a, pa) }),
      api('POST', '/cliente/pedidos', { token: b.token, corpo: corpo(b, pb) }),
    ]);
    const status = [ra.status, rb.status].sort();
    assert.deepEqual(status, [201, 409], 'o segundo vê o resto (R$ 0,90) e recebe o total novo');
    const recusado = ra.status === 409 ? ra : rb;
    assert.equal(recusado.corpo.erro.detalhes.cupom.descontoCentavos, 90);
    assert.equal(await gastoTotal(), gasto + 210);
    const quem = ra.status === 409 ? b : a;
    const outro = quem === a ? b : a;
    assert.ok(quem);
    const ultimo = await pedir(outro);
    assert.equal(ultimo.r.corpo.pedido.cupomLancamento.descontoCentavos, 90);
    assert.equal(await gastoTotal(), gasto + 300);
    const c = await novoCliente();
    assert.equal((await cupomDoCliente(c)).cupom, null, 'teto atingido: para de ser oferecido');
    assert.equal((await previa(c)).corpo.previa.cupom, null);
  });

  test('relatório por loja: só não cancelados, com o detalhe; a regra gravada não muda com a configuração', async () => {
    const c = await novoCliente();
    const { r } = await pedir(c);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    await config({ percentual: 10, tetoCentavos: 500 });
    // criadoEm é o relógio do banco (não o do teste): sem período = tudo; um período passado = nada.
    const vazio = await api('GET', `/plataforma/cupom-lancamento/relatorio?de=${INICIO.toISOString()}&ate=${FIM.toISOString()}`, { token: tk.admin });
    assert.equal(vazio.status, 200);
    assert.deepEqual(vazio.corpo.relatorio.lojas, []);
    const rel = await api('GET', '/plataforma/cupom-lancamento/relatorio', { token: tk.admin });
    assert.equal(rel.status, 200, JSON.stringify(rel.corpo));
    const loja = rel.corpo.relatorio.lojas.find((l) => l.loja.id === 1);
    assert.ok(loja, JSON.stringify(rel.corpo));
    const linha = loja.pedidos.find((x) => x.id === r.corpo.pedido.id);
    assert.equal(linha.descontoCentavos, 210);
    assert.equal(linha.percentual, 7);
    assert.equal(linha.tetoCentavos, 300);
    assert.equal(linha.produtosCentavos, 3000);
    assert.equal(linha.formaPagamento, 'DINHEIRO');
    assert.equal(linha.cliente, c.cliente.nome);
    const banco = await prisma.pedido.findMany({
      where: { lojaId: 1, cupomLancamentoCentavos: { not: null }, status: { notIn: ['CANCELADO', 'EXPIRADO', 'AGUARDANDO_PAGAMENTO'] } },
    });
    assert.equal(loja.quantidade, banco.length);
    assert.equal(loja.descontoCentavos, banco.reduce((s, p) => s + p.cupomLancamentoCentavos, 0));
    assert.ok(loja.pedidos.every((x) => !['CANCELADO', 'EXPIRADO'].includes(x.status)));
    assert.equal((await api('GET', '/plataforma/cupom-lancamento/relatorio', { token: tk.dono })).status, 403);
  });
});
