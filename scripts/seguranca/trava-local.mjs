// Trava da auditoria de segurança: TODO script de ataque importa isto primeiro.
//
//   import '../../scripts/seguranca/trava-local.mjs';          (dentro de um script)
//   node --import ./scripts/seguranca/trava-local.mjs <script> (qualquer processo, inclusive a API)
//   node scripts/seguranca/trava-local.mjs                     (só confere e diz "ok")
//
// Ao ser importada ela:
//   1. lê o api/.env (sem sobrescrever o que já está no ambiente);
//   2. ABORTA (código 1) se DATABASE_URL ou DATABASE_URL_TEST não forem localhost/127.0.0.1/::1,
//      se a URL base dos testes (TAAKI_SEG_BASE_URL, padrão http://localhost:3000) não for local,
//      ou se qualquer uma delas citar um domínio conhecido de produção;
//   3. bloqueia, neste processo, toda conexão de rede para fora da máquina (net/tls/fetch):
//      Mercado Pago, Comtele, Expo, Google, Railway e Taaki ficam inalcançáveis.
// Nada de valor de segredo é impresso: só nomes de variáveis e hosts.
import net from 'node:net';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOSTS_LOCAIS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const PRODUCAO = /taakidelivery\.com\.br|railway\.app|railway\.internal|rlwy\.net|managerpix\.com\.br|mercadopago\.com|comtele\.com\.br|exp\.host/i;

export function hostLocal(host) {
  if (host == null || host === '') return true; // sem host = localhost (padrão do Node)
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '');
  return HOSTS_LOCAIS.has(h) || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) || h === '::ffff:127.0.0.1';
}

function abortar(motivo) {
  console.error(`\n*** [trava-local] ABORTADO: ${motivo} ***\n`);
  process.exit(1);
}

function carregarEnvDaApi() {
  const arquivo = join(RAIZ, 'api', '.env');
  if (!existsSync(arquivo)) return;
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

export function conferirAmbiente(env = process.env) {
  const conferir = (nome, obrigatoria) => {
    const valor = env[nome];
    if (!valor) {
      if (obrigatoria) abortar(`${nome} ausente`);
      return;
    }
    if (PRODUCAO.test(valor)) abortar(`${nome} cita um domínio de produção`);
    let host;
    try {
      host = new URL(valor).hostname;
    } catch {
      abortar(`${nome} não é uma URL válida`);
    }
    if (!hostLocal(host)) abortar(`${nome} aponta para "${host}", não para localhost`);
  };
  conferir('DATABASE_URL', true);
  conferir('DATABASE_URL_TEST', false);
  if (!env.TAAKI_SEG_BASE_URL) env.TAAKI_SEG_BASE_URL = 'http://localhost:3000';
  conferir('TAAKI_SEG_BASE_URL', true);
}

function hostDaConexao(args) {
  let a = args[0];
  if (Array.isArray(a)) a = a[0]; // net.connect() chama socket.connect(argumentosNormalizados)
  if (a && typeof a === 'object') {
    if (a.path) return { local: true };
    return { host: a.host ?? a.hostname ?? 'localhost' };
  }
  if (typeof a === 'string' && !/^\d+$/.test(a)) return { local: true }; // pipe/socket de arquivo
  return { host: typeof args[1] === 'string' ? args[1] : 'localhost' };
}

export function bloquearRedeExterna() {
  if (globalThis.__travaLocalRede) return;
  globalThis.__travaLocalRede = true;
  const conectar = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const alvo = hostDaConexao(args);
    if (!alvo.local && !hostLocal(alvo.host)) {
      const erro = new Error(`[trava-local] conexão bloqueada para "${alvo.host}" (só localhost na auditoria)`);
      erro.code = 'TRAVA_LOCAL';
      console.error(erro.message);
      process.nextTick(() => this.destroy(erro));
      return this;
    }
    return conectar.apply(this, args);
  };
  const fetchOriginal = globalThis.fetch;
  if (fetchOriginal) {
    globalThis.fetch = async (entrada, init) => {
      const url = new URL(typeof entrada === 'string' || entrada instanceof URL ? entrada : entrada.url);
      if (!hostLocal(url.hostname)) {
        console.error(`[trava-local] fetch bloqueado para "${url.hostname}"`);
        const erro = new TypeError('fetch failed');
        erro.cause = Object.assign(new Error('bloqueado pela trava local'), { code: 'TRAVA_LOCAL' });
        throw erro;
      }
      return fetchOriginal(entrada, init);
    };
  }
}

carregarEnvDaApi();
conferirAmbiente();
bloquearRedeExterna();

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log('[trava-local] ok: banco e URL base locais; rede externa bloqueada neste processo.');
}
