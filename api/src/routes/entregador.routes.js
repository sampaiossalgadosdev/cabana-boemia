import { Router } from 'express';
import { assincrono } from '../lib/assincrono.js';
import { autenticar } from '../middlewares/autenticar.js';
import { exigirPapel } from '../middlewares/exigirPapel.js';
import { criarAreaEntregadorController } from '../controllers/entregador.controller.js';

/**
 * Área do entregador do Taaki no app (só o papel ENTREGADOR; desativado já é recusado pelo
 * `autenticar` com 401). Nunca em cache. Chamados: Etapa 2.
 * @param {{ relogio?: () => Date }} [opcoes]
 */
export function criarEntregadorRoutes({ relogio } = {}) {
  const c = criarAreaEntregadorController(relogio);
  const r = Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  r.use(autenticar, exigirPapel('ENTREGADOR'));
  r.get('/eu', assincrono(c.eu));
  r.put('/online', assincrono(c.online));
  // Chamado (Etapa 2).
  r.get('/chamados', assincrono(c.chamados));
  r.post('/chamados/:pedidoId/aceitar', assincrono(c.aceitar));
  r.post('/chamados/:pedidoId/recusar', assincrono(c.recusar));
  r.put('/aparelho', assincrono(c.registrarAparelho));
  r.delete('/aparelho', assincrono(c.removerAparelho));
  return r;
}
