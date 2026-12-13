import { prisma } from '../lib/prisma.js';
import { SELECT_ADICIONAIS_ATIVOS } from './adicional.repository.js';
import { SELECT_ESCOLHAS_CARDAPIO, SELECT_OPCOES_CARDAPIO } from './opcao.repository.js';

/**
 * Produtos do site no turno: ativos, vendidos no site e de categoria ativa.
 * `somenteDisponiveisHoje` (padrão) também exige disponivelHoje; o saldo é
 * filtrado no service. Sem ele, serve à prévia do cardápio com a loja fechada.
 */
export function listarProdutosDoSite(lojaId, turnoId, { somenteDisponiveisHoje = true } = {}, db = prisma) {
  return db.produto.findMany({
    where: {
      lojaId,
      ativo: true,
      ...(somenteDisponiveisHoje && { disponivelHoje: true }),
      vendidoNoSite: true,
      categoria: { ativo: true },
      turnos: { some: { turnoId } },
    },
    select: {
      id: true,
      nome: true,
      descricao: true,
      tipoPreco: true,
      precoCentavos: true,
      pizza: true,
      sugerirNaSacola: true,
      imagemUrl: true,
      controlaEstoque: true,
      estoque: true,
      categoria: { select: { id: true, nome: true, dicaObservacao: true, alcoolica: true, aceitaObservacao: true } },
      insumos: { select: { insumoId: true, quantidade: true, insumo: { select: { estoque: true } } } },
      adicionais: SELECT_ADICIONAIS_ATIVOS,
      ...SELECT_OPCOES_CARDAPIO,
      ...SELECT_ESCOLHAS_CARDAPIO,
    },
    orderBy: [{ categoria: { ordem: 'asc' } }, { ordem: 'asc' }, { nome: 'asc' }],
  });
}


