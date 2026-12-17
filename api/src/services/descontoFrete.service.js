/**
 * Desconto no frete para outra cidade (Lote B; estrutura copiada do cupom de lançamento).
 *
 * - Configuração do ADMIN na linha única da `ConfiguracaoPlataforma`: ligado, valor (R$ 0,01 a
 *   R$ 100,00) e quantas compras por telefone (1 a 20).
 * - Só no app (canal APP), só com entrega numa entrada marcada como OUTRA CIDADE (nunca na retirada
 *   nem no pedido lançado no PDV), só com telefone verificado. Nunca mais que a taxa, e o frete
 *   grátis (da loja ou da campanha) vence: aí o desconto não é usado.
 * - Contagem pelo HMAC do telefone (`CAMPANHA_TELEFONE_SECRET`, como o cupom: sobrevive à exclusão
 *   da conta), até N compras. Na criação, a leitura fica travada por telefone
 *   (`pg_advisory_xact_lock`) até o commit: dois pedidos ao mesmo tempo não passam de N.
 * - Gravado na criação do pedido (`UsoDescontoFrete`); cancelamento, recusa, prazo do aceite e
 *   expiração do pagamento apagam a linha (a compra volta a contar). No "cliente não atendeu" (pago
 *   ou em dinheiro) a compra continua contando (decisão do dono).
 * - Quem paga é o Taaki (livro-razão: a loja PLATAFORMA deve a taxa menos o desconto; a loja que
 *   entregou com o motoboy dela, ou a híbrida que chamou o Taaki, recebe o crédito
 *   CREDITO_DESCONTO_FRETE). O entregador do Taaki recebe a taxa cheia.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { problemaNoSegredo } from '../lib/pagamentoOnline.js';
import { hashTelefone } from './campanha.service.js';
import { nomeDoDescontoFrete, regraDoDescontoValida } from '@restaurante/shared/outraCidade';

const SELECAO = { descontoFreteAtivo: true, descontoFreteCentavos: true, descontoFreteCompras: true };

const publica = (c) => ({ ativo: c.descontoFreteAtivo, valorCentavos: c.descontoFreteCentavos, compras: c.descontoFreteCompras });

/** Configuração de agora (sem a linha, cria com os padrões). */
export async function obterConfig(db = prisma) {
  const c =
    (await db.configuracaoPlataforma.findUnique({ where: { id: 1 }, select: SELECAO })) ??
    (await db.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1 }, update: {}, select: SELECAO }));
  return publica(c);
}

/** O segredo do hash do telefone está bom? (sem ele o desconto não é oferecido nem ligado) */
export const segredoOk = (env = process.env) => problemaNoSegredo('CAMPANHA_TELEFONE_SECRET', env) === null;

/** Atualização parcial (campo ausente não muda). Ligar exige o CAMPANHA_TELEFONE_SECRET válido. */
export async function atualizarConfig(dados, env = process.env) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "ConfiguracaoPlataforma" WHERE "id" = 1 FOR UPDATE`;
    const atual = await obterConfig(tx);
    const novo = { ...atual };
    for (const k of Object.keys(atual)) if (dados[k] !== undefined) novo[k] = dados[k];
    if (!regraDoDescontoValida(novo)) {
      throw new ErroHttp(422, 'Valor de R$ 0,01 a R$ 100,00 e de 1 a 20 compras.', {
        codigo: 'DESCONTO_FRETE_INVALIDO',
        detalhes: [{ campo: 'valorCentavos', mensagem: 'Valor de R$ 0,01 a R$ 100,00 e de 1 a 20 compras.' }],
      });
    }
    if (novo.ativo && !atual.ativo && !segredoOk(env)) {
      throw new ErroHttp(422, 'O servidor está sem o CAMPANHA_TELEFONE_SECRET (variável do Railway): o desconto não pode ser ligado.', {
        codigo: 'DESCONTO_FRETE_SEM_SEGREDO',
      });
    }
    const c = await tx.configuracaoPlataforma.update({
      where: { id: 1 },
      data: { descontoFreteAtivo: novo.ativo, descontoFreteCentavos: novo.valorCentavos, descontoFreteCompras: novo.compras },
      select: SELECAO,
    });
    return publica(c);
  });
}

/**
 * Desconto do pedido: `{ valorCentavos, compra, compras, telefoneHash }` ou null. `bairro` = o da
 * entrega (null na retirada). `travar` (só na transação da criação): serializa as criações do
 * mesmo telefone antes de contar.
 */
export async function descontoDoPedido(db, cliente, { canal, bairro, env = process.env, travar = false } = {}) {
  if (canal !== 'APP' || !bairro?.outraCidade) return null;
  const telefone = String(cliente?.telefone ?? '').replace(/\D/g, '');
  if (!telefone || !cliente.telefoneVerificado) return null;
  const config = await obterConfig(db);
  if (!config.ativo || !segredoOk(env)) return null;
  const telefoneHash = hashTelefone(telefone, env);
  if (travar) await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`desconto-frete:${telefoneHash}`}, 0))`;
  const usos = await db.usoDescontoFrete.count({ where: { telefoneHash } });
  if (usos >= config.compras) return null;
  return { valorCentavos: config.valorCentavos, compra: usos + 1, compras: config.compras, telefoneHash };
}

/** Quanto o Taaki já deu (pedidos nem cancelados nem expirados) e em quantos pedidos. */
export async function usado(db = prisma) {
  const r = await db.pedido.aggregate({
    where: { descontoFreteCentavos: { not: null }, status: { notIn: ['CANCELADO', 'EXPIRADO'] } },
    _sum: { descontoFreteCentavos: true },
    _count: true,
  });
  return { totalCentavos: r._sum.descontoFreteCentavos ?? 0, pedidos: r._count };
}

/** Nome da linha do desconto ("Desconto no frete (1ª de 2 compras)"). */
export const nomeDoDesconto = (d) => nomeDoDescontoFrete(d.compra, d.compras);

/** Grava o uso (na transação da criação, depois do pedido). */
export function reservarDesconto(tx, { telefoneHash, pedidoId, agora = new Date() }) {
  return tx.usoDescontoFrete.create({ data: { telefoneHash, pedidoId, criadoEm: agora } });
}

/** Pedido cancelado, recusado, expirado ou sem resposta da loja: a compra volta a contar (não no "cliente não atendeu"). */
export async function liberarDesconto(tx, pedidoId) {
  const { count } = await tx.usoDescontoFrete.deleteMany({ where: { pedidoId } });
  return count > 0;
}
