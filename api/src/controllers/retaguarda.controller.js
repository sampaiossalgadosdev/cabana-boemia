import { z } from 'zod';
import { validar } from '../lib/validar.js';
import { ErroHttp } from '../lib/erros.js';
import { idSchema, informesSchema, quantidadeInsumo } from './esquemas.js';
import * as caixaService from '../services/caixa.service.js';
import * as categoriaService from '../services/categoria.service.js';
import * as produtoService from '../services/produto.service.js';
import * as adicionalService from '../services/adicional.service.js';
import * as bairroService from '../services/bairro.service.js';
import * as estoqueService from '../services/estoque.service.js';
import * as insumoDiarioService from '../services/insumoDiario.service.js';
import * as configuracaoService from '../services/configuracao.service.js';
import * as garcomService from '../services/garcom.service.js';
import * as turnoService from '../services/turno.service.js';
import * as relatorioService from '../services/relatorio.service.js';
import * as identidadeService from '../services/identidade.service.js';
import * as ilhaService from '../services/ilha.service.js';
import * as produtoLoteService from '../services/produtoLote.service.js';
import * as pizzaService from '../services/pizza.service.js';
import * as catalogoImagemService from '../services/catalogoImagem.service.js';
import { DIRECOES_REAJUSTE, MODOS_REAJUSTE, PERCENTUAL_MAXIMO } from '@restaurante/shared/reajuste';

// ───────── Schemas ─────────

const caixasSchema = z.object({
  data: z
    .string()
    .regex(/^(hoje|\d{4}-\d{2}-\d{2})$/, 'Use "hoje" ou AAAA-MM-DD')
    .default('hoje'),
});

const MAX_CENTAVOS = 10_000_000; // R$ 100.000,00
const centavos = (msg) => z.number({ error: msg }).int(msg).min(0, msg).max(MAX_CENTAVOS, msg);
const nome = (max, msg = 'Informe o nome') => z.string({ error: msg }).trim().min(1, msg).max(max);
const ordem = z.number({ error: 'Ordem inválida' }).int('Ordem inválida').min(0).max(9999);
const ativo = z.boolean({ error: 'Ativo deve ser verdadeiro ou falso' });
const quantidadeEstoque = (msg) => z.number({ error: msg }).int(msg).min(0, msg).max(100_000, msg);

/** Pelo menos um campo no PATCH/PUT parcial. */
const naoVazio = (d, ctx) => {
  if (Object.values(d).every((v) => v === undefined)) ctx.addIssue({ code: 'custom', message: 'Nada para alterar' });
};

/** Dica do campo de observação no app (vazio = a padrão do app). */
const dicaObservacao = z
  .string({ error: 'Dica inválida' })
  .trim()
  .max(60, 'Dica com até 60 caracteres')
  .transform((v) => v || null)
  .nullable()
  .optional();
/** Bebida alcoólica (+18): todos os produtos da categoria pedem a confirmação de maioridade no app. */
const alcoolica = z.boolean({ error: 'Valor inválido' }).optional();
/** Campo de observação no app (false = some; ex.: farmácia). */
const aceitaObservacao = z.boolean({ error: 'Valor inválido' }).optional();
/** Salão: false = os itens da categoria vão para a cozinha sem papel (ex.: cerveja); o delivery não muda. */
const imprimirNoSalao = z.boolean({ error: 'Valor inválido' }).optional();
const categoriaCriarSchema = z.object({ nome: nome(60), ordem: ordem.default(0), ativo: ativo.default(true), dicaObservacao, alcoolica, aceitaObservacao, imprimirNoSalao });
const categoriaAlterarSchema = z
  .object({ nome: nome(60).optional(), ordem: ordem.optional(), ativo: ativo.optional(), dicaObservacao, alcoolica, aceitaObservacao, imprimirNoSalao })
  .superRefine(naoVazio);

/**
 * Área de entrega: um bairro da lista da cidade (`bairroId`) ou um local novo pelo nome (`nome`,
 * ex.: Vila Rural, um sítio), com a taxa da loja. Um dos dois.
 */
const bairroCriarSchema = z
  .object({
    bairroId: z.number({ error: 'Escolha o bairro' }).int().positive('Escolha o bairro').optional(),
    nome: z.string({ error: 'Informe o nome' }).trim().min(2, 'Informe o nome do local').max(80, 'Nome longo demais').optional(),
    taxaCentavos: centavos('Taxa inválida'),
    ativo: ativo.default(true),
  })
  .superRefine((d, ctx) => {
    if ((d.bairroId === undefined) === (d.nome === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['bairroId'], message: 'Escolha o bairro da lista ou informe o nome do local novo' });
    }
  });
