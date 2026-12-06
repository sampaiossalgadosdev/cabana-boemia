/**
 * Auditoria pré-lançamento: peças comuns aos testes de auditoria (NÃO é código de produto).
 *
 * - `criarMercadoPagoFalso`: um "servidor" do Mercado Pago no nível do fetch. O cliente HTTP de
 *   verdade da API (`criarClienteMercadoPago`) fala com ele; cada chamada fica registrada com a
 *   URL, o método, os cabeçalhos (o token mascarado) e o corpo exatos que iriam para a internet.
 * - `criarExpoFalso`: o mesmo para o push do Expo (exp.host).
 * - `criarComteleFalsa`: o mesmo para a Comtele.
 * - `clienteHttp`: chamadas à API com medição de tempo por rota e registro de todo 5xx.
 * - `rng`: sorteio determinístico (a simulação sempre faz o mesmo dia).
 */
import { createHmac } from 'node:crypto';
import { io as ioCliente } from 'socket.io-client';
import { manifestoDoWebhook } from '../src/lib/mercadoPago.js';

export const CHAVE_HEX = 'ab'.repeat(32);
export const SEGREDO_WEBHOOK = 'segredo-do-webhook-da-auditoria';

/** Ambiente com o pagamento online ligado (como produção), sem a campanha de frete grátis. */
export const ENV_PRODUCAO_SIMULADA = {
  PAGAMENTO_ONLINE_ATIVO: 'sim',
  TOKEN_ENCRYPTION_KEY: CHAVE_HEX,
  MP_WEBHOOK_SECRET: SEGREDO_WEBHOOK,
  CAMPANHA_TELEFONE_SECRET: 'campanha-da-auditoria-com-mais-de-32-caracteres!',
  CAMPANHA_FRETE_GRATIS_ATIVA: '',
  MP_CLIENT_ID: 'APP',
  MP_CLIENT_SECRET: 'segredo',
  MP_REDIRECT_URI: 'https://api.taakidelivery.com.br/api/mercadopago/oauth/retorno',
  MP_STATE_SECRET: 'state-da-auditoria-com-mais-de-32-caracteres!!',
};

