/**
 * Desconto no frete de outra cidade (Lote B): configuração do ADMIN (/plataforma/desconto-frete).
 */
import { z } from 'zod';
import { validar } from '../lib/validar.js';
import * as desconto from '../services/descontoFrete.service.js';
import { DESCONTO_FRETE_COMPRAS_MAX, DESCONTO_FRETE_MAX_CENTAVOS } from '@restaurante/shared/outraCidade';

const configSchema = z.object({
  ativo: z.boolean({ error: 'Ligado inválido' }).optional(),
  valorCentavos: z
    .number({ error: 'Valor inválido' })
    .int({ error: 'Valor em centavos' })
    .min(1, { error: 'Valor de R$ 0,01 a R$ 100,00' })
    .max(DESCONTO_FRETE_MAX_CENTAVOS, { error: 'Valor de R$ 0,01 a R$ 100,00' })
    .optional(),
  compras: z
    .number({ error: 'Número de compras inválido' })
    .int({ error: 'Número de compras inteiro' })
    .min(1, { error: `De 1 a ${DESCONTO_FRETE_COMPRAS_MAX} compras` })
    .max(DESCONTO_FRETE_COMPRAS_MAX, { error: `De 1 a ${DESCONTO_FRETE_COMPRAS_MAX} compras` })
    .optional(),
});

export function criarDescontoFreteAdminController() {
  return {
    async obter(req, res) {
      res.json({ configuracao: await desconto.obterConfig(), usado: await desconto.usado(), segredoOk: desconto.segredoOk() });
    },
    async salvar(req, res) {
      const configuracao = await desconto.atualizarConfig(validar(configSchema, req.body));
      res.json({ configuracao, usado: await desconto.usado(), segredoOk: desconto.segredoOk() });
    },
  };
}
