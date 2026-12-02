/**
 * Entregadores do Taaki: cadastro pelo ADMIN (/plataforma/entregadores), configurações da
 * plataforma (/plataforma/configuracoes) e a área do entregador no app (/entregador).
 */
import { z } from 'zod';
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
    recusasSeguidasMax: inteiro(1, 50, 'o número de recusas').optional(),
    esperaClienteNaoAtendeuMin: inteiro(1, 60, 'os minutos').optional(),
    percentualEntregador: inteiro(0, 100, 'o percentual').optional(),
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
      res.json({ entregador: await entregadorService.desativar(id, relogio()) });
    },
    async reativar(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ entregador: await entregadorService.reativar(id, relogio()) });
    },
    async redefinirAcesso(req, res) {
      const { id } = validar(idSchema, req.params);
      await entregadorService.redefinirAcesso(id, validar(senhaSchema, req.body).senha);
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

const onlineSchema = z.object({ online: z.boolean({ error: 'Informe online ou offline' }) });

/** Área do entregador no app (o próprio entregador logado). */
export function criarAreaEntregadorController(relogio = () => new Date()) {
  return {
    async eu(req, res) {
      res.json({ entregador: await entregadorService.meuEstado(req.usuario.id, relogio()) });
    },
    async online(req, res) {
      const { online } = validar(onlineSchema, req.body);
      res.json({ entregador: await entregadorService.definirOnline(req.usuario.id, online, relogio()) });
    },
  };
}
