import * as bloqueioLogin from './bloqueioLogin.service.js';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { compararSenha, obterHashFicticio } from '../lib/senha.js';
import { gerarAccessToken, gerarRefreshToken, hashRefreshToken, revogadoPeloCorte } from '../lib/tokens.js';
import * as usuarioRepo from '../repositories/usuario.repository.js';
import * as refreshRepo from '../repositories/refreshToken.repository.js';
import { identidadeDaLoja } from './identidade.service.js';

export function normalizarEmail(email) {
  return email.trim().toLowerCase();
}

export function usuarioPublico(u) {
  return { id: u.id, nome: u.nome, email: u.email, papel: u.papel };
}

/**
 * O usuário + a identidade da loja dele (nome, logo, cor) para o PDV e a
 * retaguarda montarem o tema. ADMIN não tem loja: `loja: null` (escolhe depois).
 */
export async function usuarioComLoja(u) {
  return { ...usuarioPublico(u), loja: u.lojaId ? await identidadeDaLoja(u.lojaId) : null };
}

const credenciaisInvalidas = () =>
  new ErroHttp(401, 'Email ou senha inválidos', { codigo: 'CREDENCIAIS_INVALIDAS' });
const refreshInvalido = () =>
  new ErroHttp(401, 'Sessão inválida. Faça login novamente.', { codigo: 'REFRESH_INVALIDO' });

/** Reuso até 2 min depois da troca, com o sucessor ainda não usado = resposta perdida (aceito). */
export const TOLERANCIA_REUSO_MS = 2 * 60_000;

/**
 * Novo par de tokens. `familiaId` ausente = login (família nova); na renovação, a mesma família.
 * Devolve também o id do registro novo (para anotar o sucessor).
 */
async function emitirSessao(usuario, db = prisma, { familiaId } = {}) {
  const refresh = gerarRefreshToken();
  const { id } = await refreshRepo.criar({ usuarioId: usuario.id, hash: refresh.hash, expiraEm: refresh.expiraEm, familiaId }, db);
  // Depois de um "sair de todos" no mesmo segundo, o access nasce no corte (senão já nasceria recusado).
  const iat = usuario.sessoesValidasDesde && usuario.sessoesValidasDesde.getTime() > Date.now() ? usuario.sessoesValidasDesde.getTime() : undefined;
  return { id, accessToken: gerarAccessToken(usuario, { iat }), refreshToken: refresh.token };
}

/** Sessão nova (família nova) para quem acabou de trocar a senha: o access nasce no corte. */
export async function sessaoDepoisDoCorte(usuario, corte, db = prisma) {
  const tokens = semId(await emitirSessao({ ...usuario, sessoesValidasDesde: corte }, db));
  return { ...tokens, usuario: await usuarioComLoja(usuario) };
}

const semId = ({ id, ...tokens }) => tokens;

export async function login({ email, senha }, agora = new Date()) {
  // Bloqueio por conta (qualquer IP), temporário e progressivo: ver bloqueioLogin.service.js.
  await bloqueioLogin.conferirBloqueio(email, agora);
  const usuario = await usuarioRepo.buscarPorEmail(normalizarEmail(email));
  // Compara mesmo sem usuário, para o tempo de resposta não revelar emails.
  const senhaOk = await compararSenha(senha, usuario?.senhaHash ?? (await obterHashFicticio()));

  if (!usuario || !senhaOk) {
    await bloqueioLogin.registrarFalha(email, agora);
    throw credenciaisInvalidas();
  }
  await bloqueioLogin.registrarSucesso(email);
  if (!usuario.ativo) {
    const quem = usuario.papel === 'ENTREGADOR' ? 'Entregador desativado. Fale com o Taaki.' : 'Usuário desativado. Fale com o dono.';
    throw new ErroHttp(403, quem, { codigo: 'USUARIO_INATIVO' });
  }

  const tokens = semId(await emitirSessao(usuario));
  return { ...tokens, usuario: await usuarioComLoja(usuario) };
}

