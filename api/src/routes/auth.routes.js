import { Router } from 'express';
import { assincrono } from '../lib/assincrono.js';
import { autenticar } from '../middlewares/autenticar.js';
import { criarLimitadorLogin, criarLimitadorTrocaSenha } from '../middlewares/limitarLogin.js';
import * as auth from '../controllers/auth.controller.js';

/** @param {{ limiteLogin?: number }} [opcoes] */
export function criarAuthRoutes({ limiteLogin } = {}) {
  const r = Router();
  r.post('/login', criarLimitadorLogin({ limite: limiteLogin }), assincrono(auth.login));
  r.post('/refresh', assincrono(auth.refresh));
  r.post('/logout', assincrono(auth.logout));
  r.get('/me', autenticar, assincrono(auth.me));
  r.post('/sair-de-todos', autenticar, assincrono(auth.sairDeTodos));
  // Só falhas contam (senha atual errada), por usuário: contra adivinhar a senha com um access roubado.
  r.put('/senha', autenticar, criarLimitadorTrocaSenha(), assincrono(auth.trocarSenha));
  return r;
}
