/**
 * Cliente HTTP do app do garçom. Base = `VITE_API_URL` (o servidor, sem /api; vazio = o mesmo
 * domínio em que o app está aberto, como em taakidelivery.com.br/garcom/). Erro da API vira um
 * Error com `status`, `codigo` e `detalhes`; sem resposta (rede, tempo esgotado), sem `status`.
 */
import { criarSessao } from './sessao.js';
import { mensagemDaApi } from './erros.js';

const servidor = (import.meta.env?.VITE_API_URL ?? '').replace(/\/+$/, '').replace(/\/api$/, '');
export const BASE_API = `${servidor}/api`;
/** Origem do Socket.IO (que fica em /api/socket.io). */
export const ORIGEM_SOCKET = servidor || window.location.origin;
const TEMPO_LIMITE_MS = 15_000;

export async function enviar(metodo, rota, { corpo, token } = {}) {
  const headers = { accept: 'application/json' };
  if (corpo !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${BASE_API}${rota}`, {
      method: metodo,
      headers,
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      cache: 'no-store',
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch {
    throw new Error('Sem conexão com o servidor.');
  }
  const texto = await res.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = null;
  }
  if (!res.ok) {
    const e = dados?.erro ?? {};
    throw Object.assign(new Error(mensagemDaApi(res.status, e)), { status: res.status, codigo: e.codigo, detalhes: e.detalhes });
  }
  return dados;
}

/** Web Locks entre abas (renovar o refresh uma vez só); sem suporte, só dentro da aba. */
const travar = (fn) => (globalThis.navigator?.locks ? navigator.locks.request('taaki-garcom:refresh', fn) : fn());

export function criarSessaoDoApp(aoExpirar) {
  return criarSessao({ armazenamento: globalThis.localStorage, enviar, travar, aoExpirar });
}
