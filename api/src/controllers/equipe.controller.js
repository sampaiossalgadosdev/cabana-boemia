import { z } from 'zod';
import * as identidadeService from '../services/identidade.service.js';
import * as bairroService from '../services/bairro.service.js';
import { validar } from '../lib/validar.js';
import { horaVirada } from '../services/diaOperacional.service.js';
import * as pedidoService from '../services/pedido.service.js';
import { CANAIS, FORMAS_PAGAMENTO } from '../services/pedido.service.js';
import * as equipeService from '../services/equipe.service.js';
import * as impressaoService from '../services/impressao.service.js';
import * as comandaService from '../services/comanda.service.js';
import * as caixaService from '../services/caixa.service.js';
import * as ilhaService from '../services/ilha.service.js';
import * as chamadoService from '../services/chamado.service.js';
import { adicionaisSchema, enderecoSchema, informesSchema, itemPedidoSchema, escolhasSchema, opcaoIdSchema, opcional, pizzaSchema, telefone, trocoSoEmDinheiro } from './esquemas.js';
import * as insumoDiarioService from '../services/insumoDiario.service.js';
import * as horarioLojaService from '../services/horarioLoja.service.js';

const buscaSchema = z.object({
  busca: z
    .string({ error: 'Digite o nome ou o telefone' })
    .trim()
    .min(2, 'Digite pelo menos 2 letras ou números')
    .max(60),
});

/** Endereço no PDV: o do site + CEP (só dígitos), cidade e estado (opcionais). */
const enderecoNovoSchema = enderecoSchema.omit({ principal: true }).extend({
  cep: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v.replace(/\D/g, '') : null))
    .refine((v) => v == null || v.length === 8, 'CEP com 8 números')
    .transform((v) => v || null),
  cidade: opcional(60),
  estado: opcional(30),
});

const email = z
  .string()
  .trim()
  .toLowerCase()
  .nullish()
  .transform((v) => v || null)
  .refine((v) => v == null || (v.length <= 120 && z.email().safeParse(v).success), 'E-mail inválido');

const dadosClienteSchema = {
  nome: z.string({ error: 'Informe o nome' }).trim().min(1, 'Informe o nome').max(100),
  telefone,
  email,
  observacao: opcional(300),
};

/** Cadastro rápido: endereço opcional (encomenda retirada no balcão). */
const clienteNovoSchema = z.object({ ...dadosClienteSchema, endereco: enderecoNovoSchema.nullish() });

const clienteEdicaoSchema = z.object(dadosClienteSchema);

const enderecoIdSchema = z.object({
  id: z.coerce.number().int().positive(),
  enderecoId: z.coerce.number().int().positive(),
});

const cardapioSchema = z.object({ turnoId: z.coerce.number().int().positive().optional() });

/** Teto de sanidade para desconto (R$ 10.000,00); o service limita ao subtotal. */
const DESCONTO_MAX_CENTAVOS = 1_000_000;

/**
 * Pedido da equipe (delivery do WhatsApp ou encomenda): o mesmo item do site;
 * cliente e endereço do cadastro. Retirada no balcão (só encomenda) não tem
 * endereço. `taxaEntregaCentavos` ausente/null = taxa do bairro (com frete grátis).
 */
