/**
 * Cupons da plataforma: a carteira e o resgate do cliente (/cliente/cupons) e o cadastro, o detalhe e
 * o relatório do ADMIN (/plataforma/cupons).
 */
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { validar } from '../lib/validar.js';
import { storeDeLimite } from '../lib/limiteNoBanco.js';
import * as cupons from '../services/cupom.service.js';
import { TIPOS_CUPOM } from '@restaurante/shared/cupons';

const relogioPadrao = () => new Date();

const dataHora = (rotulo) =>
  z.iso.datetime({ offset: true, error: `${rotulo}: data e hora inválidas` }).transform((v) => new Date(v));

const centavos = (rotulo) => z.number({ error: `${rotulo} inválido` }).int({ error: `${rotulo} em centavos inteiros` });

// As faixas e as combinações (valor x porcentagem, fim > início) são conferidas no service pela
// regra do shared (a mesma da tela).
const cupomSchema = z.object({
  codigo: z.string({ error: 'Código inválido' }).max(40, { error: 'Código muito longo' }),
  descricao: z.string({ error: 'Descrição inválida' }).max(80, { error: 'Descrição com até 80 caracteres' }).nullable().optional(),
  tipo: z.enum(TIPOS_CUPOM, { error: 'Escolha valor fixo ou porcentagem' }),
  valorCentavos: centavos('Valor').nullable().optional(),
  percentual: z.number({ error: 'Porcentagem inválida' }).int({ error: 'Porcentagem inteira' }).nullable().optional(),
  tetoCentavos: centavos('Teto').nullable().optional(),
  minimoCentavos: centavos('Pedido mínimo').optional(),
  quantidade: z.number({ error: 'Quantidade inválida' }).int({ error: 'Quantidade inteira' }),
  inicio: dataHora('Início'),
  fim: dataHora('Fim'),
  ativo: z.boolean({ error: 'Ativo inválido' }).optional(),
  exigirCelularVerificado: z.boolean({ error: 'Exigir celular confirmado inválido' }).optional(),
});

const idSchema = z.object({ id: z.coerce.number().int().positive() });
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}T/, { error: 'Data inválida' }).transform((v) => new Date(v));
const relatorioSchema = z.object({ de: dia.optional(), ate: dia.optional(), cupomId: z.coerce.number().int().positive().optional() });
const resgateSchema = z.object({ codigo: z.string({ error: 'Digite o código do cupom' }).min(1, { error: 'Digite o código do cupom' }).max(40) });

/**
 * Código errado no resgate: até 10 por conta a cada 10 minutos (impede testar códigos em lote).
 * Só contam os "não encontrado" e os inválidos; esgotado, já pego e os acertos não contam (no baile
 * muita gente tenta de novo quando acaba). No banco (vale para todas as instâncias).
 */
export function criarLimitadorResgate({ limite = 10, janelaMs = 10 * 60 * 1000 } = {}) {
  return rateLimit({
    store: storeDeLimite('cupom-resgate:'),
    windowMs: janelaMs,
    limit: limite,
    requestWasSuccessful: (req, res) => res.statusCode !== 404 && res.statusCode !== 400,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `cliente:${req.cliente.id}`,
    handler: (req, res) => {
      res.status(429).json({
        erro: { mensagem: 'Muitos códigos errados. Aguarde alguns minutos e tente de novo.', codigo: 'MUITAS_TENTATIVAS' },
      });
    },
  });
}

export function criarCuponsClienteController(relogio = relogioPadrao) {
  return {
    /** GET /cliente/cupons → { cupons } (a carteira). */
    async carteira(req, res) {
      res.json({ cupons: await cupons.carteira(req.cliente.id, { agora: relogio() }) });
    },
    /** POST /cliente/cupons { codigo } → 201 { cupom }. */
    async resgatar(req, res) {
      const { codigo } = validar(resgateSchema, req.body ?? {});
      res.status(201).json({ cupom: await cupons.resgatar(req.cliente, codigo, { agora: relogio() }) });
    },
  };
}

export function criarCuponsAdminController(relogio = relogioPadrao) {
  return {
    async listar(req, res) {
      res.json({ cupons: await cupons.listarAdmin({ agora: relogio() }) });
    },
    async criar(req, res) {
      const dados = validar(cupomSchema, req.body);
      res.status(201).json({ cupom: await cupons.criar(dados, req.usuario.id, { agora: relogio() }) });
    },
    async atualizar(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(cupomSchema.partial(), req.body);
      res.json({ cupom: await cupons.atualizar(id, dados, { agora: relogio() }) });
    },
    async detalhe(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await cupons.detalheAdmin(id, { agora: relogio() }));
    },
    /** `de`/`ate` = instantes ISO (a tela manda o período em Brasília); sem nada = tudo. */
    async relatorio(req, res) {
      const filtro = validar(relatorioSchema, req.query);
      res.json({ relatorio: await cupons.relatorio(filtro) });
    },
  };
}
