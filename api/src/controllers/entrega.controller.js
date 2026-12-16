/**
 * Entregadores do Taaki, Etapa 3 (entrega e exceções): os passos do entregador no app
 * (/entregador/chamados/:pedidoId/...), a devolução no PDV (/equipe/pedidos/:id/devolvido) e as
 * telas do ADMIN (/plataforma/entregas, /plataforma/clientes-marcados).
 */
import { z } from 'zod';
import { validar } from '../lib/validar.js';
import * as entregaService from '../services/entrega.service.js';
import * as chamadoService from '../services/chamado.service.js';

const pedidoIdSchema = z.object({ pedidoId: z.coerce.number().int().positive() });
const idSchema = z.object({ id: z.coerce.number().int().positive() });
const TIPOS = ['CLIENTE_NAO_ATENDEU', 'CANCELADO_APOS_ACEITE', 'PEDIDO_PERDIDO', 'CANCELADO_COM_DINHEIRO', 'ENTREGA_PELA_LOJA'];
const filtroOcorrencias = z.object({ tipo: z.enum(TIPOS).optional() });

/** Passos do entregador no app. */
export function criarEntregaEntregadorController(relogio = () => new Date()) {
  const passo = (fn) => async (req, res) => {
    const { pedidoId } = validar(pedidoIdSchema, req.params);
    res.json({ pedido: await fn(req.usuario.id, pedidoId, relogio()) });
  };
  return {
    retirei: passo(entregaService.retirei),
    cheguei: passo(entregaService.cheguei),
    naoAtendeu: passo(entregaService.clienteNaoAtendeu),
    entregue: passo(entregaService.entregue),
    perdi: passo(entregaService.perdi),
  };
}

/** PDV: "Pedido devolvido: cliente não atendeu". */
export function criarEntregaEquipeController(relogio = () => new Date()) {
  return {
    async devolvido(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ pedido: await entregaService.pedidoDevolvido(req.lojaId, id, { usuarioId: req.usuario.id, agora: relogio() }) });
    },
    /** "Entregar com motoboy da loja" (só com o chamado disponível). */
    async entregaPelaLoja(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ pedido: await chamadoService.entregarPelaLoja(req.lojaId, id, { usuarioId: req.usuario.id, agora: relogio() }) });
    },
    /** Modo HÍBRIDO: prévia da chamada (pode chamar, o motivo, quanto a loja deve, o aviso). */
    async previaChamarTaaki(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ chamada: await chamadoService.previaDaChamada(req.lojaId, id) });
    },
    /**
     * "Chamar entregador Taaki": `cientePagamentoNaEntrega: true` obrigatório no pedido não pago
     * cobrado com a maquininha da loja (cartão ou Pix na entrega).
     */
    async chamarTaaki(req, res) {
      const { id } = validar(idSchema, req.params);
      const { cientePagamentoNaEntrega } = validar(
        z.object({ cientePagamentoNaEntrega: z.boolean({ error: 'Confirmação inválida' }).optional() }),
        req.body ?? {},
      );
      res.json({
        pedido: await chamadoService.chamarTaaki(req.lojaId, id, { usuarioId: req.usuario.id, ciente: cientePagamentoNaEntrega === true, agora: relogio() }),
      });
    },
  };
}

/** ADMIN: dinheiro pendente, finalizar pelo entregador, ocorrências e clientes marcados. */
export function criarEntregaAdminController(relogio = () => new Date()) {
  return {
    async emAndamento(req, res) {
      res.json({ entregas: await entregaService.listarEmAndamento() });
    },
    async esperando(req, res) {
      res.json({ chamados: await entregaService.listarEsperando() });
    },
    async reabrir(req, res) {
      const { pedidoId } = validar(pedidoIdSchema, req.params);
      res.json(await chamadoService.reabrirPeloAdmin(pedidoId, relogio()));
    },
    async dinheiroPendente(req, res) {
      res.json({ pendentes: await entregaService.listarDinheiroPendente() });
    },
    async liberarDinheiro(req, res) {
      const { pedidoId } = validar(pedidoIdSchema, req.params);
      res.json(await entregaService.liberarDinheiro(pedidoId, req.usuario.id, relogio()));
    },
    async finalizar(req, res) {
      const { pedidoId } = validar(pedidoIdSchema, req.params);
      res.json({ pedido: await entregaService.finalizarPeloAdmin(pedidoId, { usuarioId: req.usuario.id, agora: relogio() }) });
    },
    async ocorrencias(req, res) {
      const { tipo } = validar(filtroOcorrencias, req.query ?? {});
      res.json({ ocorrencias: await entregaService.listarOcorrencias({ tipo }) });
    },
    async clientesMarcados(req, res) {
      res.json({ clientes: await entregaService.listarClientesMarcados() });
    },
    async desmarcarCliente(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await entregaService.desmarcarCliente(id));
    },
  };
}
