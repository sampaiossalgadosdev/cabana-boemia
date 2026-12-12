/**
 * Aceite manual dos pedidos do cliente (app e site), por loja: o pedido entra AGUARDANDO_ACEITE
 * sem impressão; a loja aceita (impressão e o fluxo normal) ou recusa com o motivo (estorno total
 * no pago online, cupom de volta); 15 min sem resposta = cancelado sozinho (SEM_RESPOSTA, alerta
 * para o ADMIN); push ao cliente no aceite, na recusa e no prazo. A loja em aceite automático
 * continua exatamente como antes. Mercado Pago e push sempre FALSOS.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki, entregadorOnline } from './helpers/banco.js';
import { manifestoDoWebhook } from '../src/lib/mercadoPago.js';

const CHAVE_HEX = 'ab'.repeat(32);
const SEGREDO_WEBHOOK = 'segredo-do-webhook-do-aceite-manual';
const TOKEN_LOJA = 'APP_USR-token-da-loja-aceite';
const CONTA_MP = '888000';
const SABADO_20H = new Date('2026-11-14T20:00:00-03:00'); // turno Lanches aberto
const PINO_LOJA = { latitude: -23.3049, longitude: -50.3133 };
const PINO_CLIENTE = { latitude: -23.31, longitude: -50.32 };
const MINUTO = 60_000;
const INICIO_CUPOM = new Date('2026-11-01T00:00:00-03:00');
const FIM_CUPOM = new Date('2026-12-31T00:00:00-03:00');

const tsDe = (instante) => String(Math.floor(instante.getTime() / 1000));
function assinar({ dataId, requestId, ts }) {
  const v1 = createHmac('sha256', SEGREDO_WEBHOOK).update(manifestoDoWebhook({ dataId, requestId, ts })).digest('hex');
  return `ts=${ts},v1=${v1}`;
}

describe('aceite manual dos pedidos (loja em MANUAL)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tk = {};
  let produto;
  let centro;
  let agora = SABADO_20H;
  let pagamentos;
  let eventos = [];
  let pushes = [];
  let invalidosPush = [];
  let pararEventos;
  const avisos = [];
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

  /** Mercado Pago falso: Pix, consulta, cancelamento e estorno (sempre aprovado). */
  const mp = {
    chamadas: [],
    pagamentos: new Map(),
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
      mp.pagamentos.set(id, { r });
      return { ...r };
    },
    async consultarPagamento(token, id) {
      mp.chamadas.push({ tipo: 'consultar', token, id });
      return { ...mp.pagamentos.get(String(id)).r };
    },
    async cancelarPagamento(token, id) {
      mp.chamadas.push({ tipo: 'cancelar', token, id });
      mp.mudar(id, { status: 'cancelled' });
      return { ...mp.pagamentos.get(String(id)).r };
    },
    async estornar(token, id, dados) {
      mp.chamadas.push({ tipo: 'estornar', token, id, dados });
      const p = mp.pagamentos.get(String(id));
      const valor = dados.valorCentavos ?? p.r.valorCentavos - p.r.valorReembolsadoCentavos;
      const refund = { id: `r-${mp.chamadas.length}`, status: 'approved', valorCentavos: valor };
      p.refunds = [...(p.refunds ?? []), refund];
      const reembolsado = p.r.valorReembolsadoCentavos + valor;
      mp.mudar(id, { valorReembolsadoCentavos: reembolsado, status: reembolsado >= p.r.valorCentavos ? 'refunded' : 'approved' });
      return { ...refund };
    },
    async consultarEstorno(token, id, refundId) {
      return { ...mp.pagamentos.get(String(id)).refunds.find((e) => e.id === refundId) };
    },
    mudar(id, dados) {
      const p = mp.pagamentos.get(String(id));
      p.r = { ...p.r, ...dados };
    },
  };
  const chamadasDe = (tipo) => mp.chamadas.filter((c) => c.tipo === tipo);

  const mapas = {
    async distanciaDoPedido({ loja, destino }) {
      return {
        latitudeLoja: loja?.latitude ?? null,
        longitudeLoja: loja?.longitude ?? null,
        latitudeEntrega: destino?.latitude ?? null,
        longitudeEntrega: destino?.longitude ?? null,
        distanciaMetros: loja && destino ? 3200 : null,
        distanciaOrigem: loja && destino ? 'ROTA' : null,
      };
    },
  };

  async function api(metodo, rota, { token, corpo } = {}) {
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(corpo !== undefined && { 'content-type': 'application/json' }) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  let seq = 0;
  async function novoCliente({ verificado = false } = {}) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const tel = `4397${String(300000 + ++seq * 17).slice(-6)}0`.slice(0, 11);
    const cliente = await prisma.cliente.create({
      data: { nome: `Cliente ${seq}`, email: `aceite${seq}@teste.com`, telefone: tel, telefoneVerificado: verificado, telefoneVerificadoEm: verificado ? agora : null },
    });
    const endereco = await prisma.endereco.create({
      data: { complemento: 'Casa azul', referencia: 'Perto da praça', clienteId: cliente.id, rua: 'Rua C', numero: '30', bairroId: centro.id, principal: true, ...PINO_CLIENTE },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const itens = () => [{ produtoId: produto.id, quantidade: 1 }];

  async function pedir(c, extra = {}) {
    const origem = extra.origem === null ? undefined : (extra.origem ?? 'APP');
    const p = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), enderecoId: c.endereco.id, ...(origem && { origem }) } });
    assert.equal(p.status, 200, JSON.stringify(p.corpo));
    const { origem: _o, ...resto } = extra;
    const corpo = { itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: p.corpo.previa.totalCentavos, ...(origem && { origem }), ...resto };
    if (!corpo.pagamentoOnline && !corpo.formaPagamento) corpo.formaPagamento = 'DINHEIRO';
    const r = await api('POST', '/cliente/pedidos', { token: c.token, corpo });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.pedido;
  }

  async function notificar(mpPaymentId) {
    const requestId = `req-ac-${++seq}`;
    const corpo = { id: Number(`${Date.now()}${seq}`.slice(-12)), type: 'payment', action: 'payment.updated', user_id: Number(CONTA_MP), data: { id: String(mpPaymentId) } };
    const res = await fetch(`${base}/mercadopago/webhook?data.id=${mpPaymentId}&type=payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': assinar({ dataId: mpPaymentId, requestId, ts: tsDe(agora) }), 'x-request-id': requestId },
      body: JSON.stringify(corpo),
    });
    assert.equal(res.status, 200);
    await pagamentos.aguardarProcessamentos();
  }

  /** Pedido pago por Pix e aprovado. */
  async function pedidoPago(c) {
    const p = await pedir(c, { pagamentoOnline: 'PIX' });
    const { mpPaymentId } = (await noBanco(p.id)).pagamentos[0];
    mp.mudar(mpPaymentId, { status: 'approved', aprovadoEm: agora.toISOString() });
    await notificar(mpPaymentId);
    return { id: p.id, mpPaymentId };
  }

  const noBanco = (id) => prisma.pedido.findUnique({ where: { id }, include: { pagamentos: { include: { estornos: true } }, impressoes: true } });
  const estoquePao = async () => (await prisma.insumo.findFirst({ where: { nome: 'Pão de lanche', lojaId: 1 } })).estoque;
  const daEquipe = async (id, status = 'todos') =>
    (await api('GET', `/equipe/pedidos?dataRef=2026-11-14&status=${status}`, { token: tk.ana })).corpo.pedidos.find((p) => p.id === id);
  const doCliente = async (c, id) => (await api('GET', `/cliente/pedidos/${id}`, { token: c.token })).corpo.pedido;
  const recusar = (id, motivo, token = tk.ana) => api('PATCH', `/equipe/pedidos/${id}/recusar`, { token, corpo: motivo === undefined ? {} : { motivo } });
  const aceitar = (id, token = tk.ana) => api('PATCH', `/equipe/pedidos/${id}/aceitar`, { token, corpo: {} });
  const eventosDe = (nome) => eventos.filter((e) => e.evento === nome);
  const pushesDe = (pedidoId) => pushes.filter((m) => m.data?.pedidoId === pedidoId);
  const manual = () => prisma.loja.update({ where: { id: 1 }, data: { aceitePedidos: 'MANUAL' } });
  async function comAparelho(c, token = `ExponentPushToken[cliente-${c.cliente.id}]`) {
    const r = await api('PUT', '/cliente/aparelho', { token: c.token, corpo: { token, plataforma: 'android' } });
    assert.equal(r.status, 204, JSON.stringify(r.corpo));
    return token;
  }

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
    const usuarios = await import('../src/services/usuario.service.js');
    const { criarServicoPagamentos } = await import('../src/services/pagamento.service.js');
    const { cifrar } = await import('../src/lib/cifra.js');
    const { aoEmitirParaEquipe } = await import('../src/lib/eventos.js');
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush({
      async enviar(mensagens) {
        pushes.push(...mensagens);
        const invalidos = mensagens.map((m) => m.to).filter((t) => invalidosPush.includes(t));
        return { enviados: mensagens.length - invalidos.length, invalidos };
      },
    });

    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer', lojaId: 1 } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 500 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@aceite.test', senha: 'senha-da-ana' });
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@aceite.test', senha: 'senha-do-dono' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@aceite.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@aceite.test');
    await prisma.conexaoMercadoPago.create({
      data: { lojaId: 1, mpUserId: CONTA_MP, accessTokenCifrado: cifrar(TOKEN_LOJA, Buffer.from(CHAVE_HEX, 'hex')), status: 'CONECTADA' },
    });

    pagamentos = criarServicoPagamentos({ mercadoPago: mp, log: { warn: (m) => avisos.push(String(m)) } });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora, mapas, pagamentos }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
    tk = { ana: await login('ana@aceite.test', 'senha-da-ana'), dono: await login('dono@aceite.test', 'senha-do-dono'), admin: await login('admin@aceite.test', 'senha-do-admin') };
    pararEventos = aoEmitirParaEquipe((evento, dados, lojaId) => eventos.push({ evento, dados, lojaId }));
  });

  beforeEach(async () => {
    agora = SABADO_20H;
    eventos = [];
    pushes = [];
    invalidosPush = [];
    // Pedidos de testes anteriores que ficaram esperando o aceite não entram no prazo dos próximos.
    await prisma.pedido.updateMany({ where: { status: 'AGUARDANDO_ACEITE' }, data: { status: 'CANCELADO', canceladoEm: agora } });
    await prisma.loja.update({
      where: { id: 1 },
      data: { aceitePedidos: 'AUTOMATICO', modoEntrega: 'PLATAFORMA', ...PINO_LOJA, pagamentoOnlineAtivo: true, aceitaRetirada: true, freteGratisAtivo: false, freteGratisMinimoCentavos: null },
    });
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 500, percentualEntregador: 100 });
  });

  after(async () => {
    pararEventos?.();
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush(null);
    await new Promise((resolve) => servidor?.close(resolve) ?? resolve());
    for (const [k, v] of Object.entries(ENV_ANTES)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test('ADMIN escolhe o aceite da loja (padrão automático); o DONO não muda; valor inválido = 400', async () => {
    const lista = await api('GET', '/plataforma/lojas', { token: tk.admin });
    assert.equal(lista.corpo.lojas.find((l) => l.id === 1).aceitePedidos, 'AUTOMATICO');
    assert.equal((await api('PATCH', '/plataforma/lojas/1', { token: tk.admin, corpo: { aceitePedidos: 'TALVEZ' } })).status, 400);
    assert.equal((await api('PATCH', '/plataforma/lojas/1', { token: tk.dono, corpo: { aceitePedidos: 'MANUAL' } })).status, 403);
    const r = await api('PATCH', '/plataforma/lojas/1', { token: tk.admin, corpo: { aceitePedidos: 'MANUAL' } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.loja.aceitePedidos, 'MANUAL');
    // Loja criada pelo ADMIN nasce no automático.
    const nova = await api('POST', '/plataforma/lojas', { token: tk.admin, corpo: { slug: 'loja-do-aceite', nome: 'Loja do aceite' } });
    assert.equal(nova.status, 201, JSON.stringify(nova.corpo));
    assert.equal(nova.corpo.loja.aceitePedidos, 'AUTOMATICO');
  });

  test('loja em automático: pedido do app entra CONFIRMADO e imprime na hora, como sempre', async () => {
    const c = await novoCliente();
    const p = await pedir(c);
    const b = await noBanco(p.id);
    assert.equal(b.status, 'CONFIRMADO');
    assert.equal(b.aceiteManual, false);
    assert.equal(b.aceiteAte, null);
    assert.equal(b.impressoes.filter((t) => t.tipo === 'PEDIDO').length, 1);
    assert.equal(eventosDe('impressao:nova').length, 1);
    assert.equal(p.etapa, 'AGUARDANDO_LOJA');
    assert.equal(p.aceiteAte, null);
    assert.equal(p.motivoRecusa, null);
  });

  test('loja em manual: pedido em dinheiro espera o aceite (15 min), sem impressão; equipe vê e só aceita ou recusa', async () => {
    await manual();
    const c = await novoCliente();
    const pao = await estoquePao();
    const p = await pedir(c);
    assert.equal(p.status, 'AGUARDANDO_ACEITE');
    assert.equal(p.etapa, 'AGUARDANDO_ACEITE');
    assert.equal(new Date(p.aceiteAte).getTime(), agora.getTime() + 15 * MINUTO);
    assert.ok(Number.isInteger(p.numeroDia));
    const b = await noBanco(p.id);
    assert.equal(b.aceiteManual, true);
    assert.equal(b.impressoes.length, 0);
    assert.equal(await estoquePao(), pao - 1, 'o estoque fica reservado');
    assert.equal(eventosDe('pedido:novo').length, 1, 'o PDV recebe para tocar o som');
    assert.equal(eventosDe('impressao:nova').length, 0);
    // A equipe vê na lista "abertos" e na de todos.
    assert.equal((await daEquipe(p.id, 'abertos'))?.status, 'AGUARDANDO_ACEITE');
    // Nada além de aceitar ou recusar.
    assert.equal((await api('PATCH', `/equipe/pedidos/${p.id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 409);
    assert.equal((await api('PATCH', `/equipe/pedidos/${p.id}/status`, { token: tk.ana, corpo: { status: 'EM_PREPARO' } })).status, 409);
    assert.equal((await api('PATCH', `/equipe/pedidos/${p.id}/pronto`, { token: tk.ana, corpo: {} })).status, 409);
    const cancelar = await api('PATCH', `/equipe/pedidos/${p.id}/cancelar`, { token: tk.ana, corpo: {} });
    assert.equal(cancelar.status, 409);
    assert.equal(cancelar.corpo.erro.codigo, 'RECUSAR_COM_MOTIVO');
    // O cliente acompanha o pedido.
    assert.equal((await doCliente(c, p.id)).etapa, 'AGUARDANDO_ACEITE');
    assert.equal((await api('GET', `/cliente/pedidos/${p.id}`, { token: (await novoCliente()).token })).status, 404);
    assert.equal((await api('GET', '/cliente/pedidos/ultimo', { token: c.token })).status, 200, 'a rota do último pedido continua');
  });

  test('aceitar: vira CONFIRMADO, só então imprime (ticket e ilhas), avisa o cliente; repetir não imprime de novo', async () => {
    await manual();
    const c = await novoCliente();
    await comAparelho(c);
    const p = await pedir(c);
    eventos = [];
    const r = await aceitar(p.id);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pedido.status, 'CONFIRMADO');
    const b = await noBanco(p.id);
    assert.equal(b.aceitoEm, null, 'em dinheiro o aceite é o próprio status');
    assert.equal(b.impressoes.filter((t) => t.tipo === 'PEDIDO').length, 1);
    assert.equal(eventosDe('impressao:nova').length, 1);
    assert.equal(eventosDe('pedido:atualizado').length, 1);
    await new Promise((r2) => setTimeout(r2, 50));
    const [push] = pushesDe(p.id);
    assert.equal(push.title, 'Pedido aceito');
    assert.match(push.body, new RegExp(`aceitou seu pedido nº ${p.numeroDia}`));
    assert.equal(push.channelId, 'avisos');
    assert.deepEqual(push.data, { tipo: 'pedido-cliente', pedidoId: p.id, evento: 'ACEITO' });
    assert.equal((await doCliente(c, p.id)).etapa, 'AGUARDANDO_LOJA');
    // Repetir: devolve como está.
    const de_novo = await aceitar(p.id);
    assert.equal(de_novo.status, 200);
    assert.equal((await noBanco(p.id)).impressoes.filter((t) => t.tipo === 'PEDIDO').length, 1);
    // Recusar depois do aceite = 409 PEDIDO_JA_ACEITO.
    const tarde = await recusar(p.id, 'OUTRO');
    assert.equal(tarde.status, 409);
    assert.equal(tarde.corpo.erro.codigo, 'PEDIDO_JA_ACEITO');
    // Segue o fluxo normal: finaliza com caixa aberto.
    await api('POST', '/equipe/caixa/abrir', { token: tk.ana, corpo: { valorInicialCentavos: 0 } });
    assert.equal((await api('PATCH', `/equipe/pedidos/${p.id}/status`, { token: tk.ana, corpo: { status: 'EM_PREPARO' } })).status, 200);
  });

  test('recusar em dinheiro: motivo obrigatório; cancelado com o motivo, sem cupom de cancelamento, estoque de volta, push ao cliente', async () => {
    await manual();
    const c = await novoCliente();
    await comAparelho(c);
    const pao = await estoquePao();
    const p = await pedir(c);
    assert.equal((await recusar(p.id)).status, 400);
    assert.equal((await recusar(p.id, 'SEM_RESPOSTA')).status, 400, 'o motivo do prazo é só do sistema');
    const r = await recusar(p.id, 'LOJA_FECHANDO');
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pedido.status, 'CANCELADO');
    assert.equal(r.corpo.pedido.motivoRecusa, 'LOJA_FECHANDO');
    const b = await noBanco(p.id);
    assert.ok(b.recusadoEm);
    assert.equal(b.impressoes.length, 0, 'nada foi impresso, nada a cancelar no papel');
    assert.equal(await estoquePao(), pao);
    await new Promise((r2) => setTimeout(r2, 50));
    const [push] = pushesDe(p.id);
    assert.equal(push.title, 'Pedido recusado');
    assert.match(push.body, /Recusado pela loja: a loja está fechando\./);
    const doC = await doCliente(c, p.id);
    assert.equal(doC.etapa, 'RECUSADO');
    assert.equal(doC.motivoRecusa, 'LOJA_FECHANDO');
    assert.equal((await recusar(p.id, 'OUTRO')).corpo.erro.codigo, 'PEDIDO_ENCERRADO');
    // Outra loja não recusa (404).
    assert.equal((await aceitar(999999)).status, 404);
  });

  test('Pix em manual: espera o aceite depois da aprovação; recusar estorna o total e devolve o cupom de lançamento', async () => {
    await manual();
    const cfg = await api('PUT', '/plataforma/cupom-lancamento', {
      token: tk.admin,
      corpo: { ativo: true, inicio: INICIO_CUPOM.toISOString(), fim: FIM_CUPOM.toISOString(), percentual: 7, tetoCentavos: 300, exigirVerificado: true, orcamentoCentavos: null },
    });
    assert.equal(cfg.status, 200, JSON.stringify(cfg.corpo));
    try {
      const c = await novoCliente({ verificado: true });
      await comAparelho(c);
      const criado = await pedir(c, { pagamentoOnline: 'PIX' });
      assert.equal(criado.status, 'AGUARDANDO_PAGAMENTO');
      assert.ok(criado.cupomLancamento, 'primeira compra com o cupom');
      agora = new Date(SABADO_20H.getTime() + 3 * MINUTO); // aprovado 3 min depois
      const { mpPaymentId } = (await noBanco(criado.id)).pagamentos[0];
      mp.mudar(mpPaymentId, { status: 'approved', aprovadoEm: agora.toISOString() });
      await notificar(mpPaymentId);
      let b = await noBanco(criado.id);
      assert.equal(b.status, 'AGUARDANDO_ACEITE');
      assert.equal(b.aceiteAte.getTime(), agora.getTime() + 15 * MINUTO, 'o prazo conta da aprovação');
      assert.equal(b.impressoes.length, 0);
      assert.equal(eventosDe('impressao:nova').length, 0);
      const doC = await doCliente(c, criado.id);
      assert.equal(doC.podeCancelar, true, 'pago e esperando: o cliente cancela como hoje');
      assert.equal((await daEquipe(criado.id)).pagamentoOnline.situacao, 'PAGO');

      const r = await recusar(criado.id, 'PRODUTO_EM_FALTA');
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      b = await noBanco(criado.id);
      assert.equal(b.status, 'CANCELADO');
      assert.equal(b.motivoRecusa, 'PRODUTO_EM_FALTA');
      assert.equal(b.impressoes.length, 0);
      assert.equal(chamadasDe('estornar').length, 1);
      assert.equal(chamadasDe('estornar')[0].dados.valorCentavos ?? null, null, 'estorno total');
      assert.equal(b.pagamentos[0].status, 'REEMBOLSADO');
      assert.equal(b.pagamentos[0].estornos[0].motivo, 'Recusado pela loja: produto em falta');
      assert.equal(await prisma.usoCupomLancamento.count({ where: { pedidoId: criado.id } }), 0, 'o cupom volta');
      await new Promise((r2) => setTimeout(r2, 50));
      assert.match(pushesDe(criado.id)[0].body, /O valor volta para você pelo Mercado Pago\./);
      assert.equal((await doCliente(c, criado.id)).pagamentoOnline.situacao, 'ESTORNADO');
      // O cupom vale de novo: a próxima compra do mesmo cliente recebe o desconto.
      const segundo = await pedir(c);
      assert.ok(segundo.cupomLancamento, 'pode usar o cupom de novo');
    } finally {
      await api('PUT', '/plataforma/cupom-lancamento', { token: tk.admin, corpo: { ativo: false } });
    }
  });

  test('Pix em manual aceito: aceitoEm preenchido e, depois, a loja não cancela (como o aceite de hoje)', async () => {
    await manual();
    const c = await novoCliente();
    const { id } = await pedidoPago(c);
    assert.equal((await noBanco(id)).status, 'AGUARDANDO_ACEITE');
    const r = await aceitar(id);
    assert.equal(r.status, 200);
    const b = await noBanco(id);
    assert.equal(b.status, 'CONFIRMADO');
    assert.ok(b.aceitoEm);
    assert.equal(b.impressoes.filter((t) => t.tipo === 'PEDIDO').length, 1);
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: tk.ana, corpo: {} })).corpo.erro.codigo, 'CANCELAR_COM_TAAKI');
  });

  test('prazo de 15 min: cancelado sozinho (SEM_RESPOSTA), estorno no Pix, alerta para o ADMIN e push ao cliente', async () => {
    await manual();
    const c = await novoCliente();
    await comAparelho(c);
    const dinheiro = await pedir(c);
    const { id: pix } = await pedidoPago(c);
    // 14 min: ainda não.
    assert.equal(await pagamentos.expirarAceitesVencidos(new Date(SABADO_20H.getTime() + 14 * MINUTO)), 0);
    assert.equal((await noBanco(dinheiro.id)).status, 'AGUARDANDO_ACEITE');
    // 15 min: os dois.
    agora = new Date(SABADO_20H.getTime() + 15 * MINUTO);
    assert.equal(await pagamentos.expirarAceitesVencidos(agora), 2);
    for (const id of [dinheiro.id, pix]) {
      const b = await noBanco(id);
      assert.equal(b.status, 'CANCELADO');
      assert.equal(b.motivoRecusa, 'SEM_RESPOSTA');
      assert.equal(b.impressoes.length, 0);
      assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'PEDIDO_SEM_RESPOSTA', pedidoId: id } }), 1);
    }
    assert.equal((await noBanco(pix)).pagamentos[0].status, 'REEMBOLSADO');
    await new Promise((r2) => setTimeout(r2, 50));
    assert.match(pushesDe(dinheiro.id)[0].body, /a loja não respondeu a tempo/);
    assert.equal(pushesDe(dinheiro.id)[0].data.evento, 'SEM_RESPOSTA');
    const doC = await doCliente(c, dinheiro.id);
    assert.equal(doC.etapa, 'SEM_RESPOSTA');
    // Rodar de novo: nada (já cancelados; alerta não repete).
    assert.equal(await pagamentos.expirarAceitesVencidos(agora), 0);
    // Aceitar depois do prazo = 409.
    assert.equal((await aceitar(dinheiro.id)).corpo.erro.codigo, 'PEDIDO_ENCERRADO');
    // O alerta aparece na tela do ADMIN.
    const alertas = await api('GET', '/plataforma/alertas', { token: tk.admin });
    assert.ok(alertas.corpo.abertos.some((a) => a.tipo === 'PEDIDO_SEM_RESPOSTA' && a.pedidoId === dinheiro.id));
  });

  test('aceite e prazo ao mesmo tempo: só um vence (impresso e confirmado, ou cancelado sem papel)', async () => {
    await manual();
    for (let i = 0; i < 6; i++) {
      agora = SABADO_20H;
      const c = await novoCliente();
      const p = await pedir(c);
      agora = new Date(SABADO_20H.getTime() + 16 * MINUTO);
      const [ac] = await Promise.all([aceitar(p.id), pagamentos.expirarAceitesVencidos(agora)]);
      const b = await noBanco(p.id);
      if (b.status === 'CONFIRMADO') {
        assert.equal(ac.status, 200);
        assert.equal(b.motivoRecusa, null);
        assert.equal(b.impressoes.filter((t) => t.tipo === 'PEDIDO').length, 1);
      } else {
        assert.equal(b.status, 'CANCELADO');
        assert.equal(ac.status, 409);
        assert.equal(b.motivoRecusa, 'SEM_RESPOSTA');
        assert.equal(b.impressoes.length, 0);
      }
    }
  });

  test('vale para os pedidos novos: trocar o modo não mexe nos que existem; site também entra; PDV e salão não', async () => {
    const c = await novoCliente();
    const antes = await pedir(c);
    await manual();
    assert.equal((await noBanco(antes.id)).status, 'CONFIRMADO');
    const esperando = await pedir(c);
    // Site (o app 4 manda sem origem = SITE) e retirada pelo app também esperam.
    const site = await pedir(c, { origem: null });
    assert.equal(site.canal, 'SITE');
    assert.equal(site.status, 'AGUARDANDO_ACEITE');
    const retirada = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), retirarNoBalcao: true, origem: 'APP', formaPagamento: 'PIX', totalEsperadoCentavos: (await noBanco(antes.id)).subtotalCentavos },
    });
    assert.equal(retirada.status, 201, JSON.stringify(retirada.corpo));
    assert.equal(retirada.corpo.pedido.status, 'AGUARDANDO_ACEITE');
    // Pedido lançado no PDV (WhatsApp) entra confirmado.
    const wpp = await api('POST', '/equipe/pedidos', {
      token: tk.ana,
      corpo: { clienteId: c.cliente.id, enderecoId: c.endereco.id, itens: itens(), formaPagamento: 'DINHEIRO' },
    });
    assert.equal(wpp.status, 201, JSON.stringify(wpp.corpo));
    assert.equal(wpp.corpo.pedido.status, 'CONFIRMADO');
    // Voltar ao automático: o que esperava continua esperando (e pode ser aceito).
    await prisma.loja.update({ where: { id: 1 }, data: { aceitePedidos: 'AUTOMATICO' } });
    assert.equal((await noBanco(esperando.id)).status, 'AGUARDANDO_ACEITE');
    assert.equal((await aceitar(esperando.id)).corpo.pedido.status, 'CONFIRMADO');
  });

  test('PDV: o pedido esperando aceite de OUTRO dia vem na lista com aguardando=todos (antes da virada e ainda esperando depois)', async () => {
    await manual();
    const c = await novoCliente();
    const p = await pedir(c);
    // Feito no dia operacional anterior (ex.: 23:55 de um dia com virada à meia-noite) e ainda esperando.
    await prisma.pedido.update({ where: { id: p.id }, data: { dataRef: new Date('2026-11-13T00:00:00.000Z') } });
    const dia = async (q) => (await api('GET', `/equipe/pedidos?dataRef=2026-11-14&${q}`, { token: tk.ana })).corpo.pedidos.map((x) => x.id);
    assert.ok(!(await dia('status=todos')).includes(p.id), 'sem o parâmetro: como antes, só o dia');
    assert.ok((await dia('status=todos&aguardando=todos')).includes(p.id));
    assert.ok((await dia('status=abertos&aguardando=todos')).includes(p.id));
    // Sem repetir o que já é do dia; resolvido, sai.
    const doDia = await pedir(c);
    const lista = await dia('status=todos&aguardando=todos');
    assert.equal(lista.filter((id) => id === doDia.id).length, 1);
    await aceitar(p.id);
    assert.ok(!(await dia('status=todos&aguardando=todos')).includes(p.id));
    assert.equal((await api('GET', '/equipe/pedidos?aguardando=sim', { token: tk.ana })).status, 400);
  });

  test('aparelho do cliente: grava, passa para outra conta, sai no "Sair" e no "Sair de todos"; token inválido apagado', async () => {
    const a = await novoCliente();
    const b = await novoCliente();
    assert.equal((await api('PUT', '/cliente/aparelho', { token: a.token, corpo: { token: 'qualquer', plataforma: 'android' } })).status, 400);
    assert.equal((await api('PUT', '/cliente/aparelho', { token: a.token, corpo: { token: 'ExponentPushToken[x]', plataforma: 'web' } })).status, 400);
    const t = await comAparelho(a, 'ExponentPushToken[aparelho-1]');
    assert.equal((await prisma.dispositivoPushCliente.findUnique({ where: { token: t } })).clienteId, a.cliente.id);
    await comAparelho(b, t);
    assert.equal((await prisma.dispositivoPushCliente.findUnique({ where: { token: t } })).clienteId, b.cliente.id, 'o aparelho passou para a outra conta');
    // "Sair" de outra conta não tira o aparelho dela.
    assert.equal((await api('DELETE', '/cliente/aparelho', { token: a.token, corpo: { token: t } })).status, 204);
    assert.ok(await prisma.dispositivoPushCliente.findUnique({ where: { token: t } }));
    assert.equal((await api('DELETE', '/cliente/aparelho', { token: b.token, corpo: { token: t } })).status, 204);
    assert.equal(await prisma.dispositivoPushCliente.findUnique({ where: { token: t } }), null);
    // "Sair de todos os aparelhos" tira todos.
    await comAparelho(a, 'ExponentPushToken[aparelho-2]');
    await comAparelho(a, 'ExponentPushToken[aparelho-3]');
    assert.equal((await api('POST', '/cliente/sair-de-todos', { token: a.token })).status, 204);
    assert.equal(await prisma.dispositivoPushCliente.count({ where: { clienteId: a.cliente.id } }), 0);
    // O Expo diz que o aparelho não existe mais: apagado no envio.
    await manual();
    const c = await novoCliente();
    const morto = await comAparelho(c, 'ExponentPushToken[morto]');
    invalidosPush = [morto];
    const p = await pedir(c);
    await aceitar(p.id);
    await new Promise((r2) => setTimeout(r2, 50));
    assert.equal(await prisma.dispositivoPushCliente.findUnique({ where: { token: morto } }), null);
    // Exclusão da conta leva os aparelhos (CASCADE).
    const d = await novoCliente();
    await comAparelho(d, 'ExponentPushToken[da-conta-excluida]');
    await prisma.cliente.delete({ where: { id: d.cliente.id } });
    assert.equal(await prisma.dispositivoPushCliente.count({ where: { clienteId: d.cliente.id } }), 0);
  });
});
