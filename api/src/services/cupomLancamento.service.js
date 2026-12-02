/**
 * Cupom de lançamento (Etapa 5 dos entregadores). Substitui a campanha de frete grátis da
 * primeira compra (que continua no código, desligada; ligadas as duas, vale o cupom).
 *
 * - Configuração do ADMIN na linha única da `ConfiguracaoPlataforma`: ligado, período [início,
 *   fim), percentual (1 a 50) sobre os PRODUTOS, teto por pedido (R$ 0,01 a R$ 50,00), "exigir
 *   telefone verificado" (padrão ligado) e o teto total de gasto opcional.
 * - Só no app (canal APP), em qualquer loja, entrega ou retirada, qualquer forma de pagamento.
 * - Direito: primeira compra. Nenhum pedido do app ou do site, nem cancelado nem expirado
 *   (em andamento conta), do mesmo telefone ou da mesma conta; e nenhum uso do cupom pelo mesmo
 *   telefone (HMAC com o CAMPANHA_TELEFONE_SECRET, como a campanha: sobrevive à exclusão da
 *   conta) nem pela mesma conta. Com "exigir telefone verificado", só telefone verificado.
 * - Gravado na criação do pedido (`UsoCupomLancamento`); cancelamento e expiração apagam a linha
 *   (o cupom volta). Teto total: soma do cupom nos pedidos nem cancelados nem expirados; a
 *   criação trava (`pg_advisory_xact_lock`) para duas compras ao mesmo tempo não passarem dele.
 * - O desconto é pago pelo Taaki fora do sistema (mensalidade da loja): nenhum lançamento no
 *   livro-razão, nada muda na taxa de entrega nem no ganho do entregador.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { problemaNoSegredo } from '../lib/pagamentoOnline.js';
import { hashTelefone } from './campanha.service.js';
import { cupomNoPeriodo, descontoDoCupom, nomeDoCupom, regraValida } from '@restaurante/shared/cupomLancamento';

/** Status que não contam como compra (nem para o direito, nem para o teto total, nem no relatório). */
export const STATUS_FORA = ['CANCELADO', 'EXPIRADO'];
/** Pedidos que contam como compra anterior: só do app e do site. */
const CANAIS_DA_COMPRA = ['APP', 'SITE'];
/** Chave da trava das criações com cupom (teto total e uso por telefone/conta). */
const CHAVE_TRAVA = 'cupom-lancamento';

const SELECAO = {
  cupomAtivo: true,
  cupomInicio: true,
  cupomFim: true,
  cupomPercentual: true,
  cupomTetoCentavos: true,
  cupomExigirVerificado: true,
  cupomOrcamentoCentavos: true,
};

const publica = (c) => ({
  ativo: c.cupomAtivo,
  inicio: c.cupomInicio,
  fim: c.cupomFim,
  percentual: c.cupomPercentual,
  tetoCentavos: c.cupomTetoCentavos,
  exigirVerificado: c.cupomExigirVerificado,
  orcamentoCentavos: c.cupomOrcamentoCentavos,
});

/** Configuração de agora (sem a linha, cria com os padrões). */
export async function obterConfig(db = prisma) {
  const c =
    (await db.configuracaoPlataforma.findUnique({ where: { id: 1 }, select: SELECAO })) ??
    (await db.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1 }, update: {}, select: SELECAO }));
  return publica(c);
}

/** O segredo do hash do telefone está bom? (sem ele o cupom não é oferecido nem pode ser ligado) */
export const segredoOk = (env = process.env) => problemaNoSegredo('CAMPANHA_TELEFONE_SECRET', env) === null;

const erroConfig = (mensagem, campo) => new ErroHttp(422, mensagem, { codigo: 'CUPOM_INVALIDO', detalhes: [{ campo, mensagem }] });

/**
 * Atualização parcial (campo ausente não muda). Ligar exige início e fim (fim depois do início) e
 * o CAMPANHA_TELEFONE_SECRET válido no servidor.
 */