const sessaoEncerrada = () =>
  new ErroHttp(401, 'Sessão encerrada por segurança. Faça login novamente.', { codigo: 'REFRESH_REUTILIZADO' });
// Refresh revogado pelo "sair de todos" ou pela troca/redefinição da senha: o mesmo 401 do access
// cortado (o PDV mostra a mensagem na tela de login; "por segurança" seria alarme falso).
const encerradaPeloCorte = () => new ErroHttp(401, 'Sessão encerrada. Faça login novamente.', { codigo: 'SESSAO_ENCERRADA' });

/**
 * Renova a sessão: troca o refresh por outro da mesma família (o antigo aponta para o novo).
 *
 * Refresh já trocado apresentado de novo:
 * - até 2 min depois da troca e com o sucessor ainda NÃO usado = a resposta da troca se perdeu
 *   (deploy reiniciando a API, rede caindo): aceito; o sucessor é anulado e sai outro par.
 * - fora disso (sucessor já usado, mais de 2 min, ou token encerrado no "Sair") = possível roubo:
 *   cai só a FAMÍLIA (aquele login, aquele aparelho); as outras sessões do usuário (PDV, retaguarda,
 *   app do garçom) continuam. Antes caíam todas, e um aparelho com resposta perdida derrubava os outros.
 * Duas renovações simultâneas com o mesmo token entram em fila (trava na linha do token).
 */
export async function renovar({ refreshToken }, agora = new Date()) {
  const registro = await refreshRepo.buscarPorHash(hashRefreshToken(refreshToken));
  if (!registro) throw refreshInvalido();
  if (!registro.usuario.ativo) {
    await refreshRepo.revogarTodosDoUsuario(registro.usuarioId);
    throw refreshInvalido();
  }

  const resultado = await prisma.$transaction(async (tx) => {
    const atual = await refreshRepo.travar(registro.id, tx);
    if (!atual.revogadoEm) {
      if (atual.expiraEm <= agora) return { erro: refreshInvalido() };
      await refreshRepo.revogarSeAtivo(atual.id, tx);
      const nova = await emitirSessao(registro.usuario, tx, { familiaId: atual.familiaId });
      await refreshRepo.anotarSucessor(atual.id, nova.id, tx);
      return { sessao: nova };
    }

    // Revogado pelo corte das sessões: só sessão encerrada (todas já caíram; nada a revogar).
    if (revogadoPeloCorte(atual, registro.usuario.sessoesValidasDesde)) return { erro: encerradaPeloCorte() };

    // Já trocado: resposta perdida (tolerância) ou roubo.
    const recente = atual.substituidoPorId && agora.getTime() - atual.revogadoEm.getTime() <= TOLERANCIA_REUSO_MS;
    if (recente) {
      const sucessor = await refreshRepo.travar(atual.substituidoPorId, tx);
      if (sucessor && !sucessor.revogadoEm && sucessor.expiraEm > agora) {
        await refreshRepo.revogarSeAtivo(sucessor.id, tx);
        const nova = await emitirSessao(registro.usuario, tx, { familiaId: atual.familiaId });
        await refreshRepo.anotarSucessor(atual.id, nova.id, tx);
        await refreshRepo.anotarSucessor(sucessor.id, nova.id, tx);
        return { sessao: nova };
      }
    }
    await refreshRepo.revogarFamilia(atual.familiaId, tx);
    return { erro: sessaoEncerrada() };
  });

  if (resultado.erro) throw resultado.erro;
  return semId(resultado.sessao);
}

/**
 * Idempotente: token desconhecido ou já revogado também resulta em sucesso.
 * @returns {Promise<{ id: number, papel: string } | null>} de quem era a sessão encerrada agora
 *   (null se já estava revogada ou não existe), para o entregador ficar offline.
 */
export async function logout({ refreshToken }) {
  const hash = hashRefreshToken(refreshToken);
  const token = await refreshRepo.buscarPorHash(hash);
  const revogados = await refreshRepo.revogarPorHash(hash);
  return revogados && token?.usuario ? { id: token.usuario.id, papel: token.usuario.papel } : null;
}
