/**
 * Verificação por SMS (Comtele) e contas: verificador com código gerado pela API (HMAC, validade,
 * tentativas, novo envio invalidando o anterior), cliente HTTP da Comtele (erros e tempo esgotado),
 * trava de configuração, limite global por hora e por dia (também com chamadas simultâneas),
 * número do revisor, telefone verificado obrigatório para pedir (app e site; PDV livre; interruptor),
 * marca "só pagamento online" pelo número, fusão de contas, sair de todos, desvincular telefone e o
 * cupom com "Exigir telefone verificado". A Comtele é sempre FALSA aqui.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, raizApi } from './helpers/banco.js';
import { comRevisor, criarVerificadorTelefone, lerRevisor, problemasNoVerificador } from '../src/lib/verificadorTelefone.js';
import { URL_ENVIO_COMTELE, criarEnviadorComtele, lerRotaComtele } from '../src/lib/comtele.js';
import { comteleSemRota } from '../src/lib/verificadorTelefone.js';

const CHAVE = '0f8e6a3c-1b2d-4e5f-9a8b-7c6d5e4f3a2b';
const SEGREDO = 'segredo-dos-codigos-sms-com-mais-de-32-caracteres';
const CAMPANHA = 'campanha-de-teste-com-mais-de-32-caracteres!';
const SABADO_20H = new Date('2026-11-14T20:00:00-03:00');
const ROTA = 17;
const COMTELE = { PHONE_VERIFIER: 'comtele', COMTELE_API_KEY: CHAVE, COMTELE_ROTA: String(ROTA), SMS_CODIGO_SECRET: SEGREDO };
/** Resposta de sucesso da API GatewayV4 (CoreResult com o pedido na fila). */
const OK_COMTELE = { hasError: false, message: null, totalRecords: 1, errors: null, object: { requestId: '9b2f6c1e-0d4a-4c3b-8e7f-1a2b3c4d5e6f', status: 'queued' } };
const erroComtele = (message) => JSON.stringify({ hasError: true, message, object: null, totalRecords: 0, errors: [] });

/** Comtele falsa: guarda cada SMS; `responder` decide a resposta. */
function comteleFalsa() {
  const f = {
    enviados: [],
    responder: () => new Response(JSON.stringify(OK_COMTELE), { status: 200 }),
    async fetch(url, opcoes) {
      f.enviados.push({ url, opcoes, corpo: JSON.parse(opcoes.body) });
      return f.responder(url, opcoes);
    },
    ultimoCodigo() {
      return f.enviados.at(-1)?.corpo.message.match(/\d{6}/)?.[0] ?? null;
    },
  };
  return f;
}

/** Captura o console.warn/log enquanto `fn` roda. */
async function comLog(fn) {
  const linhas = [];
  const [w, l] = [console.warn, console.log];
  console.warn = (...a) => linhas.push(a.join(' '));
  console.log = (...a) => linhas.push(a.join(' '));
  try {
    await fn();
  } finally {
    console.warn = w;
    console.log = l;
  }
  return linhas.join('\n');
}

// ───────────── Sem banco ─────────────

test('configuração: comtele exige a chave e o segredo; limites e revisor conferidos', () => {
  assert.deepEqual(problemasNoVerificador(COMTELE), []);
  assert.match(problemasNoVerificador({ ...COMTELE, COMTELE_API_KEY: '' })[0], /COMTELE_API_KEY ausente ou inválida/);
  assert.match(problemasNoVerificador({ ...COMTELE, COMTELE_API_KEY: 'chave-qualquer' })[0], /COMTELE_API_KEY/);
  assert.match(problemasNoVerificador({ ...COMTELE, SMS_CODIGO_SECRET: '' })[0], /SMS_CODIGO_SECRET ausente/);
  assert.match(problemasNoVerificador({ ...COMTELE, SMS_CODIGO_SECRET: 'curto' })[0], /curto demais/);
  assert.match(problemasNoVerificador({ ...COMTELE, CAMPANHA_TELEFONE_SECRET: SEGREDO })[0], /diferente de CAMPANHA_TELEFONE_SECRET/);
  assert.match(problemasNoVerificador({ ...COMTELE, JWT_SECRET: SEGREDO })[0], /diferente de JWT_SECRET/);
  assert.match(problemasNoVerificador({ ...COMTELE, SMS_LIMITE_HORA: '0' })[0], /SMS_LIMITE_HORA/);
  assert.match(problemasNoVerificador({ ...COMTELE, SMS_LIMITE_DIA: 'muito' })[0], /SMS_LIMITE_DIA/);
  assert.deepEqual(problemasNoVerificador({ ...COMTELE, SMS_LIMITE_HORA: '10', SMS_LIMITE_DIA: '50' }), []);
  // Em produção a comtele sobe normalmente (o que não sobe é o test sem liberação).
  assert.deepEqual(problemasNoVerificador({ ...COMTELE, NODE_ENV: 'production' }), []);
  assert.equal(criarVerificadorTelefone({ ...COMTELE, COMTELE_API_KEY: '' }).nome, 'desligado');
  assert.equal(criarVerificadorTelefone(COMTELE).nome, 'comtele');
  // COMTELE_ROTA sem padrão: ausente ou inválida = a API sobe (aviso no log) e o SMS fica desligado.
  assert.equal(lerRotaComtele('17'), 17);
  for (const ruim of ['', ' ', '0', '-3', '1.5', 'abc', '17a']) assert.equal(lerRotaComtele(ruim), null, ruim);
  assert.equal(comteleSemRota(COMTELE), false);
  for (const rota of [undefined, '', 'abc', '0']) {
    const env = { ...COMTELE, COMTELE_ROTA: rota };
    assert.equal(comteleSemRota(env), true);
    assert.deepEqual(problemasNoVerificador(env), [], 'sem rota a API sobe');
    assert.equal(criarVerificadorTelefone(env).nome, 'desligado');
  }
  assert.equal(comteleSemRota({ PHONE_VERIFIER: 'test' }), false);

  assert.deepEqual(lerRevisor('+5543999990009:123456').revisor, { telefone: '+5543999990009', codigo: '123456' });
  assert.match(lerRevisor('+5543999990009:123456,+5543999990008:111111').problema, /um número só/);
  assert.match(problemasNoVerificador({ PHONE_REVISOR: '43999990009:123456' })[0], /PHONE_REVISOR/);
  assert.deepEqual(problemasNoVerificador({ PHONE_REVISOR: '+5543999990009:123456' }), []);
});

