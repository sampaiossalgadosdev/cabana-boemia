import { Router } from 'express';
import { assincrono } from '../lib/assincrono.js';
import { ErroHttp } from '../lib/erros.js';
import { autenticar } from '../middlewares/autenticar.js';
import { lojaDaEquipe } from '../middlewares/loja.js';
import { criarGarcomController } from '../controllers/garcom.controller.js';
import { PAPEIS_DO_GARCOM, exigirLigado } from '../services/garcom.service.js';

/** GARCOM, DONO e ATENDENTE (loja pequena: a mesma pessoa no balcão e nas mesas). ADMIN não. */
function exigirPapelDoSalao(req, res, next) {
  if (!PAPEIS_DO_GARCOM.includes(req.usuario?.papel)) {
    return next(new ErroHttp(403, 'Sem permissão para o salão pelo celular', { codigo: 'SEM_PERMISSAO' }));
  }
  next();
}

/**
 * App do garçom (Taaki Garçom), sempre na loja do usuário. Com o "Salão pelo celular" desligado
 * na loja, tudo menos /inicio responde 403 SALAO_CELULAR_DESLIGADO (o app mostra o aviso).
 * O garçom não fecha, não recebe e não remove itens (só o PDV).
 * @param {{ relogio?: () => Date }} [opcoes]
 */
export function criarGarcomRoutes({ relogio } = {}) {
  const c = criarGarcomController(relogio);
  const r = Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  r.use(autenticar, exigirPapelDoSalao, lojaDaEquipe);
  r.get('/inicio', assincrono(c.inicio));
  r.use(assincrono(async (req, res, next) => {
    await exigirLigado(req.lojaId);
    next();
  }));
  r.get('/pdv', assincrono(c.pdv));
  r.get('/cardapio', assincrono(c.cardapio));
  r.get('/comandas', assincrono(c.listarComandas));
  r.get('/comandas/:id', assincrono(c.obterComanda));
  r.post('/comandas', assincrono(c.abrirComanda));
  r.post('/lancamentos', assincrono(c.lancarItens));
  return r;
}
