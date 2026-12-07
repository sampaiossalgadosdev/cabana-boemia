import { prisma } from '../lib/prisma.js';
import { SELECT_ITEM, SELECT_PEDIDO } from './pedido.repository.js';

const SELECT_TRABALHO = {
  id: true,
  tipo: true,
  status: true,
  tentativas: true,
  ultimoErro: true,
  criadoEm: true,
  impressoEm: true,
  pedidoId: true,
  caixaId: true,
  dataRelatorio: true,
  reservadoPor: true,
  reservadoAte: true,
  ilhaId: true,
  naPrincipal: true,
  adicional: true,
  refacao: true,
  ilha: { select: { id: true, nome: true } },
  usuario: { select: { nome: true } },
};

/** Livre para pegar: sem reserva ou com a reserva vencida. */
/** Trabalho da loja (de outra loja = null). */
export function buscar(lojaId, id, db = prisma) {
  return db.trabalhoImpressao.findFirst({ where: { id, lojaId }, select: SELECT_TRABALHO });
}

/**
 * Marca impresso só se ainda não estava (UPDATE condicionado): confirmar de
 * novo não muda nada, nem o `impressoEm`. Devolve quantas linhas mudaram.
 */
export async function confirmarSeNaoImpresso(lojaId, id, agora, db = prisma) {
  const { count } = await db.trabalhoImpressao.updateMany({
    where: { id, lojaId, status: { not: 'IMPRESSO' } },
    data: { status: 'IMPRESSO', impressoEm: agora, ultimoErro: null, reservadoPor: null, reservadoAte: null },
  });
  return count;
}

/**
 * Reserva ATÔMICA: marca até `limite` pendentes livres da loja (sem reserva,
 * reserva vencida ou já deste agente) como do `agente` até `ate`, em ordem de id.
 * `FOR UPDATE SKIP LOCKED`: dois agentes reservando ao mesmo tempo nunca pegam o
 * mesmo trabalho (o segundo pula as linhas travadas pelo primeiro).
 * Datas vão como texto UTC com `::timestamp`: as colunas são TIMESTAMP sem fuso (UTC,
 * como o Prisma grava) e um Date cru viraria timestamptz, convertido pelo fuso da sessão.
 * @returns {Promise<number[]>} ids reservados, em ordem
 */
export async function reservarPendentes({ lojaId, agente, desde, agora, ate, limite, ilhas = false, documentos = 1 }, db = prisma) {
  const utc = (d) => d.toISOString().replace('Z', '');
  // Agente antigo (não sabe de ilhas): só os da principal; os das ilhas esperam o PDV novo.
  const soPrincipal = !ilhas;
  // Agente anterior aos layouts (PDV 0.3.8): não conhece o CANCELAMENTO_ITEM (travaria a fila).
  const semAvisoDeItem = documentos < 2;
  // Agente anterior ao receber por item (PDV 0.3.9): não conhece a PRE_CONTA (travaria a fila).
  const semPreConta = documentos < 3;
  // Agente anterior à Etapa 3 dos entregadores (PDV 0.3.16): imprimiria a refação sem o aviso.
  const semRefacao = documentos < 4;
  // Agente anterior à pizza (PDV 0.3.19): imprimiria a pizza sem os sabores nem a borda.
  const semPizza = documentos < 5;
  const linhas = await db.$queryRaw`
    UPDATE "TrabalhoImpressao" SET "reservadoPor" = ${agente}, "reservadoAte" = ${utc(ate)}::timestamp
    WHERE "id" IN (
      SELECT "id" FROM "TrabalhoImpressao"
      WHERE "lojaId" = ${lojaId} AND "status" = 'PENDENTE' AND "criadoEm" >= ${utc(desde)}::timestamp
        AND (${soPrincipal} = false OR "ilhaId" IS NULL)
        AND (${semAvisoDeItem} = false OR "tipo"::text <> 'CANCELAMENTO_ITEM')
        AND (${semPreConta} = false OR "tipo"::text <> 'PRE_CONTA')
        AND (${semRefacao} = false OR "refacao" = false)
        AND (${semPizza} = false OR "pedidoId" IS NULL OR NOT EXISTS (
          SELECT 1 FROM "ItemPedido" ip WHERE ip."pedidoId" = "TrabalhoImpressao"."pedidoId" AND ip."tamanhoPizzaId" IS NOT NULL
        ))
        AND ("reservadoAte" IS NULL OR "reservadoAte" < ${utc(agora)}::timestamp OR "reservadoPor" = ${agente})
      ORDER BY "id"
      LIMIT ${limite}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id"`;
  return linhas.map((l) => l.id).sort((a, b) => a - b);
}

