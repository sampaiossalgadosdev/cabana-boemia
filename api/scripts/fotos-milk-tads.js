/**
 * Fotos da Milk tad's (loja criada pela retaguarda em produção), pedido do dono em 20/12/2026:
 * - Açaí: a foto dos três copos de açaí em todos os produtos da categoria "Açaí".
 * - Milkshake e Milkshake Especial: a foto dos três milkshakes como padrão para TODOS os sabores.
 * Só onde o produto ainda não tem foto (a que o dono puser pela retaguarda nunca é trocada).
 * A imagem fica guardada no banco da loja (`ImagemLoja`), servida em /api/publico/imagens/<id>;
 * rodar de novo reaproveita a mesma imagem (comparada pelos bytes) e não muda nada.
 * Tudo numa transação.
 *
 * Uso: node scripts/fotos-milk-tads.js            → só mostra o que faria (nada gravado)
 *      node scripts/fotos-milk-tads.js --aplicar  → grava
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PREFIXO_IMAGEM } from '../src/services/identidade.service.js';

const DIRETORIO = path.dirname(fileURLToPath(import.meta.url));
const PASTA_FOTOS = path.resolve(DIRETORIO, '../prisma/fotos-produtos');
export const SLUG_MILK_TADS = 'milk-tads';

export const GRUPOS = [
  { arquivo: 'milk-tads-acai.webp', mime: 'image/webp', categorias: ['Açaí'] },
  { arquivo: 'milk-tads-milkshake.jpg', mime: 'image/jpeg', categorias: ['Milkshake', 'Milkshake Especial'] },
];

class NadaFeito extends Error {}

/** @returns {Promise<{ aplicado: boolean, mudancas: string[] }>} */
export async function fotosMilkTads(prisma, { aplicar = false, slug = SLUG_MILK_TADS, pasta = PASTA_FOTOS } = {}) {
  const mudancas = [];
  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('fotos-milk-tads', 0))`;
        const loja = await tx.loja.findUnique({ where: { slug }, select: { id: true } });
        if (!loja) throw new Error(`loja ${slug} não existe`);
        const lojaId = loja.id;

        for (const grupo of GRUPOS) {
          const produtos = await tx.produto.findMany({
            where: { lojaId, imagemUrl: null, categoria: { nome: { in: grupo.categorias } } },
            select: { id: true, nome: true },
            orderBy: { id: 'asc' },
          });
          if (!produtos.length) continue;

          const dados = fs.readFileSync(path.join(pasta, grupo.arquivo));
          const existentes = await tx.imagemLoja.findMany({ where: { lojaId, mime: grupo.mime }, select: { id: true, dados: true } });
          let imagem = existentes.find((i) => Buffer.from(i.dados).equals(dados));
          if (!imagem) {
            imagem = await tx.imagemLoja.create({ data: { lojaId, mime: grupo.mime, dados }, select: { id: true } });
            mudancas.push(`imagem ${grupo.arquivo} guardada na loja`);
          }
          const url = `${PREFIXO_IMAGEM}${imagem.id}`;
          await tx.produto.updateMany({ where: { id: { in: produtos.map((p) => p.id) }, imagemUrl: null }, data: { imagemUrl: url } });
          for (const p of produtos) mudancas.push(`${p.nome}: foto ${grupo.arquivo}`);
        }

        if (!aplicar) throw new NadaFeito();
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
  } catch (err) {
    if (!(err instanceof NadaFeito)) throw err;
    return { aplicado: false, mudancas };
  }
  return { aplicado: true, mudancas };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { prisma } = await import('../src/lib/prisma.js');
  const aplicar = process.argv.includes('--aplicar');
  try {
    const r = await fotosMilkTads(prisma, { aplicar });
    console.log(r.mudancas.length ? r.mudancas.map((m) => `- ${m}`).join('\n') : "Nada a fazer: os produtos já têm foto.");
    console.log(r.aplicado ? `\n${r.mudancas.length} mudanças GRAVADAS.` : '\nSIMULAÇÃO: nada foi gravado. Para gravar: --aplicar');
  } catch (err) {
    console.error(`ERRO: ${err.message} (nada foi gravado)`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
