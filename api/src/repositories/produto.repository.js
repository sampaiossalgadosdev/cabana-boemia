import { prisma } from '../lib/prisma.js';

/** Produto completo para a retaguarda (com turnos e insumos da receita). */
export const SELECT_PRODUTO = {
  id: true,
  nome: true,
  descricao: true,
  categoriaId: true,
  tipoPreco: true,
  precoCentavos: true,
  ativo: true,
  disponivelHoje: true,
  vendidoNoSite: true,
  sugerirNaSacola: true,
  imagemUrl: true,
  controlaEstoque: true,
  estoque: true,
  estoqueMinimo: true,
  ordem: true,
  ilhaId: true,
  pizza: true,
  categoria: { select: { id: true, nome: true, ativo: true, ilhaId: true } },
  turnos: { select: { turno: { select: { id: true, nome: true } } }, orderBy: { turnoId: 'asc' } },
  insumos: {
    select: { quantidade: true, insumo: { select: { id: true, nome: true, estoque: true } } },
    orderBy: { insumoId: 'asc' },
  },
  adicionais: {
    select: { adicional: { select: { id: true, nome: true, precoCentavos: true, ativo: true, ordem: true } } },
  },
  // Opções (escolha obrigatória): todas, inclusive as desativadas, na ordem do dono.
  tituloOpcoes: true,
  opcoes: { select: { id: true, nome: true, precoCentavos: true, ativo: true, ordem: true }, orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
  // Outras escolhas: todos os grupos e opções, inclusive os desativados, na ordem do dono.
  gruposEscolha: {
    select: {
      id: true,
      titulo: true,
      minimo: true,
      maximo: true,
      ativo: true,
      opcoes: { select: { id: true, nome: true, precoCentavos: true, ativo: true }, orderBy: [{ ordem: 'asc' }, { id: 'asc' }] },
    },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
  },
};

const ORDEM_CARDAPIO = [{ categoria: { ordem: 'asc' } }, { ordem: 'asc' }, { nome: 'asc' }];

/** Todos os produtos da loja (inclusive inativos), na ordem do cardápio. */
export function listar(lojaId, db = prisma) {
  return db.produto.findMany({ where: { lojaId }, select: SELECT_PRODUTO, orderBy: ORDEM_CARDAPIO });
}

/** Produto da loja (de outra loja = null). */
export function buscarPorId(lojaId, id, db = prisma) {
  return db.produto.findFirst({ where: { id, lojaId }, select: SELECT_PRODUTO });
}

/** Só o necessário para decidir a transição de controle de estoque. */
export function buscarEstado(lojaId, id, db = prisma) {
  return db.produto.findFirst({ where: { id, lojaId }, select: { id: true, controlaEstoque: true, estoque: true, pizza: true, tituloOpcoes: true, precoCentavos: true, _count: { select: { gruposEscolha: true } } } });
}

/** Outro "Monte sua pizza" na loja (só pode haver um). */
export function outroMontar(lojaId, id = null, db = prisma) {
  return db.produto.findFirst({ where: { lojaId, pizza: 'MONTAR', ...(id && { id: { not: id } }) }, select: { id: true, nome: true } });
}

export function criar(lojaId, dados, db = prisma) {
  return db.produto.create({ data: { ...dados, lojaId }, select: { id: true } });
}

export function atualizar(lojaId, id, dados, db = prisma) {
  return db.produto.update({ where: { id, lojaId }, data: dados, select: { id: true } });
}

/** Troca os turnos do produto pela lista dada. */
export async function definirTurnos(produtoId, turnoIds, db = prisma) {
  await db.produtoTurno.deleteMany({ where: { produtoId } });
  if (turnoIds.length) {
    await db.produtoTurno.createMany({ data: turnoIds.map((turnoId) => ({ produtoId, turnoId })) });
  }
}

/** Troca a receita (insumos consumidos por unidade) pela lista dada. */
export async function definirInsumos(produtoId, insumos, db = prisma) {
  await db.produtoInsumo.deleteMany({ where: { produtoId } });
  if (insumos.length) {
    await db.produtoInsumo.createMany({
      data: insumos.map((i) => ({ produtoId, insumoId: i.insumoId, quantidade: i.quantidade })),
    });
  }
}

/** Troca os adicionais oferecidos no produto pela lista dada (ids já conferidos na loja). */
export async function definirAdicionais(produtoId, adicionalIds, db = prisma) {
  await db.produtoAdicional.deleteMany({ where: { produtoId } });
  if (adicionalIds.length) {
    await db.produtoAdicional.createMany({ data: adicionalIds.map((adicionalId) => ({ produtoId, adicionalId })) });
  }
}

// Referências do produto precisam ser da mesma loja (de outra loja não contam).
export function contarCategorias(lojaId, ids, db = prisma) {
  return db.categoria.count({ where: { lojaId, id: { in: ids } } });
}

export function contarTurnos(lojaId, ids, db = prisma) {
  return db.turno.count({ where: { lojaId, id: { in: ids } } });
}

export function contarInsumos(lojaId, ids, db = prisma) {
  return db.insumo.count({ where: { lojaId, id: { in: ids } } });
}

// ───────── Cardápio do dia ─────────

/** Produtos ativos da loja no turno, de categoria ativa (o que pode aparecer hoje), com saldo. */
export function listarDoTurno(lojaId, turnoId, db = prisma) {
  return db.produto.findMany({
    where: { lojaId, ativo: true, categoria: { ativo: true }, turnos: { some: { turnoId } } },
    select: SELECT_PRODUTO,
    orderBy: ORDEM_CARDAPIO,
  });
}

export function definirCampo(lojaId, id, dados, db = prisma) {
  return db.produto.update({ where: { id, lojaId }, data: dados, select: SELECT_PRODUTO });
}

/** Liga disponivelHoje em todos os produtos ativos da loja no turno. */
export async function liberarTudo(lojaId, turnoId, db = prisma) {
  const { count } = await db.produto.updateMany({
    where: { lojaId, ativo: true, disponivelHoje: false, turnos: { some: { turnoId } } },
    data: { disponivelHoje: true },
  });
  return count;
}

// ───────── Alteração em lote ─────────

/**
 * Trava os produtos da loja (em ordem de id, a mesma ordem das vendas: sem deadlock) e devolve
 * o estado de agora. Id de outra loja ou inexistente não volta (quem chama compara a contagem).
 */
export function travarParaLote(lojaId, ids, tx) {
  return tx.$queryRaw`
    SELECT "id", "nome", "precoCentavos", "tipoPreco", "ativo", "disponivelHoje", "categoriaId", "ilhaId", "pizza", "tituloOpcoes"
    FROM "Produto" WHERE "lojaId" = ${lojaId} AND "id" = ANY(${ids}::int[])
    ORDER BY "id" FOR UPDATE`;
}

/** O mesmo valor para todos (categoria, ativo, disponível hoje, ilha). */
export async function definirEmLote(lojaId, ids, dados, db = prisma) {
  const { count } = await db.produto.updateMany({ where: { lojaId, id: { in: ids } }, data: dados });
  return count;
}

/** Vínculos produto × adicional que já existem entre estes produtos e adicionais. */
export function vinculosDeAdicionais(produtoIds, adicionalIds, db = prisma) {
  return db.produtoAdicional.findMany({
    where: { produtoId: { in: produtoIds }, adicionalId: { in: adicionalIds } },
    select: { produtoId: true, adicionalId: true },
  });
}

export async function incluirAdicionais(vinculos, db = prisma) {
  if (!vinculos.length) return;
  await db.produtoAdicional.createMany({ data: vinculos, skipDuplicates: true });
}

export async function tirarAdicionais(produtoIds, adicionalIds, db = prisma) {
  await db.produtoAdicional.deleteMany({ where: { produtoId: { in: produtoIds }, adicionalId: { in: adicionalIds } } });
}

/** Um preço por produto (o reajuste dá um valor para cada). */
export async function definirPreco(lojaId, id, precoCentavos, db = prisma) {
  await db.produto.update({ where: { id, lojaId }, data: { precoCentavos } });
}
