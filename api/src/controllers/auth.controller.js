import { z } from 'zod';
import { validar } from '../lib/validar.js';
import * as authService from '../services/auth.service.js';
import { identidadeDaLoja } from '../services/identidade.service.js';
import * as sessaoEquipe from '../services/sessaoEquipe.service.js';
import { sairDaSessaoDoEntregador } from '../services/chamado.service.js';

const loginSchema = z.object({
  email: z.string().trim().min(1, 'Informe o email'),
  senha: z.string().min(1, 'Informe a senha'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Informe o refreshToken'),
});

export async function login(req, res) {
  res.json(await authService.login(validar(loginSchema, req.body)));
}

export async function refresh(req, res) {
  res.json(await authService.renovar(validar(refreshSchema, req.body)));
}

export async function logout(req, res) {
  const usuario = await authService.logout(validar(refreshSchema, req.body));
  // Entregador que sai do app fica offline: a loja não pode contar com quem não está logado.
  if (usuario?.papel === 'ENTREGADOR') await sairDaSessaoDoEntregador(usuario.id);
  res.status(204).end();
}

const trocarSenhaSchema = z.object({
  senhaAtual: z.string().min(1, 'Informe a senha atual'),
  senhaNova: z.string().min(8, 'A senha nova precisa ter pelo menos 8 caracteres').max(72, 'Senha longa demais'),
});

/** "Sair de todos os aparelhos" da conta da equipe (inclusive este): 204. */
export async function sairDeTodos(req, res) {
  await sessaoEquipe.sairDeTodos(req.usuario.id);
  if (req.usuario.papel === 'ENTREGADOR') await sairDaSessaoDoEntregador(req.usuario.id);
  res.status(204).end();
}

/** Troca a própria senha: os outros aparelhos saem; este recebe uma sessão nova. */
export async function trocarSenha(req, res) {
  const dados = validar(trocarSenhaSchema, req.body ?? {});
  res.json(await sessaoEquipe.trocarMinhaSenha(req.usuario.id, dados, authService.sessaoDepoisDoCorte));
}

export async function me(req, res) {
  res.json({ usuario: { ...req.usuario, loja: req.lojaDoUsuario ? await identidadeDaLoja(req.lojaDoUsuario) : null } });
}