const bairroAlterarSchema = z
  .object({ taxaCentavos: centavos('Taxa inválida').optional(), ativo: ativo.optional() })
  .superRefine(naoVazio);

/** Taxas de um turno: os bairros com taxa própria nele (os de fora voltam à taxa da área). */
const taxasDoTurnoSchema = z
  .object({
    taxas: z
      .array(z.object({ bairroId: idPositivoBairro(), taxaCentavos: centavos('Taxa inválida') }), { error: 'Taxas inválidas' })
      .max(500, 'Bairros demais'),
  })
  .superRefine((d, ctx) => {
    const ids = d.taxas.map((t) => t.bairroId);
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: ['taxas'], message: 'Bairro repetido' });
  });
function idPositivoBairro() {
  return z.number({ error: 'Bairro inválido' }).int('Bairro inválido').positive('Bairro inválido');
}

const idsUnicos = (lista, ctx, campo) => {
  if (new Set(lista).size !== lista.length) ctx.addIssue({ code: 'custom', path: [campo], message: 'Item repetido' });
};

/** Formulário completo do produto (POST e PUT). Saldo e disponivelHoje ficam de fora. */
const produtoSchema = z
  .object({
    nome: nome(80),
    descricao: z.string().trim().max(500, 'Descrição muito longa').default(''),
    categoriaId: z.number({ error: 'Escolha a categoria' }).int().positive('Escolha a categoria'),
    tipoPreco: z.enum(['UNIDADE', 'POR_KG'], { error: 'Tipo de preço inválido' }),
    precoCentavos: centavos('Preço inválido'),
    ativo,
    vendidoNoSite: z.boolean().default(true),
    sugerirNaSacola: z.boolean().default(false),
    // Link da foto: vazio/null = sem foto; ausente = não mexe (cliente antigo não apaga).
    imagemUrl: z
      .string({ error: 'Link da foto inválido' })
      .trim()
      .max(500, 'Link da foto muito longo')
      // Também a foto guardada no banco ("/api/publico/imagens/12", ex.: a tampa da pizzaria).
      .refine(
        (v) =>
          v === '' ||
          /^\/api\/publico\/imagens\/\d+$/.test(v) ||
          /^\/api\/publico\/catalogo\/imagens\/\d+$/.test(v) ||
          (/^https:\/\/\S+$/.test(v) && URL.canParse(v)),
        'Use um link que comece com https://',
      )
      .transform((v) => v || null)
      .nullable()
      .optional(),
    controlaEstoque: z.boolean().default(false),
    estoqueMinimo: quantidadeEstoque('Estoque mínimo inválido').nullable().default(null),
    ordem: ordem.default(0),
    turnoIds: z.array(z.number().int().positive(), { error: 'Turnos inválidos' }).max(10),
    insumos: z
      .array(
        z.object({
          insumoId: z.number({ error: 'Insumo inválido' }).int().positive(),
          quantidade: z.number({ error: 'Quantidade inválida' }).int().min(1, 'Quantidade inválida').max(50),
        }),
      )
      .max(20)
      .default([]),
    // Ilha de impressão própria (vale acima da da categoria); null = segue a categoria; ausente = não mexe.
    ilhaId: z.number({ error: 'Ilha inválida' }).int().positive().nullable().optional(),
    // Pizza: SALGADA | DOCE (sabor) | MONTAR ("Monte sua pizza"); null = produto comum; ausente = não mexe.
    pizza: z.enum(['SALGADA', 'DOCE', 'MONTAR'], { error: 'Tipo de pizza inválido' }).nullable().optional(),
    // Adicionais oferecidos no produto (ids da loja); ausente = não mexe (cliente antigo não apaga).
    adicionalIds: z.array(z.number({ error: 'Adicional inválido' }).int().positive(), { error: 'Adicionais inválidos' }).max(200).optional(),
    // Opções (escolha obrigatória com preço por opção, ex.: Tamanho: Copo / Jarra); null = sem opções;
    // ausente = não mexe. As regras (título, 1 a 10, nomes, preços) são conferidas no service.
    opcoes: z
      .object(
        {
          titulo: z.string({ error: 'Título inválido' }).max(100),
          itens: z
            .array(
              z.object({
                id: z.number({ error: 'Opção inválida' }).int().positive().optional(),
                nome: z.string({ error: 'Nome da opção inválido' }).max(100),
                precoCentavos: z.number({ error: 'Preço da opção inválido' }),
                ativo: z.boolean().default(true),
              }),
              { error: 'Opções inválidas' },
            )
            .max(50),
        },
        { error: 'Opções inválidas' },
      )
      .nullable()
      .optional(),
    // Outras escolhas (grupos com mínimo, máximo e acréscimo por opção); [] = nenhuma; ausente = não
    // mexe. As regras (até 5 grupos, 1 a 15 opções, nomes, mínimo/máximo) são conferidas no service.
    escolhas: z
      .array(
        z.object({
          id: z.number({ error: 'Escolha inválida' }).int().positive().optional(),
          titulo: z.string({ error: 'Título da escolha inválido' }).max(100),
          minimo: z.number({ error: 'Mínimo inválido' }).int(),
          maximo: z.number({ error: 'Máximo inválido' }).int(),
          ativo: z.boolean().default(true),
          itens: z
            .array(
              z.object({
                id: z.number({ error: 'Opção inválida' }).int().positive().optional(),
                nome: z.string({ error: 'Nome da opção inválido' }).max(100),
                precoCentavos: z.number({ error: 'Acréscimo inválido' }),
                ativo: z.boolean().default(true),
              }),
              { error: 'Opções inválidas' },
            )
            .max(50),
        }),
        { error: 'Escolhas inválidas' },
      )
      .max(10)
      .optional(),
  })
  .superRefine((d, ctx) => {
    idsUnicos(d.turnoIds, ctx, 'turnoIds');
    idsUnicos(d.insumos.map((i) => i.insumoId), ctx, 'insumos');
    if (d.adicionalIds) idsUnicos(d.adicionalIds, ctx, 'adicionalIds');
  });

