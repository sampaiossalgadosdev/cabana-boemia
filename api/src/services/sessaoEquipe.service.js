import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { emitirInterno } from '../lib/eventos.js';
import { compararSenha, gerarHashSenha } from '../lib/senha.js';
import * as refreshRepo from '../repositories/refreshToken.repository.js';

/**
 * Sessões da equipe (dono, atendente, garçom, entregador, ADMIN): "sair de todos os aparelhos",
 * trocar a própria senha e o ADMIN redefinindo a senha do dono. Encerrar = refresh revogados E o
 * access já emitido recusado na hora (`Usuario.sessoesValidasDesde` contra o `iat`), como no cliente.
 */

/** Corte das sessões: o próximo segundo cheio (token do mesmo segundo, emitido antes, cai junto). */
export const corteDasSessoes = (agora) => new Date(Math.floor(agora.getTime() / 1000) * 1000 + 1000);

/** O access ainda vale? Emitido antes de `sessoesValidasDesde` = não. `iat` é em segundos. */
export function tokenAindaValido(payload, usuario) {
  if (!usuario?.sessoesValidasDesde) return true;
  return Number(payload?.iat) * 1000 >= usuario.sessoesValidasDesde.getTime();
}

/**
 * Encerra todas as sessões do usuário na transação dada. O corte usa o relógio REAL (o mesmo que
 * assina o `iat`), nunca um injetado. Devolve o corte (um access novo emitido com `iat` = corte vale).
 * Depois do commit, chamar `derrubarConexoes`.
 */
export async function encerrarSessoes(usuarioId, db = prisma) {
  const corte = corteDasSessoes(new Date());
  await db.usuario.update({ where: { id: usuarioId }, data: { sessoesValidasDesde: corte } });
  await refreshRepo.revogarTodosDoUsuario(usuarioId, db);
  return corte;
}

/** Derruba os sockets do usuário (PDV, app, retaguarda): a reconexão é recusada pelo corte. */
export function derrubarConexoes(usuarioId) {
  emitirInterno('usuario:desativado', { usuarioId });
}

/** "Sair de todos os aparelhos": inclusive este (PDV, retaguarda e app). */
export async function sairDeTodos(usuarioId) {
  await prisma.$transaction((tx) => encerrarSessoes(usuarioId, tx));
  derrubarConexoes(usuarioId);
}

const senhaAtualIncorreta = () =>
  // 422, não 401: o app e a retaguarda tratam 401 como sessão expirada e sairiam da conta.
  new ErroHttp(422, 'A senha atual não confere.', { codigo: 'SENHA_ATUAL_INCORRETA' });

/**
 * Troca a própria senha: confere a atual, grava a nova e encerra TODAS as sessões (outros
 * aparelhos caem). Quem trocou recebe uma sessão nova (`emitir(usuario, corte)`), para não sair.
 */
export async function trocarMinhaSenha(usuarioId, { senhaAtual, senhaNova }, emitir) {
  const usuario = await prisma.usuario.findUnique({ where: { id: usuarioId } });
  if (!usuario?.ativo) throw new ErroHttp(401, 'Usuário sem acesso', { codigo: 'NAO_AUTENTICADO' });
  if (!(await compararSenha(senhaAtual, usuario.senhaHash))) throw senhaAtualIncorreta();
  const senhaHash = await gerarHashSenha(senhaNova);
  const sessao = await prisma.$transaction(async (tx) => {
    await tx.usuario.update({ where: { id: usuarioId }, data: { senhaHash } });
    const corte = await encerrarSessoes(usuarioId, tx);
    return emitir({ ...usuario, senhaHash }, corte, tx);
  });
  derrubarConexoes(usuarioId);
  return sessao;
}

/** Senha nova definida por quem administra (ADMIN para o dono, dono para o atendente, ADMIN para o entregador). */
export async function redefinirSenha(usuarioId, senha) {
  const senhaHash = await gerarHashSenha(senha);
  await prisma.$transaction(async (tx) => {
    await tx.usuario.update({ where: { id: usuarioId }, data: { senhaHash } });
    await encerrarSessoes(usuarioId, tx);
  });
  derrubarConexoes(usuarioId);
}