export function aplicarEnv(env) {
  const antes = {};
  for (const [k, v] of Object.entries(env)) {
    antes[k] = process.env[k];
    process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}

export function rng(semente = 20261211) {
  let a = semente >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.escolher = (lista) => lista[Math.floor(f() * lista.length)];
  f.chance = (p) => f() < p;
  return f;
}

const mascarar = (headers = {}) => {
  const h = { ...headers };
  if (h.authorization) h.authorization = h.authorization.replace(/(Bearer\s+).+/, '$1***');
  if (h['auth-key']) h['auth-key'] = '***';
  if (h['x-api-key']) h['x-api-key'] = '***';
  return h;
};

const respostaJson = (corpo, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

/**
 * Mercado Pago falso (no nível do fetch). `contas`: token → mpUserId (collector).
 */
export function criarMercadoPagoFalso({ contas = {} } = {}) {
  const chamadas = [];
  const pagamentos = new Map(); // id → objeto no formato da API do Mercado Pago
  const preferencias = new Map();
  const porChave = new Map();
  let proximo = 50_000;

  const collector = (headers) => contas[String(headers?.authorization ?? '').replace('Bearer ', '')] ?? '0';

  async function fetch(url, opcoes = {}) {
    const u = new URL(url);
    const metodo = opcoes.method ?? 'GET';
    const corpo = opcoes.body ? JSON.parse(opcoes.body) : undefined;
    chamadas.push({ url: String(url), metodo, headers: mascarar(opcoes.headers), corpo });
    const chave = opcoes.headers?.['x-idempotency-key'];
    if (chave && porChave.has(`${metodo} ${u.pathname} ${chave}`)) return respostaJson(porChave.get(`${metodo} ${u.pathname} ${chave}`), 201);
    const lembrar = (r) => {
      if (chave) porChave.set(`${metodo} ${u.pathname} ${chave}`, r);
      return r;
    };
    let m;
    if (metodo === 'POST' && u.pathname === '/v1/payments') {
      const id = String(proximo++);
      const p = {
        id: Number(id),
        status: 'pending',
        status_detail: 'pending_waiting_transfer',
        transaction_amount: corpo.transaction_amount,
        application_fee: corpo.application_fee,
        external_reference: corpo.external_reference,
        collector_id: Number(collector(opcoes.headers)),
        payment_type_id: 'bank_transfer',
        payment_method_id: 'pix',
        point_of_interaction: { transaction_data: { qr_code: `pix-${id}`, qr_code_base64: 'iVBORw0KGgo=' } },
        date_of_expiration: corpo.date_of_expiration,
      };
      pagamentos.set(id, p);
      return respostaJson(lembrar(p), 201);
    }
    if (metodo === 'GET' && u.pathname === '/v1/payments/search') {
      const ref = u.searchParams.get('external_reference');
      const results = [...pagamentos.values()].filter((p) => p.external_reference === ref).reverse();
      return respostaJson({ results });
    }
    if ((m = u.pathname.match(/^\/v1\/payments\/(\d+)\/refunds$/)) && metodo === 'POST') {
      const p = pagamentos.get(m[1]);
      const valor = corpo?.amount ?? p.transaction_amount - (p.transaction_amount_refunded ?? 0);
      p.transaction_amount_refunded = Math.round(((p.transaction_amount_refunded ?? 0) + valor) * 100) / 100;
      if (p.transaction_amount_refunded >= p.transaction_amount) p.status = 'refunded';
      return respostaJson(lembrar({ id: `r${proximo++}`, status: 'approved', amount: valor }), 201);
    }
    if ((m = u.pathname.match(/^\/v1\/payments\/(\d+)$/))) {
      const p = pagamentos.get(m[1]);
      if (!p) return respostaJson({ message: 'not_found' }, 404);
      if (metodo === 'PUT') {
        if (p.status === 'pending') {
          p.status = corpo.status;
          p.status_detail = 'by_collector';
        }
        return respostaJson(p);
      }
      return respostaJson(p);
    }
    if (metodo === 'POST' && u.pathname === '/checkout/preferences') {
      const id = `pref-${proximo++}`;
      preferencias.set(id, { id, corpo, collector: collector(opcoes.headers) });
      return respostaJson(lembrar({ id, init_point: `https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=${id}` }), 201);
    }
    if ((m = u.pathname.match(/^\/checkout\/preferences\/(.+)$/)) && metodo === 'PUT') {
      return respostaJson({ id: m[1] });
    }
    if (u.pathname === '/users/me') return respostaJson({ id: 1 });
    return respostaJson({ message: `rota falsa sem tratamento: ${metodo} ${u.pathname}` }, 500);
  }

  return {
    fetch,
    chamadas,
    pagamentos,
    preferencias,
    /** Cliente pagou o Pix. */
    aprovarPix(id) {
      const p = pagamentos.get(String(id));
      p.status = 'approved';
      p.status_detail = 'accredited';
      p.date_approved = new Date().toISOString();
      if (p.application_fee) p.fee_details = [{ type: 'mercadopago_fee', amount: 0.5 }, { type: 'application_fee', amount: p.application_fee }];
      return p;
    },
    /** Cliente pagou o cartão no Checkout Pro: nasce um pagamento ligado à preferência. */
    pagarCartao(prefId, { tipo = 'credit_card', status = 'approved' } = {}) {
      const pref = preferencias.get(prefId);
      const id = String(proximo++);
      const fee = pref.corpo.marketplace_fee;
      const p = {
        id: Number(id),
        status,
        status_detail: status === 'approved' ? 'accredited' : 'cc_rejected_insufficient_amount',
        transaction_amount: pref.corpo.items[0].unit_price,
        external_reference: pref.corpo.external_reference,
        collector_id: Number(pref.collector),
        payment_type_id: tipo,
        payment_method_id: tipo === 'debit_card' ? 'debvisa' : 'visa',
        date_approved: status === 'approved' ? new Date().toISOString() : null,
        ...(fee && { fee_details: [{ type: 'application_fee', amount: fee }] }),
      };
      pagamentos.set(id, p);
      return p;
    },
  };
}

/** Assinatura x-signature como o Mercado Pago manda (ts em segundos). */
export function assinarWebhook({ dataId, requestId, agora, segredo = SEGREDO_WEBHOOK }) {
  const ts = String(Math.floor(agora.getTime() / 1000));
  const v1 = createHmac('sha256', segredo).update(manifestoDoWebhook({ dataId, requestId, ts })).digest('hex');
  return `ts=${ts},v1=${v1}`;
}

/** Expo falso: guarda cada lote como iria para https://exp.host. */
export function criarExpoFalso() {
  const envios = [];
  async function fetch(url, opcoes = {}) {
    const corpo = JSON.parse(opcoes.body);
    envios.push({ url: String(url), metodo: opcoes.method, headers: mascarar(opcoes.headers), corpo });
    return respostaJson({ data: corpo.map(() => ({ status: 'ok', id: `t-${envios.length}` })) });
  }
  return { fetch, envios, mensagens: () => envios.flatMap((e) => e.corpo) };
}

/** Comtele falsa (API GatewayV4): guarda cada envio como iria para api.comtele.com.br. */
export function criarComteleFalsa({ status = 200, corpo = { hasError: false, message: null, totalRecords: 1, errors: null, object: { requestId: 'x', status: 'queued' } } } = {}) {
  const envios = [];
  const estado = { status, corpo, atraso: 0 };
  async function fetch(url, opcoes = {}) {
    envios.push({ url: String(url), metodo: opcoes.method, headers: mascarar(opcoes.headers), corpo: JSON.parse(opcoes.body) });
    if (estado.atraso) await new Promise((r) => setTimeout(r, estado.atraso));
    return respostaJson(estado.corpo, estado.status);
  }
  return { fetch, envios, estado };
}

/** Cliente HTTP da API com tempo por rota e registro dos 5xx. */
export function clienteHttp(baseRef) {
  const tempos = new Map(); // rótulo → [ms]
  const erros5xx = [];
  async function api(metodo, rota, { token, corpo, headers = {}, rotulo } = {}) {
    const t0 = performance.now();
    const res = await fetch(`${baseRef.base}${rota}`, {
      method: metodo,
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(corpo !== undefined && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    const ms = performance.now() - t0;
    if (rotulo) {
      if (!tempos.has(rotulo)) tempos.set(rotulo, []);
      tempos.get(rotulo).push(ms);
    }
    let dados = null;
    try {
      dados = texto ? JSON.parse(texto) : null;
    } catch {
      dados = texto;
    }
    if (res.status >= 500) erros5xx.push({ metodo, rota, status: res.status, corpo: dados });
    return { status: res.status, corpo: dados };
  }
  function resumoTempos() {
    const r = {};
    for (const [k, v] of tempos) {
      const s = [...v].sort((a, b) => a - b);
      r[k] = {
        n: v.length,
        mediaMs: Math.round(v.reduce((a, b) => a + b, 0) / v.length),
        p95Ms: Math.round(s[Math.floor(s.length * 0.95)] ?? s.at(-1)),
        piorMs: Math.round(s.at(-1)),
      };
    }
    return r;
  }
  return { api, tempos, erros5xx, resumoTempos };
}

/** Socket de verdade de um usuário da equipe/entregador; guarda os eventos recebidos. */
export function conectarSocket(origem, token, { loja } = {}) {
  const eventos = [];
  const socket = ioCliente(origem, { path: '/api/socket.io', auth: { token, ...(loja && { loja }) }, transports: ['websocket'], reconnection: false });
  socket.onAny((evento, dados) => eventos.push({ evento, dados, em: Date.now() }));
  const pronto = new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return { socket, eventos, pronto };
}

export const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