/** Ilha de impressão: nome, ordem, ativa e "virar a padrão" (a padrão não se desmarca: escolhe-se outra). */
const ilhaCriarSchema = z.object({ nome: nome(40), ordem: ordem.default(0) });
const ilhaAlterarSchema = z
  .object({ nome: nome(40).optional(), ordem: ordem.optional(), ativa: ativo.optional(), padrao: z.literal(true).optional() })
  .superRefine(naoVazio);
/** Ticket da conta ao finalizar comanda do salão. */
export const TICKET_CONTA_SALAO = ['SEMPRE', 'NUNCA', 'PERGUNTAR'];
const opcoesImpressaoSchema = z
  .object({
    imprimirOrdemProducao: z.boolean({ error: 'Informe se imprime a ordem de produção' }).optional(),
    ticketContaSalao: z.enum(TICKET_CONTA_SALAO, { error: 'Escolha sempre, nunca ou perguntar' }).optional(),
  })
  .superRefine(naoVazio);
const ilhaIdOuNulo = z.object({ ilhaId: z.number({ error: 'Ilha inválida' }).int().positive().nullable() });

/**
 * Alteração em lote: os produtos (da loja, sem repetir) e UM campo com o destino. O preço é
 * só reajuste (percentual em centésimos de ponto, 7,5% = 750; ou valor em centavos), com o
 * preço novo que a tela mostrou de cada produto (`precosNovos`).
 */
const idPositivo = (msg) => z.number({ error: msg }).int(msg).positive(msg);
const listaDeIds = (msg, max) =>
  z
    .array(idPositivo(msg), { error: msg })
    .min(1, msg)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, 'Item repetido');
const ligado = z.boolean({ error: 'Escolha sim ou não' });
const alteracaoLoteSchema = z.discriminatedUnion(
  'campo',
  [
    z.object({ campo: z.literal('CATEGORIA'), categoriaId: idPositivo('Escolha a categoria') }),
    z.object({ campo: z.literal('ATIVO'), valor: ligado }),
    z.object({ campo: z.literal('DISPONIVEL_HOJE'), valor: ligado }),
    z.object({ campo: z.literal('ILHA'), ilhaId: idPositivo('Ilha inválida').nullable() }),
    z.object({
      campo: z.literal('ADICIONAIS'),
      acao: z.enum(['INCLUIR', 'TIRAR'], { error: 'Escolha incluir ou tirar' }),
      adicionalIds: listaDeIds('Escolha os adicionais', 100),
    }),
    z
      .object({
        campo: z.literal('PRECO'),
        modo: z.enum(MODOS_REAJUSTE, { error: 'Escolha percentual ou valor' }),
        direcao: z.enum(DIRECOES_REAJUSTE, { error: 'Escolha aumentar ou diminuir' }),
        valor: idPositivo('Valor do reajuste inválido'),
        precosNovos: z
          .array(z.object({ produtoId: idPositivo('Produto inválido'), precoCentavos: z.number().int() }), {
            error: 'Confira os preços novos',
          })
          .max(500),
      })
      .superRefine((d, ctx) => {
        const max = d.modo === 'PERCENTUAL' ? PERCENTUAL_MAXIMO : MAX_CENTAVOS;
        if (d.valor > max) ctx.addIssue({ code: 'custom', path: ['valor'], message: 'Valor do reajuste muito alto' });
      }),
  ],
  { error: 'Escolha o que alterar' },
);
const loteSchema = z.object({
  produtoIds: listaDeIds('Escolha pelo menos um produto', 500),
  alteracao: alteracaoLoteSchema,
});

