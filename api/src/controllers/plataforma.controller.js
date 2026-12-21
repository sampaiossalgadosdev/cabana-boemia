import { z } from 'zod';
import { ErroHttp } from '../lib/erros.js';
import { validar } from '../lib/validar.js';
import * as bairroService from '../services/bairro.service.js';
import * as solicitacaoRepo from '../repositories/solicitacaoExclusao.repository.js';
import * as lojaService from '../services/loja.service.js';
import * as usuarioService from '../services/usuario.service.js';
import { normalizarWhatsapp } from '../services/configuracao.service.js';
import * as identidadeService from '../services/identidade.service.js';
import * as anuncioService from '../services/anuncio.service.js';
import * as metricaAnuncioService from '../services/metricaAnuncio.service.js';
import * as alertaService from '../services/alerta.service.js';
import { normalizarCpfCnpj } from '../lib/documento.js';
import { avaliarCor } from '@restaurante/shared/cores';
import { MENSAGEM_WHATSAPP_INVALIDO, numeroWhatsappDoAnuncio } from '@restaurante/shared/anuncios';

const idSchema = z.object({ id: z.coerce.number().int().positive() });
const nomeBairro = z.string({ error: 'Informe o nome' }).trim().min(1, 'Informe o nome').max(80);
const ativo = z.boolean({ error: 'Ativo deve ser verdadeiro ou falso' });
const idCidade = z.number({ error: 'Escolha a cidade' }).int('Escolha a cidade').positive('Escolha a cidade');
const bairroCriarSchema = z.object({ nome: nomeBairro, cidadeId: idCidade.nullish(), ativo: ativo.default(true) });
const bairroAlterarSchema = z
  .object({ nome: nomeBairro.optional(), ativo: ativo.optional(), cidadeId: idCidade.optional() })
  .refine((d) => Object.values(d).some((v) => v !== undefined), 'Nada para alterar');
const uf = z
  .string({ error: 'Informe a UF' })
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => /^[A-Z]{2}$/.test(v), 'UF com 2 letras (ex.: PR)');
const cidadeCriarSchema = z.object({ nome: nomeBairro, uf: uf.default('PR'), ativo: ativo.default(true) });
const cidadeAlterarSchema = z
  .object({ nome: nomeBairro.optional(), uf: uf.optional(), ativo: ativo.optional() })
  .refine((d) => Object.values(d).some((v) => v !== undefined), 'Nada para alterar');

/** Cidades atendidas (a sede primeiro), com quantos bairros e lojas. */
export async function listarCidades(req, res) {
  res.json({ cidades: await bairroService.listarCidades() });
}

export async function criarCidade(req, res) {
  res.status(201).json({ cidade: await bairroService.criarCidade(validar(cidadeCriarSchema, req.body ?? {})) });
}

export async function alterarCidade(req, res) {
  const { id } = validar(idSchema, req.params);
  res.json({ cidade: await bairroService.atualizarCidade(id, validar(cidadeAlterarSchema, req.body ?? {})) });
}

/** Bairros de todas as cidades (e os locais das lojas): a lista que todas as lojas usam. */
export async function listarBairros(req, res) {
  res.json({ bairros: await bairroService.listarBairrosAdmin() });
}

export async function criarBairro(req, res) {
  res.status(201).json({ bairro: await bairroService.criarBairroAdmin(validar(bairroCriarSchema, req.body ?? {})) });
}

export async function alterarBairro(req, res) {
  const { id } = validar(idSchema, req.params);
  const dados = Object.fromEntries(Object.entries(validar(bairroAlterarSchema, req.body ?? {})).filter(([, v]) => v !== undefined));
  res.json({ bairro: await bairroService.atualizarBairroAdmin(id, dados) });
}

/** Tabela de bairros do Taaki: taxa de todas as lojas com entregador do Taaki. */
const taxaTaaki = z
  .number({ error: 'Informe a taxa' })
  .int('Taxa em centavos')
  .min(0, 'A taxa não pode ser negativa')
  .max(100000, 'Taxa alta demais');
const bairroTaakiSchema = z
  .object({ taxaCentavos: taxaTaaki.optional(), ativo: ativo.optional() })
  .refine((d) => Object.keys(d).length > 0, 'Nada para alterar');

/** `{ cidades: [{ ..., padraoCentavos, bairros }] }`: a tabela do Taaki por cidade. */
export async function listarBairrosTaaki(req, res) {
  res.json(await bairroService.listarTaaki());
}

/** Exceção do bairro (Vila Rural R$ 5; `ativo: false` = o Taaki não entrega lá). */
export async function definirBairroTaaki(req, res) {
  const { id } = validar(idSchema, req.params);
  res.json({ bairro: await bairroService.definirTaaki(id, validar(bairroTaakiSchema, req.body ?? {})) });
}

