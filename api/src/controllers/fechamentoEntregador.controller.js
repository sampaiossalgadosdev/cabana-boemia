/**
 * Entregadores do Taaki, Etapa 4: o financeiro do entregador (Pix manual).
 * - ADMIN (/plataforma/pagamentos-entregadores): fechamentos do dia (ou todos os aguardando),
 *   o dia em andamento, a visão do Taaki, o detalhe por pedido e "Marcar como pago".
 * - Entregador (/entregador/extrato): o dia em andamento, o último fechamento e os descontos.
 */
import { z } from 'zod';
import { validar } from '../lib/validar.js';
import * as fechamento from '../services/fechamentoEntregador.service.js';

const idSchema = z.object({ id: z.coerce.number().int().positive() });

const diaSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Data inválida');

const listarSchema = z.object({
  dia: diaSchema.optional(),
  status: z.enum(['AGUARDANDO_PAGAMENTO', 'PAGO', 'SEM_PAGAMENTO']).optional(),
});

const pagoSchema = z.object({
  observacao: z.string().trim().max(300, 'Até 300 caracteres').nullish(),
});

export function criarFechamentoEntregadorAdminController(relogio = () => new Date()) {
  return {
    async listar(req, res) {
      const filtro = validar(listarSchema, req.query ?? {});
      res.json(await fechamento.listarParaAdmin(filtro, relogio()));
    },
    async detalhe(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await fechamento.detalhe(id));
    },
    async pago(req, res) {
      const { id } = validar(idSchema, req.params);
      const { observacao } = validar(pagoSchema, req.body ?? {});
      res.json(await fechamento.marcarPago(id, { usuarioId: req.usuario.id, observacao }, relogio()));
    },
  };
}

export function criarExtratoController(relogio = () => new Date()) {
  return {
    async extrato(req, res) {
      res.json(await fechamento.extratoDoEntregador(req.usuario.id, relogio()));
    },
  };
}