test('Comtele (API GatewayV4): corpo e cabeçalhos do envio; saldo, chave, 400, 429, 5xx, rede e tempo esgotado; log sem chave nem número', async () => {
  const f = comteleFalsa();
  const enviar = criarEnviadorComtele({ apiKey: CHAVE, rota: ROTA, fetch: f.fetch, tempoLimiteMs: 50 });
  const log0 = await comLog(() => enviar('43999990001', 'Taaki: seu código é 123456. Não compartilhe com ninguém.'));
  assert.equal(log0, '', 'sucesso não escreve nada (o serviço já registra as contagens)');
  const e = f.enviados[0];
  assert.equal(e.url, URL_ENVIO_COMTELE);
  assert.equal(URL_ENVIO_COMTELE, 'https://api.comtele.com.br/messages/sms/send');
  assert.equal(e.opcoes.method, 'POST');
  assert.equal(e.opcoes.headers['x-api-key'], CHAVE);
  assert.equal(e.opcoes.headers['content-type'], 'application/json');
  assert.equal(e.opcoes.headers['auth-key'], undefined, 'cabeçalho da API antiga não vai');
  assert.deepEqual(e.corpo.receivers, ['5543999990001'], '55 + DDD + número, como no exemplo da documentação');
  assert.equal(e.corpo.route, ROTA);
  assert.deepEqual(e.corpo.contactGroups, []);
  assert.equal(e.corpo.scheduleDate, null, 'envio imediato');
  assert.equal(typeof e.corpo.tag, 'string');
  assert.equal(typeof e.corpo.custom, 'string');
  assert.match(e.corpo.message, /^Taaki: seu código é 123456/);

  const casos = [
    // [resposta, status do erro, código, trecho esperado no log]
    [() => new Response(erroComtele('Saldo insuficiente para o envio.'), { status: 400 }), 503, 'SMS_INDISPONIVEL', /saldo insuficiente/],
    [() => new Response(erroComtele('Créditos insuficientes'), { status: 422 }), 503, 'SMS_INDISPONIVEL', /saldo insuficiente.*HTTP 422/],
    [() => new Response(erroComtele(null), { status: 402 }), 503, 'SMS_INDISPONIVEL', /saldo insuficiente.*HTTP 402/],
    [() => new Response(erroComtele('A chave de API informada parece ser inválida.'), { status: 401 }), 503, 'SMS_INDISPONIVEL', /chave de API inválida.*COMTELE_API_KEY.*HTTP 401.*parece ser inválida/],
    [() => new Response(erroComtele('A chave de API não foi informada.'), { status: 401 }), 503, 'SMS_INDISPONIVEL', /chave de API inválida ou não informada/],
    [() => new Response(erroComtele('O campo route é obrigatório e deve ser um número inteiro positivo.'), { status: 400 }), 503, 'SMS_INDISPONIVEL', /HTTP 400: confira COMTELE_ROTA.*campo route/],
    [() => new Response(erroComtele('Destinatário 5543999990001 inválido'), { status: 400 }), 503, 'SMS_INDISPONIVEL', /Destinatário \*\*\* inválido/],
    [() => new Response('{}', { status: 429 }), 429, 'MUITOS_ENVIOS', /requisições demais \(429\)/],
    [() => new Response('<html>', { status: 500 }), 503, 'SMS_INDISPONIVEL', /HTTP 500/],
    [() => new Response(erroComtele('falhou'), { status: 200 }), 503, 'SMS_INDISPONIVEL', /resposta sem sucesso \(HTTP 200\)/],
    [() => new Response(JSON.stringify({ Success: true }), { status: 200 }), 503, 'SMS_INDISPONIVEL', /resposta sem sucesso/],
    [() => Promise.reject(new TypeError('fetch failed')), 503, 'SMS_INDISPONIVEL', /não respondeu \(erro de rede\)/],
    [(url, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(o.signal.reason))), 503, 'SMS_INDISPONIVEL', /não respondeu \(tempo esgotado\)/],
  ];
  let log = '';
  for (const [responder, status, codigo, noLog] of casos) {
    f.responder = responder;
    const linha = await comLog(() => assert.rejects(enviar('43999990001', 'Taaki: seu código é 654321.'), { status, codigo }));
    assert.match(linha, noLog);
    log += linha;
  }
  assert.doesNotMatch(log, /43999990001|5543999990001|654321/, 'nem o número nem o código no log');
  assert.ok(!log.includes(CHAVE), 'a chave nunca vai ao log');
});

