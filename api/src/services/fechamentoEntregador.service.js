/**
 * Entregadores do Taaki, Etapa 4: o financeiro do entregador (Pix manual, feito pelo ADMIN).
 *
 * Livro do entregador (`LancamentoEntregador`), gravado NO EVENTO e na mesma transação:
 * - GANHO (a taxa dele no pedido, `valorEntregadorCentavos`, já dividida pelo percentual que
 *   valia na criação do pedido): no "Entregue", no "Cliente não atendeu" e no cancelamento
 *   depois do "Retirei" (aí o Taaki banca a taxa). Um por pedido.
 * - PERDA (negativo): cada "Perdi/derrubei" (produtos: subtotal − desconto). Uma por ocorrência.
 * Cancelado antes do "Retirei" não gera nada.
 *
 * Fechamento diário (`FechamentoEntregador`): o "dia dos entregadores" vai das 03:00 às 03:00 de
 * Brasília (`HORA_VIRADA_ENTREGADORES`). A rotina (ao iniciar e a cada 5 min) fecha, por
 * entregador, cada dia terminado há mais de 5 min: leva os lançamentos sem fechamento criados
 * antes do fim do dia (um gravado no meio da passada vai para o fechamento seguinte) e soma o saldo
 * do último fechamento dele, se foi negativo. saldo > 0 = AGUARDANDO_PAGAMENTO; senão
 * SEM_PAGAMENTO (o negativo passa para o próximo). Idempotente: único [entregadorId, dia], trava
 * por entregador (advisory lock) e `FOR UPDATE` nos lançamentos. Servidor fora às 3h = fecha
 * quando voltar.
 */
import { Prisma } from '@prisma/client';
import { HORA_VIRADA_ENTREGADORES } from '@restaurante/shared/entregador';
import { formatarDinheiro } from '@restaurante/shared/cupom';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { diaOperacional, intervaloDoDia, paraCampoData } from '../lib/fuso.js';

export const FOLGA_FECHAMENTO_ENTREGADOR_MS = 5 * 60 * 1000;
export const INTERVALO_ROTINA_ENTREGADORES_MS = 5 * 60 * 1000;

// ───────── Regras puras ─────────

export const diaDosEntregadores = (instante) => diaOperacional(instante, HORA_VIRADA_ENTREGADORES);
/** `[inicio, fim)` UTC do dia dos entregadores ("YYYY-MM-DD"). */
export const intervaloDoDiaEntregadores = (dia) => intervaloDoDia(dia, HORA_VIRADA_ENTREGADORES);

export const somarDias = (dia, n) => {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
};

const campoData = (d) => d.toISOString().slice(0, 10);
const diaCurto = (dia) => dia.split('-').reverse().slice(0, 2).join('/');

/**
 * Valores de um fechamento a partir dos lançamentos e do saldo do último fechamento.
 * @param {{ tipo: 'GANHO' | 'PERDA', valorCentavos: number }[]} lancamentos
 * @param {number | null} saldoUltimoCentavos saldo do último fechamento (só o negativo passa)
 */
export function calcularFechamento(lancamentos, saldoUltimoCentavos = null) {
  const ganhos = lancamentos.filter((l) => l.tipo === 'GANHO');
  const bruto = ganhos.reduce((t, l) => t + l.valorCentavos, 0);
  const descontos = -lancamentos.filter((l) => l.tipo === 'PERDA').reduce((t, l) => t + l.valorCentavos, 0);
  const anterior = saldoUltimoCentavos != null && saldoUltimoCentavos < 0 ? saldoUltimoCentavos : 0;
  const saldo = bruto - descontos + anterior;
  return {
    quantidadeEntregas: ganhos.length,
    brutoCentavos: bruto,
    descontosCentavos: descontos,
    saldoAnteriorCentavos: anterior,
    saldoCentavos: saldo,
    status: saldo > 0 ? 'AGUARDANDO_PAGAMENTO' : 'SEM_PAGAMENTO',
  };
}

/**
 * Motivo de um lançamento, para o ADMIN e para o entregador.
 * @param {{ tipo, pedido: { numeroDia, status, loja?: { nome } }, chamado?: { entregueEm, naoAtendidoEm } }} l
 */