const pedidoWhatsappSchema = z
  .object({
    clienteId: z.number({ error: 'Escolha o cliente' }).int().positive(),
    enderecoId: z.number({ error: 'Escolha o endereço de entrega' }).int().positive().nullish(),
    itens: z.array(itemPedidoSchema, { error: 'Adicione os itens' }).min(1, 'Adicione os itens').max(50),
    formaPagamento: z.enum(FORMAS_PAGAMENTO, { error: 'Escolha a forma de pagamento' }),
    trocoParaCentavos: z.number().int().positive().nullish(),
    chaveIdempotencia: z.uuid().optional(),
    encomenda: z.boolean().default(false),
    agendadoPara: z.iso.datetime({ offset: true, error: 'Informe a data e o horário' }).nullish().transform((v) => (v ? new Date(v) : null)),
    retirarNoBalcao: z.boolean().default(false),
    descontoCentavos: z.number({ error: 'Desconto inválido' }).int('Use centavos inteiros').min(0).max(DESCONTO_MAX_CENTAVOS).default(0),
    taxaEntregaCentavos: z
      .number({ error: 'Taxa inválida' })
      .int('Use centavos inteiros')
      .min(0, 'A taxa não pode ser negativa')
      .max(pedidoService.TAXA_MANUAL_MAX_CENTAVOS, 'Taxa alta demais')
      .nullish()
      .transform((v) => v ?? null),
    observacao: opcional(200),
    pagoAgora: z.boolean().default(false),
  })
  .superRefine(trocoSoEmDinheiro)
  .superRefine((d, ctx) => {
    if (d.encomenda && !d.agendadoPara) {
      ctx.addIssue({ code: 'custom', path: ['agendadoPara'], message: 'Informe a data e o horário da encomenda' });
    }
    if (!d.encomenda && d.agendadoPara) {
      ctx.addIssue({ code: 'custom', path: ['agendadoPara'], message: 'Horário agendado só em encomenda' });
    }
    if (d.retirarNoBalcao && !d.encomenda) {
      ctx.addIssue({ code: 'custom', path: ['retirarNoBalcao'], message: 'Retirada no balcão só em encomenda' });
    }
    if (!d.retirarNoBalcao && !d.enderecoId) {
      ctx.addIssue({ code: 'custom', path: ['enderecoId'], message: 'Escolha o endereço de entrega' });
    }
  });

const statusSchema = z.object({
  status: z.enum(pedidoService.STATUS_ANDAMENTO, { error: 'Status inválido' }),
});

const agendamentoSchema = z.object({
  agendadoPara: z.iso
    .datetime({ offset: true, error: 'Informe a data e o horário' })
    .transform((v) => new Date(v)),
});

const listarSchema = z.object({
  dataRef: z
    .string()
    .regex(/^(hoje|\d{4}-\d{2}-\d{2})$/, 'Use "hoje" ou AAAA-MM-DD')
    .default('hoje'),
  // "SITE,WHATSAPP" → ['SITE', 'WHATSAPP']; ausente = todos os canais
  canal: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(CANAIS, { error: 'Canal inválido' })).optional()),
  status: z.enum(['abertos', 'todos'], { error: 'Use "abertos" ou "todos"' }).default('abertos'),
  // Aceite manual: "todos" = junta os que esperam o aceite de qualquer dia (o PDV 0.3.23 manda).
  aguardando: z.enum(['todos'], { error: 'Use "todos"' }).optional(),
});

const idSchema = z.object({ id: z.coerce.number().int().positive() });
// Aceite manual: motivo da recusa (o "Outro" sem texto; SEM_RESPOSTA é só do prazo).
const recusaSchema = z.object({
  motivo: z.enum(['PRODUTO_EM_FALTA', 'LOJA_FECHANDO', 'OUTRO'], { error: 'Escolha o motivo da recusa' }),
});

// ───────── Caixa ─────────

/** Teto de sanidade para valores do caixa (R$ 100.000,00). */
const VALOR_MAX_CENTAVOS = 10_000_000;
const centavos = (mensagem, min) =>
  z
    .number({ error: mensagem })
    .int('Use centavos inteiros')
    .min(min, min > 0 ? 'Informe um valor maior que zero' : 'O valor não pode ser negativo')
    .max(VALOR_MAX_CENTAVOS, 'Valor alto demais');

const abrirCaixaSchema = z.object({ valorInicialCentavos: centavos('Informe o valor inicial', 0) });

