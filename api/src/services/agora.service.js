/**
 * Agora: fotos que o dono posta pela área da loja no app (stories), como "estamos atendendo hoje".
 * Decisões do dono (2026-12-03): 24 h no ar, até 5 ativas por loja, imagens no banco (reduzidas no
 * aparelho para 1080 px e no máximo 600 KB), o dono apaga as dele,
 * a denúncia do cliente vira alerta para o ADMIN, que remove com motivo, e o story denunciado fica
 * guardado 30 dias depois de sair do ar (removido ou vencido). Sem denúncia: apagado ao vencer.
 * Visualizações (decisão do dono, 2026-12-13): só o total por foto, contado uma vez por aparelho
 * (o próprio app lembra o que já contou; o servidor recebe só "+1"); só o dono vê o número.
 *
 * "No ar" = não removido e `expiraEm` no futuro. A imagem pública só sai enquanto o story está no ar.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { tipoDaImagem } from './identidade.service.js';
import { criarAlerta } from './alerta.service.js';

export const DURACAO_MS = 24 * 60 * 60 * 1000;
export const MAX_ATIVOS = 5;
export const MAX_IMAGEM_BYTES = 600 * 1024;
export const GUARDA_DENUNCIADO_MS = 30 * 24 * 60 * 60 * 1000;
export const MOTIVOS_DENUNCIA = ['IMPROPRIO', 'ENGANOSO', 'OFENSIVO', 'OUTRO'];
export const NOME_MOTIVO = { IMPROPRIO: 'Conteúdo impróprio', ENGANOSO: 'Enganoso ou falso', OFENSIVO: 'Ofensivo', OUTRO: 'Outro motivo' };
/** Motivo gravado quando o dono apaga um story que tinha denúncia (fica guardado para o ADMIN). */
export const MOTIVO_APAGADO_PELA_LOJA = 'Apagado pela loja';

export const urlDaImagem = (imagemId) => `/api/publico/agora/imagens/${imagemId}`;
const noAr = (agora) => ({ removidoEm: null, expiraEm: { gt: agora } });
const naoEncontrado = () => new ErroHttp(404, 'Foto do Agora não encontrada', { codigo: 'NAO_ENCONTRADO' });

/** O que o dono e o cliente veem (sem quem postou nem denúncias). */
const publico = (a) => ({ id: a.id, imagemUrl: urlDaImagem(a.imagemId), criadoEm: a.criadoEm, expiraEm: a.expiraEm });
/** O dono vê também o total de visualizações. */
const doDono = (a) => ({ ...publico(a), visualizacoes: a.visualizacoes });

/** Situação para o ADMIN. */
export function situacao(a, agora = new Date()) {
  if (a.removidoEm) return 'REMOVIDO';
  return a.expiraEm > agora ? 'NO_AR' : 'VENCIDO';
}

function conferirImagem(arquivo) {
  if (!Buffer.isBuffer(arquivo) || arquivo.length === 0) throw new ErroHttp(400, 'Envie a foto', { codigo: 'VALIDACAO' });
  if (arquivo.length > MAX_IMAGEM_BYTES) throw new ErroHttp(413, 'A foto pode ter no máximo 600 KB', { codigo: 'IMAGEM_GRANDE' });
  const mime = tipoDaImagem(arquivo);
  if (!mime) throw new ErroHttp(415, 'Use uma foto PNG, JPEG ou WebP', { codigo: 'IMAGEM_INVALIDA' });
  return mime;
}

/**
 * Posta uma foto no Agora da loja (corpo = o arquivo). Até 5 no ar: a contagem e a gravação ficam
 * numa transação com trava por loja (dois envios ao mesmo tempo não furam o limite).
 */
export async function publicar(lojaId, usuarioId, arquivo, agora = new Date()) {
  const mime = conferirImagem(arquivo);
  const criado = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agora:${lojaId}`}, 0))`;
    const ativos = await tx.agora.count({ where: { lojaId, ...noAr(agora) } });
    if (ativos >= MAX_ATIVOS) {
      throw new ErroHttp(409, `A loja já tem ${MAX_ATIVOS} fotos no Agora. Apague uma para postar outra.`, { codigo: 'LIMITE_AGORA' });
    }
    const imagem = await tx.imagemAgora.create({ data: { lojaId, mime, dados: arquivo } });
    return tx.agora.create({ data: { lojaId, imagemId: imagem.id, criadoPorId: usuarioId, criadoEm: agora, expiraEm: new Date(agora.getTime() + DURACAO_MS) } });
  });
  return doDono(criado);
}

/**
 * As fotos no ar da loja, da mais antiga para a mais nova (a ordem em que o cliente vê).
 * `comVisualizacoes` = a lista do dono (o cliente não recebe o número).
 */
