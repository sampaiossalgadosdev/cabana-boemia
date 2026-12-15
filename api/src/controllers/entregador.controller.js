/**
 * Entregadores do Taaki: cadastro pelo ADMIN (/plataforma/entregadores), configurações da
 * plataforma (/plataforma/configuracoes) e a área do entregador no app (/entregador).
 */
import { z } from 'zod';
import * as chamadoService from '../services/chamado.service.js';
import { validar } from '../lib/validar.js';
import { CATEGORIAS_CNH } from '@restaurante/shared/entregador';
import { telefone } from './esquemas.js';
import * as entregadorService from '../services/entregador.service.js';
import * as configuracao from '../services/configuracaoPlataforma.service.js';

const idSchema = z.object({ id: z.coerce.number().int().positive() });

// bcrypt só considera os primeiros 72 bytes da senha.
const senha = z
  .string({ error: 'Informe a senha' })
  .min(8, 'A senha precisa ter pelo menos 8 caracteres')
  .max(72, 'A senha pode ter no máximo 72 caracteres');

/** "AAAA-MM-DD" de um dia que existe. */
const ehDataValida = (v) => {
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
};
const data = (mensagem) =>
  z.string({ error: mensagem }).regex(/^\d{4}-\d{2}-\d{2}$/, mensagem).refine(ehDataValida, mensagem);

const perfil = {
  nome: z.string({ error: 'Informe o nome' }).trim().min(1, 'Informe o nome').max(100),
  email: z.email('Email inválido'),
  telefone,
  chavePix: z.string({ error: 'Informe a chave Pix' }).trim().min(1, 'Informe a chave Pix').max(140),
  dataNascimento: data('Informe a data de nascimento'),
  cnhCategoria: z.enum(CATEGORIAS_CNH, { error: 'Categoria da CNH inválida' }),
  cnhPrimeiraHabilitacao: data('Informe a data da primeira habilitação'),
  cursoMotofrete: z.boolean({ error: 'Curso de motofrete: sim ou não' }),
  colete: z.boolean({ error: 'Colete: sim ou não' }),
  // Conta de demonstração (revisores das lojas de apps); ausente = não mexe (padrão: não).
  demonstracao: z.boolean({ error: 'Demonstração: sim ou não' }).optional(),
};

const criarSchema = z.object({ ...perfil, senha });
const editarSchema = z
  .object(Object.fromEntries(Object.entries(perfil).map(([k, v]) => [k, v.optional()])))
  .refine((d) => Object.keys(d).length > 0, 'Nada para alterar');
const senhaSchema = z.object({ senha });

const inteiro = (min, max, nome) =>
  z.number({ error: `Informe ${nome}` }).int('Use um número inteiro').min(min, `Mínimo ${min}`).max(max, `Máximo ${max}`);
const configSchema = z
  .object({
    esperaChamadoMin: inteiro(1, 120, 'os minutos').optional(),
    offlineSemAceiteMin: inteiro(1, 120, 'os minutos').optional(),
    recusasPorDiaMax: inteiro(1, 50, 'o número de recusas').optional(),
    bonusReaberturaCentavos: inteiro(0, 1000, 'o bônus').optional(),
    bonusReaberturaTetoCentavos: inteiro(0, 5000, 'o teto do bônus').optional(),
    esperaClienteNaoAtendeuMin: inteiro(1, 60, 'os minutos').optional(),
    percentualEntregador: inteiro(0, 100, 'o percentual').optional(),
    exigirTelefoneVerificado: z.boolean({ error: 'Use verdadeiro ou falso' }).optional(),
    anuncioTelaCheiaSegundos: inteiro(1, 15, 'os segundos').optional(),
  })
  .refine((d) => Object.keys(d).length > 0, 'Nada para alterar');

/** @param {() => Date} relogio */
export function criarEntregadoresAdminController(relogio = () => new Date()) {
  return {
    async listar(req, res) {
      res.json({ entregadores: await entregadorService.listar(relogio()) });
    },
    async criar(req, res) {
      res.status(201).json({ entregador: await entregadorService.criar(validar(criarSchema, req.body), relogio()) });
    },
    async editar(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ entregador: await entregadorService.editar(id, validar(editarSchema, req.body), relogio()) });
    },
    async desativar(req, res) {
      const { id } = validar(idSchema, req.params);
      const agora = relogio();
      const entregador = await entregadorService.desativar(id, agora);
      await chamadoService.aoFicarOffline(id, agora);
      res.json({ entregador });
    },
    async reativar(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ entregador: await entregadorService.reativar(id, relogio()) });
    },
    async redefinirAcesso(req, res) {
      const { id } = validar(idSchema, req.params);
      const agora = relogio();
      await entregadorService.redefinirAcesso(id, validar(senhaSchema, req.body).senha, agora);
      await chamadoService.aoFicarOffline(id, agora);
      res.status(204).end();
    },
  };
}

export async function obterConfiguracao(req, res) {
  res.json({ configuracao: await configuracao.obter() });
}

export async function salvarConfiguracao(req, res) {
  res.json({ configuracao: await configuracao.atualizar(validar(configSchema, req.body)) });
}

const pedidoIdSchema = z.object({ pedidoId: z.coerce.number().int().positive() });
const aparelhoSchema = z.object({ token: z.string().min(1).max(200), plataforma: z.enum(['android', 'ios']) });

const onlineSchema = z.object({ online: z.boolean({ error: 'Informe online ou offline' }) });

/** Área do entregador no app (o próprio entregador logado). */
export function criarAreaEntregadorController(relogio = () => new Date()) {
  return {
    async eu(req, res) {
      res.json({ entregador: await entregadorService.meuEstado(req.usuario.id, relogio()) });
    },
    async online(req, res) {
      const { online } = validar(onlineSchema, req.body);
      const agora = relogio();
      const entregador = await entregadorService.definirOnline(req.usuario.id, online, agora);
      // Ficou online: talvez já haja chamado para ele (começa a contar o tempo sem aceite).
      // Offline: os chamados saem da cortina dele.
      if (online) await chamadoService.aoMudarOnline(agora);
      else await chamadoService.aoFicarOffline(req.usuario.id, agora);
      res.json({ entregador });
    },
    /** Chamados disponíveis (com as regras) e os pedidos que ele aceitou. */
    async chamados(req, res) {
      res.json(await chamadoService.listarParaEntregador(req.usuario.id, relogio()));
    },
    async aceitar(req, res) {
      const { pedidoId } = validar(pedidoIdSchema, req.params);
      res.json({ pedido: await chamadoService.aceitar(req.usuario.id, pedidoId, relogio()) });
    },
    async recusar(req, res) {
      const { pedidoId } = validar(pedidoIdSchema, req.params);
      res.json(await chamadoService.recusar(req.usuario.id, pedidoId, relogio()));
    },
    /** Aparelho que recebe o push do chamado (o app manda ao entrar e quando o token muda). */
    async registrarAparelho(req, res) {
      const dados = validar(aparelhoSchema, req.body ?? {});
      await chamadoService.registrarAparelho(req.usuario.id, dados);
      res.status(204).end();
    },
    async removerAparelho(req, res) {
      const { token } = validar(z.object({ token: z.string().max(200) }), req.body ?? {});
      await chamadoService.removerAparelho(req.usuario.id, token);
      res.status(204).end();
    },
  };
}