/** Tira a exceção: o bairro volta à taxa padrão da cidade. */
export async function removerBairroTaaki(req, res) {
  const { id } = validar(idSchema, req.params);
  res.json({ bairro: await bairroService.removerExcecaoTaaki(id) });
}

const padraoTaakiSchema = z.object({ taxaCentavos: taxaTaaki.nullable(), cidadeId: idCidade.nullish() });

/** Taxa padrão do Taaki numa cidade (sem `cidadeId`, a sede; null tira: só as exceções valem). */
export async function definirPadraoTaaki(req, res) {
  const { taxaCentavos, cidadeId } = validar(padraoTaakiSchema, req.body ?? {});
  res.json(await bairroService.definirTaakiPadrao(cidadeId ?? null, taxaCentavos));
}

/** Pedidos de exclusão de conta da página pública /excluir-conta. */
export async function listarSolicitacoesExclusao(req, res) {
  res.json(await solicitacaoRepo.listar());
}

// ───────── Alertas para o ADMIN ─────────

export async function listarAlertas(req, res) {
  res.json(await alertaService.listar());
}

/** Contador do menu da plataforma. */
export async function contarAlertas(req, res) {
  res.json({ abertos: await alertaService.contarAbertos() });
}

export async function resolverAlerta(req, res) {
  const { id } = validar(idSchema, req.params);
  await alertaService.resolver(id, req.usuario.id);
  res.status(204).end();
}

export async function marcarSolicitacaoAtendida(req, res) {
  const { id } = validar(idSchema, req.params);
  if (!(await solicitacaoRepo.marcarAtendida(id))) {
    throw new ErroHttp(404, 'Solicitação não encontrada ou já atendida', { codigo: 'NAO_ENCONTRADO' });
  }
  res.status(204).end();
}

// ───────── Lojas ─────────

const vazioParaNull = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const cor = z
  .string()
  .trim()
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v == null || /^#[0-9A-Fa-f]{6}$/.test(v), 'Use a cor no formato #RRGGBB');

/** Cor primária (e a padrão): formato e contraste (texto legível por cima, visível na base clara). */
const corLegivel = cor.superRefine((v, ctx) => {
  if (v == null) return;
  const a = avaliarCor(v);
  if (!a.ok) ctx.addIssue({ code: 'custom', message: a.motivo });
}).transform((v) => (v == null ? null : avaliarCor(v).cor));

/** Link https ou imagem enviada (/api/publico/imagens/:id). */
const logo = vazioParaNull(500).refine(
  (v) => v == null || identidadeService.ehImagemPropria(v) || (/^https:\/\/\S+$/.test(v) && URL.canParse(v)),
  'Use um link que comece com https:// ou envie a imagem',
);

const camposLoja = {
  slug: z
    .string({ error: 'Informe o endereço (slug)' })
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use letras minúsculas, números e hífen (ex.: lanchonete-do-ze)')
    .max(60),
  nome: z.string({ error: 'Informe o nome' }).trim().min(1, 'Informe o nome').max(100),
  razaoSocial: vazioParaNull(150),
  documento: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v.replace(/\D/g, '') : null))
    .refine((v) => v == null || v.length === 11 || v.length === 14, 'CPF com 11 ou CNPJ com 14 números'),
  endereco: vazioParaNull(200),
  whatsapp: z
    .string()
    .trim()
    .nullish()
    .transform((v) => v || '')
    .transform((v, ctx) => {
      if (!v) return '';
      const n = normalizarWhatsapp(v);
      if (!n) ctx.addIssue({ code: 'custom', message: 'WhatsApp inválido (DDD + número)' });
      return n ?? '';
    }),
  // WhatsApp do dono (só cadastro): mesma regra do da loja (fixo ou celular, DDD conferido).
  whatsappDono: z
    .string()
    .trim()
    .nullish()
    .transform((v) => v || '')
    .transform((v, ctx) => {
      if (!v) return '';
      const n = normalizarWhatsapp(v);
      if (!n) ctx.addIssue({ code: 'custom', message: 'WhatsApp do dono inválido (DDD + número)' });
      return n ?? '';
    }),
  logoUrl: logo,
  logoUrlPadrao: logo,
  corPrimaria: corLegivel,
  corPrimariaPadrao: corLegivel,
  corFundo: cor,
  descricao: vazioParaNull(500),
  ativa: z.boolean({ error: 'Ativa deve ser verdadeiro ou falso' }),
  // Escondida da vitrine (loja de demonstração para os revisores das lojas de apps).
  oculta: z.boolean({ error: 'Escondida: sim ou não' }),
  // "Aceita retirada no balcão" (app e site).
  aceitaRetirada: z.boolean({ error: 'Retirada: sim ou não' }),
  // Lote B: o frete grátis da loja vale também em outra cidade (padrão: não).
  freteGratisOutraCidade: z.boolean({ error: 'Frete grátis em outra cidade: sim ou não' }),
  // Cidade da loja (null = a sede): ela entrega em todos os bairros dela.
  cidadeId: z.number({ error: 'Cidade inválida' }).int('Cidade inválida').positive('Cidade inválida').nullish(),
  // Aceite dos pedidos do app e do site (só o ADMIN muda; vale para os pedidos novos).
  aceitePedidos: z.enum(['AUTOMATICO', 'MANUAL'], { error: 'Aceite de pedidos: automático ou manual' }),
  ordem: z.number({ error: 'Ordem inválida' }).int().min(0).max(9999),
  // Pino da loja (os dois juntos; null = apaga): conferido no service (raio da cidade).
  latitude: z.number({ error: 'Posição inválida' }).min(-90).max(90).nullish(),
  longitude: z.number({ error: 'Posição inválida' }).min(-180).max(180).nullish(),
};

