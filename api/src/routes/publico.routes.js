import { Router } from 'express';
import { assincrono } from '../lib/assincrono.js';
import { criarLimitadorMetricas, criarPublicoController } from '../controllers/publico.controller.js';
import { lojaDoSite, lojaDoSlug } from '../middlewares/loja.js';
import { criarAgoraPublicoController, criarLimitadorDenuncias, criarLimitadorVisualizacoes } from '../controllers/agora.controller.js';
import * as versaoApp from '../controllers/versaoApp.controller.js';

/** Cache curto: o site reflete estoque/turno com no máximo ~15s de atraso. */
function cacheCurto(req, res, next) {
  res.set('Cache-Control', 'public, max-age=15');
  next();
}

/**
 * Cardápio: o cliente sempre confere com o servidor (`no-cache`). O bloqueio por insumo do dia
 * começa e termina a qualquer momento; com o ETag padrão do Express a conferência devolve 304
 * quando nada mudou.
 */
function cardapioSemCache(req, res, next) {
  res.set('Cache-Control', 'no-cache');
  next();
}

/**
 * Rotas públicas, sem autenticação.
 * - /lojas e /lojas/:slug/(cardapio|bairros|config): app e lojas novas.
 * - /cardapio, /bairros, /config (antigas): sempre a loja padrão (Cabana), para o site atual.
 * @param {{ relogio?: () => Date, emailTitular?: string, verificadorTelefone?: { numerosDoRevisor?: string[] } }} [opcoes]
 */
export function criarPublicoRoutes({ relogio, emailTitular, verificadorTelefone } = {}) {
  const c = criarPublicoController(relogio, { emailTitular, numerosDoRevisor: verificadorTelefone?.numerosDoRevisor ?? [] });
  const agora = criarAgoraPublicoController(relogio);
  const r = Router();
  r.use(cacheCurto);
  r.get('/lojas', assincrono(c.lojas));
  // Lista da cidade (cadastro de endereço no Perfil do app, sem loja escolhida).
  r.get('/bairros-da-cidade', assincrono(c.bairrosDaCidade));
  r.get('/lojas/:slug/cardapio', cardapioSemCache, lojaDoSlug, assincrono(c.cardapio));
  r.get('/lojas/:slug/bairros', lojaDoSlug, assincrono(c.bairros));
  r.get('/lojas/:slug/config', lojaDoSlug, assincrono(c.config));
  // Agora (stories da loja): as fotos no ar, a imagem (só enquanto no ar), a visualização (uma por
  // aparelho, só o total) e a denúncia do cliente.
  r.get('/lojas/:slug/agora', lojaDoSlug, assincrono(agora.daLoja));
  r.get('/agora/imagens/:id', assincrono(agora.imagem));
  r.post('/agora/:id/visualizacao', criarLimitadorVisualizacoes(), assincrono(agora.visualizacao));
  r.post('/agora/:id/denuncias', criarLimitadorDenuncias(), assincrono(agora.denunciar));
  // Logo enviada pela retaguarda: cada envio é outro id, então o cache é longo.
  r.get('/imagens/:id', assincrono(c.imagem));
  // Carrossel "Patrocinado" do Início do app (o que está no ar agora) e a imagem de cada anúncio.
  r.get('/anuncios', assincrono(c.anuncios));
  r.get('/anuncios/imagens/:id', assincrono(c.imagemAnuncio));
  // Banco de imagens da plataforma (fotos dos produtos de marca, usadas pelas lojas).
  r.get('/catalogo/imagens/:id', assincrono(c.imagemCatalogo));
  // Métricas dos anúncios: o app manda em lote (só contagens, nada da pessoa).
  r.post('/anuncios/eventos', criarLimitadorMetricas(), assincrono(c.eventosAnuncios));
  // Dados da plataforma (tela "Sobre" do app) e a versão dos termos/política (aceite).
  r.get('/app', c.app);
  // Controle de atualizações do app (o modo e os builds da plataforma; o app decide sozinho).
  r.get('/app/atualizacao', assincrono(versaoApp.paraApp));
  r.get('/cardapio', cardapioSemCache, lojaDoSite, assincrono(c.cardapio));
  r.get('/bairros', lojaDoSite, assincrono(c.bairros));
  r.get('/config', lojaDoSite, assincrono(c.config));
  return r;
}