/** Roda o server.js até ouvir (ou sair) e devolve o código de saída e a saída. */
function rodarServidor(envExtra) {
  return new Promise((resolve) => {
    const filho = spawn(process.execPath, [path.join(raizApi, 'src', 'server.js')], { env: { ...process.env, PORT: '0', ...envExtra } });
    let saida = '';
    const ler = (d) => {
      saida += d;
      if (/API ouvindo/.test(saida)) filho.kill();
    };
    filho.stdout.on('data', ler);
    filho.stderr.on('data', ler);
    const timer = setTimeout(() => filho.kill(), 15_000);
    filho.on('exit', (codigo) => {
      clearTimeout(timer);
      resolve({ codigo, saida });
    });
  });
}

test('server.js não sobe com PHONE_VERIFIER=comtele sem as credenciais', async () => {
  const { codigo, saida } = await rodarServidor({ PHONE_VERIFIER: 'comtele', COMTELE_API_KEY: '', SMS_CODIGO_SECRET: '' });
  assert.equal(codigo, 1);
  assert.match(saida, /A API não vai iniciar \(login com celular\)/);
  assert.match(saida, /COMTELE_API_KEY/);
  assert.doesNotMatch(saida, /API ouvindo/);
});

// ───────────── Com banco ─────────────

describe('SMS e contas', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let comtele;
  let verificador;
  let produto;
  let centro;
  let tkDono;
  let tkAdmin;
  let agora = SABADO_20H;
  const ENV_ANTES = {};

  async function api(metodo, rota, { corpo, token } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  /** Login pelo celular com o SMS falso (envia, lê o código do SMS e entra). */
  async function entrarComCelular(telefone) {
    const e = await api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone } });
    assert.equal(e.status, 200, JSON.stringify(e.corpo));
    const r = await api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone, codigo: comtele.ultimoCodigo(), refresh: true } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    return r.corpo;
  }

  /** Conta logada verifica o telefone (envia e confere com o código do SMS falso). */
  async function verificarNaConta(token, telefone, extra = {}) {
    const e = await api('POST', '/cliente/telefone/enviar', { token, corpo: { telefone } });
    assert.equal(e.status, 200, JSON.stringify(e.corpo));
    return api('POST', '/cliente/telefone/verificar', { token, corpo: { telefone, codigo: comtele.ultimoCodigo(), ...extra } });
  }

  async function contaGoogle(googleId, { telefone = null, nome = 'Google' } = {}) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const c = await prisma.cliente.create({ data: { googleId, nome, email: `${googleId}@ex.com`, telefone } });
    const e = await prisma.endereco.create({
      data: { clienteId: c.id, rua: 'Rua G', numero: '1', complemento: 'Casa azul', referencia: 'Praça', bairroId: centro.id, principal: true },
    });
    return { cliente: c, endereco: e, token: gerarTokenCliente(c) };
  }

  const corpoPedido = (enderecoId, extra = {}) => ({
    itens: [{ produtoId: produto.id, quantidade: 1 }],
    enderecoId,
    formaPagamento: 'DINHEIRO',
    totalEsperadoCentavos: produto.precoCentavos + 500,
    ...extra,
  });
  const exigir = (ligado) => prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { exigirTelefoneVerificado: ligado } });

  before(async () => {
    resetarBancoDeTeste();
    for (const k of ['CAMPANHA_TELEFONE_SECRET']) ENV_ANTES[k] = process.env[k];
    process.env.CAMPANHA_TELEFONE_SECRET = CAMPANHA;
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');
    const { criarVerificadorSms } = await import('../src/services/verificacaoSms.service.js');

    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer' } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 5000 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    await criarDono({ nome: 'Dono', email: 'dono-sms@teste.com', senha: 'senha-do-dono' });
    const admin = await criarDono({ nome: 'Admin Sms', email: 'admin-sms@teste.com', senha: 'senha-do-admin' });
    await prisma.usuario.update({ where: { id: admin.id }, data: { papel: 'ADMIN', lojaId: null } });

    comtele = comteleFalsa();
    verificador = comRevisor(
      criarVerificadorSms({
        segredo: SEGREDO,
        enviarSms: criarEnviadorComtele({ apiKey: CHAVE, rota: ROTA, fetch: comtele.fetch }),
        limiteHora: 1000,
        limiteDia: 1000,
        relogio: () => agora,
      }),
      { telefone: '+5543999990099', codigo: '424242' },
    );
    servidor = http.createServer(
      criarApp({
        log: false,
        relogio: () => agora,
        verificadorTelefone: verificador,
        limiteAuthCliente: 1000,
        limitesTelefone: { reenvioMs: 1, enviosPorHora: 1000, enviosPorIp: 1000, errosPorNumero: 1000 },
      }),
    );
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tkDono = (await api('POST', '/auth/login', { corpo: { email: 'dono-sms@teste.com', senha: 'senha-do-dono' } })).corpo.accessToken;
    tkAdmin = (await api('POST', '/auth/login', { corpo: { email: 'admin-sms@teste.com', senha: 'senha-do-admin' } })).corpo.accessToken;
  });

  beforeEach(async () => {
    agora = SABADO_20H;
    await exigir(false);
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
    for (const [k, v] of Object.entries(ENV_ANTES)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  test('código: certo, errado, usado uma vez só, só HMAC no banco', async () => {
    const tel = '+5543991110001';
    await verificador.enviarCodigo(tel);
    const codigo = comtele.ultimoCodigo();
    assert.match(codigo, /^\d{6}$/);
    assert.match(comtele.enviados.at(-1).corpo.message, /^Taaki: seu código é \d{6}\. Não compartilhe com ninguém\.$/);
    const linha = await prisma.codigoTelefone.findFirstOrThrow({ orderBy: { criadoEm: 'desc' } });
    assert.doesNotMatch(JSON.stringify(linha), new RegExp(`43991110001|${codigo}`), 'nem o número nem o código em texto');
    const errado = codigo === '000000' ? '111111' : '000000';
    assert.equal(await verificador.conferirCodigo(tel, errado), false);
    assert.equal(await verificador.conferirCodigo('+5543991110002', codigo), false, 'outro número');
    assert.equal(await verificador.conferirCodigo(tel, codigo), true);
    assert.equal(await verificador.conferirCodigo(tel, codigo), false, 'invalidado depois do uso');
  });

  test('código: expira em 10 minutos; 5 tentativas no máximo; novo envio invalida o anterior', async () => {
    const tel = '+5543991110003';
    await verificador.enviarCodigo(tel);
    const vencido = comtele.ultimoCodigo();
    agora = new Date(SABADO_20H.getTime() + 10 * 60 * 1000 + 1);
    assert.equal(await verificador.conferirCodigo(tel, vencido), false, 'vencido');

    await verificador.enviarCodigo(tel);
    const codigo = comtele.ultimoCodigo();
    const errado = codigo === '999999' ? '888888' : '999999';
    for (let i = 0; i < 5; i += 1) assert.equal(await verificador.conferirCodigo(tel, errado), false);
    assert.equal(await verificador.conferirCodigo(tel, codigo), false, 'tentativas esgotadas: nem o certo vale');

    await verificador.enviarCodigo(tel);
    const primeiro = comtele.ultimoCodigo();
    await verificador.enviarCodigo(tel);
    const segundo = comtele.ultimoCodigo();
    if (primeiro !== segundo) assert.equal(await verificador.conferirCodigo(tel, primeiro), false, 'o anterior não vale mais');
    assert.equal(await verificador.conferirCodigo(tel, segundo), true);
  });

  test('o mesmo código certo em duas requisições ao mesmo tempo: só uma vale', async () => {
    const tel = '+5543991110004';
    await verificador.enviarCodigo(tel);
    const codigo = comtele.ultimoCodigo();
    const r = await Promise.all([verificador.conferirCodigo(tel, codigo), verificador.conferirCodigo(tel, codigo)]);
    assert.deepEqual(r.sort(), [false, true]);
  });

  test('Comtele fora: 503, o código não fica e o limite é devolvido', async () => {
    const { criarVerificadorSms, periodosDeBrasilia } = await import('../src/services/verificacaoSms.service.js');
    const fora = comteleFalsa();
    fora.responder = () => Promise.reject(new TypeError('fetch failed'));
    const v = criarVerificadorSms({ segredo: SEGREDO, enviarSms: criarEnviadorComtele({ apiKey: CHAVE, rota: ROTA, fetch: fora.fetch }), relogio: () => agora });
    const { hora } = periodosDeBrasilia(agora);
    const antes = (await prisma.usoSms.findUnique({ where: { periodo: hora } }))?.envios ?? 0;
    const codigos = await prisma.codigoTelefone.count();
    await comLog(() => assert.rejects(v.enviarCodigo('+5543991110005'), { status: 503, codigo: 'SMS_INDISPONIVEL' }));
    assert.equal(await prisma.codigoTelefone.count(), codigos);
    assert.equal((await prisma.usoSms.findUnique({ where: { periodo: hora } }))?.envios ?? 0, antes);
  });

  test('limite global por hora e por dia, com chamadas simultâneas; um alerta SMS_LIMITE por hora', async () => {
    const { criarVerificadorSms } = await import('../src/services/verificacaoSms.service.js');
    await prisma.usoSms.deleteMany();
    await prisma.alertaPlataforma.deleteMany({ where: { tipo: 'SMS_LIMITE' } });
    const f = comteleFalsa();
    const criar = (limiteHora, limiteDia, quando) =>
      criarVerificadorSms({ segredo: SEGREDO, enviarSms: criarEnviadorComtele({ apiKey: CHAVE, rota: ROTA, fetch: f.fetch }), limiteHora, limiteDia, relogio: () => quando });

    const v = criar(3, 100, new Date('2026-11-20T10:10:00-03:00'));
    const log = await comLog(async () => {
      const r = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => v.enviarCodigo(`+55439922200${String(i).padStart(2, '0')}`)));
      assert.equal(r.filter((x) => x.status === 'fulfilled').length, 3, 'só 3 na hora');
      for (const x of r.filter((y) => y.status === 'rejected')) {
        assert.equal(x.reason.status, 503);
        assert.equal(x.reason.codigo, 'SMS_INDISPONIVEL');
        assert.match(x.reason.message, /Muitos pedidos de código agora\. Tente em alguns minutos ou entre com Google\/Apple\./);
      }
    });
    assert.equal(f.enviados.length, 3);
    assert.match(log, /limite por hora \(3\) atingido/);
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'SMS_LIMITE' } }), 1, 'um alerta por hora');
    // A hora seguinte libera de novo (o dia não passou de 100).
    await criar(3, 100, new Date('2026-11-20T11:01:00-03:00')).enviarCodigo('+5543992220099');
    assert.equal(f.enviados.length, 4);

    // Limite do dia: 5 ao mesmo tempo, com 2 de folga no dia.
    const dia = criar(100, 6, new Date('2026-11-20T15:00:00-03:00'));
    const r = await comLog(async () => {
      const x = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => dia.enviarCodigo(`+55439933300${i}`)));
      assert.equal(x.filter((y) => y.status === 'fulfilled').length, 2, 'o dia já tinha 4');
    });
    assert.match(r, /limite por dia \(6\) atingido/);
    assert.equal((await prisma.usoSms.findUnique({ where: { periodo: '2026-11-20' } })).envios, 6);
  });

  test('revisor: o número dele entra com o código fixo, sem SMS; o código fixo não vale em outro número', async () => {
    const antes = comtele.enviados.length;
    assert.equal((await api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: '(43) 99999-0099' } })).status, 200);
    assert.equal(comtele.enviados.length, antes, 'nenhum SMS');
    const r = await api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: '43999990099', codigo: '424242' } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.cliente.telefoneVerificado, true);
    assert.equal((await api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: '43999990099', codigo: '111111' } })).status, 401);
    assert.equal(await verificador.conferirCodigo('+5543991110010', '424242'), false);
  });

  test('conta logada com código errado: 422 CODIGO_INVALIDO (não 401, que derrubaria a sessão no app e no site)', async () => {
    const g = await contaGoogle('g-codigo-errado', { telefone: '43991220001' });
    assert.equal((await api('POST', '/cliente/telefone/enviar', { token: g.token, corpo: { telefone: '43991220001' } })).status, 200);
    const errado = comtele.ultimoCodigo() === '000000' ? '111111' : '000000';
    const r = await api('POST', '/cliente/telefone/verificar', { token: g.token, corpo: { telefone: '43991220001', codigo: errado } });
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'CODIGO_INVALIDO');
    assert.equal((await api('GET', '/cliente/me', { token: g.token })).status, 200, 'a sessão continua');
  });

  test('pedido: interruptor ligado exige telefone verificado no app e no site; PDV lança; desligado libera', async () => {
    const g = await contaGoogle('g-pedido', { telefone: '43991230001' });
    assert.equal((await api('GET', '/publico/config')).corpo.exigeTelefoneVerificado, false);
    await exigir(true);
    assert.equal((await api('GET', '/publico/config')).corpo.exigeTelefoneVerificado, true);
    for (const origem of ['APP', undefined]) {
      const r = await api('POST', '/cliente/pedidos', { token: g.token, corpo: corpoPedido(g.endereco.id, origem ? { origem } : {}) });
      assert.equal(r.status, 422, JSON.stringify(r.corpo));
      assert.equal(r.corpo.erro.codigo, 'TELEFONE_NAO_VERIFICADO');
    }
    // O PDV continua lançando para o mesmo cliente sem verificação (acha pelo telefone completo e
    // digita o endereço: o da conta do app só aparece para a loja depois de um pedido nela).
    const achado = await api('GET', '/equipe/clientes?busca=43991230001', { token: tkDono });
    assert.equal(achado.corpo.clientes[0].id, g.cliente.id);
    const comEndereco = await api('POST', `/equipe/clientes/${g.cliente.id}/enderecos`, {
      token: tkDono,
      corpo: { rua: 'Rua do PDV', numero: '7', bairroId: g.endereco.bairroId ?? g.endereco.bairro?.id },
    });
    assert.equal(comEndereco.status, 201, JSON.stringify(comEndereco.corpo));
    const pdv = await api('POST', '/equipe/pedidos', {
      token: tkDono,
      corpo: { clienteId: g.cliente.id, enderecoId: comEndereco.corpo.cliente.enderecos[0].id, itens: [{ produtoId: produto.id, quantidade: 1 }], formaPagamento: 'PIX' },
    });
    assert.equal(pdv.status, 201, JSON.stringify(pdv.corpo));

    // Interruptor de emergência desligado: passa sem verificação.
    await exigir(false);
    const livre = await api('POST', '/cliente/pedidos', { token: g.token, corpo: corpoPedido(g.endereco.id, { origem: 'APP' }) });
    assert.equal(livre.status, 201, JSON.stringify(livre.corpo));

    // Verificado: liberado com o interruptor ligado.
    await exigir(true);
    const v = await verificarNaConta(g.token, '43991230001');
    assert.equal(v.status, 200, JSON.stringify(v.corpo));
    assert.equal(v.corpo.unificada, false);
    assert.equal(v.corpo.cliente.telefoneVerificado, true);
    const ok = await api('POST', '/cliente/pedidos', { token: g.token, corpo: corpoPedido(g.endereco.id) });
    assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
  });

  test('marca "só pagamento online": o devolvido marca o número; outra conta que verifica herda; desvincular não apaga; o ADMIN desmarca', async () => {
    const a = await contaGoogle('g-marca-a', { telefone: '43991240001' });
    const p = await api('POST', '/cliente/pedidos', { token: a.token, corpo: corpoPedido(a.endereco.id) });
    assert.equal(p.status, 201, JSON.stringify(p.corpo));
    const dev = await api('PATCH', `/equipe/pedidos/${p.corpo.pedido.id}/devolvido`, { token: tkDono });
    assert.equal(dev.status, 200, JSON.stringify(dev.corpo));
    assert.equal(await prisma.telefoneSomenteOnline.count(), 1, 'o número ficou marcado (só o hash)');

    // A conta A desvincula o número (ADMIN); a marca do número continua.
    const d = await api('POST', `/plataforma/clientes/${a.cliente.id}/desvincular-telefone`, { token: tkAdmin, corpo: { motivo: 'Número reciclado' } });
    assert.equal(d.status, 200, JSON.stringify(d.corpo));
    assert.equal(await prisma.telefoneSomenteOnline.count(), 1);

    // B (outra pessoa, Google) verifica o mesmo número: herda a marca.
    const b = await contaGoogle('g-marca-b');
    assert.equal((await verificarNaConta(b.token, '43991240001')).status, 200);
    assert.equal((await api('GET', '/cliente/me', { token: b.token })).corpo.cliente.somenteOnline, true);
    const recusado = await api('POST', '/cliente/pedidos', { token: b.token, corpo: corpoPedido(b.endereco.id) });
    assert.equal(recusado.corpo.erro.codigo, 'SOMENTE_PAGAMENTO_ONLINE');

    // Busca do ADMIN mostra a marca; o ADMIN desmarca o número.
    const busca = await api('GET', '/plataforma/clientes?busca=(43)%2099124-0001', { token: tkAdmin });
    assert.equal(busca.corpo.numero.marcado, true);
    assert.equal(busca.corpo.clientes[0].id, b.cliente.id);
    assert.equal((await api('POST', '/plataforma/telefones/desmarcar', { token: tkAdmin, corpo: { telefone: '43991240001' } })).status, 200);
    assert.equal((await api('POST', '/plataforma/telefones/desmarcar', { token: tkAdmin, corpo: { telefone: '43991240001' } })).status, 404);
    assert.equal((await api('GET', '/cliente/me', { token: b.token })).corpo.cliente.somenteOnline, false);
  });

  test('uma pessoa, uma conta: Google → celular cai na mesma conta', async () => {
    const g = await contaGoogle('g-depois-celular');
    assert.equal((await verificarNaConta(g.token, '43991250001')).status, 200);
    const pelo = await entrarComCelular('43991250001');
    assert.equal(pelo.cliente.id, g.cliente.id);
  });

  test('uma pessoa, uma conta: celular → Google une a conta do Google na do celular', async () => {
    const cel = await entrarComCelular('43991260001');
    const b = cel.cliente;
    await prisma.cliente.update({ where: { id: b.id }, data: { nome: '' } });
    await prisma.endereco.create({ data: { clienteId: b.id, rua: 'Rua B', numero: '2', complemento: 'Casa', referencia: 'Igreja', bairroId: centro.id, principal: true } });
    const a = await contaGoogle('g-une', { nome: 'Ana Google' });
    const pedidoA = await api('POST', '/cliente/pedidos', { token: a.token, corpo: corpoPedido(a.endereco.id, { telefone: undefined }) });
    // A não tem telefone: o pedido pede o telefone antes (regra antiga).
    assert.equal(pedidoA.corpo.erro.codigo, 'TELEFONE_OBRIGATORIO');
    await prisma.cliente.update({ where: { id: a.cliente.id }, data: { telefone: '43991269999' } });
    const feito = await api('POST', '/cliente/pedidos', { token: a.token, corpo: corpoPedido(a.endereco.id) });
    assert.equal(feito.status, 201, JSON.stringify(feito.corpo));

    const r = await verificarNaConta(a.token, '43991260001', { refresh: true });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.unificada, true);
    assert.equal(r.corpo.cliente.id, b.id);
    assert.ok(r.corpo.token && r.corpo.refreshToken, 'sessão nova (com o refresh do app)');
    assert.equal(r.corpo.cliente.nome, 'Ana Google', 'o nome vazio de B ganhou o do Google');

    assert.equal(await prisma.cliente.count({ where: { id: a.cliente.id } }), 0, 'A deixou de existir');
    const bDepois = await prisma.cliente.findUniqueOrThrow({ where: { id: b.id } });
    assert.equal(bDepois.googleId, 'g-une');
    assert.equal(bDepois.email, 'g-une@ex.com');
    assert.equal(await prisma.endereco.count({ where: { clienteId: b.id } }), 2);
    assert.equal(await prisma.endereco.count({ where: { clienteId: b.id, principal: true } }), 1, 'um principal só');
    assert.equal((await prisma.pedido.findUniqueOrThrow({ where: { id: feito.corpo.pedido.id } })).clienteId, b.id);
    assert.equal((await api('GET', '/cliente/me', { token: a.token })).status, 401, 'o token antigo de A não vale');
    assert.equal((await api('GET', '/cliente/me', { token: r.corpo.token })).corpo.cliente.id, b.id);

    // O Google de A agora entra em B.
    const { entrarComGoogle } = await import('../src/services/cliente.service.js');
    assert.equal((await entrarComGoogle({ googleId: 'g-une', email: 'g-une@ex.com', nome: 'Ana' })).cliente.id, b.id);

    // Outra conta Google com o mesmo número: recusa (B já tem Google), nada muda.
    const c = await contaGoogle('g-outro');
    const recusa = await verificarNaConta(c.token, '43991260001');
    assert.equal(recusa.status, 409);
    assert.equal(recusa.corpo.erro.codigo, 'TELEFONE_EM_OUTRA_CONTA');
    assert.equal(await prisma.cliente.count({ where: { id: c.cliente.id } }), 1);
  });

  test('um telefone, uma conta: PUT /cliente/me com o número verificado em outra conta = 409 TELEFONE_EM_USO no campo; o resto continua igual', async () => {
    const cel = await entrarComCelular('43991265001');
    const g = await contaGoogle('g-campo-livre', { nome: 'Gabi' });
    const r = await api('PUT', '/cliente/me', { token: g.token, corpo: { nome: 'Gabi', telefone: '(43) 99126-5001' } });
    assert.equal(r.status, 409, JSON.stringify(r.corpo));
    assert.equal(r.corpo.erro.codigo, 'TELEFONE_EM_USO');
    const msg = "Este celular já está em outra conta. Entre com ele pelo 'Entrar com celular'.";
    assert.equal(r.corpo.erro.mensagem, msg);
    assert.deepEqual(r.corpo.erro.detalhes, [{ campo: 'telefone', mensagem: msg }], 'mensagem embaixo do campo (app 4, app 5 e site)');
    assert.equal((await prisma.cliente.findUniqueOrThrow({ where: { id: g.cliente.id } })).telefone, null, 'nada gravado');

    // Repetido só em contas não verificadas (PDV, site): continua aceito.
    await prisma.cliente.create({ data: { nome: 'Do PDV', telefone: '43991265002' } });
    const livre = await api('PUT', '/cliente/me', { token: g.token, corpo: { nome: 'Gabi', telefone: '43991265002' } });
    assert.equal(livre.status, 200, JSON.stringify(livre.corpo));
    assert.equal(livre.corpo.cliente.telefoneVerificado, false);

    // A própria conta do celular salva o nome com o mesmo número (o PedirNome do app manda o telefone junto).
    const proprio = await api('PUT', '/cliente/me', { token: cel.token, corpo: { nome: 'Cel', telefone: '43991265001' } });
    assert.equal(proprio.status, 200, JSON.stringify(proprio.corpo));
    assert.equal(proprio.corpo.cliente.telefoneVerificado, true);

    // O "Verificar" do app 5 continua unindo (decisão do lote do SMS).
    const uniu = await verificarNaConta(g.token, '43991265001');
    assert.equal(uniu.status, 200, JSON.stringify(uniu.corpo));
    assert.equal(uniu.corpo.unificada, true);
  });

  test('sair de todos os aparelhos: derruba todos os tokens e refresh (app e site); entrar de novo funciona', async () => {
    const um = await entrarComCelular('43991270001');
    const dois = await entrarComCelular('43991270001');
    assert.equal(um.cliente.id, dois.cliente.id);
    assert.equal((await api('POST', '/cliente/sair-de-todos', { token: um.token })).status, 204);
    for (const t of [um.token, dois.token]) {
      const r = await api('GET', '/cliente/me', { token: t });
      assert.equal(r.status, 401);
      assert.equal(r.corpo.erro.codigo, 'SESSAO_ENCERRADA');
    }
    assert.equal((await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: dois.refreshToken } })).status, 401);
    assert.equal(await prisma.registroAcesso.count({ where: { clienteId: um.cliente.id, evento: 'SAIR_TODOS' } }), 1);
    await new Promise((r) => setTimeout(r, 1100)); // o corte é o próximo segundo cheio
    const de_novo = await entrarComCelular('43991270001');
    assert.equal((await api('GET', '/cliente/me', { token: de_novo.token })).status, 200);
  });

  test('desvincular telefone: só o ADMIN, com motivo; tira telefone e verificação, derruba as sessões, registra; o número vira conta nova', async () => {
    const velho = await entrarComCelular('43991280001');
    const id = velho.cliente.id;
    assert.equal((await api('POST', `/plataforma/clientes/${id}/desvincular-telefone`, { token: tkDono, corpo: { motivo: 'x' } })).status, 403);
    assert.equal((await api('POST', `/plataforma/clientes/${id}/desvincular-telefone`, { token: tkAdmin, corpo: { motivo: ' ' } })).status, 400);
    const r = await api('POST', `/plataforma/clientes/${id}/desvincular-telefone`, { token: tkAdmin, corpo: { motivo: 'Número reciclado pela operadora' } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const c = await prisma.cliente.findUniqueOrThrow({ where: { id } });
    assert.equal(c.telefone, null);
    assert.equal(c.telefoneVerificado, false);
    assert.equal((await api('GET', '/cliente/me', { token: velho.token })).status, 401);
    const hist = await api('GET', '/plataforma/clientes/desvinculos', { token: tkAdmin });
    const linha = hist.corpo.desvinculos.find((d) => d.clienteId === id);
    assert.equal(linha.telefone, '43991280001');
    assert.equal(linha.usuario, 'Admin Sms');
    assert.equal(linha.motivo, 'Número reciclado pela operadora');
    assert.equal((await api('POST', `/plataforma/clientes/${id}/desvincular-telefone`, { token: tkAdmin, corpo: { motivo: 'de novo' } })).corpo.erro.codigo, 'SEM_TELEFONE');

    const novo = await entrarComCelular('43991280001');
    assert.notEqual(novo.cliente.id, id, 'o novo dono do número ganha outra conta');
  });

  test('cupom com "Exigir telefone verificado": sem verificação, só a faixa; verificado pelo SMS, o cupom vem', async () => {
    await prisma.configuracaoPlataforma.update({
      where: { id: 1 },
      data: {
        cupomAtivo: true,
        cupomExigirVerificado: true,
        cupomInicio: new Date('2026-11-14T00:00:00-03:00'),
        cupomFim: new Date('2026-11-16T00:00:00-03:00'),
      },
    });
    const g = await contaGoogle('g-cupom', { telefone: '43991290001' });
    const antes = await api('GET', '/cliente/cupom-lancamento', { token: g.token });
    assert.deepEqual(antes.corpo, { cupom: null, verificarTelefone: true });
    assert.equal((await verificarNaConta(g.token, '43991290001')).status, 200);
    const depois = await api('GET', '/cliente/cupom-lancamento', { token: g.token });
    assert.ok(depois.corpo.cupom, JSON.stringify(depois.corpo));
    assert.equal(depois.corpo.verificarTelefone, false);
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { cupomAtivo: false } });
  });

  test('busca do ADMIN: por e-mail e por telefone; DONO = 403', async () => {
    assert.equal((await api('GET', '/plataforma/clientes?busca=g-cupom', { token: tkDono })).status, 403);
    const r = await api('GET', '/plataforma/clientes?busca=g-cupom', { token: tkAdmin });
    assert.equal(r.status, 200);
    assert.equal(r.corpo.clientes[0].email, 'g-cupom@ex.com');
    assert.equal(r.corpo.clientes[0].google, true);
    assert.equal(r.corpo.numero, null);
    assert.equal((await api('GET', '/plataforma/clientes?busca=ab', { token: tkAdmin })).status, 400);
  });
});