export async function noArDaLoja(lojaId, agora = new Date(), { comVisualizacoes = false } = {}) {
  const lista = await prisma.agora.findMany({ where: { lojaId, ...noAr(agora) }, orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }] });
  return lista.map(comVisualizacoes ? doDono : publico);
}

/**
 * Uma visualização da foto (o app manda uma vez por aparelho, depois de 1 s na tela). Só conta
 * enquanto a foto está no ar; fora do ar ou inexistente, ignora sem erro (como as métricas dos
 * anúncios). Nada de quem viu é recebido nem guardado.
 */
export async function registrarVisualizacao(id, agora = new Date()) {
  const { count } = await prisma.agora.updateMany({ where: { id, ...noAr(agora) }, data: { visualizacoes: { increment: 1 } } });
  return { contada: count > 0 };
}

/** Lojas (ids) com alguma foto no ar: o anel na vitrine. */
export async function lojasComAgora(lojaIds, agora = new Date()) {
  if (!lojaIds.length) return new Set();
  const grupos = await prisma.agora.groupBy({ by: ['lojaId'], where: { lojaId: { in: lojaIds }, ...noAr(agora) } });
  return new Set(grupos.map((g) => g.lojaId));
}

/**
 * O dono apaga uma foto dele. Sem denúncia: apagada de vez (com a imagem). Com denúncia: sai do ar
 * e fica guardada para o ADMIN (removida "pela loja"). De outra loja, já removida = 404.
 */
export async function apagar(lojaId, usuarioId, id, agora = new Date()) {
  await prisma.$transaction(async (tx) => {
    const [a] = await tx.$queryRaw`SELECT "id", "lojaId", "imagemId", "denunciadoEm", "removidoEm" FROM "Agora" WHERE "id" = ${id} FOR UPDATE`;
    if (!a || a.lojaId !== lojaId || a.removidoEm) throw naoEncontrado();
    if (a.denunciadoEm) {
      await tx.agora.update({ where: { id }, data: { removidoEm: agora, removidoPorId: usuarioId, motivoRemocao: MOTIVO_APAGADO_PELA_LOJA } });
      return;
    }
    await tx.agora.delete({ where: { id } });
    await tx.imagemAgora.delete({ where: { id: a.imagemId } });
  });
}

/** Imagem pública: só enquanto o story está no ar (removido ou vencido = 404). */
export async function imagemPublica(imagemId, agora = new Date()) {
  const a = await prisma.agora.findFirst({ where: { imagemId, ...noAr(agora) }, select: { imagem: { select: { mime: true, dados: true } } } });
  if (!a) throw naoEncontrado();
  return a.imagem;
}

/**
 * Denúncia do cliente (sem login e sem guardar quem denunciou): grava o motivo, marca o story e
 * cria o alerta para o ADMIN (um aberto por story; as seguintes só somam). Fora do ar = 404.
 */
export async function denunciar(id, { motivo, detalhe = null }, agora = new Date()) {
  return prisma.$transaction(async (tx) => {
    const [a] = await tx.$queryRaw`SELECT "id", "lojaId", "removidoEm", "expiraEm", "denunciadoEm" FROM "Agora" WHERE "id" = ${id} FOR UPDATE`;
    if (!a || a.removidoEm || a.expiraEm <= agora) throw naoEncontrado();
    await tx.denunciaAgora.create({ data: { agoraId: id, motivo, detalhe: detalhe?.trim() || null, criadoEm: agora } });
    await tx.agora.update({ where: { id }, data: { denuncias: { increment: 1 }, denunciadoEm: a.denunciadoEm ?? agora } });
    const aberto = await tx.alertaPlataforma.findFirst({ where: { tipo: 'AGORA_DENUNCIADO', agoraId: id, resolvidoEm: null }, select: { id: true } });
    if (!aberto) {
      const loja = await tx.loja.findUnique({ where: { id: a.lojaId }, select: { nome: true } });
      await criarAlerta(
        { tipo: 'AGORA_DENUNCIADO', lojaId: a.lojaId, agoraId: id, mensagem: `Foto do Agora de ${loja.nome} denunciada por um cliente (${NOME_MOTIVO[motivo]}). Confira e remova se for o caso.` },
        tx,
      );
    }
    return { denunciado: true };
  });
}

// ───────── ADMIN (moderação) ─────────

const FILTROS = {
  denunciados: (agora) => ({ denunciadoEm: { not: null }, removidoEm: null, expiraEm: { gt: new Date(agora.getTime() - GUARDA_DENUNCIADO_MS) } }),
  ativos: (agora) => noAr(agora),
  removidos: () => ({ removidoEm: { not: null } }),
};
export const NOMES_FILTRO = Object.keys(FILTROS);