/** Trabalhos pelos ids (com o pedido), em ordem de id. */
export function buscarVarios(lojaId, ids, db = prisma) {
  return db.trabalhoImpressao.findMany({
    where: { lojaId, id: { in: ids } },
    select: {
      ...SELECT_TRABALHO,
      pedido: {
        select: {
          ...SELECT_PEDIDO,
          // Rodapé da OP ("também tem itens em"): os itens ativos com a ilha e o envio.
          itens: { where: { canceladoEm: null }, select: SELECT_ITEM, orderBy: { id: 'asc' } },
        },
      },
      // Itens do documento (OP ou CANCELAMENTO_ITEM, inclusive os já removidos).
      itens: { select: { itemPedido: { select: SELECT_ITEM } }, orderBy: { itemPedidoId: 'asc' } },
    },
    orderBy: { id: 'asc' },
  });
}

/**
 * Papéis da comanda que dá para reimprimir: as ordens de produção (PEDIDO com ilha, com os itens
 * vinculados e o envio deles), a conta e a pré-conta. Em ordem de id (o original vem antes das reimpressões).
 */
export function documentosDoPedido(lojaId, pedidoId, db = prisma) {
  return db.trabalhoImpressao.findMany({
    where: { lojaId, pedidoId, OR: [{ tipo: 'PEDIDO', ilhaId: { not: null } }, { tipo: 'CONTA' }, { tipo: 'PRE_CONTA' }] },
    select: {
      id: true,
      tipo: true,
      ilhaId: true,
      adicional: true,
      usuarioId: true,
      criadoEm: true,
      ilha: { select: { id: true, nome: true } },
      itens: { select: { itemPedido: { select: { id: true, quantidade: true, pesoGramas: true, canceladoEm: true, enviadoCozinhaEm: true } } } },
    },
    orderBy: { id: 'asc' },
  });
}

/**
 * "Imprimir na principal": os pendentes da ilha (livres ou deste agente) passam a sair na
 * principal, com o destaque da ilha; a reserva fica com o agente que apertou o botão.
 * @returns {Promise<number[]>} ids
 */
export async function mandarIlhaParaPrincipal({ lojaId, ilhaId, agente, agora, ate }, db = prisma) {
  const utc = (d) => d.toISOString().replace('Z', '');
  const linhas = await db.$queryRaw`
    UPDATE "TrabalhoImpressao" SET "naPrincipal" = true, "reservadoPor" = ${agente}, "reservadoAte" = ${utc(ate)}::timestamp
    WHERE "lojaId" = ${lojaId} AND "ilhaId" = ${ilhaId} AND "status" = 'PENDENTE' AND NOT "naPrincipal"
      AND ("reservadoAte" IS NULL OR "reservadoAte" < ${utc(agora)}::timestamp OR "reservadoPor" = ${agente})
    RETURNING "id"`;
  return linhas.map((l) => l.id).sort((a, b) => a - b);
}

/** Falha só conta em trabalho ainda pendente. */
/** Falha libera a reserva: o trabalho volta para a fila (o agente tenta de novo depois). */
export async function registrarFalhaSePendente(lojaId, id, ultimoErro, db = prisma) {
  const { count } = await db.trabalhoImpressao.updateMany({
    where: { id, lojaId, status: 'PENDENTE' },
    data: { tentativas: { increment: 1 }, ultimoErro, reservadoPor: null, reservadoAte: null },
  });
  return count;
}
