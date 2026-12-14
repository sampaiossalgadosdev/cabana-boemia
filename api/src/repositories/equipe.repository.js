import { prisma } from '../lib/prisma.js';
import { SELECT_ADICIONAIS_ATIVOS } from './adicional.repository.js';
import { SELECT_ESCOLHAS_CARDAPIO, SELECT_OPCOES_CARDAPIO } from './opcao.repository.js';

// Clientes da equipe: em clienteLoja.repository.js (só os da loja; auditoria de 14/12/2026).

/**
 * Produtos do turno para o PDV: ativos, de categoria ativa, vendidos por
 * unidade (o "por kg" é do salão). Sem filtrar vendidoNoSite (o PDV vê tudo)
 * nem disponivelHoje/saldo (o service marca, a grade desabilita o esgotado).
 */
export function listarProdutosDoTurno(lojaId, turnoId, db = prisma) {
  return db.produto.findMany({
    where: {
      lojaId,
      ativo: true,
      tipoPreco: 'UNIDADE',
      categoria: { ativo: true },
      turnos: { some: { turnoId } },
    },
    select: {
      id: true,
      nome: true,
      descricao: true,
      precoCentavos: true,
      pizza: true,
      disponivelHoje: true,
      controlaEstoque: true,
      estoque: true,
      categoria: { select: { id: true, nome: true, alcoolica: true } },
      insumos: { select: { insumoId: true, quantidade: true, insumo: { select: { estoque: true } } } },
      adicionais: SELECT_ADICIONAIS_ATIVOS,
      ...SELECT_OPCOES_CARDAPIO,
      ...SELECT_ESCOLHAS_CARDAPIO,
    },
    orderBy: [{ categoria: { ordem: 'asc' } }, { ordem: 'asc' }, { nome: 'asc' }],
  });
}

/** Produtos por quilo do turno (o "Prato por kg" do salão): ativos, de categoria ativa. */
export function listarPorKgDoTurno(lojaId, turnoId, db = prisma) {
  return db.produto.findMany({
    where: {
      lojaId,
      ativo: true,
      tipoPreco: 'POR_KG',
      categoria: { ativo: true },
      turnos: { some: { turnoId } },
    },
    select: { id: true, nome: true, precoCentavos: true },
    orderBy: [{ categoria: { ordem: 'asc' } }, { ordem: 'asc' }, { nome: 'asc' }],
  });
}
