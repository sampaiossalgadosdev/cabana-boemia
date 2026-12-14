/**
 * Login de parceiro (loja ou entregador): o mesmo app do cliente, com e-mail e senha da conta da
 * equipe (`POST /auth/login`, o mesmo da retaguarda). O papel decide a área:
 * - ENTREGADOR → área do entregador (a de sempre);
 * - DONO → área da loja dele;
 * - ADMIN → escolhe a loja ("Em qual loja?", como no PDV) e abre a área daquela loja;
 * - ATENDENTE e GARCOM → recusados com o motivo (o login é desfeito na API).
 *
 * Sessão própria no COFRE (Keychain/Keystore), separada da do cliente:
 * { accessToken (15 min), refreshToken (30 dias, rotativo), papel, loja? (só o ADMIN: a escolhida) }.
 * A sessão antiga do entregador (`delivery-abatia.entregador.v1`) é migrada na primeira leitura,
 * sem deslogar ninguém. Sem React Native aqui: testado no Node.
 */
import { lerTexto, gravarTexto, removerTexto, cofrePadrao } from './armazenamento.js';
import { CHAVE_SESSAO_ENTREGADOR, carregarSessaoEntregador } from './entregador.js';
import { ErroApi } from '../lib/api.js';

// O SecureStore só aceita letras, números, ".", "-" e "_" na chave.
export const CHAVE_SESSAO_PARCEIRO = 'delivery-abatia.parceiro.v1';

/** Papéis que abrem uma área no app. */
export const PAPEIS_DO_APP = ['ENTREGADOR', 'DONO', 'ADMIN'];

const MENSAGENS_RECUSA = {
  GARCOM: 'Este usuário é garçom: use o app Taaki Garçom no celular.',
  ATENDENTE: 'Por enquanto só o dono da loja entra no app. Atendente: use o PDV da loja.',
};

/** Área do papel: 'ENTREGADOR' | 'LOJA' (DONO e ADMIN) | null (não abre nada). */
export function areaDoPapel(papel) {
  if (papel === 'ENTREGADOR') return 'ENTREGADOR';
  if (papel === 'DONO' || papel === 'ADMIN') return 'LOJA';
  return null;
}

/** Motivo da recusa do login no app (null = o papel entra). */
export function recusaDoPapel(papel) {
  if (PAPEIS_DO_APP.includes(papel)) return null;
  return MENSAGENS_RECUSA[papel] ?? 'Esta conta não entra no app. Fale com o Taaki.';
}

const ehJwt = (t) => typeof t === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(t);
const lojaValida = (l) => l && typeof l.slug === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(l.slug);

function sessaoValida(s) {
  if (!ehJwt(s?.accessToken) || typeof s.refreshToken !== 'string' || s.refreshToken.length < 20) return null;
  if (!PAPEIS_DO_APP.includes(s.papel)) return null;
  return {
    accessToken: s.accessToken,
    refreshToken: s.refreshToken,
    papel: s.papel,
    // Só o ADMIN guarda a loja escolhida (o DONO trabalha na do cadastro).
    loja: s.papel === 'ADMIN' && lojaValida(s.loja) ? { slug: s.loja.slug, nome: String(s.loja.nome ?? s.loja.slug) } : null,
  };
}

export function salvarSessaoParceiro(sessao, cofre = cofrePadrao()) {
  const s = sessaoValida(sessao);
  if (!s) return Promise.resolve(false);
  return gravarTexto(CHAVE_SESSAO_PARCEIRO, JSON.stringify(s), cofre);
}

export async function apagarSessaoParceiro(cofre = cofrePadrao()) {
  await removerTexto(CHAVE_SESSAO_PARCEIRO, cofre);
  await removerTexto(CHAVE_SESSAO_ENTREGADOR, cofre);
}

/**
 * Sessão de parceiro do cofre. Sem a nova e com a antiga do entregador: migra (grava a nova com
 * `papel: 'ENTREGADOR'` e só então apaga a antiga), para o entregador não sair da conta.
 * @returns {Promise<{ accessToken, refreshToken, papel, loja } | null>}
 */
export async function carregarSessaoParceiro(cofre = cofrePadrao()) {
  const texto = await lerTexto(CHAVE_SESSAO_PARCEIRO, cofre);
  if (texto) {
    try {
      const s = sessaoValida(JSON.parse(texto));
      if (s) return s;
    } catch {
      // dado ruim: tenta a antiga abaixo
    }
  }
  const antiga = await carregarSessaoEntregador(cofre);
  if (!antiga) return null;
  const migrada = { ...antiga, papel: 'ENTREGADOR', loja: null };
  if (await salvarSessaoParceiro(migrada, cofre)) await removerTexto(CHAVE_SESSAO_ENTREGADOR, cofre);
  return migrada;
}

/** 45 → "45 segundos"; 900 → "15 minutos"; 3600 → "1 hora"; 5400 → "1 hora e 30 minutos". */
export function tempoDeEspera(segundos) {
  const s = Math.max(1, Math.ceil(Number(segundos) || 0));
  if (s < 60) return `${s} segundo${s === 1 ? '' : 's'}`;
  const total = Math.ceil(s / 60);
  if (total < 60) return `${total} minuto${total === 1 ? '' : 's'}`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  const horas = `${h} hora${h === 1 ? '' : 's'}`;
  return m ? `${horas} e ${m} minuto${m === 1 ? '' : 's'}` : horas;
}

/** Mensagem do erro do login, para a tela. */
export function mensagemDoLoginParceiro(erro) {
  if (erro instanceof ErroApi) {
    if (erro.status === 401) return 'E-mail ou senha incorretos.';
    if (erro.codigo === 'USUARIO_INATIVO') return erro.message || 'Seu acesso está desativado. Fale com o Taaki.';
    // Conta bloqueada por senhas erradas (15 min, depois 30, 60, até 2 h): a API manda quanto falta.
    if (erro.codigo === 'CONTA_BLOQUEADA') {
      const segundos = Number(erro.detalhes?.segundos);
      return segundos > 0
        ? `Muitas senhas erradas nesta conta. Tente de novo em ${tempoDeEspera(segundos)}.`
        : 'Muitas senhas erradas nesta conta. Espere alguns minutos e tente de novo.';
    }
    if (erro.status === 429) return 'Muitas tentativas. Espere alguns minutos e tente de novo.';
    return erro.message;
  }
  if (erro?.recusaDoPapel) return erro.message;
  return 'Sem conexão. Confira a internet e tente de novo.';
}
