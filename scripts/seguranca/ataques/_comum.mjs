// Peças comuns dos scripts de ataque da auditoria de segurança (fase de verificação).
//
// A TRAVA vem primeiro: aborta se o banco ou a URL base não forem locais e bloqueia a rede externa
// neste processo. Depois sobe a API EM PROCESSO (criarApp + Socket.IO) numa porta aleatória de
// 127.0.0.1, com o Mercado Pago e o push do Expo FALSOS da auditoria (nada sai da máquina).
//
// Uso típico:
//   import { subirApi, entrarTodos, coletarRecursos, salvar } from './_comum.mjs';
//   const api = await subirApi();
//   const ids = await entrarTodos(api);
//   ...
//   await api.fechar();
//
// Nenhum valor de segredo é impresso. Senhas: as do seed falso (ambiente local).
import '../trava-local.mjs';
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const PASTA_RESULTADOS = path.join(RAIZ, 'docs', 'seguranca', 'resultados');

export const SENHA = {
  admin: 'Admin-Falso-123',
  dono: 'Dono-Falso-123',
  atendente: 'Atendente-Falso-123',
  garcom: 'Garcom-Falso-123',
  entregador: 'Entregador-Falso-123',
};
/** Loja A da matriz = a que tem o salão pelo celular ligado (garçom, atendente e dono). */
export const LOJA_A = 'seg-propria';
/** Loja B = a loja com entregadores do Taaki e pagamento online (dono B). */
export const LOJA_B = 'seg-plataforma';
export const LOJA_C = 'seg-manual';
/** Clientes do seed (modo test do verificador: número → código). */
export const CLIENTES = {
  A: { telefone: '+5543990000001', codigo: '111111' },
  B: { telefone: '+5543990000002', codigo: '222222' },
  C: { telefone: '+5543990000003', codigo: '333333' },
};

const { prisma } = await import('../../../api/src/lib/prisma.js');
export { prisma };

/** Mercado Pago, Expo e mapas falsos + a API em processo. */
export async function subirApi(opcoesApp = {}) {
  const { criarApp } = await import('../../../api/src/app.js');
  const { criarTempoReal } = await import('../../../api/src/lib/tempoReal.js');
  const { criarServicoPagamentos } = await import('../../../api/src/services/pagamento.service.js');
  const { criarServicoConexaoMp } = await import('../../../api/src/services/conexaoMp.service.js');
  const { criarClienteMercadoPago } = await import('../../../api/src/lib/mercadoPago.js');
  const { usarEnviadorPush, criarEnviadorPush } = await import('../../../api/src/lib/push.js');
  const { criarMercadoPagoFalso, criarExpoFalso } = await import('../../../api/auditoria/apoio.js');

  const conexoes = await prisma.conexaoMercadoPago.findMany({ include: { loja: { select: { slug: true } } } });
  const mp = criarMercadoPagoFalso({ contas: Object.fromEntries(conexoes.map((c) => [`APP_USR-falso-${c.loja.slug}`, c.mpUserId])) });
  // O MP falso numera os pagamentos a partir de 50000 em cada processo: avança até passar dos ids que o
  // banco local já tem (senão o Pagamento novo colide no índice único do mpPaymentId).
  const maiorId = await prisma.$queryRaw`SELECT COALESCE(MAX(NULLIF(regexp_replace("mpPaymentId", '\D', '', 'g'), '')::bigint), 0) AS m FROM "Pagamento"`;
  for (let i = 50_000; i <= Number(maiorId[0].m); i++) {
    await mp.fetch('https://api.mercadopago.com/v1/payments', { method: 'POST', headers: {}, body: JSON.stringify({ transaction_amount: 0 }) });
  }
  mp.chamadas.length = 0;
  const expo = criarExpoFalso();
  usarEnviadorPush(criarEnviadorPush({ fetch: expo.fetch, token: '', log: () => {} }));
  const clienteMp = criarClienteMercadoPago({
    fetch: mp.fetch,
    config: { clientId: process.env.MP_CLIENT_ID, clientSecret: process.env.MP_CLIENT_SECRET, redirectUri: process.env.MP_REDIRECT_URI },
  });
  const silencioso = { warn: () => {}, info: () => {} };
  const pagamentos = criarServicoPagamentos({ mercadoPago: clienteMp, log: silencioso });
  const conexaoMp = criarServicoConexaoMp({ mercadoPago: clienteMp, log: silencioso, pagamentos });
  // Serviço de mapas REAL sem chave do Google (nada é chamado; distância estimada).
  const { criarServicoMapas } = await import('../../../api/src/services/mapa.service.js');
  const mapas = criarServicoMapas({ config: { chaveServidor: '', chaveWeb: '', centro: { lat: -23.3049, lng: -50.3133 } }, log: { info() {}, warn() {} } });
  // SEG_LOG_HTTP=1 (o executor rodar-todos.mjs): log de acesso sempre ligado, para a varredura dos logs.
  const app = criarApp({ log: true, mapas, pagamentos, conexaoMp, ...opcoesApp, ...(process.env.SEG_LOG_HTTP === '1' && { log: true }) });
  const servidor = http.createServer(app);
  const io = criarTempoReal(servidor, { corsOrigins: ['http://localhost:5174'] });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const origem = `http://127.0.0.1:${servidor.address().port}`;
  const base = `${origem}/api`;

  async function api(metodo, rota, { token, corpo, headers = {}, bruto, tipo } = {}) {
    const h = { ...(token && { authorization: `Bearer ${token}` }), ...headers };
    let body;
    if (bruto !== undefined) {
      body = bruto;
      if (tipo) h['content-type'] = tipo;
    } else if (corpo !== undefined) {
      body = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
      h['content-type'] ??= 'application/json';
    }
    const url = rota.startsWith('http') ? rota : rota.startsWith('/api') || !rota.startsWith('/') ? `${origem}${rota.startsWith('/') ? '' : '/'}${rota}` : `${base}${rota}`;
    const t0 = performance.now();
    const res = await fetch(url, { method: metodo, headers: h, body, redirect: 'manual' });
    const texto = await res.text();
    let dados = texto;
    try {
      dados = texto ? JSON.parse(texto) : null;
    } catch {
      // HTML ou texto
    }
    return { status: res.status, corpo: dados, texto, headers: res.headers, ms: performance.now() - t0 };
  }

  return {
    app,
    servidor,
    io,
    origem,
    base,
    api,
    mp,
    expo,
    pagamentos,
    conexaoMp,
    async fechar() {
      usarEnviadorPush(null);
      io.close();
      await new Promise((ok) => servidor.close(() => ok()));
    },
  };
}

