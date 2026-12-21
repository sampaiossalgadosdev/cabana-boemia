/**
 * Outra cidade (Lote B): a entrada provisória de outra cidade na lista de bairros (nome para o
 * cliente, complemento), as formas de pagamento por endereço na loja híbrida, o frete grátis da loja,
 * o desconto no frete (configuração, contagem por telefone, trava, devolução), a exibição na prévia,
 * o livro-razão em todos os modos e a visão do Taaki, e a busca do pino.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki, entregadorOnline } from './helpers/banco.js';
import { manifestoDoWebhook } from '../src/lib/mercadoPago.js';
import { TERMO_HIBRIDO_VERSAO } from '@restaurante/shared/hibrido';
import { lancamentosDaFinalizacao } from '../src/services/livroRazao.service.js';
import { visaoDoTaaki } from '../src/services/fechamentoEntregador.service.js';
import { textoParaGeocodificar } from '../src/services/mapa.service.js';

const CHAVE_HEX = 'ab'.repeat(32);
const SEGREDO_WEBHOOK = 'segredo-do-webhook-de-outra-cidade';
const TOKEN_LOJA = 'APP_USR-token-da-loja-outra-cidade';
const CONTA_MP = '444000';
const SABADO_20H = new Date('2026-11-14T20:00:00-03:00');
const TAXA_RIBEIRAO = 2000;
const DESCONTO = 500;

describe('regras puras: livro-razão em todos os modos, visão do Taaki e a busca do pino', () => {
  // Pedido de base: taxa da loja 2000; na loja PLATAFORMA (ou híbrida que chamou) a taxa da tabela 2000.
  const taaki = { origemTaxaEntrega: 'TABELA_TAAKI', valorEntregadorCentavos: 2000, valorPlataformaEntregaCentavos: 0 };
  const proprio = { origemTaxaEntrega: null, taxaEntregaCheiaCentavos: 2000 };
  const casos = (base) => ({
    dinheiro: { ...base, meioOnline: null, formaPagamento: 'DINHEIRO' },
    maquininha: { ...base, meioOnline: null, formaPagamento: 'DEBITO' },
    online: { ...base, meioOnline: 'PIX', formaPagamento: 'PIX' },
  });
  const lanc = (p) => lancamentosDaFinalizacao({ id: 1, numeroDia: 7, origemFreteGratis: 'NENHUM', ...p }).map((l) => [l.tipo, l.valorCentavos]);

  test('PLATAFORMA entregue pelo Taaki: a loja deve a taxa menos o desconto (nada no online: foi no split); sem crédito', () => {
    for (const [nome, p] of Object.entries(casos(taaki))) {
      const sem = nome === 'online' ? [] : [['TAXA_ENTREGA_DINHEIRO', 2000]];
      const com = nome === 'online' ? [] : [['TAXA_ENTREGA_DINHEIRO', 1500]];
      assert.deepEqual(lanc(p), sem, `${nome} sem desconto`);
      assert.deepEqual(lanc({ ...p, descontoFreteCentavos: DESCONTO }), com, `${nome} com desconto`);
    }
  });

  test('PLATAFORMA entregue pela loja: a taxa fica com ela e o desconto vira crédito', () => {
    const c = casos({ ...taaki, entregaPelaLojaEm: new Date() });
    assert.deepEqual(lanc(c.dinheiro), []);
    assert.deepEqual(lanc({ ...c.dinheiro, descontoFreteCentavos: DESCONTO }), [['CREDITO_DESCONTO_FRETE', -500]]);
    assert.deepEqual(lanc(c.online), [['CREDITO_TAXA_ENTREGA_LOJA', -2000]]);
    assert.deepEqual(lanc({ ...c.online, descontoFreteCentavos: DESCONTO }), [['CREDITO_TAXA_ENTREGA_LOJA', -1500], ['CREDITO_DESCONTO_FRETE', -500]]);
  });

  test('PROPRIO e híbrida sem chamar: nada sem desconto; com desconto, o crédito (qualquer forma)', () => {
    for (const [nome, p] of Object.entries(casos(proprio))) {
      assert.deepEqual(lanc(p), [], nome);
      assert.deepEqual(lanc({ ...p, descontoFreteCentavos: DESCONTO }), [['CREDITO_DESCONTO_FRETE', -500]], nome);
    }
  });

  test('híbrida que chamou o Taaki: o débito da taxa cheia da tabela e, com desconto, o crédito (dois lançamentos)', () => {
    for (const [nome, p] of Object.entries(casos({ ...taaki, taakiChamadoEm: new Date() }))) {
      assert.deepEqual(lanc(p), [['TAXA_ENTREGA_DINHEIRO', 2000]], nome);
      assert.deepEqual(lanc({ ...p, descontoFreteCentavos: DESCONTO }), [['TAXA_ENTREGA_DINHEIRO', 2000], ['CREDITO_DESCONTO_FRETE', -500]], nome);
    }
  });

  test('a campanha antiga sem mudança: PROPRIO com o crédito da taxa inteira; PLATAFORMA sem nada', () => {
    assert.deepEqual(lanc({ ...proprio, origemFreteGratis: 'CAMPANHA', meioOnline: null }), [['CREDITO_CAMPANHA', -2000]]);
    assert.deepEqual(lanc({ ...taaki, origemFreteGratis: 'CAMPANHA', meioOnline: null }), []);
  });

  test('visão do Taaki: o desconto sai das recebidas e aparece à parte; sem desconto, o formato de antes', () => {
    const base = { ganhoCentavos: 2000, taxaCheiaCentavos: 2000, status: 'FINALIZADO', origemFreteGratis: 'NENHUM', taxaPagaPeloTaakiCentavos: 0 };
    const com = visaoDoTaaki([{ ...base, descontoFreteCentavos: 500 }, { ...base, status: 'CANCELADO', descontoFreteCentavos: 500 }]);
    assert.equal(com.taxasRecebidasCentavos, 1500);
    assert.equal(com.descontoFreteCentavos, 500);
    assert.equal(com.resultadoCentavos, 1500 - 4000);
    assert.equal('descontoFreteCentavos' in visaoDoTaaki([base]), false);
  });

  test('busca do pino: a cidade do bairro (sem ela, a da plataforma)', () => {
    assert.equal(textoParaGeocodificar({ rua: 'Rua A', numero: '10', bairroNome: 'Centro', cidade: { nome: 'Ribeirão do Pinhal', uf: 'PR' } }), 'Rua A, 10 - Centro - Ribeirão do Pinhal-PR - Brasil');
    assert.equal(textoParaGeocodificar({ rua: 'Rua A', numero: '10', bairroNome: 'Centro' }), 'Rua A, 10 - Centro - Abatiá-PR - Brasil');
  });
});

describe('outra cidade e desconto no frete pela API', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tk = {};
  let produto;
  let centro;
  let ribeirao;
  let cidadeRibeirao;
  let agora = SABADO_20H;
  let pagamentos;
  let tokenEntregador;
  const ENV_ANTES = {};
  const ENV = {
    PAGAMENTO_ONLINE_ATIVO: 'sim',
    TOKEN_ENCRYPTION_KEY: CHAVE_HEX,
    MP_WEBHOOK_SECRET: SEGREDO_WEBHOOK,
    MP_CLIENT_ID: 'APP',
    MP_CLIENT_SECRET: 'segredo',
    MP_REDIRECT_URI: 'https://api.taakidelivery.com.br/api/mercadopago/oauth/retorno',
    MP_STATE_SECRET: 'state-de-teste-com-mais-de-32-caracteres!!',
    // A campanha de frete grátis da primeira compra (desligada em produção) venceria o desconto.
    CAMPANHA_FRETE_GRATIS_ATIVA: '',
  };

  const mp = {
    pagamentos: new Map(),
    proximoId: 80000,
    async criarPix(token, dados) {
      const id = String(mp.proximoId++);
      const r = {
        id,
        status: 'pending',
        valorCentavos: dados.valorCentavos,
        comissaoCentavos: dados.comissaoCentavos > 0 ? dados.comissaoCentavos : null,
        valorReembolsadoCentavos: 0,
        referenciaExterna: String(dados.pedidoId),
        collectorId: CONTA_MP,
        qrCode: `pix-${id}`,
        qrCodeBase64: 'iVBOR',
      };
      mp.pagamentos.set(id, { r, dados });
      return { ...r };
    },
    async consultarPagamento(token, id) {
      return { ...mp.pagamentos.get(String(id)).r };
    },
    async cancelarPagamento(token, id) {
      mp.mudar(id, { status: 'cancelled' });
      return { ...mp.pagamentos.get(String(id)).r };
    },
    mudar(id, dados) {
      const p = mp.pagamentos.get(String(id));
      p.r = { ...p.r, ...dados };
    },
  };

  async function api(metodo, rota, { token, corpo } = {}) {
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(corpo !== undefined && { 'content-type': 'application/json' }) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, texto, corpo: texto ? JSON.parse(texto) : null };
  }

  let seq = 0;
  async function novoCliente({ bairro = ribeirao, verificado = true, telefone } = {}) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const tel = telefone ?? `4395${String(500000 + ++seq * 11).slice(-6)}0`.slice(0, 11);
    const cliente = await prisma.cliente.create({
      data: {
        nome: `Cliente ${++seq}`,
        email: `oc${seq}@outra.test`,
        telefone: tel,
        telefoneVerificado: verificado,
        telefoneVerificadoEm: verificado ? agora : null,
        criadoPorLojaId: 1,
        lojasVinculadas: { create: { lojaId: 1 } },
      },
    });
    const endereco = await prisma.endereco.create({
      data: { complemento: 'Vila Nova, casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua R', numero: '5', bairroId: bairro.id, principal: true },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const itens = () => [{ produtoId: produto.id, quantidade: 1 }];
  const previa = (c, extra = {}) => api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), enderecoId: c.endereco.id, origem: 'APP', ...extra } });

  async function pedir(c, extra = {}) {
    const origem = 'origem' in extra ? extra.origem : 'APP';
    const p = await api('POST', '/cliente/pedidos/previa', {
      token: c.token,
      corpo: { itens: itens(), ...(extra.retirarNoBalcao ? { retirarNoBalcao: true } : { enderecoId: c.endereco.id }), origem: origem ?? 'SITE' },
    });
    assert.equal(p.status, 200, JSON.stringify(p.corpo));
    const corpo = {
      itens: itens(),
      ...(extra.retirarNoBalcao ? {} : { enderecoId: c.endereco.id }),
      totalEsperadoCentavos: p.corpo.previa.totalCentavos,
      ...extra,
      origem,
    };
    if (!corpo.pagamentoOnline && !corpo.formaPagamento) corpo.formaPagamento = 'DINHEIRO';
    if (corpo.origem === undefined) delete corpo.origem;
    return api('POST', '/cliente/pedidos', { token: c.token, corpo });
  }

  async function notificar(mpPaymentId) {
    const requestId = `req-${++seq}`;
    const ts = String(Math.floor(agora.getTime() / 1000));
    const v1 = createHmac('sha256', SEGREDO_WEBHOOK).update(manifestoDoWebhook({ dataId: mpPaymentId, requestId, ts })).digest('hex');
    const corpo = { id: Number(`${Date.now()}${seq}`.slice(-12)), type: 'payment', action: 'payment.updated', user_id: Number(CONTA_MP), data: { id: String(mpPaymentId) } };
    const res = await fetch(`${base}/mercadopago/webhook?data.id=${mpPaymentId}&type=payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
      body: JSON.stringify(corpo),
    });
    assert.equal(res.status, 200);
    await pagamentos.aguardarProcessamentos();
  }

  async function pagarPix(c) {
    const r = await pedir(c, { pagamentoOnline: 'PIX' });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const id = r.corpo.pedido.id;
    const pagamento = await prisma.pagamento.findFirst({ where: { pedidoId: id } });
    mp.mudar(pagamento.mpPaymentId, { status: 'approved', aprovadoEm: agora.toISOString() });
    await notificar(pagamento.mpPaymentId);
    return { id, pagamento };
  }

  const passo = (id, nome) => api('POST', `/entregador/chamados/${id}/${nome}`, { token: tokenEntregador });
  const lancamentos = async (pedidoId) => (await prisma.lancamentoLoja.findMany({ where: { pedidoId }, orderBy: { id: 'asc' } })).map((l) => [l.tipo, l.valorCentavos]);
  const finalizar = (id, formaPagamento = 'DINHEIRO') => api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: tk.ana, corpo: { formaPagamento } });
  const modo = (modoEntrega, extra = {}) => prisma.loja.update({ where: { id: 1 }, data: { modoEntrega, ...extra } });
  const ligarDesconto = (dados = {}) => api('PUT', '/plataforma/desconto-frete', { token: tk.admin, corpo: { ativo: true, valorCentavos: DESCONTO, compras: 2, ...dados } });

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      ENV_ANTES[k] = process.env[k];
      process.env[k] = v;
    }
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const motoboy = await entregadorOnline(prisma);
    tokenEntregador = (await import('../src/lib/tokens.js')).gerarAccessToken(motoboy);
    const { criarApp } = await import('../src/app.js');
    const usuarios = await import('../src/services/usuario.service.js');
    const { criarServicoPagamentos } = await import('../src/services/pagamento.service.js');
    const { cifrar } = await import('../src/lib/cifra.js');
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush({ async enviar(m) { return { enviados: m.length, invalidos: [] }; } });

    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer', lojaId: 1 } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 5000 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 700 });
    // Outra cidade de verdade (lote das cidades): o Centro de Ribeirão do Pinhal, com a cidade ligada pela loja.
    cidadeRibeirao = await prisma.cidade.create({ data: { nome: 'Ribeirão do Pinhal' } });
    const centroRibeirao = await prisma.bairro.create({ data: { nome: 'Centro', cidadeId: cidadeRibeirao.id, outraCidade: true } });
    await prisma.areaEntrega.create({ data: { lojaId: 1, bairroId: centroRibeirao.id, taxaCentavos: TAXA_RIBEIRAO } });
    await prisma.lojaCidade.create({ data: { lojaId: 1, cidadeId: cidadeRibeirao.id } });
    ribeirao = { id: centroRibeirao.id, nome: 'Centro · Ribeirão do Pinhal', taxaCentavos: TAXA_RIBEIRAO };
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 400, percentualEntregador: 100 });
    await usarTabelaTaaki(prisma, { bairroId: ribeirao.id, taxaCentavos: TAXA_RIBEIRAO, percentualEntregador: 100 });
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@outra.test', senha: 'senha-da-ana' });
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@outra.test', senha: 'senha-do-dono' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@outra.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@outra.test');
    await prisma.conexaoMercadoPago.create({
      data: { lojaId: 1, mpUserId: CONTA_MP, accessTokenCifrado: cifrar(TOKEN_LOJA, Buffer.from(CHAVE_HEX, 'hex')), status: 'CONECTADA' },
    });
    pagamentos = criarServicoPagamentos({ mercadoPago: mp, log: { warn: () => {} } });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora, pagamentos }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
    tk = { ana: await login('ana@outra.test', 'senha-da-ana'), dono: await login('dono@outra.test', 'senha-do-dono'), admin: await login('admin@outra.test', 'senha-do-admin') };
    assert.equal((await api('POST', '/equipe/caixa/abrir', { token: tk.ana, corpo: { valorInicialCentavos: 10000 } })).status, 201);
    assert.equal((await api('POST', '/retaguarda/hibrido/termo', { token: tk.dono, corpo: { versao: TERMO_HIBRIDO_VERSAO } })).status, 409, 'a loja ainda não é híbrida');
  });

  beforeEach(async () => {
    agora = SABADO_20H;
    await prisma.chamadoEntrega.updateMany({ where: { status: { not: 'ENCERRADO' } }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    await prisma.chamadoEntrega.updateMany({ where: { dinheiroCentavos: { not: null }, dinheiroRecebidoEm: null, dinheiroLiberadoEm: null }, data: { dinheiroLiberadoEm: new Date() } });
    await prisma.entregador.updateMany({ data: { online: true, motivoOffline: null, chamadoDisponivelDesde: null, recusasNoDia: 0 } });
    await modo('PROPRIO', { pagamentoOnlineAtivo: true, freteGratisAtivo: false, freteGratisMinimoCentavos: null, freteGratisOutraCidade: false, aceitaRetirada: true });
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { descontoFreteAtivo: false, descontoFreteCentavos: DESCONTO, descontoFreteCompras: 2 } });
  });

  after(async () => {
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush(null);
    await new Promise((resolve) => servidor?.close(resolve) ?? resolve());
    for (const [k, v] of Object.entries(ENV_ANTES)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await prisma?.$disconnect();
  });

  test('outra cidade: o bairro com a cidade no nome em todo lugar; complemento com a regra de sempre; o ADMIN cadastra cidade e bairro', async () => {
    const NOME = 'Centro · Ribeirão do Pinhal';
    const sede = await prisma.cidade.findFirst({ where: { sede: true } });
    const daLoja = (await api('GET', '/publico/lojas/cabana-boemia/bairros')).corpo.bairros.find((b) => b.id === ribeirao.id);
    assert.equal(daLoja.nome, NOME);
    const daCidade = (await api('GET', '/publico/bairros-da-cidade')).corpo;
    assert.equal(daCidade.bairros.find((b) => b.id === ribeirao.id).nome, NOME);
    assert.equal(daCidade.bairros.find((b) => b.id === centro.id).nome, 'Centro');
    assert.deepEqual(
      daCidade.cidades.map((c) => c.nome),
      ['Abatiá', 'Ribeirão do Pinhal'],
      'as cidades com bairros, a sede primeiro',
    );
    const c = await novoCliente();
    const enderecos = (await api('GET', '/cliente/enderecos', { token: c.token })).corpo.enderecos;
    assert.equal(enderecos[0].bairro.nome, NOME);
    // O complemento segue a regra de sempre (o bairro já é de verdade).
    const curto = await api('POST', '/cliente/enderecos', { token: c.token, corpo: { rua: 'Rua S', numero: '1', bairroId: ribeirao.id, complemento: 'ab', referencia: 'Perto da praça' } });
    assert.equal(curto.status, 201, JSON.stringify(curto.corpo));
    const pdv = (await api('GET', '/equipe/bairros', { token: tk.ana })).corpo.bairros.find((b) => b.id === ribeirao.id);
    assert.deepEqual(pdv, { id: ribeirao.id, nome: NOME, taxaCentavos: TAXA_RIBEIRAO, bairro: 'Centro', cidadeId: cidadeRibeirao.id, cidade: 'Ribeirão do Pinhal', outraCidade: true });
    const admin = (await api('GET', '/plataforma/bairros', { token: tk.admin })).corpo.bairros;
    assert.equal(admin.find((b) => b.id === ribeirao.id).rotulo, NOME);
    assert.equal(admin.find((b) => b.id === ribeirao.id).cidade.nome, 'Ribeirão do Pinhal');
    // O pedido guarda o nome com a cidade e o bairro.
    const r = await pedir(c);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const gravado = await prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id } });
    assert.equal(gravado.bairroNome, NOME);
    assert.equal(gravado.bairroId, ribeirao.id);
    // O ADMIN: cidade nova, o mesmo nome de bairro em outra cidade, nome repetido na mesma = 409.
    const nova = await api('POST', '/plataforma/cidades', { token: tk.admin, corpo: { nome: 'Santa Amélia', uf: 'pr' } });
    assert.equal(nova.status, 201, JSON.stringify(nova.corpo));
    assert.equal(nova.corpo.cidade.uf, 'PR');
    assert.equal((await api('POST', '/plataforma/cidades', { token: tk.admin, corpo: { nome: 'Santa Amélia' } })).corpo.erro.codigo, 'NOME_EM_USO');
    const centroSA = await api('POST', '/plataforma/bairros', { token: tk.admin, corpo: { nome: 'Centro', cidadeId: nova.corpo.cidade.id } });
    assert.equal(centroSA.status, 201, JSON.stringify(centroSA.corpo));
    assert.equal(centroSA.corpo.bairro.outraCidade, true);
    assert.equal((await api('POST', '/plataforma/bairros', { token: tk.admin, corpo: { nome: 'Centro', cidadeId: nova.corpo.cidade.id } })).corpo.erro.codigo, 'NOME_EM_USO');
    assert.equal((await api('POST', '/plataforma/bairros', { token: tk.admin, corpo: { nome: 'Novo', cidadeId: 999999 } })).corpo.erro.codigo, 'CIDADE_INVALIDA');
    assert.equal((await api('PATCH', `/plataforma/cidades/${sede.id}`, { token: tk.admin, corpo: { ativo: false } })).corpo.erro.codigo, 'SEDE_ATIVA');
    assert.equal((await api('GET', '/plataforma/cidades', { token: tk.dono })).status, 403);
    // A cidade nova não está ligada na loja: os bairros dela não aparecem; desativada = não liga.
    assert.ok(!(await api('GET', '/publico/lojas/cabana-boemia/bairros')).corpo.bairros.some((b) => b.id === centroSA.corpo.bairro.id));
    await api('PATCH', `/plataforma/cidades/${nova.corpo.cidade.id}`, { token: tk.admin, corpo: { ativo: false } });
    assert.equal((await api('PUT', `/retaguarda/bairros/cidades/${nova.corpo.cidade.id}`, { token: tk.dono, corpo: { ligada: true } })).corpo.erro.codigo, 'CIDADE_INVALIDA');
    assert.equal((await api('PUT', `/retaguarda/bairros/cidades/${sede.id}`, { token: tk.dono, corpo: { ligada: false } })).corpo.erro.codigo, 'CIDADE_DA_LOJA');
  });

  test('app novo (aditivo): a cidade nas listas do cliente e no endereço; o config com as outras cidades (faixa por cidade), o frete grátis, o só pelo app e o desconto', async () => {
    const sede = await prisma.cidade.findFirst({ where: { sede: true } });
    const daLoja = (await api('GET', '/publico/lojas/cabana-boemia/bairros')).corpo.bairros;
    assert.deepEqual(daLoja.find((b) => b.id === ribeirao.id), {
      id: ribeirao.id,
      nome: 'Centro · Ribeirão do Pinhal',
      taxaCentavos: TAXA_RIBEIRAO,
      bairro: 'Centro',
      cidadeId: cidadeRibeirao.id,
      cidade: 'Ribeirão do Pinhal',
      outraCidade: true,
    });
    assert.deepEqual(daLoja.find((b) => b.id === centro.id), { id: centro.id, nome: 'Centro', taxaCentavos: 700, bairro: 'Centro', cidadeId: sede.id, cidade: 'Abatiá' });
    // A cidade da loja primeiro.
    assert.equal(daLoja[0].cidadeId, sede.id);
    const c = await novoCliente();
    const [end] = (await api('GET', '/cliente/enderecos', { token: c.token })).corpo.enderecos;
    assert.equal(end.bairro.outraCidade, true);
    assert.equal(end.bairro.cidade, 'Ribeirão do Pinhal');
    assert.equal(end.bairro.taxaCentavos, TAXA_RIBEIRAO);

    // Config: motoboy próprio, sem desconto; uma linha por cidade.
    let config = (await api('GET', '/publico/lojas/cabana-boemia/config')).corpo;
    assert.deepEqual(config.outrasCidades, [{ id: cidadeRibeirao.id, nome: 'Ribeirão do Pinhal', taxaCentavos: TAXA_RIBEIRAO, taxaMaximaCentavos: TAXA_RIBEIRAO }]);
    assert.equal(config.freteGratisOutraCidade, false);
    assert.equal(config.outraCidadeSoPeloApp, false);
    assert.equal(config.descontoFrete, null);
    // Híbrida, com o frete grátis em outra cidade e o desconto ligado.
    await modo('HIBRIDO', { freteGratisOutraCidade: true });
    assert.equal((await ligarDesconto()).status, 200);
    config = (await api('GET', '/publico/config')).corpo;
    assert.equal(config.freteGratisOutraCidade, true);
    assert.equal(config.outraCidadeSoPeloApp, true);
    assert.deepEqual(config.descontoFrete, { valorCentavos: DESCONTO, compras: 2 });
    // A loja desligou a outra cidade: os campos da outra cidade somem; na híbrida fica só a marca do
    // pagamento por endereço.
    assert.equal((await api('PUT', `/retaguarda/bairros/cidades/${cidadeRibeirao.id}`, { token: tk.dono, corpo: { ligada: false } })).status, 200);
    try {
      config = (await api('GET', '/publico/config')).corpo;
      assert.equal(config.outraCidadeSoPeloApp, true);
      for (const campo of ['outrasCidades', 'freteGratisOutraCidade', 'descontoFrete']) assert.equal(campo in config, false, campo);
      await modo('PROPRIO');
      config = (await api('GET', '/publico/config')).corpo;
      for (const campo of ['outrasCidades', 'freteGratisOutraCidade', 'outraCidadeSoPeloApp', 'descontoFrete']) assert.equal(campo in config, false, campo);
    } finally {
      await api('PUT', `/retaguarda/bairros/cidades/${cidadeRibeirao.id}`, { token: tk.dono, corpo: { ligada: true } });
    }
  });

  test('loja híbrida: outra cidade só pelo app (app 4 é avisado para atualizar), bairro da cidade só na entrega, retirada e PDV livres', async () => {
    await modo('HIBRIDO');
    const fora = await novoCliente();
    const pv = await previa(fora);
    assert.deepEqual(pv.corpo.previa.formasPagamento, { naEntrega: [], online: ['PIX', 'CARTAO_ONLINE'] });
    const dinheiro = await pedir(fora);
    assert.equal(dinheiro.status, 422);
    assert.equal(dinheiro.corpo.erro.codigo, 'SOMENTE_ONLINE_OUTRA_CIDADE');
    assert.equal(dinheiro.corpo.erro.mensagem, 'Para Ribeirão do Pinhal, o pagamento é só pelo app (Pix ou cartão).');
    const app4 = await pedir(fora, { origem: undefined, formaPagamento: 'DEBITO' });
    assert.equal(app4.status, 422);
    assert.match(app4.corpo.erro.mensagem, /Atualize o app/);
    assert.equal((await pagarPix(fora)).pagamento.status, 'PENDENTE');
    // Bairro da cidade: só na entrega.
    const daqui = await novoCliente({ bairro: centro });
    assert.deepEqual((await previa(daqui)).corpo.previa.formasPagamento, { naEntrega: ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'], online: [] });
    const pix = await pedir(daqui, { pagamentoOnline: 'PIX' });
    assert.equal(pix.status, 422);
    assert.equal(pix.corpo.erro.codigo, 'SOMENTE_NA_ENTREGA');
    assert.equal(pix.corpo.erro.mensagem, 'Nesta loja o pagamento é na entrega.');
    assert.equal((await pedir(daqui, { formaPagamento: 'CREDITO' })).status, 201);
    // Retirada: todas as formas.
    const ret = await pedir(fora, { retirarNoBalcao: true, formaPagamento: 'DINHEIRO' });
    assert.equal(ret.status, 201, JSON.stringify(ret.corpo));
    // PDV: a loja decide.
    const pdv = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: fora.cliente.id, enderecoId: fora.endereco.id, itens: itens(), formaPagamento: 'DINHEIRO' } });
    assert.equal(pdv.status, 201, JSON.stringify(pdv.corpo));
    // Loja própria: nada muda (outra cidade aceita dinheiro).
    await modo('PROPRIO');
    assert.equal((await pedir(fora)).status, 201);
  });

  test('frete grátis da loja não vale em outra cidade (em nenhum modo); com a opção da loja, vale', async () => {
    await modo('PROPRIO', { freteGratisAtivo: true, freteGratisMinimoCentavos: 100 });
    const fora = await novoCliente();
    const pv = await previa(fora);
    assert.equal(pv.corpo.previa.taxaEntregaCentavos, TAXA_RIBEIRAO);
    assert.equal(pv.corpo.previa.freteGratis, null);
    const r = await pedir(fora);
    assert.equal(r.corpo.pedido.taxaEntregaCentavos, TAXA_RIBEIRAO);
    assert.equal((await previa(await novoCliente({ bairro: centro }))).corpo.previa.taxaEntregaCentavos, 0, 'na cidade continua grátis');
    // PDV também.
    const pdv = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: fora.cliente.id, enderecoId: fora.endereco.id, itens: itens(), formaPagamento: 'DINHEIRO' } });
    assert.equal(pdv.corpo.pedido.taxaEntregaCentavos, TAXA_RIBEIRAO);
    // Loja PLATAFORMA (tabela do Taaki) também.
    await modo('PLATAFORMA');
    assert.equal((await previa(fora)).corpo.previa.taxaEntregaCentavos, TAXA_RIBEIRAO);
    // Opção da loja (ADMIN): vale.
    assert.equal((await api('PATCH', '/plataforma/lojas/1', { token: tk.admin, corpo: { freteGratisOutraCidade: true } })).status, 200);
    assert.equal((await previa(fora)).corpo.previa.taxaEntregaCentavos, 0);
    assert.equal((await api('GET', '/equipe/cardapio', { token: tk.ana })).corpo.freteGratisOutraCidade, true);
  });

  test('desconto no frete: configuração do ADMIN, prévia com a linha verde, 1ª e 2ª compras, a 3ª sem; cancelar devolve', async () => {
    const r0 = await api('GET', '/plataforma/desconto-frete', { token: tk.admin });
    assert.deepEqual(r0.corpo.configuracao, { ativo: false, valorCentavos: DESCONTO, compras: 2 });
    assert.equal((await api('PUT', '/plataforma/desconto-frete', { token: tk.admin, corpo: { compras: 21 } })).status, 400);
    assert.equal((await api('PUT', '/plataforma/desconto-frete', { token: tk.dono, corpo: { ativo: true } })).status, 403);
    assert.equal((await ligarDesconto()).status, 200);
    const c = await novoCliente();
    const pv = (await previa(c)).corpo.previa;
    assert.equal(pv.taxaEntregaCentavos, TAXA_RIBEIRAO, 'a prévia mostra a taxa cheia');
    assert.deepEqual(pv.cupom, { nome: 'Desconto no frete (1ª de 2 compras)', descontoCentavos: DESCONTO });
    assert.equal(pv.totalCentavos, produto.precoCentavos + TAXA_RIBEIRAO - DESCONTO);
    assert.deepEqual(pv.descontoFrete, { nome: 'Desconto no frete (1ª de 2 compras)', descontoCentavos: DESCONTO, compra: 1, compras: 2 });
    const p1 = await pedir(c);
    assert.equal(p1.status, 201, JSON.stringify(p1.corpo));
    const b1 = await prisma.pedido.findUnique({ where: { id: p1.corpo.pedido.id } });
    assert.deepEqual([b1.taxaEntregaCentavos, b1.taxaEntregaCheiaCentavos, b1.descontoFreteCentavos, b1.descontoFreteCompra, b1.descontoFreteCompras], [1500, 2000, 500, 1, 2]);
    assert.equal((await previa(c)).corpo.previa.cupom.nome, 'Desconto no frete (2ª de 2 compras)');
    const p2 = await pedir(c);
    assert.equal(p2.status, 201);
    const pv3 = (await previa(c)).corpo.previa;
    assert.equal(pv3.cupom, null, 'a 3ª compra é sem desconto');
    assert.equal(pv3.taxaEntregaCentavos, TAXA_RIBEIRAO);
    // Cancelar a 2ª: volta a contar.
    assert.equal((await api('PATCH', `/equipe/pedidos/${p2.corpo.pedido.id}/cancelar`, { token: tk.ana })).status, 200);
    assert.equal((await previa(c)).corpo.previa.cupom.nome, 'Desconto no frete (2ª de 2 compras)');
    // A contagem é pelo telefone: o uso guarda só o HMAC dele.
    assert.match((await prisma.usoDescontoFrete.findFirst({ where: { pedidoId: p1.corpo.pedido.id } })).telefoneHash, /^[0-9a-f]{64}$/);
  });

  test('desconto no frete: só app, só outra cidade, nunca retirada, PDV nem telefone não verificado; o cupom de lançamento junto numa linha', async () => {
    await ligarDesconto();
    const c = await novoCliente();
    // App 4 (SITE): sem desconto.
    const site = await pedir(c, { origem: undefined });
    assert.equal(site.status, 201);
    assert.equal((await prisma.pedido.findUnique({ where: { id: site.corpo.pedido.id } })).descontoFreteCentavos, null);
    // Bairro da cidade: sem.
    assert.equal((await previa(await novoCliente({ bairro: centro }))).corpo.previa.descontoFrete, null);
    // Telefone não verificado: sem.
    assert.equal((await previa(await novoCliente({ verificado: false }))).corpo.previa.descontoFrete, null);
    // Retirada: sem.
    const pr = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), retirarNoBalcao: true, origem: 'APP' } });
    assert.equal(pr.corpo.previa.descontoFrete, null);
    // PDV: sem.
    const pdv = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: c.cliente.id, enderecoId: c.endereco.id, itens: itens(), formaPagamento: 'DINHEIRO' } });
    assert.equal((await prisma.pedido.findUnique({ where: { id: pdv.corpo.pedido.id } })).descontoFreteCentavos, null);
    // Cupom de lançamento ligado junto: uma linha só com os dois.
    await prisma.configuracaoPlataforma.update({
      where: { id: 1 },
      data: { cupomAtivo: true, cupomInicio: new Date('2026-11-01T00:00:00Z'), cupomFim: new Date('2026-12-31T00:00:00Z'), cupomExigirVerificado: true },
    });
    try {
      const novo = await novoCliente();
      const pv = (await previa(novo)).corpo.previa;
      assert.match(pv.cupom.nome, /^Cupom de lançamento: .* \+ Desconto no frete \(1ª de 2 compras\)$/);
      assert.equal(pv.cupom.descontoCentavos, pv.descontoCentavos);
      const r = await pedir(novo);
      assert.equal(r.status, 201, JSON.stringify(r.corpo));
    } finally {
      await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { cupomAtivo: false } });
    }
  });

  test('desconto no frete: dois pedidos ao mesmo tempo na última compra = só um leva (o outro vê o total novo)', async () => {
    await ligarDesconto({ compras: 1 });
    const c = await novoCliente();
    const pv = (await previa(c)).corpo.previa;
    const corpo = { itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: pv.totalCentavos, origem: 'APP', formaPagamento: 'DINHEIRO' };
    const [a, b] = await Promise.all([api('POST', '/cliente/pedidos', { token: c.token, corpo }), api('POST', '/cliente/pedidos', { token: c.token, corpo })]);
    const status = [a.status, b.status].sort();
    assert.deepEqual(status, [201, 409]);
    const perdeu = a.status === 409 ? a : b;
    assert.equal(perdeu.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.equal(perdeu.corpo.erro.detalhes.taxaEntregaCentavos, TAXA_RIBEIRAO);
    assert.equal(perdeu.corpo.erro.detalhes.cupom, null);
    assert.equal(await prisma.usoDescontoFrete.count({ where: { pedido: { clienteId: c.cliente.id } } }), 1);
  });

  test('livro-razão de ponta a ponta: PROPRIO (crédito), PLATAFORMA pelo Taaki (deve a taxa menos o desconto; entregador recebe a cheia), híbrida que chamou (débito e crédito); a visão do Taaki', async () => {
    await ligarDesconto({ compras: 10 });
    // PROPRIO em dinheiro.
    const a = await pedir(await novoCliente());
    assert.equal((await finalizar(a.corpo.pedido.id)).status, 200);
    assert.deepEqual(await lancamentos(a.corpo.pedido.id), [['CREDITO_DESCONTO_FRETE', -DESCONTO]]);
    // PLATAFORMA em dinheiro, entregue pelo Taaki.
    await modo('PLATAFORMA');
    const b = await pedir(await novoCliente());
    assert.equal(b.status, 201, JSON.stringify(b.corpo));
    const idB = b.corpo.pedido.id;
    const pb = await prisma.pedido.findUnique({ where: { id: idB } });
    assert.deepEqual([pb.taxaEntregaCentavos, pb.valorEntregadorCentavos, pb.descontoFreteCentavos], [1500, 2000, DESCONTO]);
    assert.equal((await api('PATCH', `/equipe/pedidos/${idB}/pronto`, { token: tk.ana })).status, 200);
    for (const n of ['aceitar', 'retirei', 'entregue']) assert.equal((await passo(idB, n)).status, 200, n);
    assert.equal((await finalizar(idB)).status, 200);
    assert.deepEqual(await lancamentos(idB), [['TAXA_ENTREGA_DINHEIRO', 1500]]);
    assert.equal((await prisma.lancamentoEntregador.findFirst({ where: { pedidoId: idB, tipo: 'GANHO' } })).valorCentavos, 2000);
    // PLATAFORMA pago online: a loja deve a taxa menos o desconto (R$ 15,00); com a trava de 50% do
    // valor cobrado (R$ 12,00 + R$ 15,00), R$ 13,50 vão no split e R$ 1,50 no complemento.
    const { id: idC, pagamento } = await pagarPix(await novoCliente());
    assert.equal(pagamento.valorPlataformaCentavos, 1350);
    assert.equal((await prisma.pedido.findUnique({ where: { id: idC } })).status, 'CONFIRMADO');
    assert.deepEqual(await lancamentos(idC), [['TAXA_ENTREGA_COMPLEMENTO', 150]]);
    // Híbrida que chamou (outra cidade = Pix pelo app): débito da tabela e crédito do desconto.
    await modo('HIBRIDO');
    await api('POST', '/retaguarda/hibrido/termo', { token: tk.dono, corpo: { versao: TERMO_HIBRIDO_VERSAO } });
    const { id: idD } = await pagarPix(await novoCliente());
    assert.equal((await api('PATCH', `/equipe/pedidos/${idD}/chamar-taaki`, { token: tk.ana, corpo: {} })).status, 200);
    for (const n of ['aceitar', 'retirei', 'entregue']) assert.equal((await passo(idD, n)).status, 200, n);
    assert.deepEqual(await lancamentos(idD), [['TAXA_ENTREGA_DINHEIRO', TAXA_RIBEIRAO], ['CREDITO_DESCONTO_FRETE', -DESCONTO]]);
    const fech = await api('GET', '/retaguarda/fechamento', { token: tk.dono });
    assert.ok(fech.corpo.semanaAtual.lancamentos.some((l) => l.tipo === 'CREDITO_DESCONTO_FRETE' && l.descricao === 'Desconto no frete pago pelo Taaki'));
    // Visão do Taaki do dia: o desconto à parte.
    const visao = await api('GET', '/plataforma/pagamentos-entregadores?dia=2026-11-14', { token: tk.admin });
    assert.equal(visao.corpo.visaoTaaki.descontoFreteCentavos, 2 * DESCONTO);
  });

  test('cliente não atendeu: a compra continua contando (em dinheiro e paga)', async () => {
    await ligarDesconto({ compras: 1 });
    await modo('PLATAFORMA');
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { esperaClienteNaoAtendeuMin: 1 } });
    for (const pago of [false, true]) {
      const c = await novoCliente();
      const id = pago ? (await pagarPix(c)).id : (await pedir(c)).corpo.pedido.id;
      assert.equal((await prisma.pedido.findUnique({ where: { id } })).descontoFreteCentavos, DESCONTO);
      assert.equal((await previa(c)).corpo.previa.descontoFrete, null, 'usou a única compra');
      assert.equal((await api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: tk.ana })).status, 200);
      for (const n of ['aceitar', 'retirei', 'cheguei']) assert.equal((await passo(id, n)).status, 200, n);
      agora = new Date(agora.getTime() + 2 * 60_000);
      assert.equal((await passo(id, 'nao-atendeu')).status, 200);
      assert.equal((await api('PATCH', `/equipe/pedidos/${id}/devolvido`, { token: tk.ana })).status, 200);
      assert.equal((await prisma.pedido.findUnique({ where: { id } })).status, pago ? 'FINALIZADO' : 'CANCELADO');
      assert.equal(await prisma.usoDescontoFrete.count({ where: { pedidoId: id } }), 1, pago ? 'pago: o uso fica' : 'dinheiro: o uso fica');
      assert.equal((await previa(c)).corpo.previa.descontoFrete, null, pago ? 'pago: não volta' : 'dinheiro: não volta');
    }
  });

  test('a compra volta a contar na recusa da loja e na expiração do pagamento', async () => {
    await ligarDesconto({ compras: 1 });
    // Recusa (aceite manual): volta.
    await modo('PROPRIO', { aceitePedidos: 'MANUAL' });
    try {
      const c = await novoCliente();
      const id = (await pedir(c)).corpo.pedido.id;
      assert.equal((await previa(c)).corpo.previa.descontoFrete, null);
      const r = await api('PATCH', `/equipe/pedidos/${id}/recusar`, { token: tk.ana, corpo: { motivo: 'PRODUTO_EM_FALTA' } });
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      assert.equal((await previa(c)).corpo.previa.descontoFrete?.compra, 1, 'recusa: volta');
    } finally {
      await prisma.loja.update({ where: { id: 1 }, data: { aceitePedidos: 'AUTOMATICO' } });
    }
    // Pix recusado pelo Mercado Pago (o pedido expira): volta.
    const c = await novoCliente();
    const r = await pedir(c, { pagamentoOnline: 'PIX' });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal((await previa(c)).corpo.previa.descontoFrete, null);
    const pagamento = await prisma.pagamento.findFirst({ where: { pedidoId: r.corpo.pedido.id } });
    mp.mudar(pagamento.mpPaymentId, { status: 'rejected' });
    await notificar(pagamento.mpPaymentId);
    assert.equal((await prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id } })).status, 'EXPIRADO');
    assert.equal((await previa(c)).corpo.previa.descontoFrete?.compra, 1, 'expiração: volta');
  });
});
