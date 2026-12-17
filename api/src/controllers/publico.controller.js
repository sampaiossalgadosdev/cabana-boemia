import * as publicoService from '../services/publico.service.js';
import * as lojaService from '../services/loja.service.js';
import * as identidadeService from '../services/identidade.service.js';
import * as anuncioService from '../services/anuncio.service.js';
import * as catalogoImagemService from '../services/catalogoImagem.service.js';
import * as metricaService from '../services/metricaAnuncio.service.js';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { validar } from '../lib/validar.js';
import { dadosDaPlataforma, emailDoTitular } from '../lib/controlador.js';
import { idSchema } from './esquemas.js';
import { clienteOpcional } from '../middlewares/autenticarCliente.js';
import { ehContaDeDemonstracao } from '../services/cliente.service.js';

const contagem = z.number({ error: 'Contagem inválida' }).int().min(0).max(metricaService.MAX_CONTAGEM);
/** Lote de métricas do app (só contagens; nada da pessoa). */
const eventosSchema = z.object({
  eventos: z
    .array(
      z.object({
        anuncioId: z.number().int().positive(),
        local: z.enum(metricaService.LOCAIS),
        dia: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dia inválido'),
        exibicoes: contagem,
        cliques: contagem,
      }),
    )
    .min(1)
    .max(metricaService.MAX_LINHAS_POR_ENVIO),
});

/**
 * Envios de métricas por IP (só na memória da instância; o IP não é guardado):
 * o app manda no máximo um lote por minuto com ele aberto, mais ao sair.
 */
export function criarLimitadorMetricas({ limite = 30, janelaMs = 10 * 60 * 1000 } = {}) {
  return rateLimit({
    windowMs: janelaMs,
    limit: limite,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({ erro: { mensagem: 'Muitos envios. Tente mais tarde.', codigo: 'MUITAS_TENTATIVAS' } });
    },
  });
}

/** @param {() => Date} relogio injetável para testes */
export function criarPublicoController(relogio = () => new Date(), { emailTitular = emailDoTitular(), numerosDoRevisor = [] } = {}) {
  /** Imagem guardada no banco: cada envio é outro id, então o cache é de 1 ano. */
  const enviarImagem = (res, img) => {
    res.set({
      'Content-Type': img.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
      // O PDV (Electron, outra origem) e o app baixam a imagem.
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res.send(img.dados);
  };
  return {
    /**
     * Vitrine: lojas ativas com identidade, aberta agora e próxima abertura. Sem login, as lojas
     * escondidas ficam fora. Com o token da conta de demonstração (PHONE_REVISOR), entram também as
     * escondidas: é a única loja em que ela pode pedir (revisão das lojas de apps). Com qualquer
     * token a resposta não fica em cache compartilhado. Token inválido = como sem login.
     */
    async lojas(req, res) {
      const authorization = req.get('authorization');
      let comEscondidas = false;
      if (authorization) {
        res.set('Cache-Control', 'private, no-store');
        comEscondidas = ehContaDeDemonstracao(await clienteOpcional(authorization), numerosDoRevisor);
      }
      res.json({ lojas: await lojaService.listarPublicas(relogio(), { comEscondidas }) });
    },
    async cardapio(req, res) {
      res.json(await publicoService.cardapio(req.lojaId, relogio()));
    },
    async bairros(req, res) {
      res.json({ bairros: await publicoService.bairros(req.lojaId, relogio()) });
    },
    /** Imagem (logo) guardada no banco, com o tipo conferido no envio. */
    async imagem(req, res) {
      const { id } = validar(idSchema, req.params);
      enviarImagem(res, await identidadeService.imagem(id));
    },
    /**
     * Anúncios no ar agora (carrossel "Patrocinado" e tela cheia depois do pedido) e os
     * segundos até o X da tela cheia ficar clicável (o app da Play ignora o campo novo).
     */
    async anuncios(req, res) {
      const [anuncios, telaCheia] = await Promise.all([anuncioService.noAr(relogio()), anuncioService.configTelaCheia()]);
      res.json({ anuncios, telaCheia });
    },
    /** Métricas dos anúncios em lote (exibições de 1 s ou mais e cliques), só contagens. */
    async eventosAnuncios(req, res) {
      const { eventos } = validar(eventosSchema, req.body ?? {});
      res.set('Cache-Control', 'no-store');
      res.status(202).json(await metricaService.registrar(eventos, relogio()));
    },
    async imagemAnuncio(req, res) {
      const { id } = validar(idSchema, req.params);
      enviarImagem(res, await anuncioService.imagemPublica(id, relogio()));
    },
    /** Foto do banco de imagens (produtos de marca): pode ser corrigida no mesmo id, então 1 dia de cache. */
    async imagemCatalogo(req, res) {
      const { id } = validar(idSchema, req.params);
      const img = await catalogoImagemService.imagem(id);
      res.set({
        'Content-Type': img.mime,
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
        'Cross-Origin-Resource-Policy': 'cross-origin',
      });
      res.send(img.dados);
    },
    /** Tela "Sobre" do app e versão dos termos/política (aceite). */
    app(req, res) {
      res.json(dadosDaPlataforma(emailTitular));
    },
    async bairrosDaCidade(req, res) {
      res.json({ bairros: await publicoService.bairrosDaCidade() });
    },
    async config(req, res) {
      res.json(await publicoService.config(req.lojaId, relogio()));
    },
  };
}
