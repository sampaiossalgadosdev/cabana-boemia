/**
 * Livro-razão da loja e fechamento semanal (Etapa 6 de docs/pagamento-online.md; Decisões 4, 14,
 * 15 e 16 e as da Etapa 6). Positivo = a loja deve ao Taaki; negativo = o Taaki deve à loja.
 *
 * Lançamentos automáticos (dentro da transação de quem chama; nunca duplicam: índice único
 * parcial `(pedidoId, tipo)` + `ON CONFLICT DO NOTHING`):
 * - TAXA_ENTREGA_DINHEIRO: finalização de pedido com entrega pelo Taaki que NÃO foi pago online
 *   (dinheiro na entrega, "pago agora" no balcão). Valor = taxa cheia, também com o frete grátis
 *   da loja; com o frete grátis da campanha, nada (o Taaki paga).
 * - TAXA_ENTREGA_COMPLEMENTO: aprovação do Pix, a parte do devido que não coube no split (trava de 50%).
 * - CREDITO_CAMPANHA: finalização de pedido de loja com motoboy próprio com o frete grátis da
 *   campanha (qualquer forma). Valor = −(taxa da área que a loja cobraria).
 * - CREDITO_TAXA_ENTREGA_LOJA: finalização de pedido com entrega pelo Taaki PAGO ONLINE que a loja
 *   entregou com o motoboy dela (`entregaPelaLojaEm`): a taxa foi para o Taaki no split e volta para
 *   a loja. Valor = −(o devido). Em dinheiro, entregue pela loja: nada (a taxa já está com ela).
 * - ESTORNO: cancelamento (qualquer caminho) desfaz cada lançamento automático do pedido.
 * - Loja HÍBRIDA que chamou o entregador do Taaki (`taakiChamadoEm`) e ele entregou: TAXA_ENTREGA_DINHEIRO
 *   com a taxa da tabela do Taaki, também no pago online (o split desse pedido não levou nada) e com
 *   o frete grátis da loja; a descrição diz "Entregador Taaki chamado pela loja" e o número do pedido.
 *   Desistiu da chamada: os campos do Taaki são limpos e nada é lançado (motoboy próprio).
 * - CREDITO_DESCONTO_FRETE (Lote B): desconto no frete de outra cidade pago pelo Taaki, creditado à
 *   loja que recebeu a taxa menos o desconto e entregou com o motoboy dela (PROPRIO, híbrida sem
 *   chamar, PLATAFORMA entregue pela loja) e à híbrida que chamou o Taaki (ela deve a taxa CHEIA da
 *   tabela, então são dois lançamentos: o débito e o crédito). Na loja PLATAFORMA entregue pelo
 *   Taaki não há crédito: ela já deve a taxa menos o desconto (o entregador recebe a cheia).
 * O modo de entrega que vale é o do pedido na criação: `origemTaxaEntrega` preenchida = entregador
 * do Taaki (a loja pode mudar de modo depois).
 *
 * Semana = segunda a domingo pelo dia operacional da loja (America/Sao_Paulo, `horaViradaDia`).
 * O lançamento é da semana em que foi criado. A rotina fecha cada semana terminada (com folga)
 * que tem lançamento sem fechamento; semana fechada nunca muda (triggers no banco).
 */
import { Prisma } from '@prisma/client';
import { formatarDinheiro } from '@restaurante/shared/cupom';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { diaOperacional, intervaloDoDia, localParaUtc, paraCampoData, diaLocal } from '../lib/fuso.js';
import { horaViradaDe } from './diaOperacional.service.js';
import { criarAlerta } from './alerta.service.js';

export const TIPOS_AUTOMATICOS = ['TAXA_ENTREGA_DINHEIRO', 'TAXA_ENTREGA_COMPLEMENTO', 'CREDITO_CAMPANHA', 'CREDITO_TAXA_ENTREGA_LOJA', 'CREDITO_DESCONTO_FRETE'];
/** A semana só é fechada 10 min depois de acabar: uma transação começada antes ainda pode gravar. */
export const FOLGA_FECHAMENTO_MS = 10 * 60 * 1000;
export const INTERVALO_ROTINA_FECHAMENTO_MS = 60 * 60 * 1000;
export const ATRASO_PADRAO_DIAS = 7;
export const ORCAMENTO_CAMPANHA_PADRAO_CENTAVOS = 70_000;
export const AJUSTE_MAX_CENTAVOS = 10_000_000;

