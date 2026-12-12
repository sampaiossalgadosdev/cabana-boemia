/**
 * Push do CLIENTE (aceite manual da loja): pedido aceito, recusado ou cancelado porque a loja não
 * respondeu a tempo. A permissão é pedida só depois do primeiro pedido enviado; com a permissão já
 * dada, o aparelho é registrado de novo em silêncio a cada abertura logada (o token pode mudar).
 * "Sair" tira o aparelho na API; "Sair de todos" e a exclusão da conta a API tira sozinha.
 * Sem push no build (Expo Go, web): nada acontece. Nunca lança.
 */
import { configurarNotificacoes, obterTokenPush, plataformaDoPush, pushDisponivel } from './notificacoes.js';
import { registrarAparelhoCliente, removerAparelhoCliente } from './api.js';

let registrado = null; // token registrado para o cliente logado nesta abertura

/** Token registrado agora (para tirar no "Sair"), ou null. */
export const tokenPushDoCliente = () => registrado;

/**
 * Registra o aparelho do cliente logado. `pedirPermissao`: depois do pedido enviado (pergunta ao
 * sistema); sem ela, só se a permissão já foi dada. `chamar` = o do ClienteProvider.
 */
export async function registrarPushDoCliente(chamar, { pedirPermissao = false } = {}) {
  try {
    if (!pushDisponivel()) return null;
    if (!(await configurarNotificacoes())) return null;
    const token = await obterTokenPush({ pedir: pedirPermissao });
    if (!token) return null;
    await chamar((at) => registrarAparelhoCliente(at, { tokenPush: token, plataforma: plataformaDoPush() }));
    registrado = token;
    return token;
  } catch {
    return null;
  }
}

/**
 * "Sair": tira o aparelho na API com o token de acesso que ainda vale (sem esperar a resposta:
 * sem rede, o próximo login de outra conta no aparelho passa o token para ela). Nunca lança.
 */
export function tirarPushDoCliente(tokenAcesso) {
  const t = registrado;
  registrado = null;
  if (!t || !tokenAcesso) return Promise.resolve();
  return removerAparelhoCliente(tokenAcesso, t).catch(() => {});
}

/** A sessão acabou sem "Sair" (sair de todos, conta excluída, sessão expirada): esquece o token. */
export function esquecerPushDoCliente() {
  registrado = null;
}