export async function atualizarConfig(dados, env = process.env) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "ConfiguracaoPlataforma" WHERE "id" = 1 FOR UPDATE`;
    const atual = await obterConfig(tx);
    const novo = { ...atual };
    for (const k of Object.keys(atual)) if (dados[k] !== undefined) novo[k] = dados[k];
    if (!regraValida(novo)) throw erroConfig('Percentual de 1 a 50 e teto por pedido de R$ 0,01 a R$ 50,00.', 'percentual');
    if (novo.orcamentoCentavos != null && !(Number.isInteger(novo.orcamentoCentavos) && novo.orcamentoCentavos > 0)) {
      throw erroConfig('O teto total precisa ser maior que zero (ou vazio para sem teto).', 'orcamentoCentavos');
    }
    if (novo.inicio && novo.fim && new Date(novo.fim) <= new Date(novo.inicio)) {
      throw erroConfig('O fim do período precisa ser depois do início.', 'fim');
    }
    if (novo.ativo && (!novo.inicio || !novo.fim)) throw erroConfig('Para ligar, informe o início e o fim do período.', 'inicio');
    if (novo.ativo && !atual.ativo && !segredoOk(env)) {
      throw new ErroHttp(422, 'O servidor está sem o CAMPANHA_TELEFONE_SECRET (variável do Railway): o cupom não pode ser ligado.', {
        codigo: 'CUPOM_SEM_SEGREDO',
      });
    }
    const c = await tx.configuracaoPlataforma.update({
      where: { id: 1 },
      data: {
        cupomAtivo: novo.ativo,
        cupomInicio: novo.inicio,
        cupomFim: novo.fim,
        cupomPercentual: novo.percentual,
        cupomTetoCentavos: novo.tetoCentavos,
        cupomExigirVerificado: novo.exigirVerificado,
        cupomOrcamentoCentavos: novo.orcamentoCentavos,
      },
      select: SELECAO,
    });
    return publica(c);
  });
}

/** Soma do cupom nos pedidos que contam (nem cancelados nem expirados). */
export async function gastoTotal(db = prisma) {
  const r = await db.pedido.aggregate({
    where: { cupomLancamentoCentavos: { not: null }, status: { notIn: STATUS_FORA } },
    _sum: { cupomLancamentoCentavos: true },
  });
  return r._sum.cupomLancamentoCentavos ?? 0;
}

/**
 * O cliente tem direito ao cupom agora? Devolve `{ config, telefoneHash, restanteCentavos }` ou
 * `{ motivo }` (SEM_CUPOM, FORA_DO_PERIODO, VERIFICAR_TELEFONE, JA_USOU, NAO_E_PRIMEIRA, ESGOTADO).
 * `travar` (só dentro da transação da criação): serializa as criações com cupom antes de ler.
 */
export async function direitoAoCupom(db, cliente, { canal = 'APP', agora = new Date(), env = process.env, travar = false } = {}) {
  const config = await obterConfig(db);
  if (canal !== 'APP' || !config.ativo || !segredoOk(env)) return { motivo: 'SEM_CUPOM', config };
  if (!cupomNoPeriodo(config, agora)) return { motivo: 'FORA_DO_PERIODO', config };
  const telefone = String(cliente?.telefone ?? '').replace(/\D/g, '');
  if (!cliente || !telefone) return { motivo: 'SEM_CUPOM', config };
  if (config.exigirVerificado && !cliente.telefoneVerificado) return { motivo: 'VERIFICAR_TELEFONE', config };

  if (travar) await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${CHAVE_TRAVA}, 0))`;
  const telefoneHash = hashTelefone(telefone, env);
  const contaId = Number.isInteger(cliente.id) ? cliente.id : null;
  const usos = await db.usoCupomLancamento.count({
    where: { OR: [{ telefoneHash }, ...(contaId ? [{ clienteId: contaId }] : [])] },
  });
  if (usos > 0) return { motivo: 'JA_USOU', config };
  const compras = await db.pedido.count({
    where: {
      canal: { in: CANAIS_DA_COMPRA },
      status: { notIn: STATUS_FORA },
      OR: [{ telefone }, ...(contaId ? [{ clienteId: contaId }] : [])],
    },
  });
  if (compras > 0) return { motivo: 'NAO_E_PRIMEIRA', config };
  let restanteCentavos = null;
  if (config.orcamentoCentavos != null) {
    restanteCentavos = config.orcamentoCentavos - (await gastoTotal(db));
    if (restanteCentavos <= 0) return { motivo: 'ESGOTADO', config };
  }
  return { config, telefoneHash, restanteCentavos };
}

/**
 * Cupom do pedido: `{ descontoCentavos, percentual, tetoCentavos, nome, telefoneHash }` ou null.
 */
export async function cupomDoPedido(db, cliente, subtotalCentavos, opcoes = {}) {
  const d = await direitoAoCupom(db, cliente, opcoes);
  if (d.motivo) return null;
  const regra = { percentual: d.config.percentual, tetoCentavos: d.config.tetoCentavos };
  const descontoCentavos = descontoDoCupom(subtotalCentavos, regra, d.restanteCentavos);
  if (descontoCentavos <= 0) return null;
  return { descontoCentavos, ...regra, nome: nomeDoCupom(regra), telefoneHash: d.telefoneHash };
}

/**
 * Para a sacola do app (antes do checkout): o cupom que o cliente tem (sem o valor, que depende
 * dos itens) e se a faixa "Verifique seu telefone…" aparece (só no período e com a exigência).
 */