/** Tamanho de pizza: preço (> 0), fatias, máximo de sabores (1 a 6), preço da borda nesse tamanho. */
const camposTamanho = {
  nome: nome(40),
  precoCentavos: centavos('Preço inválido').refine((v) => v > 0, 'Informe o preço do tamanho'),
  fatias: z.number({ error: 'Fatias inválidas' }).int('Fatias inválidas').min(1, 'Fatias inválidas').max(64, 'No máximo 64 fatias'),
  maxSabores: z.number({ error: 'Sabores inválidos' }).int('Sabores inválidos').min(1, 'Pelo menos 1 sabor').max(6, 'No máximo 6 sabores'),
  bordaPrecoCentavos: centavos('Preço da borda inválido'),
  ativo,
  ordem,
};
const tamanhoCriarSchema = z.object({ ...camposTamanho, ativo: ativo.default(true), ordem: ordem.default(0) });
const tamanhoAlterarSchema = z.object(Object.fromEntries(Object.entries(camposTamanho).map(([k, v]) => [k, v.optional()]))).superRefine(naoVazio);
/** Borda (sabor): nome, ativa e ordem; o preço é o do tamanho. */
const bordaCriarSchema = z.object({ nome: nome(60), ativo: ativo.default(true), ordem: ordem.default(0) });
const bordaAlterarSchema = z.object({ nome: nome(60).optional(), ativo: ativo.optional(), ordem: ordem.optional() }).superRefine(naoVazio);

/** Adicional da loja: nome, preço (zero = grátis), ativo e ordem. */
const adicionalCriarSchema = z.object({
  nome: nome(60),
  precoCentavos: centavos('Preço inválido'),
  ativo: ativo.default(true),
  ordem: ordem.default(0),
});
const adicionalAlterarSchema = z
  .object({
    nome: nome(60).optional(),
    precoCentavos: centavos('Preço inválido').optional(),
    ativo: ativo.optional(),
    ordem: ordem.optional(),
  })
  .superRefine(naoVazio);

const turnoQuerySchema = z.object({ turnoId: z.coerce.number().int().positive().optional() });
const disponivelSchema = z.object({ disponivelHoje: z.boolean({ error: 'Informe verdadeiro ou falso' }) });
const descricaoSchema = z.object({ descricao: z.string({ error: 'Descrição inválida' }).trim().max(500, 'Descrição muito longa') });
const liberarSchema = z.object({ turnoId: z.number({ error: 'Escolha o turno' }).int().positive() });