const movimentoCaixaSchema = z.object({
  tipo: z.enum(caixaService.TIPOS_MOVIMENTO, { error: 'Escolha sangria ou suprimento' }),
  valorCentavos: centavos('Informe o valor', 1),
  motivo: z.string({ error: 'Informe o motivo' }).trim().min(1, 'Informe o motivo').max(140),
});

/** Fechamento cego: só o valor contado (e observação). */
const fecharCaixaSchema = z.object({
  valorContadoCentavos: centavos('Informe o valor contado', 0),
  observacao: opcional(500),
});

// ───────── Comandas do salão ─────────

/** Peso máximo de um prato (gramas): 5 kg já é erro de digitação. */
export const PESO_MAX_GRAMAS = 5000;

const comandaNovaSchema = z.object({
  nomeCliente: z.string({ error: 'Informe o nome do cliente' }).trim().min(1, 'Informe o nome do cliente').max(60),
  mesaRotulo: opcional(10),
});

/** Item da comanda. Sem preço: sai do banco. `pesoGramas` só para produto POR_KG. */
const itemComandaSchema = z.object({
  produtoId: z.number({ error: 'Item inválido' }).int().positive(),
  quantidade: z.number({ error: 'Quantidade inválida' }).int().min(1).max(20).default(1),
  pesoGramas: z
    .number({ error: 'Peso inválido' })
    .int('Use gramas inteiros')
    .min(1, 'Informe o peso')
    .max(PESO_MAX_GRAMAS, `Máximo ${PESO_MAX_GRAMAS} g`)
    .nullish(),
  observacao: opcional(140),
  // Por unidade; preço do banco. Prato por kg não tem adicionais (422).
  adicionais: adicionaisSchema.optional(),
  // Pizza: tamanho, sabores e borda (preço do tamanho, conferido no service).
  pizza: pizzaSchema.optional(),
  // Opção escolhida (ex.: Jarra): obrigatória quando o produto tem opções.
  opcaoId: opcaoIdSchema,
  // Outras escolhas marcadas (ex.: Sem açúcar).
  escolhas: escolhasSchema,
});

const itemIdSchema = z.object({
  id: z.coerce.number().int().positive(),
  itemId: z.coerce.number().int().positive(),
});

/** Itens de uma linha da tela da comanda (ids do banco, sem repetir). */
const itemIds = z
  .array(z.number({ error: 'Item inválido' }).int().positive(), { error: 'Informe os itens' })
  .min(1, 'Informe os itens')
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, 'Item repetido');

const observacaoItensSchema = z.object({ itemIds, observacao: opcional(140) });
const quantidadeItensSchema = z.object({
  itemIds,
  quantidade: z.number({ error: 'Quantidade inválida' }).int('Quantidade inválida').min(0).max(99, 'Máximo 99'),
});
/** Adicionais das unidades escolhidas de uma linha (lista vazia = tira todos). */
const adicionaisItensSchema = z.object({ itemIds, adicionais: adicionaisSchema });

/**
 * Finalizar. Sem a forma: só com tudo pago (receber por item). Com ela (PDV 0.3.9, atalho do
 * fechamento do caixa): recebe o que falta nessa forma antes. `imprimirConta` = resposta do
 * "perguntar" (a opção da loja SEMPRE/NUNCA vale mais).
 */
const fecharComandaSchema = z.object({
  formaPagamento: z.enum(FORMAS_PAGAMENTO, { error: 'Escolha a forma de pagamento' }).optional(),
  imprimirConta: z.boolean().default(false),
});

/** Ids sem repetir (itens ou partes) para receber; pode vir vazio de um lado. */
const idsParaReceber = (rotulo) =>
  z
    .array(z.number({ error: `${rotulo} inválido` }).int().positive(), { error: `${rotulo} inválido` })
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, `${rotulo} repetido`)
    .default([]);

