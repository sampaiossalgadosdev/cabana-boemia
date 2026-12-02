import { prisma } from '../lib/prisma.js';

/** O que o card do chamado e o pedido em andamento do entregador precisam do pedido. */
const SELECT_PEDIDO_CHAMADO = {
  id: true,
  numeroDia: true,
  status: true,
  nomeCliente: true,
  telefone: true,
  enderecoTexto: true,
  bairroNome: true,
  totalCentavos: true,
  formaPagamento: true,
  trocoParaCentavos: true,
  meioOnline: true,
  pagoEm: true,
  valorEntregadorCentavos: true,
  observacao: true,
  loja: { select: { id: true, nome: true, whatsapp: true, endereco: true, logoUrl: true } },
};

const SELECT_CHAMADO = {
  pedidoId: true,
  lojaId: true,
  bairroNome: true,
  status: true,
  disponivelDesde: true,
  entregadorId: true,
  aceitoEm: true,
  retiradoEm: true,
  encerradoEm: true,
  alertadoEm: true,
  pedido: { select: SELECT_PEDIDO_CHAMADO },
};

/** Cria o chamado se o pedido ainda não tem um (INSERT … ON CONFLICT DO NOTHING). Devolve se criou. */
export async function criarSeNaoExiste(dados, db = prisma) {
  const { count } = await db.chamadoEntrega.createMany({ data: [dados], skipDuplicates: true });
  return count > 0;
}

export function buscar(pedidoId, db = prisma) {
  return db.chamadoEntrega.findUnique({ where: { pedidoId }, select: SELECT_CHAMADO });
}

/** Disponíveis (todos), do mais antigo para o mais novo. */
export function listarDisponiveis(db = prisma) {
  return db.chamadoEntrega.findMany({
    where: { status: 'DISPONIVEL' },
    select: SELECT_CHAMADO,
    orderBy: [{ disponivelDesde: 'asc' }, { pedidoId: 'asc' }],
  });
}

/** Aceitos por ele e ainda não retirados (agrupamento: só o mesmo bairro enquanto houver). */
export function emAndamentoDo(entregadorId, db = prisma) {
  return db.chamadoEntrega.findMany({
    where: { entregadorId, status: 'ACEITO', retiradoEm: null },
    select: SELECT_CHAMADO,
    orderBy: { aceitoEm: 'asc' },
  });
}

/** Pedidos aceitos por ele que ainda não foram encerrados (tela "Meus pedidos"). */
export function aceitosDo(entregadorId, db = prisma) {
  return db.chamadoEntrega.findMany({
    where: { entregadorId, status: 'ACEITO' },
    select: SELECT_CHAMADO,
    orderBy: { aceitoEm: 'asc' },
  });
}

/** Ids dos chamados que ele recusou (entre os disponíveis). */
export async function recusadosPor(entregadorId, db = prisma) {
  const linhas = await db.recusaChamado.findMany({
    where: { entregadorId, chamado: { status: 'DISPONIVEL' } },
    select: { pedidoId: true },
  });
  return new Set(linhas.map((l) => l.pedidoId));
}

/** Recusas de cada chamado disponível (para a checagem "todos recusaram"). */
export async function recusasDoChamado(pedidoId, db = prisma) {
  const linhas = await db.recusaChamado.findMany({ where: { pedidoId }, select: { entregadorId: true } });
  return new Set(linhas.map((l) => l.entregadorId));
}

/**
 * O aceite: UPDATE condicionado a o chamado ainda estar DISPONIVEL e sem entregador. Dois
 * aceites ao mesmo tempo: o Postgres trava a linha no primeiro UPDATE, e o segundo, ao
 * reavaliar o WHERE depois do commit do primeiro, não acha mais a linha (count 0).
 * @returns {Promise<number>} 1 = levou; 0 = alguém levou antes (ou o pedido encerrou)
 */
export async function aceitarSeDisponivel(pedidoId, entregadorId, agora, db = prisma) {
  const { count } = await db.chamadoEntrega.updateMany({
    where: { pedidoId, status: 'DISPONIVEL', entregadorId: null },
    data: { status: 'ACEITO', entregadorId, aceitoEm: agora },
  });
  return count;
}

/** Pedido finalizado ou cancelado: o chamado sai de todas as listas. Devolve se havia um aberto. */
export async function encerrar(pedidoId, agora, db = prisma) {
  const { count } = await db.chamadoEntrega.updateMany({
    where: { pedidoId, status: { not: 'ENCERRADO' } },
    data: { status: 'ENCERRADO', encerradoEm: agora },
  });
  return count > 0;
}

/** Grava a recusa (repetida = nada). Devolve se gravou agora. */
export async function registrarRecusa(pedidoId, entregadorId, db = prisma) {
  const { count } = await db.recusaChamado.createMany({ data: [{ pedidoId, entregadorId }], skipDuplicates: true });
  return count > 0;
}

/** Marca o alerta do chamado (uma vez): devolve se marcou agora. */
export async function marcarAlertado(pedidoId, agora, db = prisma) {
  const { count } = await db.chamadoEntrega.updateMany({
    where: { pedidoId, status: 'DISPONIVEL', alertadoEm: null },
    data: { alertadoEm: agora },
  });
  return count > 0;
}

/** Disponíveis há mais que `limite` e ainda sem alerta. */
export function semAceiteHaMuito(limite, db = prisma) {
  return db.chamadoEntrega.findMany({
    where: { status: 'DISPONIVEL', alertadoEm: null, disponivelDesde: { lte: limite } },
    select: SELECT_CHAMADO,
  });
}

/** Entregadores online e ativos (id e desde quando estão no estado atual). */
export function onlineAtivos(db = prisma) {
  return db.entregador.findMany({
    where: { online: true, usuario: { ativo: true } },
    select: { usuarioId: true, estadoEm: true, chamadoDisponivelDesde: true },
  });
}

// ───────── Aparelhos do push ─────────

/** Registra o token do aparelho para o usuário (o mesmo token de outro usuário passa para este). */
export function salvarDispositivo(token, usuarioId, plataforma, db = prisma) {
  return db.dispositivoPush.upsert({
    where: { token },
    create: { token, usuarioId, plataforma },
    update: { usuarioId, plataforma },
  });
}

export function apagarDispositivo(token, usuarioId, db = prisma) {
  return db.dispositivoPush.deleteMany({ where: { token, usuarioId } });
}

export function apagarTokens(tokens, db = prisma) {
  return db.dispositivoPush.deleteMany({ where: { token: { in: tokens } } });
}

export function tokensDe(usuarioIds, db = prisma) {
  if (!usuarioIds.length) return Promise.resolve([]);
  return db.dispositivoPush.findMany({ where: { usuarioId: { in: usuarioIds } }, select: { token: true, usuarioId: true, plataforma: true } });
}