export function motivoDoLancamento(l) {
  const numero = l.pedido?.numeroDia != null ? `#${l.pedido.numeroDia}` : `(id ${l.pedidoId})`;
  const loja = l.pedido?.loja?.nome ? ` (${l.pedido.loja.nome})` : '';
  if (l.tipo === 'PERDA') return `Pedido ${numero}${loja} perdido/derrubado: desconto dos produtos`;
  const c = l.chamado ?? {};
  // Bônus das reaberturas (pago pelo Taaki), já dentro do valor.
  const bonus = c.bonusCentavos > 0 ? ` (inclui bônus de ${formatarDinheiro(c.bonusCentavos)})` : '';
  if (c.entregueEm) return `Pedido ${numero}${loja} entregue${bonus}`;
  if (c.naoAtendidoEm) return `Pedido ${numero}${loja}: cliente não atendeu${bonus}`;
  return `Pedido ${numero}${loja} cancelado depois da retirada${bonus}`;
}

/**
 * Visão do Taaki das entregas de um dia (pura). Cada entrega: a taxa cheia, o ganho do
 * entregador, o que o Taaki bancou e a situação do pedido. Taxa recebida = a taxa cheia do pedido
 * que não foi cancelado e não teve o frete grátis da campanha (essa o Taaki paga; inclui a que a
 * loja ainda vai acertar no fechamento semanal). Resultado = recebidas − repassado. O bônus das
 * reaberturas (pago pelo Taaki) está dentro do repassado e das bancadas, e sai à parte em `bonusCentavos`.
 * Entrega pela loja não tem GANHO: não entra (a taxa ficou com a loja).
 * Desconto no frete de outra cidade (Lote B, pago pelo Taaki): sai das recebidas (o entregador
 * recebe a taxa cheia) e aparece à parte em `descontoFreteCentavos` (só quando houve no dia).
 */
export function visaoDoTaaki(entregas, perdasCentavos = 0) {
  let recebidas = 0;
  let descontoFrete = 0;
  let campanha = 0;
  let repassado = 0;
  let bancadas = 0;
  let bonus = 0;
  for (const e of entregas) {
    repassado += e.ganhoCentavos;
    bancadas += e.taxaPagaPeloTaakiCentavos ?? 0;
    bonus += e.bonusCentavos ?? 0;
    if (e.status === 'CANCELADO') continue;
    if (e.origemFreteGratis === 'CAMPANHA') campanha += e.taxaCheiaCentavos;
    else {
      recebidas += e.taxaCheiaCentavos - (e.descontoFreteCentavos ?? 0);
      descontoFrete += e.descontoFreteCentavos ?? 0;
    }
  }
  return {
    entregas: entregas.length,
    taxasRecebidasCentavos: recebidas,
    repassadoCentavos: repassado,
    taxasBancadasCentavos: bancadas,
    bonusCentavos: bonus,
    campanhaCentavos: campanha,
    ...(descontoFrete > 0 && { descontoFreteCentavos: descontoFrete }),
    perdasCentavos: perdasCentavos,
    resultadoCentavos: recebidas - repassado,
  };
}

// ───────── Lançamentos (dentro da transação de quem chama) ─────────

/** GANHO do pedido (um por pedido: repetir não duplica). */
export async function lancarGanho(tx, { entregadorId, pedidoId, lojaId, valorCentavos, agora = new Date() }) {
  if (entregadorId == null) return 0;
  const { count } = await tx.lancamentoEntregador.createMany({
    data: [{ entregadorId, pedidoId, lojaId, tipo: 'GANHO', valorCentavos: Math.max(0, valorCentavos ?? 0), criadoEm: agora }],
    skipDuplicates: true, // índice único parcial (pedidoId) WHERE tipo = 'GANHO'
  });
  return count;
}

/** PERDA de uma ocorrência PEDIDO_PERDIDO (valor positivo da perda; gravado negativo). */
export async function lancarPerda(tx, { entregadorId, pedidoId, lojaId, valorCentavos, ocorrenciaId, agora = new Date() }) {
  if (entregadorId == null || !(valorCentavos > 0)) return 0;
  const { count } = await tx.lancamentoEntregador.createMany({
    data: [{ entregadorId, pedidoId, lojaId, tipo: 'PERDA', valorCentavos: -valorCentavos, ocorrenciaId, criadoEm: agora }],
    skipDuplicates: true,
  });
  return count;
}

// ───────── Rotina ─────────

/**
 * Fecha os dias terminados (há mais de 5 min) de cada entregador com lançamento sem fechamento,
 * do mais antigo para o mais novo. Devolve os fechamentos criados.
 */
export async function fecharDias(agora = new Date()) {
  const pendentes = await prisma.lancamentoEntregador.groupBy({
    by: ['entregadorId'],
    where: { fechamentoId: null },
    _min: { criadoEm: true },
  });
  const criados = [];
  for (const { entregadorId, _min } of pendentes) {
    let dia = diaDosEntregadores(_min.criadoEm);
    while (intervaloDoDiaEntregadores(dia).fim.getTime() + FOLGA_FECHAMENTO_ENTREGADOR_MS <= agora.getTime()) {
      const f = await fecharUmDia(entregadorId, dia, agora);
      if (f) criados.push(f);
      dia = somarDias(dia, 1);
    }
  }
  return criados;
}