export const DESCRICAO_LANCAMENTO = {
  TAXA_ENTREGA_DINHEIRO: 'Taxa de entrega do Taaki (pagamento recebido pela loja)',
  TAXA_ENTREGA_COMPLEMENTO: 'Taxa de entrega do Taaki (parte que não coube no Pix)',
  CREDITO_CAMPANHA: 'Frete grátis da primeira compra (pago pelo Taaki)',
  CREDITO_PERDA_ENTREGA: 'Pedido perdido pelo entregador do Taaki (produtos)',
  CREDITO_TAXA_ENTREGA_LOJA: 'Taxa de entrega paga online: a loja entregou com o motoboy dela',
  CREDITO_DESCONTO_FRETE: 'Desconto no frete pago pelo Taaki',
  AJUSTE_MANUAL: 'Ajuste do Taaki',
  ESTORNO: 'Pedido cancelado: desfaz um lançamento',
};

// ───────── Regras puras ─────────

/** Entrega pelo Taaki (decidido na criação do pedido). */
export const entregaPeloTaaki = (p) => p.origemTaxaEntrega != null;

/** Taxa de entrega antes do frete grátis. */
export function taxaCheiaDoPedido(p) {
  if (entregaPeloTaaki(p)) return (p.valorEntregadorCentavos ?? 0) + (p.valorPlataformaEntregaCentavos ?? 0);
  return p.taxaEntregaCheiaCentavos ?? null;
}

/**
 * O que a loja deve ao Taaki pela entrega (antes da trava do split). Loja PLATAFORMA com o desconto
 * no frete: a taxa menos o desconto (foi o que o cliente pagou). Híbrida que chamou: a taxa cheia da
 * tabela (o desconto volta num crédito à parte).
 */
export function devidoPelaLoja(p) {
  if (!entregaPeloTaaki(p) || p.origemFreteGratis === 'CAMPANHA') return 0;
  if (p.taakiChamadoEm) return taxaCheiaDoPedido(p);
  return taxaCheiaDoPedido(p) - (p.descontoFreteCentavos ?? 0);
}

/**
 * Lançamentos da finalização do pedido: `[{ tipo, valorCentavos }]`. A taxa do Taaki só é devida
 * quando um entregador do Taaki entregou: entregue pela loja (`entregaPelaLojaEm`), a taxa fica com
 * ela (em dinheiro: nada; pago online: o crédito do que foi no split).
 */
export function lancamentosDaFinalizacao(p) {
  const lista = [];
  const devido = devidoPelaLoja(p);
  // Desconto no frete pago pelo Taaki, creditado a quem recebeu a taxa menos o desconto.
  const creditoDoDesconto = () => {
    if (p.descontoFreteCentavos > 0) lista.push({ tipo: 'CREDITO_DESCONTO_FRETE', valorCentavos: -p.descontoFreteCentavos });
  };
  if (p.taakiChamadoEm) {
    if (devido > 0) lista.push({ tipo: 'TAXA_ENTREGA_DINHEIRO', valorCentavos: devido, observacao: textoDaChamada(p) });
    creditoDoDesconto();
    return lista;
  }
  if (p.entregaPelaLojaEm) {
    if (devido > 0 && p.meioOnline) lista.push({ tipo: 'CREDITO_TAXA_ENTREGA_LOJA', valorCentavos: -devido });
    creditoDoDesconto();
    return lista;
  }
  if (devido > 0 && !p.meioOnline) lista.push({ tipo: 'TAXA_ENTREGA_DINHEIRO', valorCentavos: devido });
  const cheia = taxaCheiaDoPedido(p);
  if (!entregaPeloTaaki(p) && p.origemFreteGratis === 'CAMPANHA' && cheia > 0) {
    lista.push({ tipo: 'CREDITO_CAMPANHA', valorCentavos: -cheia });
  }
  if (!entregaPeloTaaki(p)) creditoDoDesconto();
  return lista;
}

/** Descrição do lançamento do híbrido (com o número do pedido). */
export const textoDaChamada = (p) => `Entregador Taaki chamado pela loja (pedido ${p.numeroDia ? `nº ${p.numeroDia}` : `#${p.id}`})`;

/** Complemento da trava de 50% (só pedido pago online com entrega pelo Taaki). */
export function complementoDaAprovacao(p, valorNoSplitCentavos) {
  if (!p.meioOnline) return 0;
  return Math.max(0, devidoPelaLoja(p) - (valorNoSplitCentavos ?? 0));
}