/** Lista da moderação: denunciados (padrão, no ar ou vencidos ainda guardados), no ar ou removidos. Até 200. */
export async function listarParaAdmin({ filtro = 'denunciados' } = {}, agora = new Date()) {
  const lista = await prisma.agora.findMany({
    where: FILTROS[filtro](agora),
    orderBy: [{ denunciadoEm: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    take: 200,
    include: {
      loja: { select: { id: true, nome: true, slug: true } },
      criadoPor: { select: { nome: true } },
      removidoPor: { select: { nome: true } },
      denunciasDo: { orderBy: { id: 'desc' }, take: 20, select: { motivo: true, detalhe: true, criadoEm: true } },
    },
  });
  return lista.map((a) => ({
    id: a.id,
    loja: a.loja,
    criadoEm: a.criadoEm,
    expiraEm: a.expiraEm,
    postadoPor: a.criadoPor.nome,
    situacao: situacao(a, agora),
    denuncias: a.denuncias,
    denunciadoEm: a.denunciadoEm,
    motivosDenuncia: a.denunciasDo.map((d) => ({ motivo: d.motivo, nome: NOME_MOTIVO[d.motivo] ?? d.motivo, detalhe: d.detalhe, criadoEm: d.criadoEm })),
    removidoEm: a.removidoEm,
    removidoPor: a.removidoPor?.nome ?? null,
    motivoRemocao: a.motivoRemocao,
  }));
}

/** A foto para o ADMIN (também removida ou vencida, enquanto guardada), em base64. */
export async function imagemParaAdmin(id) {
  const a = await prisma.agora.findUnique({ where: { id }, select: { imagem: { select: { mime: true, dados: true } } } });
  if (!a) throw naoEncontrado();
  return { mime: a.imagem.mime, base64: Buffer.from(a.imagem.dados).toString('base64') };
}

/** O ADMIN remove com motivo: sai do ar na hora; os alertas abertos dela ficam resolvidos. */
export async function remover(id, usuarioId, motivo, agora = new Date()) {
  await prisma.$transaction(async (tx) => {
    const [a] = await tx.$queryRaw`SELECT "id", "removidoEm" FROM "Agora" WHERE "id" = ${id} FOR UPDATE`;
    if (!a) throw naoEncontrado();
    if (a.removidoEm) throw new ErroHttp(409, 'Esta foto já foi removida', { codigo: 'AGORA_REMOVIDO' });
    await tx.agora.update({ where: { id }, data: { removidoEm: agora, removidoPorId: usuarioId, motivoRemocao: motivo.trim() } });
    await tx.alertaPlataforma.updateMany({ where: { agoraId: id, resolvidoEm: null }, data: { resolvidoEm: agora, resolvidoPorId: usuarioId } });
  });
}

// ───────── Faxina ─────────

/**
 * Apaga (com as imagens) os stories que já podem sair do banco: sem denúncia e vencidos; com
 * denúncia (ou removidos), 30 dias depois de sair do ar (o que veio antes: removido ou vencido).
 */
export async function limpar(agora = new Date()) {
  // Datas em SQL cru como texto UTC (Date cru vira timestamptz e o Postgres converteria pelo fuso da sessão).
  const agoraUtc = agora.toISOString();
  const limiteUtc = new Date(agora.getTime() - GUARDA_DENUNCIADO_MS).toISOString();
  return prisma.$transaction(async (tx) => {
    // Removido (pelo ADMIN, ou pela loja depois de denunciado) também fica guardado 30 dias.
    const apagar = await tx.$queryRaw`
      SELECT "id", "imagemId" FROM "Agora"
      WHERE ("denunciadoEm" IS NULL AND "removidoEm" IS NULL AND "expiraEm" <= ${agoraUtc}::timestamp)
         OR (("denunciadoEm" IS NOT NULL OR "removidoEm" IS NOT NULL) AND LEAST("removidoEm", "expiraEm") <= ${limiteUtc}::timestamp)
      FOR UPDATE`;
    if (!apagar.length) return 0;
    await tx.agora.deleteMany({ where: { id: { in: apagar.map((a) => a.id) } } });
    await tx.imagemAgora.deleteMany({ where: { id: { in: apagar.map((a) => a.imagemId) } } });
    return apagar.length;
  });
}

const INTERVALO_LIMPEZA_MS = 60 * 60 * 1000;

/** Faxina ao iniciar e de hora em hora (timer `unref`); devolve a função que para. */
export function iniciarLimpezaAgora({ intervaloMs = INTERVALO_LIMPEZA_MS } = {}) {
  const rodar = () =>
    limpar()
      .then((n) => n > 0 && console.log(`[agora] ${n} fotos vencidas apagadas`))
      .catch((erro) => console.warn(`[agora] limpeza falhou: ${erro.message}`));
  rodar();
  const timer = setInterval(rodar, intervaloMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