/** Fecha um dia de um entregador (null = nada a fechar ou já fechado). */
export async function fecharUmDia(entregadorId, dia, agora = new Date()) {
  const { fim } = intervaloDoDiaEntregadores(dia);
  try {
    return await prisma.$transaction(async (tx) => {
      // Uma passada por entregador por vez (também com mais de uma réplica).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fechamento-entregador:${entregadorId}`}, 0))`;
      const ja = await tx.fechamentoEntregador.findUnique({ where: { entregadorId_dia: { entregadorId, dia: paraCampoData(dia) } } });
      if (ja) return null;
      const linhas = await tx.$queryRaw`
        SELECT "id", "tipo"::text AS "tipo", "valorCentavos" FROM "LancamentoEntregador"
         WHERE "entregadorId" = ${entregadorId} AND "fechamentoId" IS NULL
           AND "criadoEm" < ${fim.toISOString()}::timestamp
         ORDER BY "id" FOR UPDATE`;
      if (!linhas.length) return null;
      const ultimo = await tx.fechamentoEntregador.findFirst({
        where: { entregadorId, dia: { lt: paraCampoData(dia) } },
        orderBy: { dia: 'desc' },
        select: { saldoCentavos: true },
      });
      const valores = calcularFechamento(
        linhas.map((l) => ({ tipo: l.tipo, valorCentavos: Number(l.valorCentavos) })),
        ultimo?.saldoCentavos ?? null,
      );
      const f = await tx.fechamentoEntregador.create({ data: { entregadorId, dia: paraCampoData(dia), ...valores, criadoEm: agora } });
      await tx.lancamentoEntregador.updateMany({ where: { id: { in: linhas.map((l) => l.id) } }, data: { fechamentoId: f.id } });
      return f;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return null;
    throw err;
  }
}

/** Ao iniciar (5 s depois) e a cada 5 min (timer `unref`). Devolve a função que para. */
export function iniciarFechamentoEntregadores({ intervaloMs = INTERVALO_ROTINA_ENTREGADORES_MS, log = console } = {}) {
  let rodando = false;
  const rodar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const criados = await fecharDias(new Date());
      if (criados.length) log.info?.(`[entregadores] ${criados.length} fechamento(s) diário(s)`);
    } catch (err) {
      log.warn(`[entregadores] fechamento diário falhou: ${err.message}`);
    } finally {
      rodando = false;
    }
  };
  const inicial = setTimeout(rodar, 5_000);
  inicial.unref?.();
  const timer = setInterval(rodar, intervaloMs);
  timer.unref?.();
  return () => {
    clearTimeout(inicial);
    clearInterval(timer);
  };
}

// ───────── Leitura ─────────

const SELECT_LANCAMENTO = {
  id: true,
  tipo: true,
  valorCentavos: true,
  criadoEm: true,
  pedidoId: true,
  fechamentoId: true,
  pedido: {
    select: {
      numeroDia: true,
      dataRef: true,
      status: true,
      bairroNome: true,
      formaPagamento: true,
      meioOnline: true,
      pagoEm: true,
      percentualEntregador: true,
      valorEntregadorCentavos: true,
      valorPlataformaEntregaCentavos: true,
      origemFreteGratis: true,
      descontoFreteCentavos: true,
      naoEntregueEm: true,
      loja: { select: { id: true, nome: true } },
      chamado: { select: { entregueEm: true, naoAtendidoEm: true, retiradoEm: true, taxaPagaPeloTaakiCentavos: true, bonusCentavos: true } },
    },
  },
};

const lancamentoPublico = (l) => ({
  id: l.id,
  tipo: l.tipo,
  valorCentavos: l.valorCentavos,
  criadoEm: l.criadoEm,
  motivo: motivoDoLancamento({ ...l, chamado: l.pedido?.chamado }),
  pedido: {
    id: l.pedidoId,
    numeroDia: l.pedido.numeroDia,
    loja: l.pedido.loja,
    bairroNome: l.pedido.bairroNome,
    status: l.pedido.status,
    pago: l.pedido.meioOnline ? 'ONLINE' : l.pedido.pagoEm ? 'NO_BALCAO' : 'NA_ENTREGA',
    formaPagamento: l.pedido.formaPagamento,
    percentualEntregador: l.pedido.percentualEntregador,
  },
  bonusCentavos: l.tipo === 'GANHO' ? (l.pedido.chamado?.bonusCentavos ?? 0) : 0,
});

