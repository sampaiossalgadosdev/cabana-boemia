import { lerTexto, gravarTexto, removerTexto, cofrePadrao } from './armazenamento.js';
import { ErroApi } from '../lib/api.js';

/**
 * Área do entregador do Taaki no app (Etapa 1). O entregador usa o MESMO app do cliente: entra
 * com e-mail e senha (conta criada pelo ADMIN) e o app abre a área dele no lugar das lojas.
 *
 * Sessão própria no COFRE (Keychain/Keystore), separada da do cliente:
 * { accessToken (15 min), refreshToken (30 dias, rotativo) } da API da equipe (/auth).
 */
// O SecureStore só aceita letras, números, ".", "-" e "_" na chave.
export const CHAVE_SESSAO_ENTREGADOR = 'delivery-abatia.entregador.v1';

/** Renova o access quando faltar menos que isto para vencer. */
export const MARGEM_ACESSO_MS = 60_000;

/** De quanto em quanto tempo a área consulta o estado no servidor (sem socket nesta etapa). */
export const INTERVALO_CONSULTA_MS = 30_000;

const ehJwt = (t) => typeof t === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(t);

/** @returns {Promise<{ accessToken: string, refreshToken: string } | null>} */
export async function carregarSessaoEntregador(cofre = cofrePadrao()) {
  const texto = await lerTexto(CHAVE_SESSAO_ENTREGADOR, cofre);
  if (!texto) return null;
  try {
    const s = JSON.parse(texto);
    if (!ehJwt(s?.accessToken) || typeof s.refreshToken !== 'string' || s.refreshToken.length < 20) return null;
    return { accessToken: s.accessToken, refreshToken: s.refreshToken };
  } catch {
    return null;
  }
}

export function salvarSessaoEntregador({ accessToken, refreshToken }, cofre = cofrePadrao()) {
  return gravarTexto(CHAVE_SESSAO_ENTREGADOR, JSON.stringify({ accessToken, refreshToken }), cofre);
}

export function apagarSessaoEntregador(cofre = cofrePadrao()) {
  return removerTexto(CHAVE_SESSAO_ENTREGADOR, cofre);
}

function lerExp(token) {
  try {
    const parte = token.split('.')[1];
    const b64 = parte.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(parte.length / 4) * 4, '=');
    const { exp } = JSON.parse(globalThis.atob(b64));
    return Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/** O access vence em menos de 1 minuto (ou não dá para ler): renovar antes de usar. */
export function precisaRenovarAcesso(token, agora = Date.now()) {
  const fim = lerExp(token);
  return fim == null || fim - agora < MARGEM_ACESSO_MS;
}

/** Login de outra conta da equipe (dono, atendente, garçom, ADMIN) não abre a área. */
export const ehEntregador = (usuario) => usuario?.papel === 'ENTREGADOR';

/** Mensagem do erro do login, para a tela. */
export function mensagemDoLogin(erro) {
  if (erro instanceof ErroApi) {
    if (erro.status === 401) return 'E-mail ou senha incorretos.';
    if (erro.codigo === 'USUARIO_INATIVO') return 'Seu acesso de entregador está desativado. Fale com o Taaki.';
    if (erro.status === 429) return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
    return erro.message;
  }
  return 'Sem conexão. Confira a internet e tente de novo.';
}

/** Validação da tela de login (antes de chamar a API). */
export function errosDoLogin({ email, senha }) {
  const e = {};
  if (!/^\S+@\S+\.\S+$/.test(String(email ?? '').trim())) e.email = 'Informe o e-mail';
  if (!senha) e.senha = 'Informe a senha';
  return e;
}

/**
 * O que o botão grande e o texto de situação mostram.
 * @param {{ online: boolean, textoMotivo?: string | null } | null} entregador
 */
export function situacaoDaTela(entregador) {
  const online = Boolean(entregador?.online);
  return {
    online,
    rotuloBotao: online ? 'Ficar offline' : 'Ficar online',
    titulo: online ? 'Você está online' : 'Você está offline',
    detalhe: online ? 'Os pedidos aparecem aqui quando chegarem.' : 'Fique online para receber pedidos.',
    // Offline pelo sistema (sem aceitar, recusas): o app mostra o motivo.
    motivo: online ? null : entregador?.textoMotivo ?? null,
  };
}