const hhmm = z.string({ error: 'Horário inválido' }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
const horariosSchema = z.object({
  horarios: z
    .array(
      z
        .object({
          diaSemana: z.number({ error: 'Dia inválido' }).int().min(0, 'Dia inválido').max(6, 'Dia inválido'),
          inicio: hhmm,
          fim: hhmm,
        })
        .refine((h) => h.inicio !== h.fim, { message: 'Início e fim iguais', path: ['fim'] }),
      { error: 'Horários inválidos' },
    )
    .max(50),
});

// Pino da loja: os dois números, ou os dois null (apaga).
const localizacaoSchema = z.object({
  latitude: z.number({ error: 'Posição inválida' }).min(-90).max(90).nullable(),
  longitude: z.number({ error: 'Posição inválida' }).min(-180).max(180).nullable(),
});

const corPerfilSchema = z.object({ corPrimaria: z.string({ error: 'Escolha a cor' }).trim().min(1, 'Escolha a cor') });
const turnoCriarSchema = z.object({ nome: nome(40) });
const turnoAlterarSchema = z
  .object({ nome: nome(40).optional(), ativo: ativo.optional() })
  .refine((d) => d.nome !== undefined || d.ativo !== undefined, 'Nada para alterar');

const insumoSchema = z.object({
  nome: nome(60),
  // Opcional na tela (vazio = 0 = sem aviso).
  estoqueMinimo: quantidadeEstoque('Estoque mínimo inválido').default(0),
  // Ausente = não mexe (no POST, desligado).
  informarTodoDia: z.boolean({ error: 'Valor inválido' }).optional(),
  // "Estoque atual": presente = informe SUBSTITUIR (insumos do dia); ausente = não mexe.
  estoque: quantidadeInsumo.optional(),
});

/**
 * Editar: o estoque vai junto com o valor que o formulário carregou (`estoqueCarregado`); se o
 * banco mudou no meio (vendas, outro informe), o service recusa com 409 ESTOQUE_MUDOU.
 */
const insumoAlterarSchema = insumoSchema
  .extend({ estoqueCarregado: quantidadeInsumo.optional() })
  .superRefine((d, ctx) => {
    if (d.estoque !== undefined && d.estoqueCarregado === undefined) {
      ctx.addIssue({ code: 'custom', path: ['estoqueCarregado'], message: 'Recarregue o insumo e tente de novo' });
    }
  });

/** Exatamente um alvo: produto (bebida) ou insumo. */
const alvo = {
  produtoId: z.number().int().positive().optional(),
  insumoId: z.number().int().positive().optional(),
};
const umAlvo = (d, ctx) => {
  if (Boolean(d.produtoId) === Boolean(d.insumoId)) {
    ctx.addIssue({ code: 'custom', path: ['produtoId'], message: 'Informe o produto ou o insumo' });
  }
};
const motivo = (obrigatorio) =>
  obrigatorio
    ? z.string({ error: 'Informe o motivo' }).trim().min(1, 'Informe o motivo').max(200)
    : z
        .string()
        .trim()
        .max(200)
        .nullish()
        .transform((v) => v || null);

const entradaSchema = z
  .object({
    ...alvo,
    quantidade: z.number({ error: 'Quantidade inválida' }).int('Quantidade inválida').min(1, 'Quantidade inválida').max(100_000),
    motivo: motivo(false),
  })
  .superRefine(umAlvo);
const ajusteSchema = z
  .object({ ...alvo, saldoContado: quantidadeEstoque('Saldo contado inválido'), motivo: motivo(true) })
  .superRefine(umAlvo);

const movimentacoesSchema = z.object({
  produtoId: z.coerce.number().int().positive().optional(),
  insumoId: z.coerce.number().int().positive().optional(),
  tipo: z.enum(['VENDA', 'ESTORNO', 'ENTRADA', 'AJUSTE']).optional(),
  antesDeId: z.coerce.number().int().positive().optional(),
});

const configSchema = z.object({
  nomeRestaurante: nome(60, 'Informe o nome do restaurante'),
  whatsappNumero: z.string({ error: 'Informe o WhatsApp' }).transform((v, ctx) => {
    const n = configuracaoService.normalizarWhatsapp(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'WhatsApp inválido: informe DDD e número' });
      return z.NEVER;
    }
    return n;
  }),
  // WhatsApp do dono (só cadastro): vazio apaga; ausente = não mexe. Fixo ou celular.
  whatsappDono: z
    .string({ error: 'WhatsApp do dono inválido' })
    .trim()
    .transform((v, ctx) => {
      if (!v) return '';
      const n = configuracaoService.normalizarWhatsapp(v);
      if (!n) {
        ctx.addIssue({ code: 'custom', message: 'WhatsApp do dono inválido: informe DDD e número' });
        return z.NEVER;
      }
      return n;
    })
    .optional(),
  tempoEstimadoPadraoMin: z
    .number({ error: 'Tempo inválido' })
    .int('Use minutos inteiros')
    .min(1, 'Entre 1 e 240 minutos')
    .max(240, 'Entre 1 e 240 minutos'),
  horaViradaDia: z
    .number({ error: 'Hora inválida' })
    .int('Use uma hora cheia')
    .min(0, 'Entre 0 e 12 horas')
    .max(12, 'Entre 0 e 12 horas'),
  // Frete grátis: ausentes = não mexe (cliente antigo). Desligado guarda o
  // mínimo para quando religar; ligado exige mínimo > 0.
  freteGratisAtivo: z.boolean({ error: 'Valor inválido' }).optional(),
  freteGratisMinimoCentavos: z
    .number({ error: 'Valor inválido' })
    .int('Valor inválido')
    .min(1, 'Informe um valor maior que zero')
    .max(MAX_CENTAVOS, 'Valor muito alto')
    .nullable()
    .optional(),
  freteGratisWhatsapp: z.boolean({ error: 'Valor inválido' }).optional(),
}).superRefine((d, ctx) => {
  // Ligado (ou sem dizer, com o banco talvez ligado) exige o mínimo junto.
  if ((d.freteGratisAtivo || (d.freteGratisAtivo === undefined && d.freteGratisMinimoCentavos === null)) && d.freteGratisMinimoCentavos == null) {
    ctx.addIssue({ code: 'custom', path: ['freteGratisMinimoCentavos'], message: 'Informe a partir de quanto o frete é grátis' });
  }
});