const SELECT_FECHAMENTO = {
  id: true,
  dia: true,
  quantidadeEntregas: true,
  brutoCentavos: true,
  descontosCentavos: true,
  saldoAnteriorCentavos: true,
  saldoCentavos: true,
  status: true,
  pagoEm: true,
  observacao: true,
  criadoEm: true,
  pagoPor: { select: { nome: true } },
  entregador: { select: { usuarioId: true, chavePix: true, telefone: true, usuario: { select: { nome: true } } } },
};

const fechamentoPublico = (f) => ({
  id: f.id,
  dia: campoData(f.dia),
  entregador: f.entregador
    ? { id: f.entregador.usuarioId, nome: f.entregador.usuario.nome, chavePix: f.entregador.chavePix, telefone: f.entregador.telefone }
    : undefined,
  quantidadeEntregas: f.quantidadeEntregas,
  brutoCentavos: f.brutoCentavos,
  descontosCentavos: f.descontosCentavos,
  saldoAnteriorCentavos: f.saldoAnteriorCentavos,
  saldoCentavos: f.saldoCentavos,
  aPagarCentavos: Math.max(0, f.saldoCentavos),
  status: f.status,
  pagoEm: f.pagoEm,
  pagoPor: f.pagoPor?.nome ?? null,
  observacao: f.observacao,
  criadoEm: f.criadoEm,
});

const naoEncontrado = () => new ErroHttp(404, 'Fechamento não encontrado', { codigo: 'NAO_ENCONTRADO' });

/** Visão do Taaki de um dia: os GANHOS criados no dia (fechados ou não) e as perdas do dia. */
export async function visaoDoDia(dia) {
  const { inicio, fim } = intervaloDoDiaEntregadores(dia);
  const janela = { gte: inicio, lt: fim };
  const [ganhos, perdas] = await Promise.all([
    prisma.lancamentoEntregador.findMany({ where: { tipo: 'GANHO', criadoEm: janela }, select: SELECT_LANCAMENTO }),
    prisma.lancamentoEntregador.aggregate({ where: { tipo: 'PERDA', criadoEm: janela }, _sum: { valorCentavos: true } }),
  ]);
  return visaoDoTaaki(
    ganhos.map((g) => ({
      ganhoCentavos: g.valorCentavos,
      taxaCheiaCentavos: (g.pedido.valorEntregadorCentavos ?? 0) + (g.pedido.valorPlataformaEntregaCentavos ?? 0),
      taxaPagaPeloTaakiCentavos: g.pedido.chamado?.taxaPagaPeloTaakiCentavos ?? 0,
      bonusCentavos: g.pedido.chamado?.bonusCentavos ?? 0,
      status: g.pedido.status,
      origemFreteGratis: g.pedido.origemFreteGratis,
      descontoFreteCentavos: g.pedido.descontoFreteCentavos ?? 0,
    })),
    -(perdas._sum.valorCentavos ?? 0),
  );
}

/**
 * ADMIN: fechamentos de um dia (padrão: o último dia já terminado) ou, com `status`, de todos os
 * dias; os lançamentos do dia ainda sem fechamento por entregador (o dia em andamento) e a visão
 * do Taaki do dia.
 */
export async function listarParaAdmin({ dia = null, status = null } = {}, agora = new Date()) {
  const hoje = diaDosEntregadores(agora);
  const alvo = dia ?? somarDias(hoje, -1);
  if (status) {
    const fechamentos = await prisma.fechamentoEntregador.findMany({
      where: { status },
      orderBy: [{ dia: 'desc' }, { id: 'asc' }],
      take: 300,
      select: SELECT_FECHAMENTO,
    });
    return { dia: null, hoje, status, fechamentos: fechamentos.map(fechamentoPublico), emAberto: [], visaoTaaki: null };
  }
  const { inicio, fim } = intervaloDoDiaEntregadores(alvo);
  const [fechamentos, abertos, visaoTaaki] = await Promise.all([
    prisma.fechamentoEntregador.findMany({ where: { dia: paraCampoData(alvo) }, orderBy: { id: 'asc' }, select: SELECT_FECHAMENTO }),
    prisma.lancamentoEntregador.findMany({
      where: { fechamentoId: null, criadoEm: { gte: inicio, lt: fim } },
      select: { entregadorId: true, tipo: true, valorCentavos: true, entregador: { select: { chavePix: true, usuario: { select: { nome: true } } } } },
    }),
    visaoDoDia(alvo),
  ]);
  const porEntregador = new Map();
  for (const l of abertos) {
    const e = porEntregador.get(l.entregadorId) ?? { entregador: { id: l.entregadorId, nome: l.entregador.usuario.nome, chavePix: l.entregador.chavePix }, lancamentos: [] };
    e.lancamentos.push(l);
    porEntregador.set(l.entregadorId, e);
  }
  const emAberto = [...porEntregador.values()]
    .map(({ entregador, lancamentos }) => {
      const v = calcularFechamento(lancamentos);
      return { entregador, quantidadeEntregas: v.quantidadeEntregas, brutoCentavos: v.brutoCentavos, descontosCentavos: v.descontosCentavos };
    })
    .sort((a, b) => a.entregador.nome.localeCompare(b.entregador.nome, 'pt-BR'));
  return {
    dia: alvo,
    hoje,
    status: null,
    fechamentos: fechamentos.map(fechamentoPublico).sort((a, b) => a.entregador.nome.localeCompare(b.entregador.nome, 'pt-BR')),
    emAberto,
    visaoTaaki,
  };
}

