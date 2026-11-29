import { prisma } from '../lib/prisma.js';

const SELECT_ADICIONAL = { id: true, nome: true, precoCentavos: true, ativo: true, ordem: true };

/**
 * Trecho do `select` do produto para os cardápios (app, site, PDV): só os
 * adicionais ATIVOS ligados a ele. Ordenar com `adicionaisDoCardapio`.
 */
export const SELECT_ADICIONAIS_ATIVOS = {
  where: { adicional: { ativo: true } },
  select: { adicional: { select: { id: true, nome: true, precoCentavos: true, ordem: true } } },
};

/** `[{ id, nome, precoCentavos }]` na ordem do dono (ordem, depois nome). */
export function adicionaisDoCardapio(produto) {
  return (produto.adicionais ?? [])
    .map((pa) => pa.adicional)
    .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'))
    .map((a) => ({ id: a.id, nome: a.nome, precoCentavos: a.precoCentavos }));
}

export function listar(lojaId, db = prisma) {
  return db.adicional.findMany({
    where: { lojaId },
    select: { ...SELECT_ADICIONAL, _count: { select: { produtos: true } } },
    orderBy: [{ ordem: 'asc' }, { nome: 'asc' }],
  });
}

export function buscar(lojaId, id, db = prisma) {
  return db.adicional.findFirst({ where: { id, lojaId }, select: SELECT_ADICIONAL });
}

/** Quantos destes ids são adicionais da loja (conferir antes de ligar a um produto). */
export function contarDaLoja(lojaId, ids, db = prisma) {
  return db.adicional.count({ where: { lojaId, id: { in: ids } } });
}

export function criar(dados, db = prisma) {
  return db.adicional.create({ data: dados, select: SELECT_ADICIONAL });
}

export function atualizar(id, dados, db = prisma) {
  return db.adicional.update({ where: { id }, data: dados, select: SELECT_ADICIONAL });
}