const imprimirSchema = z.object({ data: caixasSchema.shape.data });

/** "Salão pelo celular" (app Taaki Garçom). */
const salaoCelularSchema = z.object({ ativo: z.boolean({ error: 'Valor inválido' }) });

const alvoDe = (d) => (d.produtoId ? { produtoId: d.produtoId } : { insumoId: d.insumoId });
const id = (req) => validar(idSchema, req.params).id;

/** @param {() => Date} [relogio] fonte do "agora" (injetável nos testes) */
export function criarRetaguardaController(relogio = () => new Date()) {
  return {
    /** Caixas abertos no dia local, com esperado, contado, diferença e totais por forma. */
    async caixas(req, res) {
      const { data } = validar(caixasSchema, req.query);
      res.json(await caixaService.caixasDoDia(req.lojaId, data, relogio()));
    },

    // Categorias
    async listarCategorias(req, res) {
      res.json({ categorias: await categoriaService.listar(req.lojaId) });
    },
    async criarCategoria(req, res) {
      res.status(201).json({ categoria: await categoriaService.criar(req.lojaId, validar(categoriaCriarSchema, req.body)) });
    },
    async alterarCategoria(req, res) {
      const dados = validar(categoriaAlterarSchema, req.body);
      res.json({ categoria: await categoriaService.atualizar(req.lojaId, id(req), dados) });
    },

    // Ilhas de impressão
    async listarIlhas(req, res) {
      res.json({ ilhas: await ilhaService.listar(req.lojaId) });
    },
    /** Opção da loja: ordem de produção também nas ilhas sem impressora própria. */
    async obterSalaoCelular(req, res) {
      res.json({ ativo: await garcomService.salaoCelularAtivo(req.lojaId) });
    },

    /** Termo do modo HÍBRIDO: o texto e o aceite; só o DONO aceita (`{ versao }` da tela). */
    async obterTermoHibrido(req, res) {
      res.json(await configuracaoService.termoHibrido(req.lojaId));
    },
    async aceitarTermoHibrido(req, res) {
      const { versao } = validar(z.object({ versao: z.string({ error: 'Informe a versão do termo' }).trim().min(1).max(20) }), req.body ?? {});
      res.json(await configuracaoService.aceitarTermoHibrido(req.lojaId, req.usuario, versao, relogio()));
    },

    /** "Aceita retirada no balcão" (app e site). Salvo na hora, à parte das Configurações. */
    async obterRetirada(req, res) {
      res.json({ ativo: await configuracaoService.aceitaRetirada(req.lojaId) });
    },
    async definirRetirada(req, res) {
      const { ativo } = validar(salaoCelularSchema, req.body ?? {});
      res.json({ ativo: await configuracaoService.definirRetirada(req.lojaId, ativo) });
    },

    async definirSalaoCelular(req, res) {
      const { ativo } = validar(salaoCelularSchema, req.body ?? {});
      res.json(await garcomService.definirAtivo(req.lojaId, ativo));
    },

    async opcoesImpressao(req, res) {
      res.json(await ilhaService.opcoesDeImpressao(req.lojaId));
    },
    async alterarOpcoesImpressao(req, res) {
      res.json(await ilhaService.definirOpcoesDeImpressao(req.lojaId, validar(opcoesImpressaoSchema, req.body ?? {})));
    },
    async criarIlha(req, res) {
      res.status(201).json({ ilha: await ilhaService.criar(req.lojaId, validar(ilhaCriarSchema, req.body)) });
    },
    async alterarIlha(req, res) {
      res.json({ ilha: await ilhaService.atualizar(req.lojaId, id(req), validar(ilhaAlterarSchema, req.body)) });
    },
    async ilhaDaCategoria(req, res) {
      const { ilhaId } = validar(ilhaIdOuNulo, req.body);
      res.json(await ilhaService.definirIlhaDaCategoria(req.lojaId, id(req), ilhaId));
    },

    // Pizza: tamanhos e bordas
    async listarPizza(req, res) {
      res.json(await pizzaService.listar(req.lojaId));
    },
    async criarTamanhoPizza(req, res) {
      res.status(201).json({ tamanho: await pizzaService.criarTamanho(req.lojaId, validar(tamanhoCriarSchema, req.body)) });
    },
    async alterarTamanhoPizza(req, res) {
      res.json({ tamanho: await pizzaService.atualizarTamanho(req.lojaId, id(req), validar(tamanhoAlterarSchema, req.body)) });
    },
    async criarBordaPizza(req, res) {
      res.status(201).json({ borda: await pizzaService.criarBorda(req.lojaId, validar(bordaCriarSchema, req.body)) });
    },
    async alterarBordaPizza(req, res) {
      res.json({ borda: await pizzaService.atualizarBorda(req.lojaId, id(req), validar(bordaAlterarSchema, req.body)) });
    },

    // Adicionais
    async listarAdicionais(req, res) {
      res.json({ adicionais: await adicionalService.listar(req.lojaId) });
    },
    async criarAdicional(req, res) {
      res.status(201).json({ adicional: await adicionalService.criar(req.lojaId, validar(adicionalCriarSchema, req.body)) });
    },
    async alterarAdicional(req, res) {
      const dados = validar(adicionalAlterarSchema, req.body);
      res.json({ adicional: await adicionalService.atualizar(req.lojaId, id(req), dados) });
    },

    // Produtos
    async listarProdutos(req, res) {
      res.json({ produtos: await produtoService.listar(req.lojaId) });
    },
    async obterProduto(req, res) {
      res.json({ produto: await produtoService.obter(req.lojaId, id(req)) });
    },
    /** `{ sugestao: { id, nome, descricao, imagemUrl } | null }` para o nome digitado. */
    async sugestaoDeImagem(req, res) {
      const { nome } = validar(z.object({ nome: z.string().trim().min(1).max(80) }), req.query);
      res.json({ sugestao: await catalogoImagemService.sugestao(nome) });
    },
    // Foto do produto enviada do computador (corpo = o arquivo); o produto é salvo depois com ela.
    async enviarFotoDeProduto(req, res) {
      res.status(201).json(await identidadeService.guardarFotoDeProduto(req.lojaId, req.body));
    },
    async criarProduto(req, res) {
      res.status(201).json({ produto: await produtoService.criar(req.lojaId, validar(produtoSchema, req.body)) });
    },
    async alterarProduto(req, res) {
      const dados = validar(produtoSchema, req.body);
      res.json({ produto: await produtoService.atualizar(req.lojaId, id(req), dados) });
    },
    async alterarEmLote(req, res) {
      res.json(await produtoLoteService.alterarEmLote(req.lojaId, validar(loteSchema, req.body)));
    },

    // Cardápio do dia
    async cardapioDoDia(req, res) {
      res.json(await produtoService.cardapioDoDia(req.lojaId, validar(turnoQuerySchema, req.query), relogio()));
    },
    async definirDisponivelHoje(req, res) {
      const { disponivelHoje } = validar(disponivelSchema, req.body);
      res.json({ produto: await produtoService.definirDisponivelHoje(req.lojaId, id(req), disponivelHoje) });
    },
    async definirDescricao(req, res) {
      const { descricao } = validar(descricaoSchema, req.body);
      res.json({ produto: await produtoService.definirDescricao(req.lojaId, id(req), descricao) });
    },
    async liberarTudo(req, res) {
      const { turnoId } = validar(liberarSchema, req.body);
      res.json(await produtoService.liberarTudo(req.lojaId, turnoId));
    },

    // Turnos
    async listarTurnos(req, res) {
      res.json({ turnos: await turnoService.listarTurnos(req.lojaId) });
    },
    async criarTurno(req, res) {
      res.status(201).json({ turno: await turnoService.criarTurno(req.lojaId, validar(turnoCriarSchema, req.body ?? {})) });
    },
    async alterarTurno(req, res) {
      res.json({ turno: await turnoService.alterarTurno(req.lojaId, id(req), validar(turnoAlterarSchema, req.body ?? {})) });
    },
    async definirHorarios(req, res) {
      const { horarios } = validar(horariosSchema, req.body);
      res.json({ turno: await turnoService.definirHorarios(req.lojaId, id(req), horarios) });
    },
    /** O que a exclusão muda: `{ turno, produtos }` (produtos que só estão neste turno). */
    async previaExclusaoTurno(req, res) {
      res.json(await turnoService.previaExclusao(req.lojaId, id(req)));
    },
    /** Exclui o turno (horários, vínculos e taxas por turno juntos); os produtos ficam. */
    async excluirTurno(req, res) {
      res.json(await turnoService.excluirTurno(req.lojaId, id(req)));
    },

    // Bairros
    /**
     * Área de entrega da loja. Loja com entregador do Taaki: `tabelaDoTaaki: true` e os bairros
     * ativos da tabela do Taaki (só leitura; criar e alterar dão 409 TABELA_DO_TAAKI).
     */
    async listarBairros(req, res) {
      res.json(await bairroService.listarParaDono(req.lojaId));
    },
    /** Bairros da cidade que a loja ainda pode acrescentar à área de entrega. */
    async bairrosDaCidade(req, res) {
      res.json({ bairros: await bairroService.disponiveisParaLoja(req.lojaId) });
    },
    async criarBairro(req, res) {
      res.status(201).json({ bairro: await bairroService.criar(req.lojaId, validar(bairroCriarSchema, req.body)) });
    },
    async alterarBairro(req, res) {
      const dados = validar(bairroAlterarSchema, req.body);
      res.json({ bairro: await bairroService.atualizar(req.lojaId, id(req), dados) });
    },
    /** Taxas da área num turno (troca a coluna inteira do turno): `{ bairros }` como no GET. */
    async taxasDoTurno(req, res) {
      const { taxas } = validar(taxasDoTurnoSchema, req.body ?? {});
      res.json({ bairros: await bairroService.definirTaxasDoTurno(req.lojaId, id(req), taxas) });
    },

    // Estoque
    async estoque(req, res) {
      res.json(await estoqueService.visaoGeral(req.lojaId));
    },
    async criarInsumo(req, res) {
      const dados = validar(insumoSchema, req.body);
      const quem = { usuarioId: req.usuario.id, agora: relogio() };
      res.status(201).json({ insumo: await estoqueService.criarInsumo(req.lojaId, dados, quem) });
    },
    async alterarInsumo(req, res) {
      const dados = validar(insumoAlterarSchema, req.body);
      const quem = { usuarioId: req.usuario.id, agora: relogio() };
      res.json({ insumo: await estoqueService.atualizarInsumo(req.lojaId, id(req), dados, quem) });
    },
    /** Insumos do dia: a mesma regra do PDV (vários de uma vez, tipo obrigatório). */
    async informarInsumos(req, res) {
      const { informes } = validar(informesSchema, req.body ?? {});
      const quem = { usuarioId: req.usuario.id, agora: relogio() };
      res.status(201).json(await insumoDiarioService.registrarInformes(req.lojaId, informes, quem));
    },
    async insumosPendentes(req, res) {
      res.json(await insumoDiarioService.situacaoParaTela(req.lojaId, relogio()));
    },
    async entrada(req, res) {
      const d = validar(entradaSchema, req.body);
      const r = await estoqueService.registrarEntrada(req.lojaId, alvoDe(d), d, { usuarioId: req.usuario.id });
      res.status(201).json(r);
    },
    async ajuste(req, res) {
      const d = validar(ajusteSchema, req.body);
      const r = await estoqueService.registrarAjuste(req.lojaId, alvoDe(d), d, { usuarioId: req.usuario.id });
      res.status(r.movimentacao ? 201 : 200).json(r);
    },
    async movimentacoes(req, res) {
      const filtro = validar(movimentacoesSchema, req.query);
      if (filtro.produtoId && filtro.insumoId) {
        throw new ErroHttp(400, 'Filtre por produto ou por insumo', { codigo: 'VALIDACAO' });
      }
      res.json(await estoqueService.movimentacoes(req.lojaId, filtro));
    },

    // Relatório do dia (operacional)
    async relatorioDia(req, res) {
      const { data } = validar(caixasSchema, req.query);
      res.json(await relatorioService.relatorioDoDia(req.lojaId, data, relogio()));
    },
    async imprimirRelatorioDia(req, res) {
      const { data } = validar(imprimirSchema, req.body ?? {});
      res.status(201).json(await relatorioService.imprimirRelatorio(req.lojaId, data, relogio()));
    },

    // Perfil da loja (identidade visual)
    async obterPerfil(req, res) {
      res.json({ perfil: await identidadeService.obterPerfil(req.lojaId) });
    },
    async definirCor(req, res) {
      const { corPrimaria } = validar(corPerfilSchema, req.body ?? {});
      res.json({ perfil: await identidadeService.definirCor(req.lojaId, corPrimaria) });
    },
    async definirLogo(req, res) {
      res.json({ perfil: await identidadeService.definirLogo(req.lojaId, req.body) });
    },
    async voltarAoPadrao(req, res) {
      res.json({ perfil: await identidadeService.voltarAoPadrao(req.lojaId) });
    },
    async definirLocalizacao(req, res) {
      const pino = validar(localizacaoSchema, req.body ?? {});
      res.json({ perfil: await identidadeService.definirLocalizacao(req.lojaId, pino) });
    },

    // Configurações
    async obterConfig(req, res) {
      res.json({ config: await configuracaoService.obter(req.lojaId) });
    },
    async definirConfig(req, res) {
      res.json({ config: await configuracaoService.atualizar(req.lojaId, validar(configSchema, req.body)) });
    },
  };
}