/** Faz login de todas as identidades da matriz. Devolve { nome: { token, papel, lojaId, refresh? } }. */
export async function entrarTodos({ api }) {
  const lojas = Object.fromEntries((await prisma.loja.findMany({ select: { id: true, slug: true } })).map((l) => [l.slug, l.id]));
  async function equipe(email, senha) {
    const r = await api('POST', '/auth/login', { corpo: { email, senha } });
    if (r.status !== 200) throw new Error(`login ${email}: HTTP ${r.status}`);
    return { token: r.corpo.accessToken, refresh: r.corpo.refreshToken, papel: r.corpo.usuario.papel, usuarioId: r.corpo.usuario.id, lojaId: r.corpo.usuario.loja?.id ?? null };
  }
  async function cliente({ telefone, codigo }) {
    const r = await api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone, codigo, refresh: true } });
    if (r.status !== 200) throw new Error(`login cliente ${telefone.slice(-4)}: HTTP ${r.status}`);
    return { token: r.corpo.token, refresh: r.corpo.refreshToken, papel: 'CLIENTE', clienteId: r.corpo.cliente.id, lojaId: null };
  }
  return {
    lojas,
    ids: {
      anonimo: { token: null, papel: 'ANONIMO', lojaId: null },
      clienteA: await cliente(CLIENTES.A),
      clienteB: await cliente(CLIENTES.B),
      entregadorA: await equipe('entregador1@seguranca.invalid', SENHA.entregador),
      entregadorB: await equipe('entregador2@seguranca.invalid', SENHA.entregador),
      garcomA: await equipe(`garcom@${LOJA_A}.invalid`, SENHA.garcom),
      atendenteA: await equipe(`atendente@${LOJA_A}.invalid`, SENHA.atendente),
      donoA: await equipe(`dono@${LOJA_A}.invalid`, SENHA.dono),
      donoB: await equipe(`dono@${LOJA_B}.invalid`, SENHA.dono),
      admin: await equipe('admin@seguranca.invalid', SENHA.admin),
    },
  };
}

/** Grava um arquivo de resultado em docs/seguranca/resultados/ (sem segredos). */
export function salvar(nome, conteudo) {
  mkdirSync(PASTA_RESULTADOS, { recursive: true });
  const arquivo = path.join(PASTA_RESULTADOS, nome);
  writeFileSync(arquivo, typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo, null, 2));
  return arquivo;
}

/** Placar simples: cada ataque registra { tema, caso, esperado, obtido, achado }. */
export function criarPlacar(tema) {
  const casos = [];
  return {
    casos,
    registrar(caso, { esperado, obtido, achado = false, nota = '' }) {
      casos.push({ tema, caso, esperado, obtido, achado, nota });
      console.log(`${achado ? 'ACHADO' : 'ok    '} [${tema}] ${caso} | esperado: ${esperado} | obtido: ${obtido}${nota ? ` | ${nota}` : ''}`);
    },
    resumo() {
      const achados = casos.filter((c) => c.achado);
      return { tema, total: casos.length, achados: achados.length, casos };
    },
  };
}

/** Rotas registradas no Express (método + caminho completo), lidas da pilha de middlewares. */
export function extrairRotas(app) {
  const rotas = [];
  const prefixoDo = (layer) => {
    if (layer.regexp?.fast_slash) return '';
    const src = layer.regexp?.source ?? '';
    const m = src.match(/^\^(.*?)\\\/\?\(\?=\\\/\|\$\)$/);
    if (!m) return null;
    return m[1].replace(/\\\//g, '/');
  };
  const percorrer = (stack, prefixo) => {
    for (const layer of stack) {
      if (layer.route) {
        const caminhos = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        for (const c of caminhos) {
          if (typeof c !== 'string') continue;
          for (const metodo of Object.keys(layer.route.methods).filter((m) => m !== '_all')) {
            rotas.push({ metodo: metodo.toUpperCase(), caminho: `${prefixo}${c}`.replace(/\/+/g, '/') });
          }
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        const p = prefixoDo(layer);
        if (p == null) continue;
        percorrer(layer.handle.stack, `${prefixo}${p}`);
      }
    }
  };
  percorrer(app._router.stack, '');
  const vistos = new Set();
  return rotas.filter((r) => {
    const k = `${r.metodo} ${r.caminho}`;
    if (vistos.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

export const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
