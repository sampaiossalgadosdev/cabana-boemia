/**
 * Clientes vistos pela equipe de UMA loja (auditoria de segurança, 14/12/2026). O cadastro do
 * cliente é da plataforma (único entre lojas), mas a equipe de uma loja só encontra os clientes
 * vinculados a ela (ClienteLoja) e só vê os endereços que pode usar:
 * - os digitados por ela no PDV (Endereco.lojaId = a loja);
 * - os da conta do cliente já usados num pedido dela (Pedido.enderecoId);
 * - no cliente cadastrado por ela no PDV (sem conta no app), todos os da conta.
 */
import { prisma } from '../lib/prisma.js';
import { SELECT_BAIRRO_ENDERECO } from '../services/bairro.service.js';

const SELECT_ENDERECO = {
  id: true,
  rua: true,
  numero: true,
  complemento: true,
  referencia: true,
  cep: true,
  cidade: true,
  estado: true,
  principal: true,
  latitude: true,
  longitude: true,
  lojaId: true,
  criadoEm: true,
  bairro: SELECT_BAIRRO_ENDERECO, // bairro da cidade + áreas (o service mostra pela loja)
};

/** Cliente com o vínculo desta loja e os endereços que ela pode ver (ver `enderecosVisiveis`). */
export const selectCliente = (lojaId) => ({
  id: true,
  googleId: true,
  appleId: true,
  telefoneVerificado: true,
  criadoPorLojaId: true,
  nome: true,
  email: true,
  telefone: true,
  lojasVinculadas: { where: { lojaId }, select: { observacao: true } },
  enderecos: {
    where: { OR: [{ lojaId }, { lojaId: null }] },
    select: { ...SELECT_ENDERECO, pedidos: { where: { lojaId }, select: { id: true }, take: 1 } },
    orderBy: [{ principal: 'desc' }, { criadoEm: 'desc' }, { id: 'desc' }],
  },
});

/** Tem conta no app ou no site (Google, Apple ou celular confirmado por código)? */
export const temConta = (c) => Boolean(c.googleId || c.appleId || c.telefoneVerificado);

/** Cadastro desta loja no PDV, sem conta no app: só ela muda nome, telefone e e-mail. */
export const ehDaLoja = (c, lojaId) => !temConta(c) && c.criadoPorLojaId === lojaId;

/** Endereços que a loja pode ver e usar. */
export const enderecosVisiveis = (c, lojaId) =>
  c.enderecos.filter((e) => e.lojaId === lojaId || (e.lojaId === null && (ehDaLoja(c, lojaId) || e.pedidos?.length > 0)));

export function buscarVinculados({ lojaId, termo, digitos }, limite, db = prisma) {
  const ou = [{ nomeBusca: { contains: termo } }];
  if (digitos) ou.push({ telefone: { contains: digitos } });
  return db.cliente.findMany({
    where: { OR: ou, lojasVinculadas: { some: { lojaId } } },
    select: selectCliente(lojaId),
    orderBy: [{ nome: 'asc' }, { id: 'asc' }],
    take: limite,
  });
}

/** Todos os clientes com o telefone completo (cadastros repetidos não verificados podem existir). */
export function buscarPorTelefoneCompleto(telefone, lojaId, limite, db = prisma) {
  return db.cliente.findMany({
    where: { telefone },
    select: selectCliente(lojaId),
    orderBy: { id: 'asc' },
    take: limite,
  });
}

/** Primeiro cliente com o telefone (menos o `exceto`, na edição). */
export function primeiroPorTelefone(telefone, lojaId, exceto = null, db = prisma) {
  return db.cliente.findFirst({
    where: { telefone, ...(exceto ? { id: { not: exceto } } : {}) },
    select: selectCliente(lojaId),
    orderBy: { id: 'asc' },
  });
}

/** O cliente, só se estiver vinculado à loja (senão null: para a loja ele não existe). */
export function clienteVinculado(id, lojaId, db = prisma) {
  return db.cliente.findFirst({ where: { id, lojasVinculadas: { some: { lojaId } } }, select: selectCliente(lojaId) });
}

export function vincular(clienteId, lojaId, db = prisma) {
  return db.$executeRaw`INSERT INTO "ClienteLoja" ("clienteId", "lojaId") VALUES (${clienteId}, ${lojaId}) ON CONFLICT DO NOTHING`;
}

export async function vincularVarios(clienteIds, lojaId, db = prisma) {
  for (const id of clienteIds) await vincular(id, lojaId, db);
}

export function definirObservacao(clienteId, lojaId, observacao, db = prisma) {
  return db.clienteLoja.upsert({
    where: { clienteId_lojaId: { clienteId, lojaId } },
    create: { clienteId, lojaId, observacao },
    update: { observacao },
  });
}

/** Endereço que a loja pode usar no pedido (com o bairro), ou null. */
export async function enderecoVisivelParaLoja(cliente, enderecoId, lojaId) {
  return enderecosVisiveis(cliente, lojaId).find((e) => e.id === enderecoId) ?? null;
}

export function criarCliente({ nome, telefone, email = null, lojaId }, db = prisma) {
  return db.cliente.create({ data: { nome, telefone, email, criadoPorLojaId: lojaId }, select: { id: true } });
}

export function atualizarCliente(id, dados, db = prisma) {
  return db.cliente.update({ where: { id }, data: dados, select: { id: true } });
}

/** Endereços do escopo (da loja ou da conta), para o limite e o principal. */
export function contarNoEscopo(clienteId, lojaId, db = prisma) {
  return db.endereco.count({ where: { clienteId, lojaId } });
}

export function desmarcarPrincipaisDoEscopo(clienteId, lojaId, exceto, db = prisma) {
  return db.endereco.updateMany({
    where: { clienteId, lojaId, principal: true, ...(exceto && { id: { not: exceto } }) },
    data: { principal: false },
  });
}

export function criarEndereco(dados, db = prisma) {
  return db.endereco.create({ data: dados, select: { id: true } });
}

export function atualizarEndereco(id, dados, db = prisma) {
  return db.endereco.update({ where: { id }, data: dados, select: { id: true } });
}