const receberSchema = z
  .object({
    itemIds: idsParaReceber('Item'),
    parteIds: idsParaReceber('Parte'),
    formaPagamento: z.enum(FORMAS_PAGAMENTO, { error: 'Escolha a forma de pagamento' }),
    trocoParaCentavos: z.number({ error: 'Valor recebido inválido' }).int().positive().max(10_000_000).nullish(),
    valorEsperadoCentavos: z.number({ error: 'Valor inválido' }).int().min(0).optional(),
  })
  .superRefine(trocoSoEmDinheiro)
  .superRefine((d, ctx) => {
    if (!d.itemIds.length && !d.parteIds.length) ctx.addIssue({ code: 'custom', path: ['itemIds'], message: 'Escolha o que receber' });
  });

const recebimentoParamSchema = z.object({
  id: z.coerce.number().int().positive(),
  recebimentoId: z.coerce.number().int().positive(),
});
const dividirSchema = z.object({
  partes: z.number({ error: 'Informe em quantas partes' }).int('Use um número inteiro').min(2, 'De 2 a 20 partes').max(20, 'De 2 a 20 partes'),
});

/** Identificador do agente de impressão (um por computador; gerado pelo PDV). */
const agente = z.string({ error: 'Informe o agente' }).trim().regex(/^[A-Za-z0-9._:-]{1,64}$/, 'Agente inválido');
const falhaSchema = z.object({ erro: z.string().max(2000).optional(), agente });
const confirmarSchema = z.object({ agente });
// `ilhas`: o agente entende documentos de ilha (PDV 0.3.8+); sem ele, só os da principal.
const reservarSchema = z.object({
  agente,
  limite: z.number().int().min(1).max(50).optional(),
  ilhas: z.boolean().optional(),
  // Versão dos documentos que o agente entende (2 = layouts com o CANCELAMENTO_ITEM; PDV 0.3.9+).
  documentos: z.number().int().min(1).max(99).optional(),
});
const ilhaParamSchema = z.object({ ilhaId: z.coerce.number().int().positive() });
const reimprimirComandaSchema = z.object({ trabalhoId: z.number({ error: 'Escolha o documento' }).int().positive() });
const reimprimirSchema = z.object({ ilhaId: z.number({ error: 'Ilha inválida' }).int().positive().nullable().optional() });

/** IPv4 da impressora de rede (ex.: 192.168.0.50). */
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/** Impressora física: USB (nome no Windows) ou rede (IP e porta, padrão 9100, ESC/POS cru). */
export const impressoraSchema = z
  .object({
    tipo: z.enum(['USB', 'REDE'], { error: 'Escolha USB ou rede' }),
    nomeWindows: z.string().trim().max(256, 'Nome da impressora muito longo').optional(),
    ip: z.string().trim().optional(),
    porta: z.number({ error: 'Porta inválida' }).int().min(1, 'Porta inválida').max(65535, 'Porta inválida').default(9100),
    largura: z.union([z.literal(48), z.literal(32)], { error: 'Largura deve ser 48 ou 32 colunas' }).default(48),
    tabela: z.enum(['cp860', 'cp850', 'cp437', 'ascii'], { error: 'Tabela de caracteres inválida' }).default('cp860'),
    guilhotina: z.boolean().default(true),
    qrMapa: z.boolean().default(true),
  })
  .superRefine((d, ctx) => {
    if (d.tipo === 'USB' && !d.nomeWindows) {
      ctx.addIssue({ code: 'custom', path: ['nomeWindows'], message: 'Escolha a impressora instalada no Windows' });
    }
    if (d.tipo === 'REDE' && !IPV4.test(d.ip ?? '')) {
      ctx.addIssue({ code: 'custom', path: ['ip'], message: 'IP inválido (ex.: 192.168.0.50)' });
    }
  });
const definirImpressoraSchema = z.object({ impressora: impressoraSchema.nullable() });

/** Chave de acesso da NFC-e (aceita espaços/pontos); null ou "" = apagar. */
const nfceSchema = z.object({
  chaveNfce: z.union([z.literal('').transform(() => null), z.null(), z.string().max(80)]),
});