const lojaCriarSchema = z.object({
  ...camposLoja,
  ativa: camposLoja.ativa.default(true),
  oculta: camposLoja.oculta.default(false),
  ordem: camposLoja.ordem.default(0),
  aceitaRetirada: camposLoja.aceitaRetirada.default(false),
  freteGratisOutraCidade: camposLoja.freteGratisOutraCidade.default(false),
  aceitePedidos: camposLoja.aceitePedidos.default('AUTOMATICO'),
  // Turnos iniciais (só os nomes; os horários o dono define em "Turnos e horários").
  turnos: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
});

const lojaEditarSchema = z
  .object({
    ...Object.fromEntries(Object.entries(camposLoja).map(([k, v]) => [k, v.optional()])),
    // Só o ADMIN muda (esta rota é só dele); toda loja nasce PROPRIO. HIBRIDO: motoboy próprio e o
    // entregador do Taaki chamado pela loja (sem tradução aqui: o valor cru é gravado).
    modoEntrega: z.enum(['PLATAFORMA', 'PROPRIO', 'HIBRIDO'], { error: 'Modo de entrega inválido' }).optional(),
    // Frete grátis abaixo do piso ao virar PLATAFORMA: subir o mínimo ou desligar.
    freteGratisPiso: z.enum(['SUBIR', 'DESLIGAR'], { error: 'Escolha subir o mínimo ou desligar o frete grátis' }).optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), 'Nada para alterar');

const donoSchema = z.object({
  nome: z.string({ error: 'Informe o nome' }).trim().min(1, 'Informe o nome').max(100),
  email: z.email('Email inválido'),
  senha: z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres').max(72, 'A senha pode ter no máximo 72 caracteres'),
});

export async function listarLojas(req, res) {
  res.json({ lojas: await lojaService.listarParaPlataforma() });
}

export async function criarLoja(req, res) {
  const { turnos, ...dados } = validar(lojaCriarSchema, req.body ?? {});
  res.status(201).json({ loja: await lojaService.criarLoja(dados, turnos) });
}

export async function editarLoja(req, res) {
  const { id } = validar(idSchema, req.params);
  const dados = Object.fromEntries(Object.entries(validar(lojaEditarSchema, req.body ?? {})).filter(([, v]) => v !== undefined));
  res.json({ loja: await lojaService.editarLoja(id, dados) });
}

/** Cria o usuário DONO da loja (o dono cria os atendentes na retaguarda). */
/** Logo PADRÃO da loja (corpo = o arquivo PNG/JPEG/WebP). Sem personalização do dono, a atual acompanha. */
export async function definirLogoPadrao(req, res) {
  const { id } = validar(idSchema, req.params);
  await identidadeService.definirLogoPadrao(id, req.body);
  res.json({ loja: (await lojaService.listarParaPlataforma()).find((l) => l.id === id) });
}

export async function criarDono(req, res) {
  const { id } = validar(idSchema, req.params);
  await lojaService.buscar(id);
  res.status(201).json({ usuario: await usuarioService.criarDono({ ...validar(donoSchema, req.body ?? {}), lojaId: id }) });
}

/** Donos da loja (para o ADMIN redefinir a senha de um deles). */
export async function listarDonos(req, res) {
  const { id } = validar(idSchema, req.params);
  await lojaService.buscar(id);
  res.json({ donos: await usuarioService.donosDaLoja(id) });
}

const donoSenhaParamsSchema = z.object({ id: z.coerce.number().int().positive(), usuarioId: z.coerce.number().int().positive() });
const senhaSchema = z.object({ senha: donoSchema.shape.senha });

