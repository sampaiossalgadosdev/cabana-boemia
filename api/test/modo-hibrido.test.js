/**
 * Modo HÍBRIDO (Lote A): a loja entrega com o motoboy dela e chama o entregador do Taaki pedido a
 * pedido. Compatibilidade (o app 4, o app 1.0.0 e o PDV 0.3.26 recebem uma loja própria), o termo do
 * dono, a chamada (taxa da tabela, maquininha com a confirmação, dois cliques), o que a loja deve no
 * acerto semanal (dinheiro e online), a maquininha pendente (trava do aceite, caixa), desistir e
 * chamar de novo sem bônus, status e bairro fora da tabela.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki, entregadorOnline } from './helpers/banco.js';
import { manifestoDoWebhook } from '../src/lib/mercadoPago.js';
import { AVISO_PAGAMENTO_NA_ENTREGA, TERMO_HIBRIDO_VERSAO } from '@restaurante/shared/hibrido';

const CHAVE_HEX = 'cd'.repeat(32);
const SEGREDO_WEBHOOK = 'segredo-do-webhook-do-hibrido';
const TOKEN_LOJA = 'APP_USR-token-da-loja-hibrida';
const CONTA_MP = '555000';
const SABADO_20H = new Date('2026-11-14T20:00:00-03:00'); // turno Lanches aberto
const DIA = '2026-11-14';
const TAXA_AREA = 700; // o que o cliente paga (área da loja)
const TAXA_TAAKI = 400; // tabela do Taaki: o que a loja deve quando chama

describe('modo HÍBRIDO e "Chamar entregador Taaki"', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tk = {};
  let produto;
  let centro;
  let semTabela;
  // Entrada de outra cidade (Lote B): na loja híbrida, o pagamento pelo app só vale nela.
  let ribeirao;
  let agora = SABADO_20H;
  let pagamentos;
  let motoboy;
  let tokenEntregador;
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
  };

  /** Mercado Pago falso. */
  const mp = {
    pagamentos: new Map(),
    proximoId: 70000,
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

  async function api(metodo, rota, { token, corpo, loja } = {}) {
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(loja && { 'x-loja': String(loja) }),
        ...(corpo !== undefined && { 'content-type': 'application/json' }),
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, texto, corpo: texto ? JSON.parse(texto) : null };
  }

  let seq = 0;
  async function novoCliente(bairro = centro) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const tel = `4396${String(400000 + ++seq * 13).slice(-6)}0`.slice(0, 11);
    const cliente = await prisma.cliente.create({
      data: { nome: `Cliente ${seq}`, email: `h${seq}@hibrido.test`, telefone: tel, criadoPorLojaId: 1, lojasVinculadas: { create: { lojaId: 1 } } },
    });
    const endereco = await prisma.endereco.create({
      data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua H', numero: '40', bairroId: bairro.id, principal: true },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const itens = () => [{ produtoId: produto.id, quantidade: 1 }];

  /** Pedido do app 1.0.0 (origem APP, total da prévia). */
  async function pedirPeloApp(c, extra = {}) {
    const p = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), enderecoId: c.endereco.id, origem: 'APP' } });
    assert.equal(p.status, 200, JSON.stringify(p.corpo));
    const corpo = { itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: p.corpo.previa.totalCentavos, origem: 'APP', ...extra };
    if (!corpo.pagamentoOnline && !corpo.formaPagamento) corpo.formaPagamento = 'DINHEIRO';
    const r = await api('POST', '/cliente/pedidos', { token: c.token, corpo });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.pedido.id;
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
    const id = await pedirPeloApp(c, { pagamentoOnline: 'PIX' });
    const pagamento = await prisma.pagamento.findFirst({ where: { pedidoId: id } });
    mp.mudar(pagamento.mpPaymentId, { status: 'approved', aprovadoEm: agora.toISOString() });
    await notificar(pagamento.mpPaymentId);
    assert.equal((await prisma.pedido.findUnique({ where: { id } })).status, 'CONFIRMADO');
    return { id, pagamento };
  }

  const chamar = (id, corpo = {}) => api('PATCH', `/equipe/pedidos/${id}/chamar-taaki`, { token: tk.ana, corpo });
  const previa = (id) => api('GET', `/equipe/pedidos/${id}/chamar-taaki`, { token: tk.ana });
  const passo = (id, nome, token = tokenEntregador) => api('POST', `/entregador/chamados/${id}/${nome}`, { token });
  const meus = async () => (await api('GET', '/entregador/chamados', { token: tokenEntregador })).corpo;
  const lancamentos = async (pedidoId) => (await prisma.lancamentoLoja.findMany({ where: { pedidoId }, orderBy: { id: 'asc' } })).map((l) => [l.tipo, l.valorCentavos]);
  const aceitarTermo = () => api('POST', '/retaguarda/hibrido/termo', { token: tk.dono, corpo: { versao: TERMO_HIBRIDO_VERSAO } });

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      ENV_ANTES[k] = process.env[k];
      process.env[k] = v;
    }
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    motoboy = await entregadorOnline(prisma);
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
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: TAXA_AREA });
    semTabela = await criarBairro(prisma, { nome: 'Sítio Longe', taxaCentavos: 900 });
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: TAXA_TAAKI, percentualEntregador: 100 });
    // Outra cidade (lote das cidades): o Centro de Ribeirão do Pinhal, com a cidade ligada pela loja.
    const cidadeRibeirao = await prisma.cidade.create({ data: { nome: 'Ribeirão do Pinhal' } });
    const centroRibeirao = await prisma.bairro.create({ data: { nome: 'Centro', cidadeId: cidadeRibeirao.id, outraCidade: true } });
    await prisma.areaEntrega.create({ data: { lojaId: 1, bairroId: centroRibeirao.id, taxaCentavos: TAXA_AREA } });
    await prisma.lojaCidade.create({ data: { lojaId: 1, cidadeId: cidadeRibeirao.id } });
    ribeirao = { id: centroRibeirao.id, nome: 'Centro · Ribeirão do Pinhal', taxaCentavos: TAXA_AREA };
    await usarTabelaTaaki(prisma, { bairroId: ribeirao.id, taxaCentavos: TAXA_TAAKI, percentualEntregador: 100 });
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@hibrido.test', senha: 'senha-da-ana' });
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@hibrido.test', senha: 'senha-do-dono' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@hibrido.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@hibrido.test');
    await prisma.conexaoMercadoPago.create({
      data: { lojaId: 1, mpUserId: CONTA_MP, accessTokenCifrado: cifrar(TOKEN_LOJA, Buffer.from(CHAVE_HEX, 'hex')), status: 'CONECTADA' },
    });

    pagamentos = criarServicoPagamentos({ mercadoPago: mp, log: { warn: () => {} } });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora, pagamentos }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
    tk = { ana: await login('ana@hibrido.test', 'senha-da-ana'), dono: await login('dono@hibrido.test', 'senha-do-dono'), admin: await login('admin@hibrido.test', 'senha-do-admin') };
    assert.equal((await api('POST', '/equipe/caixa/abrir', { token: tk.ana, corpo: { valorInicialCentavos: 10000 } })).status, 201);
  });

  beforeEach(async () => {
    agora = SABADO_20H;
    await prisma.chamadoEntrega.updateMany({ where: { status: { not: 'ENCERRADO' } }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    await prisma.chamadoEntrega.updateMany({ where: { dinheiroCentavos: { not: null }, dinheiroRecebidoEm: null, dinheiroLiberadoEm: null }, data: { dinheiroLiberadoEm: new Date(), dinheiroLiberadoPorId: motoboy.id } });
    await prisma.entregador.updateMany({ data: { online: true, motivoOffline: null, chamadoDisponivelDesde: null, recusasNoDia: 0 } });
    await prisma.loja.update({
      where: { id: 1 },
      data: { modoEntrega: 'HIBRIDO', pagamentoOnlineAtivo: true, freteGratisAtivo: false, freteGratisMinimoCentavos: null, aceitaRetirada: true },
    });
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

  test('compatibilidade: app 4, app 1.0.0 e PDV 0.3.26 recebem uma loja própria (nada de HIBRIDO), sem erro no split', async () => {
    // Ninguém online: numa loja própria isso não importa (o app não pode mostrar "sem entregadores").
    await prisma.entregador.updateMany({ data: { online: false, motivoOffline: 'MANUAL' } });
    // App 4 (sem a prévia, canal SITE): config e bairros da loja como motoboy próprio.
    for (const rota of ['/publico/config', '/publico/lojas/cabana-boemia/config', '/publico/bairros', '/publico/lojas/cabana-boemia/bairros', '/publico/lojas']) {
      const r = await api('GET', rota);
      assert.equal(r.status, 200, rota);
      assert.doesNotMatch(r.texto, /HIBRIDO/, `${rota} não manda o valor novo`);
    }
    const config = (await api('GET', '/publico/lojas/cabana-boemia/config')).corpo;
    assert.equal(config.entregadoresDisponiveis, true);
    assert.deepEqual(config.formasPagamento.naEntrega, ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO']);
    const bairros = (await api('GET', '/publico/lojas/cabana-boemia/bairros')).corpo.bairros;
    assert.equal(bairros.find((b) => b.nome === 'Centro').taxaCentavos, TAXA_AREA);
    const c = await novoCliente();
    // App 4: canal SITE, maquininha na entrega e a taxa da área.
    const site = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: produto.precoCentavos + TAXA_AREA, formaPagamento: 'DEBITO' },
    });
    assert.equal(site.status, 201, JSON.stringify(site.corpo));
    assert.equal(site.corpo.pedido.canal, 'SITE');
    assert.equal(site.corpo.pedido.taxaEntregaCentavos, TAXA_AREA);
    // App 1.0.0 no Centro: prévia de loja própria com as quatro formas na entrega e, pela regra do
    // Lote B (loja híbrida, bairro da cidade = só na entrega), sem o pagamento pelo app.
    const p = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), enderecoId: c.endereco.id, origem: 'APP' } });
    assert.equal(p.status, 200);
    assert.doesNotMatch(p.texto, /HIBRIDO/);
    assert.equal(p.corpo.previa.taxaEntregaCentavos, TAXA_AREA);
    assert.deepEqual(p.corpo.previa.formasPagamento, { naEntrega: ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'], online: [] });
    const dinheiro = await pedirPeloApp(c);
    // Entrada de outra cidade: só o pagamento pelo app (Pix, split zero).
    const fora = await novoCliente(ribeirao);
    const pf = await api('POST', '/cliente/pedidos/previa', { token: fora.token, corpo: { itens: itens(), enderecoId: fora.endereco.id, origem: 'APP' } });
    assert.equal(pf.status, 200);
    assert.doesNotMatch(pf.texto, /HIBRIDO/);
    assert.deepEqual(pf.corpo.previa.formasPagamento, { naEntrega: [], online: ['PIX', 'CARTAO_ONLINE'] });
    const { id: online, pagamento } = await pagarPix(fora);
    for (const id of [dinheiro, online]) {
      const banco = await prisma.pedido.findUnique({ where: { id } });
      assert.equal(banco.taxaEntregaCentavos, TAXA_AREA);
      assert.equal(banco.origemTaxaEntrega, null, 'nasce como motoboy próprio');
      assert.equal(banco.valorEntregadorCentavos, null);
    }
    assert.equal(pagamento.valorPlataformaCentavos, 0, 'o split não leva nada');
    assert.equal(mp.pagamentos.get(pagamento.mpPaymentId).dados.comissaoCentavos, 0);
    const historico = await api('GET', '/cliente/pedidos', { token: c.token });
    assert.doesNotMatch(historico.texto, /HIBRIDO/);
    // PDV 0.3.26 e o app do dono: PROPRIO, com o campo novo só aditivo.
    const cardapio = await api('GET', '/equipe/cardapio', { token: tk.ana });
    assert.equal(cardapio.corpo.modoEntrega, 'PROPRIO');
    assert.equal(cardapio.corpo.entregadoresDisponiveis, true);
    assert.equal(cardapio.corpo.chamaTaakiSobDemanda, true);
    assert.equal(cardapio.corpo.entregadoresTaakiDisponiveis, false);
    assert.deepEqual(cardapio.corpo.tabelaTaaki.map((b) => [b.nome, b.taxaCentavos]), [['Centro', TAXA_TAAKI], ['Centro · Ribeirão do Pinhal', TAXA_TAAKI]]);
    const rconfig = await api('GET', '/retaguarda/config', { token: tk.dono });
    assert.equal(rconfig.corpo.config.modoEntrega, 'PROPRIO');
    assert.equal(rconfig.corpo.config.chamaTaakiSobDemanda, true);
    // Frete do dono: o valor da loja (editável) e, em cada bairro, a taxa do Taaki (só leitura).
    const rb = await api('GET', '/retaguarda/bairros', { token: tk.dono });
    assert.equal(rb.corpo.tabelaDoTaaki, false);
    assert.equal(rb.corpo.modoEntrega, 'HIBRIDO');
    assert.equal(rb.corpo.podeCriarLocal, false, 'híbrida: só os bairros do Taaki');
    assert.deepEqual(rb.corpo.bairros.map((b) => [b.rotulo, b.taxaCentavos, b.taxaTaakiCentavos]), [
      ['Centro', TAXA_AREA, TAXA_TAAKI],
      ['Sítio Longe', 900, null],
      ['Centro · Ribeirão do Pinhal', TAXA_AREA, TAXA_TAAKI],
    ]);
    // Outras lojas: o campo novo é false.
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    assert.equal((await api('GET', '/equipe/cardapio', { token: tk.ana })).corpo.chamaTaakiSobDemanda, false);
    // A tela de Lojas do ADMIN vê o valor cru.
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'HIBRIDO' } });
    const lojas = await api('GET', '/plataforma/lojas', { token: tk.admin });
    assert.equal(lojas.corpo.lojas.find((l) => l.id === 1).modoEntrega, 'HIBRIDO');
  });

  test('termo: sem o aceite não chama; o ADMIN não aceita; versão velha recusada; o dono aceita (quem, quando, versão)', async () => {
    await prisma.loja.update({ where: { id: 1 }, data: { termoHibridoVersao: null, termoHibridoAceitoEm: null, termoHibridoAceitoPorId: null } });
    const c = await novoCliente();
    const id = await pedirPeloApp(c);
    const semTermo = await chamar(id);
    assert.equal(semTermo.status, 409);
    assert.equal(semTermo.corpo.erro.codigo, 'TERMO_HIBRIDO_PENDENTE');
    const termo = await api('GET', '/retaguarda/hibrido/termo', { token: tk.dono });
    assert.equal(termo.corpo.modoHibrido, true);
    assert.equal(termo.corpo.versao, TERMO_HIBRIDO_VERSAO);
    assert.equal(termo.corpo.aceito, null);
    assert.ok(termo.corpo.texto.length >= 3);
    const admin = await api('POST', '/retaguarda/hibrido/termo', { token: tk.admin, loja: 'cabana-boemia', corpo: { versao: TERMO_HIBRIDO_VERSAO } });
    assert.equal(admin.status, 403);
    const velha = await api('POST', '/retaguarda/hibrido/termo', { token: tk.dono, corpo: { versao: '2000-01-01' } });
    assert.equal(velha.status, 409);
    assert.equal(velha.corpo.erro.codigo, 'VERSAO_DESATUALIZADA');
    const ok = await aceitarTermo();
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
    assert.equal(ok.corpo.aceito.versao, TERMO_HIBRIDO_VERSAO);
    assert.equal(ok.corpo.aceito.por, 'Dono');
    assert.equal(ok.corpo.aceito.atual, true);
    const loja = await prisma.loja.findUnique({ where: { id: 1 } });
    assert.equal(loja.termoHibridoVersao, TERMO_HIBRIDO_VERSAO);
    assert.ok(loja.termoHibridoAceitoEm);
    assert.equal((await api('GET', '/equipe/cardapio', { token: tk.ana })).corpo.termoHibridoAceito, true);
    assert.equal((await chamar(id)).status, 200);
    // Loja que não é híbrida não aceita.
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    assert.equal((await aceitarTermo()).corpo.erro.codigo, 'SO_HIBRIDO');
  });

  test('chamar em dinheiro: o cliente paga a taxa da loja; o entregador recebe a da tabela; a loja deve a taxa da tabela com o número do pedido', async () => {
    await aceitarTermo();
    const c = await novoCliente();
    const id = await pedirPeloApp(c);
    const antes = await previa(id);
    assert.equal(antes.status, 200);
    assert.deepEqual(
      { podeChamar: antes.corpo.chamada.podeChamar, taxa: antes.corpo.chamada.taxaTaakiCentavos, ciencia: antes.corpo.chamada.precisaCiencia, ha: antes.corpo.chamada.entregadoresDisponiveis },
      { podeChamar: true, taxa: TAXA_TAAKI, ciencia: false, ha: true },
    );
    const r = await chamar(id);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pedido.entregaPlataforma, true);
    assert.equal(r.corpo.pedido.taxaTaakiCentavos, TAXA_TAAKI);
    assert.ok(r.corpo.pedido.taakiChamadoEm);
    assert.equal(r.corpo.pedido.chamado.status, 'DISPONIVEL');
    const banco = await prisma.pedido.findUnique({ where: { id } });
    assert.equal(banco.taxaEntregaCentavos, TAXA_AREA, 'o cliente continua com a taxa da loja');
    assert.equal(banco.origemTaxaEntrega, 'TABELA_TAAKI');
    assert.equal(banco.valorEntregadorCentavos + banco.valorPlataformaEntregaCentavos, TAXA_TAAKI);
    // O entregador vê o card com a taxa da tabela e entrega.
    const card = (await meus()).chamados.find((x) => x.pedidoId === id);
    assert.equal(card.valorEntregadorCentavos, TAXA_TAAKI);
    assert.equal(card.podeAceitar, true);
    assert.equal(card.motivo, undefined, 'dinheiro: sem aviso de maquininha');
    for (const n of ['aceitar', 'retirei', 'entregue']) assert.equal((await passo(id, n)).status, 200, n);
    const lista = await meus();
    assert.equal(lista.dinheiroPendente, true, 'dinheiro: a faixa de sempre');
    // A loja dá a baixa: lança a taxa da tabela, com a descrição do híbrido.
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    assert.deepEqual(await lancamentos(id), [['TAXA_ENTREGA_DINHEIRO', TAXA_TAAKI]]);
    const numero = (await prisma.pedido.findUnique({ where: { id } })).numeroDia;
    const fech = await api('GET', '/retaguarda/fechamento', { token: tk.dono });
    const linha = fech.corpo.semanaAtual.lancamentos.find((l) => l.pedido?.id === id);
    assert.equal(linha.descricao, `Entregador Taaki chamado pela loja (pedido nº ${numero})`);
    // Ganho do entregador no fechamento diário: a taxa da tabela.
    const ganho = await prisma.lancamentoEntregador.findFirst({ where: { pedidoId: id, tipo: 'GANHO' } });
    assert.equal(ganho.valorCentavos, TAXA_TAAKI);
  });

  test('com frete grátis da loja a loja continua devendo a taxa da tabela; dois cliques ao mesmo tempo = um chamado', async () => {
    await aceitarTermo();
    await prisma.loja.update({ where: { id: 1 }, data: { freteGratisAtivo: true, freteGratisMinimoCentavos: 100 } });
    const c = await novoCliente();
    const id = await pedirPeloApp(c);
    assert.equal((await prisma.pedido.findUnique({ where: { id } })).taxaEntregaCentavos, 0);
    const [a, b] = await Promise.all([chamar(id), chamar(id)]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(await prisma.chamadoEntrega.count({ where: { pedidoId: id } }), 1);
    const outra = await chamar(id);
    assert.equal(outra.status, 200, 'repetir devolve como está');
    for (const n of ['aceitar', 'retirei', 'entregue']) assert.equal((await passo(id, n)).status, 200, n);
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    assert.deepEqual(await lancamentos(id), [['TAXA_ENTREGA_DINHEIRO', TAXA_TAAKI]]);
  });

  test('pago online (Pix no app): o split não levou nada; entregue pelo Taaki, a loja deve a taxa da tabela no acerto', async () => {
    await aceitarTermo();
    // Pagamento pelo app na loja híbrida: só na entrada de outra cidade (regra do Lote B).
    const c = await novoCliente(ribeirao);
    const { id } = await pagarPix(c);
    assert.equal((await previa(id)).corpo.chamada.precisaCiencia, false);
    assert.equal((await chamar(id)).status, 200);
    const card = (await meus()).chamados.find((x) => x.pedidoId === id);
    assert.equal(card.pagoOnline, true);
    for (const n of ['aceitar', 'retirei', 'entregue']) assert.equal((await passo(id, n)).status, 200, n);
    const banco = await prisma.pedido.findUnique({ where: { id } });
    assert.equal(banco.status, 'FINALIZADO', 'pago: finaliza no "Entregue"');
    assert.deepEqual(await lancamentos(id), [['TAXA_ENTREGA_DINHEIRO', TAXA_TAAKI]]);
  });

  test('maquininha: sem a confirmação recusa; o card avisa antes do aceite; a observação; a trava até a baixa; a baixa no cartão, nunca dinheiro no caixa', async () => {
    await aceitarTermo();
    const c = await novoCliente();
    const id = await pedirPeloApp(c, { formaPagamento: 'DEBITO' });
    const total = (await prisma.pedido.findUnique({ where: { id } })).totalCentavos;
    const pv = (await previa(id)).corpo.chamada;
    assert.equal(pv.precisaCiencia, true);
    assert.equal(pv.aviso, AVISO_PAGAMENTO_NA_ENTREGA);
    const sem = await chamar(id);
    assert.equal(sem.status, 422);
    assert.equal(sem.corpo.erro.codigo, 'CIENCIA_OBRIGATORIA');
    assert.equal(sem.corpo.erro.mensagem, AVISO_PAGAMENTO_NA_ENTREGA);
    assert.equal(await prisma.chamadoEntrega.count({ where: { pedidoId: id } }), 0, 'nada criado');
    assert.equal((await chamar(id, { cientePagamentoNaEntrega: false })).status, 422);
    assert.equal((await chamar(id, { cientePagamentoNaEntrega: true })).status, 200);
    // Card antes do aceite: o aviso em vermelho, e dá para aceitar (ou recusar).
    const card = (await meus()).chamados.find((x) => x.pedidoId === id);
    assert.equal(card.podeAceitar, true);
    assert.equal(card.formaPagamento, 'DEBITO');
    assert.equal(card.motivo, `Levar a maquininha da loja e cobrar R$ ${(total / 100).toFixed(2).replace('.', ',')} no cartão`);
    assert.equal((await passo(id, 'aceitar')).status, 200);
    const aceito = (await meus()).aceitos.find((a) => a.pedidoId === id);
    assert.match(aceito.observacao, /^LEVAR A MAQUININHA: cobrar no cartão/);
    for (const n of ['retirei', 'entregue']) assert.equal((await passo(id, n)).status, 200, n);
    // Maquininha com ele: fora dos aceitos (sem a faixa "Leve R$ X à loja"), e a trava vale.
    const depois = await meus();
    assert.equal(depois.dinheiroPendente, false);
    assert.equal(depois.aceitos.some((a) => a.pedidoId === id), false);
    const numero = (await prisma.pedido.findUnique({ where: { id } })).numeroDia;
    const texto = `Devolva a maquininha da loja Cabana Boemia (pedido nº ${numero}) antes de aceitar outro pedido.`;
    const outro = await pedirPeloApp(await novoCliente());
    assert.equal((await chamar(outro)).status, 200);
    const cardOutro = (await meus()).chamados.find((x) => x.pedidoId === outro);
    assert.equal(cardOutro.podeAceitar, false);
    assert.equal(cardOutro.motivo, texto);
    const recusado = await passo(outro, 'aceitar');
    assert.equal(recusado.status, 409);
    assert.equal(recusado.corpo.erro.codigo, 'MAQUININHA_PENDENTE');
    assert.equal(recusado.corpo.erro.mensagem, texto);
    // Fora da contagem de disponíveis (o PDV avisa que não há entregador agora).
    assert.equal((await previa(outro)).corpo.chamada.entregadoresDisponiveis, false);
    // ADMIN: aparece como maquininha pendente.
    const pend = await api('GET', '/plataforma/entregas/dinheiro-pendente', { token: tk.admin });
    assert.equal(pend.corpo.pendentes.find((x) => x.pedidoId === id).pendencia, 'MAQUININHA');
    // A baixa com o PDV antigo (manda DINHEIRO): vale a forma do pedido; o caixa não ganha dinheiro.
    const caixaAntes = (await api('GET', `/retaguarda/caixas?data=${DIA}`, { token: tk.dono })).corpo.caixas[0];
    const baixa = await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } });
    assert.equal(baixa.status, 200, JSON.stringify(baixa.corpo));
    const final = await prisma.pedido.findUnique({ where: { id } });
    assert.equal(final.formaPagamento, 'DEBITO');
    const caixaDepois = (await api('GET', `/retaguarda/caixas?data=${DIA}`, { token: tk.dono })).corpo.caixas[0];
    assert.equal(caixaDepois.vendasDinheiroCentavos, caixaAntes.vendasDinheiroCentavos, 'nada entrou como dinheiro na gaveta');
    assert.equal(caixaDepois.esperadoCentavos, caixaAntes.esperadoCentavos);
    const debito = (x) => x.totaisPorForma.find((f) => f.forma === 'DEBITO')?.totalCentavos ?? 0;
    assert.equal(debito(caixaDepois) - debito(caixaAntes), total);
    assert.deepEqual(await lancamentos(id), [['TAXA_ENTREGA_DINHEIRO', TAXA_TAAKI]]);
    // Baixa dada: aceita de novo.
    assert.equal((await passo(outro, 'aceitar')).status, 200);
  });

  test('maquininha pendente: o "Liberar entregador" do ADMIN destrava; o "Finalizar pelo entregador" mantém o cartão', async () => {
    await aceitarTermo();
    const id = await pedirPeloApp(await novoCliente(), { formaPagamento: 'CREDITO' });
    assert.equal((await chamar(id, { cientePagamentoNaEntrega: true })).status, 200);
    for (const n of ['aceitar', 'retirei', 'entregue']) assert.equal((await passo(id, n)).status, 200, n);
    const outro = await pedirPeloApp(await novoCliente());
    await chamar(outro);
    assert.equal((await passo(outro, 'aceitar')).corpo.erro.codigo, 'MAQUININHA_PENDENTE');
    assert.equal((await api('POST', `/plataforma/entregas/${id}/liberar-dinheiro`, { token: tk.admin })).status, 200);
    assert.equal((await passo(outro, 'aceitar')).status, 200);
    // O ADMIN dá a baixa do primeiro pelo entregador: forma do pedido (crédito).
    assert.equal((await api('POST', `/plataforma/entregas/${id}/finalizar`, { token: tk.admin })).status, 200);
    assert.equal((await prisma.pedido.findUnique({ where: { id } })).formaPagamento, 'CREDITO');
  });

  test('desistir antes do aceite e chamar de novo: o mesmo chamado, sem bônus novo; finalizado sem entregador = nada a dever', async () => {
    await aceitarTermo();
    const id = await pedirPeloApp(await novoCliente());
    assert.equal((await chamar(id)).status, 200);
    // O único entregador recusa: o chamado reabre sozinho com o bônus (a regra de sempre).
    assert.equal((await passo(id, 'recusar')).status, 200);
    const comBonus = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
    assert.equal(comBonus.reaberturas, 1);
    assert.ok(comBonus.bonusCentavos > 0);
    // Desiste ("Entregar com motoboy da loja"): volta a motoboy próprio.
    const desistiu = await api('PATCH', `/equipe/pedidos/${id}/entrega-loja`, { token: tk.ana });
    assert.equal(desistiu.status, 200, JSON.stringify(desistiu.corpo));
    let banco = await prisma.pedido.findUnique({ where: { id } });
    assert.deepEqual(
      [banco.origemTaxaEntrega, banco.valorEntregadorCentavos, banco.taakiChamadoEm, banco.entregaPelaLojaEm],
      [null, null, null, null],
    );
    assert.equal(desistiu.corpo.pedido.entregaPlataforma, false);
    // Chamar de novo: o mesmo chamado, disponível, sem recusas e sem bônus novo.
    assert.equal((await chamar(id)).status, 200);
    const de_novo = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
    assert.equal(de_novo.status, 'DISPONIVEL');
    assert.equal(de_novo.reaberturas, comBonus.reaberturas);
    assert.equal(de_novo.bonusCentavos, comBonus.bonusCentavos);
    assert.equal(await prisma.recusaChamado.count({ where: { pedidoId: id } }), 0);
    assert.equal(await prisma.chamadoEntrega.count({ where: { pedidoId: id } }), 1);
    // Finalizado pela loja sem entregador do Taaki (ninguém aceitou): a chamada é desfeita, nada a dever.
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    banco = await prisma.pedido.findUnique({ where: { id } });
    assert.equal(banco.origemTaxaEntrega, null);
    assert.deepEqual(await lancamentos(id), []);
  });

  test('pago online, desistiu e a loja entregou: nenhum crédito (o split não levou a taxa)', async () => {
    await aceitarTermo();
    // Pagamento pelo app na loja híbrida: só na entrada de outra cidade (regra do Lote B).
    const { id } = await pagarPix(await novoCliente(ribeirao));
    assert.equal((await chamar(id)).status, 200);
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/entrega-loja`, { token: tk.ana })).status, 200);
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: tk.ana, corpo: {} })).status, 200);
    assert.deepEqual(await lancamentos(id), []);
  });

  test('Centro em dinheiro: entregue pelo Taaki, a loja deve a taxa da tabela no acerto; desistiu e a loja entregou, nenhum lançamento', async () => {
    await aceitarTermo();
    // Entregue pelo Taaki: a baixa do dinheiro lança a taxa da tabela (não a da área que o cliente pagou).
    const entregue = await pedirPeloApp(await novoCliente());
    assert.equal((await chamar(entregue)).status, 200);
    for (const n of ['aceitar', 'retirei', 'entregue']) assert.equal((await passo(entregue, n)).status, 200, n);
    assert.equal((await api('PATCH', `/equipe/pedidos/${entregue}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    assert.deepEqual(await lancamentos(entregue), [['TAXA_ENTREGA_DINHEIRO', TAXA_TAAKI]]);
    const fech = await api('GET', '/retaguarda/fechamento', { token: tk.dono });
    assert.ok(fech.corpo.semanaAtual.lancamentos.some((l) => l.pedido?.id === entregue && l.descricao.startsWith('Entregador Taaki chamado pela loja')));
    // Desistiu antes do aceite e entregou com o motoboy dela: nada a dever e nenhum crédito.
    const desistiu = await pedirPeloApp(await novoCliente());
    assert.equal((await chamar(desistiu)).status, 200);
    assert.equal((await api('PATCH', `/equipe/pedidos/${desistiu}/entrega-loja`, { token: tk.ana })).status, 200);
    assert.equal((await api('PATCH', `/equipe/pedidos/${desistiu}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    assert.deepEqual(await lancamentos(desistiu), []);
  });

  test('não chama: saiu com o motoboy, retirada, bairro fora da tabela, loja própria ou da plataforma; sem entregador online chama com o aviso', async () => {
    await aceitarTermo();
    // Saiu para entrega.
    const saiu = await pedirPeloApp(await novoCliente());
    assert.equal((await api('PATCH', `/equipe/pedidos/${saiu}/status`, { token: tk.ana, corpo: { status: 'SAIU_ENTREGA' } })).status, 200);
    assert.equal((await chamar(saiu)).corpo.erro.codigo, 'SAIU_PARA_ENTREGA');
    // Retirada no balcão.
    const c = await novoCliente();
    const pr = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), retirarNoBalcao: true, origem: 'APP' } });
    const ret = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), retirarNoBalcao: true, totalEsperadoCentavos: pr.corpo.previa.totalCentavos, origem: 'APP', formaPagamento: 'DINHEIRO' },
    });
    assert.equal(ret.status, 201, JSON.stringify(ret.corpo));
    assert.equal((await chamar(ret.corpo.pedido.id)).corpo.erro.codigo, 'SEM_ENTREGA');
    // Bairro fora da tabela: a prévia diz o motivo e a rota recusa.
    const longe = await pedirPeloApp(await novoCliente(semTabela));
    const pv = (await previa(longe)).corpo.chamada;
    assert.equal(pv.podeChamar, false);
    assert.equal(pv.codigo, 'BAIRRO_FORA_DA_TABELA');
    assert.match(pv.mensagem, /Sítio Longe não está na tabela do Taaki/);
    assert.equal((await chamar(longe)).corpo.erro.codigo, 'BAIRRO_FORA_DA_TABELA');
    // Sem entregador online: chama assim mesmo (a prévia avisa).
    await prisma.entregador.updateMany({ data: { online: false, motivoOffline: 'MANUAL' } });
    const vazio = await pedirPeloApp(await novoCliente());
    assert.equal((await previa(vazio)).corpo.chamada.entregadoresDisponiveis, false);
    assert.equal((await chamar(vazio)).status, 200);
    // Loja própria e loja da plataforma não chamam por aqui.
    const proprio = await pedirPeloApp(await novoCliente());
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    assert.equal((await chamar(proprio)).corpo.erro.codigo, 'SO_HIBRIDO');
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA' } });
    assert.equal((await chamar(proprio)).corpo.erro.codigo, 'SO_HIBRIDO');
  });

  test('ADMIN põe a loja em HÍBRIDO pela rota de Lojas (valor cru); a lista traz o termo', async () => {
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    const r = await api('PATCH', '/plataforma/lojas/1', { token: tk.admin, corpo: { modoEntrega: 'HIBRIDO' } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal((await prisma.loja.findUnique({ where: { id: 1 } })).modoEntrega, 'HIBRIDO');
    await aceitarTermo();
    const loja = (await api('GET', '/plataforma/lojas', { token: tk.admin })).corpo.lojas.find((l) => l.id === 1);
    assert.equal(loja.termoHibrido.atual, true);
    assert.equal(loja.mercadoPago.status, 'CONECTADA');
    // O dono não troca o modo.
    assert.equal((await api('PATCH', '/plataforma/lojas/1', { token: tk.dono, corpo: { modoEntrega: 'PROPRIO' } })).status, 403);
  });
});
