/**
 * Banco de imagens da plataforma (produtos de marca: refrigerantes, cervejas): nome padrão,
 * descrição e a foto, achados pelo nome do produto da loja. "Coca-Cola 2L", "coca cola 2 litros" e
 * "Coca-Cola 2 L" viram todos o mesmo termo ("cocacola2l"). Cadastrado no deploy
 * (`scripts/semear-catalogo-imagens.js`); a loja usa pela retaguarda (sugestão no cadastro do
 * produto) ou o JSON de loja nova aplica sozinho.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { paraBusca } from '../lib/texto.js';

export const PREFIXO_IMAGEM_CATALOGO = '/api/publico/catalogo/imagens/';

/** Caminho de uma foto do banco de imagens ("/api/publico/catalogo/imagens/3"). */
export const ehImagemDoCatalogo = (url) => typeof url === 'string' && /^\/api\/publico\/catalogo\/imagens\/\d+$/.test(url);

/**
 * Termo de busca: sem acento, minúsculo, "litro(s)" = "l", só letras e números.
 * "Coca-Cola 2 litros" → "cocacola2l"; "Fanta Lata 350 ml" → "fantalata350ml".
 */
export function normalizarTermo(texto) {
  return paraBusca(texto)
    .replace(/(\d)\s*(litros?|lts?)\b/g, '$1l')
    .replace(/\blitros?\b/g, 'l')
    .replace(/[^a-z0-9]/g, '');
}

const urlDa = (id) => `${PREFIXO_IMAGEM_CATALOGO}${id}`;

/** Foto do banco para o nome do produto, ou null: `{ id, nome, descricao, imagemUrl }`. */
export async function sugestao(nomeProduto, db = prisma) {
  const termo = normalizarTermo(nomeProduto);
  if (!termo) return null;
  const achada = await db.imagemCatalogo.findFirst({ where: { termos: { has: termo } }, select: { id: true, nome: true, descricao: true }, orderBy: { id: 'asc' } });
  return achada ? { ...achada, imagemUrl: urlDa(achada.id) } : null;
}

/**
 * Todo o banco como mapa termo → `{ id, nome, descricao, imagemUrl }` (o JSON de loja nova aplica a
 * foto e, sem descrição, a descrição a cada produto pelo nome).
 */
export async function mapaPorTermo(db = prisma) {
  const mapa = new Map();
  for (const img of await db.imagemCatalogo.findMany({ select: { id: true, nome: true, descricao: true, termos: true }, orderBy: { id: 'asc' } })) {
    for (const t of img.termos) if (!mapa.has(t)) mapa.set(t, { id: img.id, nome: img.nome, descricao: img.descricao, imagemUrl: urlDa(img.id) });
  }
  return mapa;
}

/** A foto existe? (o cadastro do produto só aceita uma foto do banco que existe). */
export async function existe(url, db = prisma) {
  if (!ehImagemDoCatalogo(url)) return false;
  return Boolean(await db.imagemCatalogo.findUnique({ where: { id: Number(url.slice(PREFIXO_IMAGEM_CATALOGO.length)) }, select: { id: true } }));
}

export async function imagem(id) {
  const img = await prisma.imagemCatalogo.findUnique({ where: { id }, select: { mime: true, dados: true } });
  if (!img) throw new ErroHttp(404, 'Imagem não encontrada', { codigo: 'NAO_ENCONTRADO' });
  return img;
}
