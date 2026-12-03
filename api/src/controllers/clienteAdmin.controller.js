import { z } from 'zod';
import { validar } from '../lib/validar.js';
import * as service from '../services/clienteAdmin.service.js';

const buscaSchema = z.object({ busca: z.string({ error: 'Digite o telefone ou o e-mail' }).trim().min(3, 'Digite pelo menos 3 caracteres').max(120) });
const idSchema = z.object({ id: z.coerce.number().int().positive() });
const desvincularSchema = z.object({
  motivo: z.string({ error: 'Informe o motivo' }).trim().min(3, 'Informe o motivo').max(300, 'No máximo 300 caracteres'),
});
const telefoneSchema = z.object({ telefone: z.string({ error: 'Informe o celular' }).trim().max(30) });

/** Tela "Clientes" do ADMIN (rotas em /plataforma). @param {() => Date} relogio */
export function criarClientesAdminController(relogio = () => new Date()) {
  return {
    async buscar(req, res) {
      const { busca } = validar(buscaSchema, req.query);
      res.json(await service.buscar(busca));
    },
    async desvincularTelefone(req, res) {
      const { id } = validar(idSchema, req.params);
      const { motivo } = validar(desvincularSchema, req.body ?? {});
      res.json({ desvinculo: await service.desvincular(id, { usuarioId: req.usuario.id, motivo, agora: relogio() }) });
    },
    async desmarcarTelefone(req, res) {
      const { telefone } = validar(telefoneSchema, req.body ?? {});
      res.json(await service.desmarcarTelefone(telefone));
    },
    async historico(req, res) {
      res.json({ desvinculos: await service.historico() });
    },
  };
}
