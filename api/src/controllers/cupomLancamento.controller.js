/**
 * Cupom de lançamento (Etapa 5 dos entregadores): configuração e relatório do ADMIN
 * (/plataforma/cupom-lancamento) e o cupom do cliente para a sacola do app (/cliente/cupom-lancamento).
 */
import { z } from 'zod';
import { validar } from '../lib/validar.js';
import * as cupom from '../services/cupomLancamento.service.js';
import {
  CUPOM_PERCENTUAL_MAX,
  CUPOM_PERCENTUAL_MIN,
  CUPOM_TETO_MAX_CENTAVOS,
  CUPOM_TETO_MIN_CENTAVOS,
} from '@restaurante/shared/cupomLancamento';

const dataHora = (rotulo) =>
  z.iso.datetime({ offset: true, error: `${rotulo}: data e hora inválidas` }).transform((v) => new Date(v));

const configSchema = z.object({
  ativo: z.boolean({ error: 'Ligado inválido' }).optional(),
  inicio: dataHora('Início').nullable().optional(),
  fim: dataHora('Fim').nullable().optional(),
  percentual: z
    .number({ error: 'Percentual inválido' })
    .int({ error: 'Percentual inteiro' })
    .min(CUPOM_PERCENTUAL_MIN, { error: `Percentual de ${CUPOM_PERCENTUAL_MIN} a ${CUPOM_PERCENTUAL_MAX}` })
    .max(CUPOM_PERCENTUAL_MAX, { error: `Percentual de ${CUPOM_PERCENTUAL_MIN} a ${CUPOM_PERCENTUAL_MAX}` })
    .optional(),
  tetoCentavos: z
    .number({ error: 'Teto inválido' })
    .int()
    .min(CUPOM_TETO_MIN_CENTAVOS, { error: 'Teto por pedido de R$ 0,01 a R$ 50,00' })
    .max(CUPOM_TETO_MAX_CENTAVOS, { error: 'Teto por pedido de R$ 0,01 a R$ 50,00' })
    .optional(),
  exigirVerificado: z.boolean({ error: 'Exigir telefone verificado inválido' }).optional(),
  orcamentoCentavos: z
    .number({ error: 'Teto total inválido' })
    .int()
    .positive({ error: 'O teto total precisa ser maior que zero (ou vazio)' })
    .max(100_000_000)
    .nullable()
    .optional(),
});

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}T/, { error: 'Data inválida' }).transform((v) => new Date(v));
const relatorioSchema = z.object({ de: dia.optional(), ate: dia.optional() });

export function criarCupomAdminController() {
  return {
    async obter(req, res) {
      res.json({ configuracao: await cupom.obterConfig(), gastoTotalCentavos: await cupom.gastoTotal(), segredoOk: cupom.segredoOk() });
    },
    async salvar(req, res) {
      const configuracao = await cupom.atualizarConfig(validar(configSchema, req.body));
      res.json({ configuracao, gastoTotalCentavos: await cupom.gastoTotal(), segredoOk: cupom.segredoOk() });
    },
    /** `de`/`ate` = instantes ISO (a tela manda o período em Brasília); sem nada = tudo. */
    async relatorio(req, res) {
      const { de, ate } = validar(relatorioSchema, req.query);
      res.json({ relatorio: await cupom.relatorio({ de, ate }) });
    },
  };
}

/** GET /cliente/cupom-lancamento → { cupom: { nome, percentual, tetoCentavos, restanteCentavos } | null, verificarTelefone }. */
export function criarCupomClienteHandler(relogio = () => new Date()) {
  return async (req, res) => {
    res.json(await cupom.cupomDoCliente(req.cliente, { agora: relogio() }));
  };
}