/** ADMIN: um fechamento com os lançamentos por pedido. */
export async function detalhe(id) {
  const f = await prisma.fechamentoEntregador.findUnique({
    where: { id },
    select: { ...SELECT_FECHAMENTO, lancamentos: { orderBy: { id: 'asc' }, select: SELECT_LANCAMENTO } },
  });
  if (!f) throw naoEncontrado();
  return { fechamento: { ...fechamentoPublico(f), lancamentos: f.lancamentos.map(lancamentoPublico) } };
}

/** ADMIN: "Marcar como pago" (Pix manual). Só AGUARDANDO_PAGAMENTO. */
export async function marcarPago(id, { usuarioId, observacao = null }, agora = new Date()) {
  const { count } = await prisma.fechamentoEntregador.updateMany({
    where: { id, status: 'AGUARDANDO_PAGAMENTO' },
    data: { status: 'PAGO', pagoEm: agora, pagoPorId: usuarioId, observacao: observacao?.trim() || null },
  });
  if (count === 0) {
    const f = await prisma.fechamentoEntregador.findUnique({ where: { id }, select: { status: true } });
    if (!f) throw naoEncontrado();
    if (f.status === 'PAGO') throw new ErroHttp(409, 'Este fechamento já foi pago', { codigo: 'FECHAMENTO_PAGO' });
    throw new ErroHttp(409, 'Este fechamento não tem valor a pagar', { codigo: 'FECHAMENTO_SEM_PAGAMENTO' });
  }
  return detalhe(id);
}

/**
 * Extrato do entregador (app): o dia em andamento (lançamentos ainda sem fechamento), o último
 * fechamento (valor e se foi pago) e os descontos recentes com o motivo.
 */
export async function extratoDoEntregador(usuarioId, agora = new Date()) {
  const [abertos, ultimo, perdas] = await Promise.all([
    prisma.lancamentoEntregador.findMany({ where: { entregadorId: usuarioId, fechamentoId: null }, orderBy: { id: 'desc' }, select: SELECT_LANCAMENTO }),
    prisma.fechamentoEntregador.findFirst({ where: { entregadorId: usuarioId }, orderBy: { dia: 'desc' }, select: SELECT_FECHAMENTO }),
    prisma.lancamentoEntregador.findMany({ where: { entregadorId: usuarioId, tipo: 'PERDA' }, orderBy: { id: 'desc' }, take: 20, select: SELECT_LANCAMENTO }),
  ]);
  const v = calcularFechamento(abertos, ultimo?.saldoCentavos ?? null);
  const descontos = perdas.map((l) => ({ ...lancamentoPublico(l), valorCentavos: -l.valorCentavos }));
  if (ultimo && ultimo.saldoCentavos < 0) {
    descontos.unshift({
      id: null,
      tipo: 'SALDO_ANTERIOR',
      valorCentavos: -ultimo.saldoCentavos,
      criadoEm: ultimo.criadoEm,
      motivo: `Saldo negativo do dia ${diaCurto(campoData(ultimo.dia))}: desconta no próximo fechamento`,
      pedido: null,
    });
  }
  return {
    hoje: diaDosEntregadores(agora),
    emAndamento: {
      lancamentos: abertos.map(lancamentoPublico),
      quantidadeEntregas: v.quantidadeEntregas,
      brutoCentavos: v.brutoCentavos,
      descontosCentavos: v.descontosCentavos,
      saldoAnteriorCentavos: v.saldoAnteriorCentavos,
      previstoCentavos: v.saldoCentavos,
    },
    ultimoFechamento: ultimo ? { ...fechamentoPublico(ultimo), entregador: undefined } : null,
    descontos,
  };
}

