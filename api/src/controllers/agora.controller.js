import { z } from 'zod';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { validar } from '../lib/validar.js';
import { idSchema } from './esquemas.js';
import * as agoraService from '../services/agora.service.js';

/** Corpo da foto (cru, como a logo): o limite do service é 600 KB; o parser corta um pouco acima. */
export const corpoFotoAgora = () => express.raw({ type: () => true, limit: '620kb' });

const denunciaSchema = z.object({
  motivo: z.enum(agoraService.MOTIVOS_DENUNCIA, { error: 'Escolha o motivo da denúncia' }),
  detalhe: z.string().trim().max(300, 'No máximo 300 caracteres').nullish(),
});
const removerSchema = z.object({ motivo: z.string({ error: 'Informe o motivo' }).trim().min(3, 'Informe o motivo').max(200, 'No máximo 200 caracteres') });
const filtroSchema = z.object({ filtro: z.enum(agoraService.NOMES_FILTRO).default('denunciados') });

/**
 * Denúncias por IP (só na memória da instância; o IP não é guardado): o cliente denuncia
 * uma ou outra foto; mais do que isso é abuso.
 */
export function criarLimitadorDenuncias({ limite = 10, janelaMs = 60 * 60 * 1000 } = {}) {
  return rateLimit({
    windowMs: janelaMs,
    limit: limite,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: { mensagem: 'Muitas denúncias a partir desta rede. Tente mais tarde.', codigo: 'MUITAS_TENTATIVAS' } }),
  });
}

/**
 * Visualizações por IP (só na memória da instância; o IP não é guardado): o app manda uma por foto
 * e por aparelho; o limite só barra quem tenta inflar o número.
 */
export function criarLimitadorVisualizacoes({ limite = 60, janelaMs = 10 * 60 * 1000 } = {}) {
  return rateLimit({
    windowMs: janelaMs,
    limit: limite,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ erro: { mensagem: 'Muitas visualizações a partir desta rede. Tente mais tarde.', codigo: 'MUITAS_TENTATIVAS' } }),
  });
}

/** Dono da loja (pela área da loja no app; ADMIN com X-Loja): as fotos no ar (com as visualizações), postar e apagar. */
export function criarAgoraLojaController(relogio = () => new Date()) {
  return {
    async listar(req, res) {
      res.json({ agora: await agoraService.noArDaLoja(req.lojaId, relogio(), { comVisualizacoes: true }), limite: agoraService.MAX_ATIVOS });
    },
    async publicar(req, res) {
      res.status(201).json({ agora: await agoraService.publicar(req.lojaId, req.usuario.id, req.body, relogio()) });
    },
    async apagar(req, res) {
      const { id } = validar(idSchema, req.params);
      await agoraService.apagar(req.lojaId, req.usuario.id, id, relogio());
      res.status(204).end();
    },
  };
}

/** Público (cliente): as fotos no ar da loja, a imagem e a denúncia. */
export function criarAgoraPublicoController(relogio = () => new Date()) {
  return {
    async daLoja(req, res) {
      res.json({ agora: await agoraService.noArDaLoja(req.lojaId, relogio()) });
    },
    async imagem(req, res) {
      const { id } = validar(idSchema, req.params);
      const img = await agoraService.imagemPublica(id, relogio());
      res.set({
        'Content-Type': img.mime,
        // Curto (não "immutable" como a logo): removida pelo ADMIN, a foto some em minutos de qualquer cache.
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
        'Cross-Origin-Resource-Policy': 'cross-origin',
      });
      res.send(img.dados);
    },
    async visualizacao(req, res) {
      const { id } = validar(idSchema, req.params);
      res.set('Cache-Control', 'no-store');
      res.status(202).json(await agoraService.registrarVisualizacao(id, relogio()));
    },
    async denunciar(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(denunciaSchema, req.body ?? {});
      res.set('Cache-Control', 'no-store');
      res.status(202).json(await agoraService.denunciar(id, dados, relogio()));
    },
  };
}

/** ADMIN: moderação (lista, a foto e remover com motivo). */
export function criarAgoraAdminController(relogio = () => new Date()) {
  return {
    async listar(req, res) {
      const { filtro } = validar(filtroSchema, req.query);
      res.json({ agora: await agoraService.listarParaAdmin({ filtro }, relogio()) });
    },
    async imagem(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await agoraService.imagemParaAdmin(id));
    },
    async remover(req, res) {
      const { id } = validar(idSchema, req.params);
      const { motivo } = validar(removerSchema, req.body ?? {});
      await agoraService.remover(id, req.usuario.id, motivo, relogio());
      res.status(204).end();
    },
  };
}