export async function cupomDoCliente(cliente, { agora = new Date(), env = process.env } = {}) {
  const d = await direitoAoCupom(prisma, cliente, { agora, env });
  if (!d.motivo) {
    const regra = { percentual: d.config.percentual, tetoCentavos: d.config.tetoCentavos };
    return { cupom: { nome: nomeDoCupom(regra), ...regra, restanteCentavos: d.restanteCentavos }, verificarTelefone: false };
  }
  if (d.motivo !== 'VERIFICAR_TELEFONE') return { cupom: null, verificarTelefone: false };
  // Sem telefone verificado: a faixa só faz sentido se, verificado, ele ainda teria direito.
  const verificado = await direitoAoCupom(prisma, { ...cliente, telefoneVerificado: true }, { agora, env });
  return { cupom: null, verificarTelefone: !verificado.motivo };
}

/**
 * Grava o uso (na transação da criação, depois do pedido). Outro pedido do mesmo telefone ou da
 * mesma conta gravou antes = false (quem chama devolve 409 PRECO_ALTERADO; nada fica gravado).
 */
export async function reservarCupom(tx, { telefoneHash, clienteId = null, pedidoId, agora = new Date() }) {
  try {
    await tx.$executeRaw`SAVEPOINT reserva_cupom`;
    await tx.usoCupomLancamento.create({ data: { telefoneHash, clienteId, pedidoId, criadoEm: agora } });
    await tx.$executeRaw`RELEASE SAVEPOINT reserva_cupom`;
    return true;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT reserva_cupom`;
      return false;
    }
    throw err;
  }
}

/** Pedido cancelado ou expirado: o cupom volta para o telefone e a conta. */
export async function liberarCupom(tx, pedidoId) {
  const { count } = await tx.usoCupomLancamento.deleteMany({ where: { pedidoId } });
  return count > 0;
}

/** Cupom do pedido para as respostas (cliente, equipe, impressão): null sem cupom. */
export function cupomPublico(p) {
  if (p?.cupomLancamentoCentavos == null) return null;
  return {
    descontoCentavos: p.cupomLancamentoCentavos,
    percentual: p.cupomPercentual,
    tetoCentavos: p.cupomTetoCentavos,
    nome: nomeDoCupom({ percentual: p.cupomPercentual, tetoCentavos: p.cupomTetoCentavos }),
  };
}

/**
 * Relatório do ADMIN: pedidos com cupom criados em [de, ate), nem cancelados nem expirados,
 * agrupados por loja, com o detalhe de cada um.
 */
export async function relatorio({ de, ate }) {
  const pedidos = await prisma.pedido.findMany({
    where: {
      cupomLancamentoCentavos: { not: null },
      status: { notIn: [...STATUS_FORA, 'AGUARDANDO_PAGAMENTO'] },
      ...(de || ate ? { criadoEm: { ...(de ? { gte: de } : {}), ...(ate ? { lt: ate } : {}) } } : {}),
    },
    orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      numeroDia: true,
      criadoEm: true,
      status: true,
      nomeCliente: true,
      subtotalCentavos: true,
      cupomLancamentoCentavos: true,
      cupomPercentual: true,
      cupomTetoCentavos: true,
      formaPagamento: true,
      meioOnline: true,
      loja: { select: { id: true, nome: true } },
    },
  });
  const porLoja = new Map();
  for (const p of pedidos) {
    const l = porLoja.get(p.loja.id) ?? { loja: p.loja, quantidade: 0, descontoCentavos: 0, produtosCentavos: 0, pedidos: [] };
    l.quantidade += 1;
    l.descontoCentavos += p.cupomLancamentoCentavos;
    l.produtosCentavos += p.subtotalCentavos;
    l.pedidos.push({
      id: p.id,
      numeroDia: p.numeroDia,
      criadoEm: p.criadoEm,
      status: p.status,
      cliente: p.nomeCliente,
      produtosCentavos: p.subtotalCentavos,
      descontoCentavos: p.cupomLancamentoCentavos,
      percentual: p.cupomPercentual,
      tetoCentavos: p.cupomTetoCentavos,
      formaPagamento: p.formaPagamento,
      pagoOnline: Boolean(p.meioOnline),
    });
    porLoja.set(p.loja.id, l);
  }
  const lojas = [...porLoja.values()].sort((a, b) => b.descontoCentavos - a.descontoCentavos || a.loja.nome.localeCompare(b.loja.nome));
  return {
    lojas,
    quantidade: pedidos.length,
    descontoCentavos: lojas.reduce((s, l) => s + l.descontoCentavos, 0),
    gastoTotalCentavos: await gastoTotal(),
  };
}