/** "Redefinir senha do dono" (celular perdido): senha nova e todas as sessões dele caem. 204. */
export async function redefinirSenhaDoDono(req, res) {
  const { id, usuarioId } = validar(donoSenhaParamsSchema, req.params);
  const { senha } = validar(senhaSchema, req.body ?? {});
  await usuarioService.redefinirSenhaDoDono(id, usuarioId, senha);
  res.status(204).end();
}

// ───────── Anúncios (carrossel "Patrocinado" do app) ─────────

const dataHora = (rotulo) =>
  z.iso.datetime({ offset: true, error: `${rotulo}: data e hora inválidas` }).transform((v) => new Date(v));

const camposAnuncio = {
  anuncianteNome: z.string({ error: 'Informe o anunciante' }).trim().min(1, 'Informe o anunciante').max(150),
  anuncianteDocumento: z.string({ error: 'Informe o CPF ou CNPJ do anunciante' }).transform((v, ctx) => {
    const d = normalizarCpfCnpj(v);
    if (!d) ctx.addIssue({ code: 'custom', message: 'CPF ou CNPJ inválido' });
    return d ?? '';
  }),
  imagemId: z.number({ error: 'Envie a imagem' }).int().positive(),
  // Vertical (9:16) da tela cheia, opcional; null tira.
  imagemVerticalId: z.number({ error: 'Imagem vertical inválida' }).int().positive().nullish(),
  destino: z.enum(['WHATSAPP', 'LOJA', 'LINK', 'NENHUM'], { error: 'Escolha o que acontece ao tocar no anúncio' }),
  destinoLojaId: z.number().int().positive().nullish(),
  destinoUrl: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v == null || (/^https:\/\/\S+$/.test(v) && URL.canParse(v)), 'Use um link que comece com https://'),
  // Número ou link pronto do WhatsApp (wa.me, api.whatsapp.com): guarda só os dígitos com o 55.
  destinoWhatsapp: z
    .string()
    .trim()
    .max(500)
    .nullish()
    .transform((v, ctx) => {
      if (!v) return null;
      const n = numeroWhatsappDoAnuncio(v);
      if (!n) ctx.addIssue({ code: 'custom', message: MENSAGEM_WHATSAPP_INVALIDO });
      return n;
    }),
  inicio: dataHora('Início'),
  fim: dataHora('Fim'),
  valorPagoCentavos: z.number({ error: 'Informe o valor pago' }).int().min(0, 'Valor inválido').max(100_000_000),
  ativo: z.boolean({ error: 'Ativo deve ser verdadeiro ou falso' }),
  ordem: z.number({ error: 'Ordem inválida' }).int().min(0).max(9999),
};

const anuncioCriarSchema = z.object({
  ...camposAnuncio,
  ativo: camposAnuncio.ativo.default(true),
  ordem: camposAnuncio.ordem.default(0),
  // Declaração obrigatória (CDC art. 37 § 2º; Resolução Conanda 163/2014).
  naoDirigidoACriancas: z.literal(true, { error: 'Confirme que o anúncio não é dirigido a crianças' }),
});

const anuncioAlterarSchema = z
  .object(Object.fromEntries(Object.entries(camposAnuncio).map(([k, v]) => [k, v.optional()])))
  .refine((d) => Object.values(d).some((v) => v !== undefined), 'Nada para alterar');

const diaSchema = z.string({ error: 'Informe o dia' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Dia inválido');
const metricasSchema = z.object({
  de: diaSchema,
  ate: diaSchema,
  anuncioId: z.coerce.number().int().positive().optional(),
});

/** Anúncios (só ADMIN). Sem excluir: desativar tira do ar e mantém o registro. */
export function criarAnunciosController(relogio = () => new Date()) {
  return {
    async listar(req, res) {
      res.json({ anuncios: await anuncioService.listarParaPlataforma(relogio()) });
    },
    async imagem(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await anuncioService.imagemParaAdmin(id));
    },

    async enviarImagem(req, res) {
      res.status(201).json(await anuncioService.enviarImagem(req.body, relogio()));
    },
    async criar(req, res) {
      const dados = validar(anuncioCriarSchema, req.body ?? {});
      res.status(201).json({ anuncio: await anuncioService.criar(dados, req.usuario.id, relogio()) });
    },
    async alterar(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = Object.fromEntries(Object.entries(validar(anuncioAlterarSchema, req.body ?? {})).filter(([, v]) => v !== undefined));
      res.json({ anuncio: await anuncioService.alterar(id, dados, relogio()) });
    },
    /** Resultados: exibições e cliques por anúncio e local no período (com `anuncioId`, dia a dia). */
    async metricas(req, res) {
      const q = validar(metricasSchema, req.query ?? {});
      res.json(await metricaAnuncioService.relatorio(q, relogio()));
    },
  };
}