const finalizarSchema = z.object({
  // Pedido pago online finaliza sem forma (Decisão 9); os outros exigem (o service confere).
  formaPagamento: z.enum(FORMAS_PAGAMENTO, { error: 'Informe a forma de pagamento' }).optional(),
});

/** Inteiro de 1 a 240; null, "" ou ausente = voltar ao padrão. */
const tempoSchema = z.object({
  minutos: z
    .union([
      z.literal('').transform(() => null),
      z.null(),
      z
        .number({ error: 'Informe os minutos' })
        .int('Use minutos inteiros')
        .min(equipeService.TEMPO_MIN, `Mínimo ${equipeService.TEMPO_MIN} min`)
        .max(equipeService.TEMPO_MAX, `Máximo ${equipeService.TEMPO_MAX} min`),
    ])
    .optional()
    .transform((v) => v ?? null),
});

/**
 * @param {() => Date} [relogio] fonte do "agora" (injetável nos testes)
 * @param {object} [mapas] serviço de mapas
 * @param {object} [pagamentos] serviço do pagamento online (cancelar com estorno; testes simulam o Mercado Pago)
 */
export function criarEquipeController(relogio = () => new Date(), mapas, pagamentos) {
  return {
    /** Bairros onde ESTA loja entrega (área ativa, bairro ativo na cidade), com a taxa dela. */
    async bairros(req, res) {
      res.json({ bairros: await bairroService.listarOndeEntrega(req.lojaId, { agora: relogio() }) });
    },
    /**
     * Insumos do dia pendentes agora: `{ dataRef, turno, pendentes: [{ id, nome, estoque, produtos }] }`.
     * Sem turno ativo: `turno: null` e nada pendente.
     */
    async insumosPendentes(req, res) {
      res.json(await insumoDiarioService.situacaoParaTela(req.lojaId, relogio()));
    },
    /** Informe de um ou mais insumos (pendência do dia ou atualização no meio do turno). */
    async informarInsumos(req, res) {
      const { informes } = validar(informesSchema, req.body ?? {});
      res
        .status(201)
        .json(await insumoDiarioService.registrarInformes(req.lojaId, informes, { usuarioId: req.usuario.id, agora: relogio() }));
    },
    /** Loja em que o PDV está trabalhando (nome, logo, cor) para o tema e o cupom. */
    async loja(req, res) {
      res.json({ loja: await identidadeService.identidadeDaLoja(req.lojaId) });
    },
    async listarPedidos(req, res) {
      const q = validar(listarSchema, req.query);
      res.json(
        await equipeService.listarPedidosDoDia(
          req.lojaId,
          { dataRef: q.dataRef, canais: q.canal, somenteAbertos: q.status === 'abertos', aguardandoDeOutrosDias: q.aguardando === 'todos' },
          relogio(),
        ),
      );
    },

    async finalizarPedido(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(finalizarSchema, req.body ?? {});
      res.json({ pedido: await equipeService.finalizarPedido(req.lojaId, id, dados, relogio(), { usuarioId: req.usuario.id }) });
    },

    async alterarStatus(req, res) {
      const { id } = validar(idSchema, req.params);
      const { status } = validar(statusSchema, req.body ?? {});
      res.json({ pedido: await pedidoService.alterarStatus(req.lojaId, id, status, relogio()) });
    },

    /** Aceite da loja de um pedido pago online (Decisão 1 da Etapa 5). */
    async aceitarPedido(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ pedido: await pedidoService.aceitarPedido(req.lojaId, id, relogio()) });
    },

    /** Aceite manual: recusa com o motivo (pago online = estorno total automático). */
    async recusarPedido(req, res) {
      const { id } = validar(idSchema, req.params);
      const { motivo } = validar(recusaSchema, req.body ?? {});
      const pedido = await pagamentos.recusarPedido(req.lojaId, id, { motivo, usuarioId: req.usuario.id, agora: relogio() });
      res.json({ pedido: pedidoService.pedidoDaEquipe(pedido) });
    },

    /** "Pronto (chamar entregador)": cria o chamado dos entregadores do Taaki (Etapa 2). */
    async marcarPronto(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ pedido: await chamadoService.marcarPronto(req.lojaId, id, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async alterarAgendamento(req, res) {
      const { id } = validar(idSchema, req.params);
      const { agendadoPara } = validar(agendamentoSchema, req.body ?? {});
      res.json({ pedido: await pedidoService.alterarAgendamento(req.lojaId, id, agendadoPara, relogio()) });
    },

    async cancelarPedido(req, res) {
      const { id } = validar(idSchema, req.params);
      // Pago online: recusa com estorno (antes do aceite) ou 409 (depois); os outros, como sempre.
      // Com o dinheiro do pedido com o entregador do Taaki, só o ADMIN cancela (Etapa 4).
      const admin = req.usuario.papel === 'ADMIN';
      res.json({ pedido: await pagamentos.cancelarPelaLoja(req.lojaId, id, { usuarioId: req.usuario.id, agora: relogio(), admin }) });
    },

    async criarPedido(req, res) {
      const dados = validar(pedidoWhatsappSchema, req.body);
      const { pedido, criado } = await pedidoService.criarPedidoDoWhatsapp(req.lojaId, dados, {
        usuarioId: req.usuario.id,
        agora: relogio(),
        mapas,
      });
      res.status(criado ? 201 : 200).json({ pedido });
    },

    async buscarClientes(req, res) {
      const { busca } = validar(buscaSchema, req.query);
      res.json({ clientes: await equipeService.buscarClientes(req.lojaId, busca) });
    },

    async criarCliente(req, res) {
      res.status(201).json({ cliente: await equipeService.criarCliente(req.lojaId, validar(clienteNovoSchema, req.body)) });
    },

    async atualizarCliente(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ cliente: await equipeService.atualizarCliente(req.lojaId, id, validar(clienteEdicaoSchema, req.body ?? {})) });
    },

    async adicionarEndereco(req, res) {
      const { id } = validar(idSchema, req.params);
      const endereco = validar(enderecoNovoSchema, req.body);
      res.status(201).json({ cliente: await equipeService.adicionarEndereco(req.lojaId, id, endereco) });
    },

    async atualizarEndereco(req, res) {
      const { id, enderecoId } = validar(enderecoIdSchema, req.params);
      const endereco = validar(enderecoNovoSchema, req.body ?? {});
      res.json({ cliente: await equipeService.atualizarEndereco(req.lojaId, id, enderecoId, endereco) });
    },

    async cardapio(req, res) {
      const { turnoId } = validar(cardapioSchema, req.query);
      res.json(await equipeService.cardapioDaEquipe(req.lojaId, { turnoId }, relogio()));
    },

    async obterTempo(req, res) {
      res.json(await equipeService.obterTempoEstimado(req.lojaId, relogio()));
    },

    async definirTempo(req, res) {
      const { minutos } = validar(tempoSchema, req.body ?? {});
      res.json(await equipeService.definirTempoEstimado(req.lojaId, minutos, relogio()));
    },

    // "Fechar loja agora" / "Abrir loja agora" (menu ☰ do PDV): ajuste do turno que vence sozinho.
    async horarioLoja(req, res) {
      res.json({ horario: await horarioLojaService.situacao(req.lojaId, relogio()) });
    },

    async fecharLojaAgora(req, res) {
      res.json({ horario: await horarioLojaService.fecharAgora(req.lojaId, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async abrirLojaAgora(req, res) {
      res.json({ horario: await horarioLojaService.abrirAgora(req.lojaId, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async horarioNormalLoja(req, res) {
      res.json({ horario: await horarioLojaService.voltarAoNormal(req.lojaId, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async caixaAtual(req, res) {
      // horaViradaDia: o PDV usa para saber se o caixa é "de outro dia" (dia operacional).
      const [caixa, horaViradaDia] = await Promise.all([caixaService.caixaAtual(req.lojaId), horaVirada(req.lojaId)]);
      res.json({ caixa, horaViradaDia });
    },

    async abrirCaixa(req, res) {
      const dados = validar(abrirCaixaSchema, req.body ?? {});
      res.status(201).json({ caixa: await caixaService.abrirCaixa(req.lojaId, dados, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async movimentoCaixa(req, res) {
      const dados = validar(movimentoCaixaSchema, req.body ?? {});
      res.status(201).json({ caixa: await caixaService.registrarMovimento(req.lojaId, dados, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async fecharCaixa(req, res) {
      const dados = validar(fecharCaixaSchema, req.body ?? {});
      res.json({ caixa: await caixaService.fecharCaixa(req.lojaId, dados, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async listarComandas(req, res) {
      res.json({ comandas: await comandaService.listarAbertas(req.lojaId) });
    },

    async obterComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ comanda: await comandaService.buscarComanda(req.lojaId, id) });
    },

    async abrirComanda(req, res) {
      const dados = validar(comandaNovaSchema, req.body ?? {});
      res.status(201).json({ comanda: await comandaService.abrirComanda(req.lojaId, dados, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async lancarItemComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const item = validar(itemComandaSchema, req.body ?? {});
      res.status(201).json({ comanda: await comandaService.lancarItem(req.lojaId, id, item, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async removerItemComanda(req, res) {
      const { id, itemId } = validar(itemIdSchema, req.params);
      res.json({ comanda: await comandaService.removerItem(req.lojaId, id, itemId, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async observacaoItensComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(observacaoItensSchema, req.body ?? {});
      res.json({ comanda: await comandaService.alterarObservacao(req.lojaId, id, dados) });
    },

    async quantidadeItensComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(quantidadeItensSchema, req.body ?? {});
      res.json({ comanda: await comandaService.alterarQuantidade(req.lojaId, id, dados, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async adicionaisItensComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(adicionaisItensSchema, req.body ?? {});
      res.json({ comanda: await comandaService.alterarAdicionais(req.lojaId, id, dados) });
    },

    async fecharComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(fecharComandaSchema, req.body ?? {});
      res.json(await comandaService.fecharComanda(req.lojaId, id, dados, { usuarioId: req.usuario.id, agora: relogio() }));
    },

    /** "Receber": itens e partes escolhidos ficam pagos nesta forma (gravado na hora). */
    async receberComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const dados = validar(receberSchema, req.body ?? {});
      res.status(201).json({ comanda: await comandaService.receber(req.lojaId, id, dados, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async desfazerRecebimentoComanda(req, res) {
      const { id, recebimentoId } = validar(recebimentoParamSchema, req.params);
      res.json({ comanda: await comandaService.desfazerRecebimento(req.lojaId, id, recebimentoId, { usuarioId: req.usuario.id, agora: relogio() }) });
    },

    async dividirItemComanda(req, res) {
      const { id, itemId } = validar(itemIdSchema, req.params);
      const { partes } = validar(dividirSchema, req.body ?? {});
      res.json({ comanda: await comandaService.dividirItem(req.lojaId, id, itemId, { partes }) });
    },

    async desfazerDivisaoComanda(req, res) {
      const { id, itemId } = validar(itemIdSchema, req.params);
      res.json({ comanda: await comandaService.desfazerDivisao(req.lojaId, id, itemId) });
    },

    async preContaComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const t = await comandaService.imprimirPreConta(req.lojaId, id);
      res.status(201).json({ trabalho: { id: t.id, tipo: t.tipo, status: t.status } });
    },

    async opcoesDoSalao(req, res) {
      res.json(await comandaService.opcoesDoSalao(req.lojaId));
    },

    /** "Reimprimir" da comanda: ordens de produção (por envio e ilha), a conta e a pré-conta. */
    async documentosComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ documentos: await impressaoService.documentosParaReimprimir(req.lojaId, id) });
    },

    async reimprimirComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      const { trabalhoId } = validar(reimprimirComandaSchema, req.body ?? {});
      res.status(201).json({ trabalho: await impressaoService.reimprimirDaComanda(req.lojaId, id, trabalhoId) });
    },

    /** "Enviar à cozinha e sair": os itens ainda não enviados vão para as ilhas. */
    async enviarComanda(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json(await comandaService.enviarParaCozinha(req.lojaId, id, { usuarioId: req.usuario.id, agora: relogio() }));
    },

    /** Agente: reserva os pendentes (dois PDVs da loja nunca pegam o mesmo cupom). */
    async reservarImpressoes(req, res) {
      const { agente: id, limite, ilhas, documentos } = validar(reservarSchema, req.body ?? {});
      res.json(await impressaoService.reservarPendentes(req.lojaId, id, relogio(), { limite, ilhas, documentos }));
    },

    /** "Imprimir na principal" (aviso de ilha offline): só pelo botão. */
    async ilhaNaPrincipal(req, res) {
      const { ilhaId } = validar(ilhaParamSchema, req.params);
      const { agente: quem } = validar(confirmarSchema, req.body ?? {});
      res.json(await impressaoService.imprimirIlhaNaPrincipal(req.lojaId, ilhaId, quem, relogio()));
    },

    /** Impressora principal e das ilhas da loja (tela "Impressoras" e o agente). */
    async impressoras(req, res) {
      res.json(await ilhaService.impressorasDaLoja(req.lojaId));
    },

    /** Só o DONO (ADMIN com X-Loja): a impressora principal; null apaga (volta à do computador). */
    async definirImpressoraPrincipal(req, res) {
      const { impressora } = validar(definirImpressoraSchema, req.body ?? {});
      res.json({ impressora: await ilhaService.definirImpressora(req.lojaId, null, impressora) });
    },

    /** Só o DONO: a impressora própria da ilha; null = a ilha sai só no cupom da principal. */
    async definirImpressoraDaIlha(req, res) {
      const { ilhaId } = validar(ilhaParamSchema, req.params);
      const { impressora } = validar(definirImpressoraSchema, req.body ?? {});
      res.json({ impressora: await ilhaService.definirImpressora(req.lojaId, ilhaId, impressora) });
    },

    async destinosDeReimpressao(req, res) {
      const { id } = validar(idSchema, req.params);
      res.json({ destinos: await impressaoService.destinosDeReimpressao(req.lojaId, id) });
    },

    async confirmarImpressao(req, res) {
      const { id } = validar(idSchema, req.params);
      const { agente: quem } = validar(confirmarSchema, req.body ?? {});
      res.json(await impressaoService.confirmar(req.lojaId, id, relogio(), { agente: quem }));
    },

    async falhaImpressao(req, res) {
      const { id } = validar(idSchema, req.params);
      const { erro, agente: quem } = validar(falhaSchema, req.body ?? {});
      res.json(await impressaoService.registrarFalha(req.lojaId, id, erro, { agente: quem, agora: relogio() }));
    },

    /** Prova de emissão da NFC-e da venda (chave de 44 números); null apaga. */
    async definirNfce(req, res) {
      const { id } = validar(idSchema, req.params);
      const { chaveNfce } = validar(nfceSchema, req.body ?? {});
      res.json({ pedido: await pedidoService.definirChaveNfce(req.lojaId, id, chaveNfce) });
    },

    async reimprimirPedido(req, res) {
      const { id } = validar(idSchema, req.params);
      const { ilhaId } = validar(reimprimirSchema, req.body ?? {});
      res.status(201).json({ trabalho: await impressaoService.reimprimir(req.lojaId, id, { ilhaId }) });
    },
  };
}