const somarDias = (dia, n) => {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Segunda-feira ("YYYY-MM-DD") da semana do dia dado. */
export function segundaDaSemana(dia) {
  const semana = new Date(`${dia}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return somarDias(dia, -((semana + 6) % 7));
}

/**
 * Semana operacional de um instante: `inicio` (segunda) e `fim` (a segunda seguinte, exclusiva),
 * mais o intervalo UTC `[de, ate)` pelas viradas do dia.
 */
export function semanaDe(instante, horaVirada) {
  return semanaQueComecaEm(segundaDaSemana(diaOperacional(instante, horaVirada)), horaVirada);
}

export function semanaQueComecaEm(inicio, horaVirada) {
  const fim = somarDias(inicio, 7);
  return { inicio, fim, domingo: somarDias(inicio, 6), de: intervaloDoDia(inicio, horaVirada).inicio, ate: intervaloDoDia(fim, horaVirada).inicio };
}

export function diasDeAtraso(env = process.env) {
  const n = Number(String(env.FECHAMENTO_ATRASO_DIAS ?? '').trim());
  return Number.isInteger(n) && n > 0 && String(env.FECHAMENTO_ATRASO_DIAS).trim() !== '' ? n : ATRASO_PADRAO_DIAS;
}

export function orcamentoCampanha(env = process.env) {
  const bruto = String(env.CAMPANHA_ORCAMENTO_CENTAVOS ?? '').trim();
  const n = Number(bruto);
  return bruto !== '' && Number.isInteger(n) && n >= 0 ? n : ORCAMENTO_CAMPANHA_PADRAO_CENTAVOS;
}

/** Saldo em linguagem simples (do ponto de vista da loja). */
export function textoDoSaldo(saldoCentavos) {
  if (saldoCentavos > 0) return `Você deve ao Taaki ${formatarDinheiro(saldoCentavos)}`;
  if (saldoCentavos < 0) return `O Taaki deve a você ${formatarDinheiro(-saldoCentavos)}`;
  return 'Nenhum valor a acertar com o Taaki';
}

// ───────── Lançamentos (dentro da transação de quem chama) ─────────

const CAMPOS_PEDIDO = {
  id: true,
  lojaId: true,
  meioOnline: true,
  origemTaxaEntrega: true,
  origemFreteGratis: true,
  valorEntregadorCentavos: true,
  valorPlataformaEntregaCentavos: true,
  taxaEntregaCheiaCentavos: true,
  entregaPelaLojaEm: true,
  taakiChamadoEm: true,
  numeroDia: true,
  descontoFreteCentavos: true,
};

async function inserir(tx, pedido, lista, agora) {
  if (!lista.length) return 0;
  const { count } = await tx.lancamentoLoja.createMany({
    data: lista.map((l) => ({ lojaId: pedido.lojaId, pedidoId: pedido.id, criadoEm: agora, ...l })),
    skipDuplicates: true, // ON CONFLICT DO NOTHING: o índice parcial impede o mesmo tipo duas vezes
  });
  return count;
}

/** Na finalização (mesma transação). */
export async function lancarNaFinalizacao(tx, pedidoId, agora = new Date()) {
  const pedido = await tx.pedido.findUnique({ where: { id: pedidoId }, select: CAMPOS_PEDIDO });
  return pedido ? inserir(tx, pedido, lancamentosDaFinalizacao(pedido), agora) : 0;
}

/**
 * Na aprovação do Pix (mesma transação): a parte do devido que o split não levou. Devolve o
 * valor lançado agora em centavos (0 = nada: dentro da trava, ou já lançado antes).
 */
export async function lancarComplemento(tx, pedidoId, valorNoSplitCentavos, agora = new Date()) {
  const pedido = await tx.pedido.findUnique({ where: { id: pedidoId }, select: CAMPOS_PEDIDO });
  const valor = pedido ? complementoDaAprovacao(pedido, valorNoSplitCentavos) : 0;
  if (valor <= 0) return 0;
  return (await inserir(tx, pedido, [{ tipo: 'TAXA_ENTREGA_COMPLEMENTO', valorCentavos: valor }], agora)) > 0 ? valor : 0;
}

/** No cancelamento (mesma transação): desfaz cada lançamento automático ainda não desfeito. */
export async function estornarDoPedido(tx, pedidoId, { usuarioId = null, agora = new Date() } = {}) {
  const abertos = await tx.lancamentoLoja.findMany({
    where: { pedidoId, tipo: { in: TIPOS_AUTOMATICOS }, estornadoPor: null },
    orderBy: { id: 'asc' },
  });
  for (const l of abertos) {
    await tx.lancamentoLoja.create({
      data: {
        lojaId: l.lojaId,
        pedidoId,
        tipo: 'ESTORNO',
        valorCentavos: -l.valorCentavos,
        estornaId: l.id,
        observacao: 'Pedido cancelado',
        criadoPorId: usuarioId,
        criadoEm: agora,
      },
    });
  }
  return abertos.length;
}

// ───────── Leitura ─────────

const SELECT_LANCAMENTO = {
  id: true,
  tipo: true,
  valorCentavos: true,
  observacao: true,
  criadoEm: true,
  estornaId: true,
  fechamentoId: true,
  criadoPor: { select: { nome: true } },
  estorna: { select: { tipo: true } },
  pedido: {
    select: {
      id: true,
      numeroDia: true,
      dataRef: true,
      canal: true,
      nomeCliente: true,
      totalCentavos: true,
      formaPagamento: true,
      meioOnline: true,
      origemFreteGratis: true,
      status: true,
      taakiChamadoEm: true,
    },
  },
};

/** Descrição do tipo; a taxa do híbrido diz que a loja chamou o Taaki (com o número do pedido). */
const descricaoDoTipo = (tipo, pedido) =>
  tipo === 'TAXA_ENTREGA_DINHEIRO' && pedido?.taakiChamadoEm ? textoDaChamada(pedido) : DESCRICAO_LANCAMENTO[tipo];

const lancamentoPublico = (l) => ({
  id: l.id,
  tipo: l.tipo,
  descricao:
    l.tipo === 'ESTORNO' && l.estorna ? `Pedido cancelado: desfaz "${descricaoDoTipo(l.estorna.tipo, l.pedido)}"` : descricaoDoTipo(l.tipo, l.pedido),
  valorCentavos: l.valorCentavos,
  observacao: l.observacao,
  criadoEm: l.criadoEm,
  criadoPor: l.criadoPor?.nome ?? null,
  pedido: l.pedido
    ? { ...l.pedido, dataRef: l.pedido.dataRef.toISOString().slice(0, 10) }
    : null,
});

const soma = (lista) => lista.reduce((t, l) => t + l.valorCentavos, 0);
const campoData = (d) => d.toISOString().slice(0, 10);

/** Taxa de entrega dos entregadores do Taaki que a loja recebeu (o que ela deve pelo frete). */
const TIPOS_FRETE = new Set(['TAXA_ENTREGA_DINHEIRO', 'TAXA_ENTREGA_COMPLEMENTO']);

/**
 * Divide o saldo de uma semana: `freteCentavos` = frete dos entregadores do Taaki que a loja deve
 * (já sem os pedidos cancelados), `pedidos` = quantos pedidos entram nesse frete, `outrosCentavos` =
 * o resto (créditos do Taaki, pedidos perdidos, ajustes). Puro.
 * @param {{ tipo: string, valorCentavos: number, estorna?: { tipo: string } | null }[]} lancamentos
 */
export function resumoDoFrete(lancamentos) {
  let frete = 0;
  let pedidos = 0;
  let saldo = 0;
  for (const l of lancamentos) {
    saldo += l.valorCentavos;
    const desfeito = l.tipo === 'ESTORNO';
    const tipo = desfeito ? l.estorna?.tipo : l.tipo;
    if (!TIPOS_FRETE.has(tipo)) continue;
    frete += l.valorCentavos;
    if (tipo === 'TAXA_ENTREGA_DINHEIRO') pedidos += desfeito ? -1 : 1;
  }
  return { freteCentavos: frete, pedidos, outrosCentavos: saldo - frete };
}

/** Resumo de cada fechamento (id → resumo), lendo os lançamentos de todos de uma vez. */
async function resumosDosFechamentos(ids) {
  if (!ids.length) return new Map();
  const linhas = await prisma.lancamentoLoja.findMany({
    where: { fechamentoId: { in: ids } },
    select: { fechamentoId: true, tipo: true, valorCentavos: true, estorna: { select: { tipo: true } } },
  });
  const porFechamento = new Map(ids.map((id) => [id, []]));
  for (const l of linhas) porFechamento.get(l.fechamentoId)?.push(l);
  return new Map([...porFechamento].map(([id, lista]) => [id, resumoDoFrete(lista)]));
}

const fechamentoPublico = (f, resumo = null) => ({
  id: f.id,
  loja: f.loja ?? undefined,
  inicio: campoData(f.inicio),
  fim: campoData(f.fim),
  domingo: somarDias(campoData(f.fim), -1),
  saldoCentavos: f.saldoCentavos,
  saldoTexto: textoDoSaldo(f.saldoCentavos),
  status: f.status,
  quitadoEm: f.quitadoEm,
  quitadoPor: f.quitadoPor?.nome ?? null,
  observacao: f.observacao,
  criadoEm: f.criadoEm,
  quantidade: f._count?.lancamentos,
  ...(resumo && { resumo }),
});

const naoEncontrado = () => new ErroHttp(404, 'Fechamento não encontrado', { codigo: 'NAO_ENCONTRADO' });

/**
 * Lançamentos ainda sem fechamento, separados pela semana do dia operacional da loja:
 * `atual` = criados a partir da segunda (virada) desta semana; `anterior` = criados antes, que a
 * rotina ainda não fechou (entre a virada de segunda e a próxima passada, ou um atrasado: é
 * exatamente o que o próximo fechamento vai levar). Com a semana anterior JÁ fechada
 * (`anteriorFechada`), um atrasado dela entra no fechamento desta semana: fica na atual. Puro.
 * @param {{ criadoEm: Date }[]} lancamentos
 */
export function separarPorSemana(lancamentos, agora, horaVirada, { anteriorFechada = false } = {}) {
  const semana = semanaDe(agora, horaVirada);
  const anterior = semanaQueComecaEm(somarDias(semana.inicio, -7), horaVirada);
  const daAtual = [];
  const daAnterior = [];
  for (const l of lancamentos) (anteriorFechada || new Date(l.criadoEm) >= semana.de ? daAtual : daAnterior).push(l);
  return { semana, anterior, daAtual, daAnterior };
}

/** Lojas (ids) que já têm o fechamento da semana anterior a `agora` (pela virada de cada uma). */
async function comAnteriorFechada(lojas, agora) {
  if (!lojas.length) return new Set();
  const inicios = lojas.map((l) => ({ lojaId: l.id, inicio: paraCampoData(somarDias(semanaDe(agora, horaViradaDe(l)).inicio, -7)) }));
  const achados = await prisma.fechamentoSemanal.findMany({ where: { OR: inicios }, select: { lojaId: true } });
  return new Set(achados.map((f) => f.lojaId));
}

const blocoDaSemana = (semana, lancamentos, publico = true) => {
  const saldo = soma(lancamentos);
  return {
    inicio: semana.inicio,
    domingo: semana.domingo,
    saldoCentavos: saldo,
    saldoTexto: textoDoSaldo(saldo),
    quantidade: lancamentos.length,
    resumo: resumoDoFrete(lancamentos),
    ...(publico && { lancamentos: lancamentos.map(lancamentoPublico) }),
  };
};

/** Semana atual (parcial) e, se houver, a semana anterior ainda fechando. */
async function emAbertoDaLoja(loja, agora) {
  const lancamentos = await prisma.lancamentoLoja.findMany({
    where: { lojaId: loja.id, fechamentoId: null },
    orderBy: { id: 'asc' },
    select: SELECT_LANCAMENTO,
  });
  const anteriorFechada = (await comAnteriorFechada([loja], agora)).has(loja.id);
  const { semana, anterior, daAtual, daAnterior } = separarPorSemana(lancamentos, agora, horaViradaDe(loja), { anteriorFechada });
  return {
    semanaAtual: blocoDaSemana(semana, daAtual),
    semanaAnterior: daAnterior.length ? blocoDaSemana(anterior, daAnterior) : null,
  };
}

/** Retaguarda da loja: semana atual (parcial), a anterior fechando e os fechamentos (mais novos primeiro). */
export async function fechamentoDaLoja(lojaId, agora = new Date()) {
  const loja = await prisma.loja.findUnique({ where: { id: lojaId } });
  const [emAberto, fechamentos] = await Promise.all([
    emAbertoDaLoja(loja, agora),
    prisma.fechamentoSemanal.findMany({
      where: { lojaId },
      orderBy: { inicio: 'desc' },
      take: 52,
      include: { quitadoPor: { select: { nome: true } }, _count: { select: { lancamentos: true } } },
    }),
  ]);
  const resumos = await resumosDosFechamentos(fechamentos.map((f) => f.id));
  return { ...emAberto, fechamentos: fechamentos.map((f) => fechamentoPublico(f, resumos.get(f.id))) };
}

/** Detalhe de um fechamento (com os lançamentos). `lojaId` = só daquela loja (senão 404). */
export async function detalheDoFechamento(id, { lojaId = null } = {}) {
  const f = await prisma.fechamentoSemanal.findUnique({
    where: { id },
    include: {
      loja: { select: { id: true, nome: true, slug: true } },
      quitadoPor: { select: { nome: true } },
      lancamentos: { orderBy: { id: 'asc' }, select: SELECT_LANCAMENTO },
    },
  });
  if (!f || (lojaId != null && f.lojaId !== lojaId)) throw naoEncontrado();
  return { fechamento: { ...fechamentoPublico(f, resumoDoFrete(f.lancamentos)), lancamentos: f.lancamentos.map(lancamentoPublico) } };
}

/** ADMIN: fechamentos (filtro por status e loja) e a semana atual de cada loja com lançamento. */
export async function listarParaAdmin({ status, lojaId } = {}, agora = new Date()) {
  const where = {};
  if (status) where.status = status;
  if (lojaId) where.lojaId = lojaId;
  const [fechamentos, abertas] = await Promise.all([
    prisma.fechamentoSemanal.findMany({
      where,
      orderBy: [{ inicio: 'desc' }, { lojaId: 'asc' }],
      take: 200,
      include: {
        loja: { select: { id: true, nome: true, slug: true } },
        quitadoPor: { select: { nome: true } },
        _count: { select: { lancamentos: true } },
      },
    }),
    prisma.lancamentoLoja.findMany({
      where: { fechamentoId: null },
      select: { lojaId: true, tipo: true, valorCentavos: true, criadoEm: true, estorna: { select: { tipo: true } } },
    }),
  ]);
  const resumos = await resumosDosFechamentos(fechamentos.map((f) => f.id));
  const ids = [...new Set(abertas.map((a) => a.lojaId))];
  const lojas = await prisma.loja.findMany({ where: { id: { in: ids } } });
  const fechadas = await comAnteriorFechada(lojas, agora);
  // Uma linha por loja com lançamento sem fechamento: a semana atual e, se houver, a anterior fechando.
  const semanaAtual = lojas
    .map((loja) => {
      const { semana, anterior, daAtual, daAnterior } = separarPorSemana(
        abertas.filter((a) => a.lojaId === loja.id),
        agora,
        horaViradaDe(loja),
        { anteriorFechada: fechadas.has(loja.id) },
      );
      return {
        loja: { id: loja.id, nome: loja.nome, slug: loja.slug },
        ...blocoDaSemana(semana, daAtual, false),
        anterior: daAnterior.length ? blocoDaSemana(anterior, daAnterior, false) : null,
      };
    })
    .sort((a, b) => a.loja.nome.localeCompare(b.loja.nome, 'pt-BR'));
  return { fechamentos: fechamentos.map((f) => fechamentoPublico(f, resumos.get(f.id))), semanaAtual };
}

/** ADMIN: lançamentos ainda sem fechamento de uma loja (semana atual e a anterior fechando). */
export async function semanaAtualParaAdmin(lojaId, agora = new Date()) {
  const loja = await prisma.loja.findUnique({ where: { id: lojaId } });
  if (!loja) throw new ErroHttp(404, 'Loja não encontrada', { codigo: 'LOJA_NAO_ENCONTRADA' });
  return { loja: { id: loja.id, nome: loja.nome, slug: loja.slug }, ...(await emAbertoDaLoja(loja, agora)) };
}

// ───────── Ações do ADMIN ─────────

/**
 * Marca como quitado (data escolhida, não no futuro). Só AGUARDANDO_PAGAMENTO (senão 409).
 * Resolve o alerta de atraso do fechamento.
 */
export async function quitar(id, { quitadoEm, observacao = null, usuarioId }, agora = new Date()) {
  if (quitadoEm > diaLocal(agora)) {
    throw new ErroHttp(400, 'A data da quitação não pode ser no futuro', {
      codigo: 'VALIDACAO',
      detalhes: [{ campo: 'quitadoEm', mensagem: 'A data não pode ser no futuro' }],
    });
  }
  const [a, m, d] = quitadoEm.split('-').map(Number);
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.fechamentoSemanal.updateMany({
      where: { id, status: 'AGUARDANDO_PAGAMENTO' },
      data: { status: 'QUITADO', quitadoEm: localParaUtc(a, m, d, 12 * 60), quitadoPorId: usuarioId, observacao: observacao || null },
    });
    if (count === 0) {
      const f = await tx.fechamentoSemanal.findUnique({ where: { id }, select: { status: true } });
      if (!f) throw naoEncontrado();
      throw new ErroHttp(409, 'Este fechamento já está quitado', { codigo: 'FECHAMENTO_QUITADO' });
    }
    await tx.alertaPlataforma.updateMany({
      where: { fechamentoId: id, resolvidoEm: null },
      data: { resolvidoEm: agora, resolvidoPorId: usuarioId },
    });
    return detalheDoFechamentoTx(tx, id);
  });
}

async function detalheDoFechamentoTx(tx, id) {
  const f = await tx.fechamentoSemanal.findUnique({ where: { id }, include: { loja: { select: { id: true, nome: true, slug: true } }, quitadoPor: { select: { nome: true } } } });
  return { fechamento: fechamentoPublico(f) };
}

/** Ajuste manual (semana atual da loja). Pedido opcional, que precisa ser da loja. */
export async function ajusteManual({ lojaId, valorCentavos, observacao, pedidoId = null, usuarioId }, agora = new Date()) {
  const loja = await prisma.loja.findUnique({ where: { id: lojaId }, select: { id: true } });
  if (!loja) throw new ErroHttp(404, 'Loja não encontrada', { codigo: 'LOJA_NAO_ENCONTRADA' });
  if (pedidoId != null) {
    const pedido = await prisma.pedido.findUnique({ where: { id: pedidoId }, select: { lojaId: true } });
    if (pedido?.lojaId !== lojaId) {
      throw new ErroHttp(422, 'Este pedido não é desta loja', {
        codigo: 'PEDIDO_INVALIDO',
        detalhes: [{ campo: 'pedidoId', mensagem: 'O pedido não é desta loja' }],
      });
    }
  }
  const l = await prisma.lancamentoLoja.create({
    data: { lojaId, pedidoId, tipo: 'AJUSTE_MANUAL', valorCentavos, observacao: observacao.trim(), criadoPorId: usuarioId, criadoEm: agora },
    select: SELECT_LANCAMENTO,
  });
  return { lancamento: lancamentoPublico(l) };
}

/**
 * Resumo da campanha de frete grátis da primeira compra (só usos efetivados): taxas de loja com
 * entregador do Taaki que deixaram de ser cobradas + créditos de loja com motoboy próprio (já
 * descontados os estornos), contra o orçamento.
 */
export async function resumoCampanha(env = process.env) {
  const usos = await prisma.usoCampanhaFreteGratis.findMany({
    where: { situacao: 'USADO' },
    select: {
      pedido: {
        select: { lojaId: true, origemTaxaEntrega: true, valorEntregadorCentavos: true, valorPlataformaEntregaCentavos: true, taxaEntregaCheiaCentavos: true, origemFreteGratis: true },
      },
    },
  });
  const noTaaki = usos.filter((u) => entregaPeloTaaki(u.pedido));
  const taxasTaaki = noTaaki.reduce((t, u) => t + taxaCheiaDoPedido(u.pedido), 0);
  const [creditos, estornos] = await Promise.all([
    prisma.lancamentoLoja.aggregate({ where: { tipo: 'CREDITO_CAMPANHA' }, _sum: { valorCentavos: true } }),
    prisma.lancamentoLoja.aggregate({ where: { tipo: 'ESTORNO', estorna: { tipo: 'CREDITO_CAMPANHA' } }, _sum: { valorCentavos: true } }),
  ]);
  const creditosLoja = -((creditos._sum.valorCentavos ?? 0) + (estornos._sum.valorCentavos ?? 0));
  const total = taxasTaaki + creditosLoja;
  const orcamento = orcamentoCampanha(env);
  return {
    usos: usos.length,
    usosEntregaTaaki: noTaaki.length,
    usosEntregaLoja: usos.length - noTaaki.length,
    taxasEntregaTaakiCentavos: taxasTaaki,
    creditosLojaCentavos: creditosLoja,
    totalCentavos: total,
    orcamentoCentavos: orcamento,
    restanteCentavos: orcamento - total,
  };
}

// ───────── Rotina ─────────

/**
 * Fecha as semanas terminadas (há mais de 10 min) com lançamento sem fechamento, loja por loja,
 * da mais antiga para a mais nova. O fechamento de uma semana leva todo lançamento sem fechamento
 * criado antes do fim dela (um atrasado de uma semana já fechada entra no próximo). Saldo zero =
 * já QUITADO ("Saldo zero"). Idempotente (único [lojaId, inicio]). Devolve os fechamentos criados.
 */
export async function fecharSemanas(agora = new Date()) {
  const pendentes = await prisma.lancamentoLoja.groupBy({
    by: ['lojaId'],
    where: { fechamentoId: null },
    _min: { criadoEm: true },
  });
  const criados = [];
  for (const { lojaId, _min } of pendentes) {
    const loja = await prisma.loja.findUnique({ where: { id: lojaId } });
    const virada = horaViradaDe(loja);
    let semana = semanaDe(_min.criadoEm, virada);
    while (semana.ate.getTime() + FOLGA_FECHAMENTO_MS <= agora.getTime()) {
      const f = await fecharUmaSemana(lojaId, semana, agora);
      if (f) criados.push(f);
      semana = semanaQueComecaEm(semana.fim, virada);
    }
  }
  return criados;
}

async function fecharUmaSemana(lojaId, semana, agora) {
  try {
    return await prisma.$transaction(async (tx) => {
      const linhas = await tx.$queryRaw`
        SELECT "id", "valorCentavos" FROM "LancamentoLoja"
         WHERE "lojaId" = ${lojaId} AND "fechamentoId" IS NULL
           AND "criadoEm" < ${semana.ate.toISOString()}::timestamp
         ORDER BY "id" FOR UPDATE`;
      if (!linhas.length) return null;
      const saldo = linhas.reduce((t, l) => t + Number(l.valorCentavos), 0);
      const zero = saldo === 0;
      const f = await tx.fechamentoSemanal.create({
        data: {
          lojaId,
          inicio: paraCampoData(semana.inicio),
          fim: paraCampoData(semana.fim),
          saldoCentavos: saldo,
          status: zero ? 'QUITADO' : 'AGUARDANDO_PAGAMENTO',
          quitadoEm: zero ? agora : null,
          observacao: zero ? 'Saldo zero' : null,
        },
      });
      await tx.lancamentoLoja.updateMany({ where: { id: { in: linhas.map((l) => l.id) } }, data: { fechamentoId: f.id } });
      return f;
    });
  } catch (err) {
    // Outra instância fechou a mesma semana no mesmo instante.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
}

/** Alerta FECHAMENTO_ATRASADO: aguardando há mais de N dias, um por fechamento (nunca recriado). */
export async function alertarAtrasados(agora = new Date(), env = process.env) {
  const dias = diasDeAtraso(env);
  const limite = new Date(agora.getTime() - dias * 24 * 60 * 60 * 1000);
  const atrasados = await prisma.fechamentoSemanal.findMany({
    where: { status: 'AGUARDANDO_PAGAMENTO', criadoEm: { lt: limite }, alertas: { none: { tipo: 'FECHAMENTO_ATRASADO' } } },
    include: { loja: { select: { nome: true } } },
  });
  for (const f of atrasados) {
    const semana = `${campoData(f.inicio).split('-').reverse().join('/')} a ${somarDias(campoData(f.fim), -1).split('-').reverse().join('/')}`;
    const quem = f.saldoCentavos > 0 ? `${f.loja.nome} deve ${formatarDinheiro(f.saldoCentavos)} ao Taaki` : `o Taaki deve ${formatarDinheiro(-f.saldoCentavos)} a ${f.loja.nome}`;
    await criarAlerta({
      tipo: 'FECHAMENTO_ATRASADO',
      lojaId: f.lojaId,
      fechamentoId: f.id,
      mensagem: `Fechamento da semana de ${semana} aguardando pagamento há mais de ${dias} ${dias === 1 ? 'dia' : 'dias'}: ${quem}.`,
    });
  }
  return atrasados.length;
}

export async function rodarRotinaFechamento(agora = new Date(), env = process.env) {
  const criados = await fecharSemanas(agora);
  const alertas = await alertarAtrasados(agora, env);
  return { fechamentos: criados.length, alertas };
}

/** Ao iniciar e de hora em hora (timer `unref`). Devolve a função que para. */
export function iniciarFechamentoSemanal({ intervaloMs = INTERVALO_ROTINA_FECHAMENTO_MS, log = console, env = process.env } = {}) {
  const rodar = () =>
    rodarRotinaFechamento(new Date(), env)
      .then(({ fechamentos, alertas }) => {
        if (fechamentos || alertas) log.info?.(`[fechamento] ${fechamentos} fechamento(s), ${alertas} alerta(s) de atraso`);
      })
      .catch((err) => log.warn(`[fechamento] rotina falhou: ${err.message}`));
  const inicial = setTimeout(rodar, 5_000);
  inicial.unref?.();
  const timer = setInterval(rodar, intervaloMs);
  timer.unref?.();
  return () => {
    clearTimeout(inicial);
    clearInterval(timer);
  };
}
