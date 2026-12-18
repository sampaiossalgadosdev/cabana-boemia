import { prisma } from '../lib/prisma.js';

/** Imagem guardada no banco (logo da loja ou foto de produto). */
export function buscar(id, db = prisma) {
  return db.imagemLoja.findUnique({ where: { id } });
}

/** Só a loja da imagem (sem os bytes), para conferir antes de usar como foto de produto. */
export function buscarDados(id, db = prisma) {
  return db.imagemLoja.findUnique({ where: { id }, select: { id: true, lojaId: true } });
}

/** Fotos de produto da loja guardadas no banco: `imagemUrl` = "/api/publico/imagens/<id>". */
export async function idsUsadosEmProdutos(lojaId, prefixo, db = prisma) {
  const produtos = await db.produto.findMany({
    where: { lojaId, imagemUrl: { startsWith: prefixo } },
    select: { imagemUrl: true },
  });
  return [...new Set(produtos.map((p) => Number(p.imagemUrl.slice(prefixo.length))).filter(Number.isInteger))];
}

export function criar({ lojaId, mime, dados }, db = prisma) {
  return db.imagemLoja.create({ data: { lojaId, mime, dados }, select: { id: true } });
}

/** Apaga as imagens da loja que não estão nos ids informados (logo atual, padrão e fotos de produto). */
export function apagarOutras(lojaId, manter, db = prisma, { criadasAntesDe } = {}) {
  return db.imagemLoja.deleteMany({
    where: { lojaId, id: { notIn: manter }, ...(criadasAntesDe && { criadoEm: { lt: criadasAntesDe } }) },
  });
}
