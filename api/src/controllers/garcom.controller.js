import { z } from 'zod';
import { validar } from '../lib/validar.js';
import { adicionaisSchema, escolhasSchema, opcaoIdSchema, opcional, pizzaSchema } from './esquemas.js';
import * as garcomService from '../services/garcom.service.js';

const idEnvio = z.uuid({ error: 'Envio inválido' });

const abrirSchema = z.object({
  idEnvio,
  nomeCliente: z.string({ error: 'Informe o nome do cliente' }).trim().min(1, 'Informe o nome do cliente').max(60),
  mesaRotulo: opcional(10),
});

/** Item do lote. Sem preço nem peso: o preço sai do banco e prato por peso é só no balcão. */
const itemSchema = z.object({
  produtoId: z.number({ error: 'Item inválido' }).int().positive(),
  quantidade: z.number({ error: 'Quantidade inválida' }).int().min(1).max(20),
  observacao: opcional(140),
  adicionais: adicionaisSchema.optional(),
  opcaoId: opcaoIdSchema,
  escolhas: escolhasSchema,
  // Pizza: tamanho, sabores e borda (só ids; o preço sai do banco).
  pizza: pizzaSchema.optional(),
});

const lancarSchema = z
  .object({
    idEnvio,
    comandaId: z.number({ error: 'Comanda inválida' }).int().positive().optional(),
    // Comanda aberta offline: o id do envio que a abriu (a API acha a comanda por ele).
    comandaIdEnvio: z.uuid({ error: 'Comanda inválida' }).optional(),
    itens: z.array(itemSchema, { error: 'Informe os itens' }).min(1, 'Informe os itens').max(30, 'No máximo 30 itens por envio'),
  })
  .refine((d) => Boolean(d.comandaId) !== Boolean(d.comandaIdEnvio), { message: 'Informe a comanda', path: ['comandaId'] });

const idSchema = z.object({ id: z.coerce.number().int().positive() });
const cardapioSchema = z.object({ turnoId: z.coerce.number().int().positive().optional() });

/** @param {() => Date} relogio */
export function criarGarcomController(relogio = () => new Date()) {
  return {
    async inicio(req, res) {
      res.json(await garcomService.inicio(req.lojaId, req.usuario, relogio()));
    },
    async pdv(req, res) {
      res.json(await garcomService.pdv(req.lojaId, relogio()));
    },
    async cardapio(req, res) {
      const { turnoId } = validar(cardapioSchema, req.query);
      res.json(await garcomService.cardapio(req.lojaId, { turnoId }, relogio()));
    },
    async listarComandas(req, res) {
      res.json({ comandas: await garcomService.listarAbertas(req.lojaId, relogio()) });
    },
    async obterComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ comanda: await garcomService.buscarComanda(req.lojaId, id, relogio()) });
    },
    async abrirComanda(req, res) {
      const dados = validar(abrirSchema, req.body ?? {});
      const r = await garcomService.abrirComanda(req.lojaId, req.usuario, dados, relogio());
      res.status(r.repetido ? 200 : 201).json(r);
    },
    async lancarItens(req, res) {
      const dados = validar(lancarSchema, req.body ?? {});
      const r = await garcomService.lancarItens(req.lojaId, req.usuario, dados, relogio());
      res.status(r.repetido ? 200 : 201).json(r);
    },
  };
}
