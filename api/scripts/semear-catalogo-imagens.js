/**
 * Banco de imagens da plataforma no deploy (roda no `start:producao`, depois do `migrate deploy` e
 * antes das lojas novas, que usam as fotos). Lê `prisma/catalogo-imagens/catalogo.json`:
 * `[{ chave, nome, descricao, termos: [..], arquivo, fonte }]`, identificado pela CHAVE.
 * - não existe: cria;
 * - existe e algo mudou (imagem, nome, descrição, termos ou fonte): atualiza (a URL da foto não
 *   muda: o cache dela é de 1 dia);
 * - igual: nada.
 * Os termos são normalizados (`normalizarTermo`) e o nome padrão entra como termo também.
 * Imagem PNG/JPEG/WebP até 500 KB (tipo pelos bytes).
 *
 * Erro: nada gravado daquela imagem, registro no log com destaque e sai com código 0 (a API sobe).
 * Uso manual: npm run semear-catalogo-imagens -w api
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tipoDaImagem } from '../src/services/identidade.service.js';
import { normalizarTermo } from '../src/services/catalogoImagem.service.js';

const DIRETORIO = path.dirname(fileURLToPath(import.meta.url));
export const PASTA_CATALOGO = path.resolve(DIRETORIO, '../prisma/catalogo-imagens');
const MAX_IMAGEM_BYTES = 500 * 1024;

/** Confere uma entrada do JSON (mensagem clara no log em vez de um erro do banco). */
export function conferirEntrada(e) {
  const erros = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e?.chave ?? '') || e.chave.length > 80) erros.push('chave inválida');
  if (!e?.nome?.trim() || e.nome.trim().length > 80) erros.push('nome inválido');
  if (!e?.descricao?.trim() || e.descricao.trim().length > 500) erros.push('descrição inválida');
  if (!Array.isArray(e?.termos) || !e.termos.length || e.termos.some((t) => !normalizarTermo(t))) erros.push('termos inválidos');
  if (!e?.arquivo) erros.push('sem arquivo');
  if (!/^https:\/\/\S+$/.test(e?.fonte ?? '') || e.fonte.length > 500) erros.push('fonte inválida (link https da origem da imagem)');
  if (erros.length) throw new Error(`${e?.chave ?? '?'}: ${erros.join('; ')}`);
}

/** Termos normalizados e sem repetir, com o nome padrão. */
export const termosDa = (e) => [...new Set([e.nome, ...e.termos].map(normalizarTermo).filter(Boolean))];

/** @returns {Promise<'CRIADA' | 'ATUALIZADA' | 'IGUAL'>} */
export async function semearImagem(prisma, e, pasta) {
  conferirEntrada(e);
  const dados = fs.readFileSync(path.join(pasta, e.arquivo));
  const mime = tipoDaImagem(dados);
  if (!mime) throw new Error(`${e.chave}: ${e.arquivo} não é PNG, JPEG nem WebP`);
  if (dados.length > MAX_IMAGEM_BYTES) throw new Error(`${e.chave}: ${e.arquivo} passa de 500 KB`);
  const hash = crypto.createHash('sha256').update(dados).digest('hex');
  const valores = { nome: e.nome.trim(), descricao: e.descricao.trim(), termos: termosDa(e), fonte: e.fonte, mime, hash };
  const atual = await prisma.imagemCatalogo.findUnique({ where: { chave: e.chave }, select: { nome: true, descricao: true, termos: true, fonte: true, mime: true, hash: true } });
  if (!atual) {
    await prisma.imagemCatalogo.create({ data: { chave: e.chave, ...valores, dados } });
    return 'CRIADA';
  }
  const igual = Object.entries(valores).every(([k, v]) => JSON.stringify(atual[k]) === JSON.stringify(v));
  if (igual) return 'IGUAL';
  await prisma.imagemCatalogo.update({ where: { chave: e.chave }, data: { ...valores, ...(atual.hash !== hash && { dados }) } });
  return 'ATUALIZADA';
}

/** Todas as imagens do JSON. Um erro numa não impede as outras. */
export async function semearCatalogoImagens({ prisma, pasta = PASTA_CATALOGO, log = console.log, avisar = console.error } = {}) {
  const arquivo = path.join(pasta, 'catalogo.json');
  if (!fs.existsSync(arquivo)) return [];
  const resultados = [];
  for (const e of JSON.parse(fs.readFileSync(arquivo, 'utf8'))) {
    try {
      resultados.push({ chave: e.chave, resultado: await semearImagem(prisma, e, pasta) });
    } catch (err) {
      const motivo = String(err?.message ?? err).replace(/\s+/g, ' ').trim();
      avisar(`\n*** [catalogo-imagens] ERRO NA IMAGEM ${e?.chave ?? '?'}: ${motivo} ***\n`);
      resultados.push({ chave: e?.chave, resultado: 'ERRO', erro: motivo });
    }
  }
  const conta = (r) => resultados.filter((x) => x.resultado === r).length;
  log(`[catalogo-imagens] ${conta('CRIADA')} criadas, ${conta('ATUALIZADA')} atualizadas, ${conta('IGUAL')} sem mudança, ${conta('ERRO')} com erro.`);
  return resultados;
}

// Execução direta (deploy): nunca derruba a API (sai com 0 mesmo com erro).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let prisma;
  try {
    ({ prisma } = await import('../src/lib/prisma.js'));
    await semearCatalogoImagens({ prisma });
  } catch (err) {
    console.error(`\n*** [catalogo-imagens] ERRO NO BANCO DE IMAGENS: ${err.message} ***\n`);
  } finally {
    await prisma?.$disconnect().catch(() => {});
  }
  process.exit(0);
}
