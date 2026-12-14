/**
 * Anúncios do app (carrossel "Patrocinado" no Início), cadastrados pelo ADMIN.
 *
 * - Registro da veiculação: anunciante (nome e CPF/CNPJ), imagem, destino,
 *   período, valor pago e quem cadastrou. Não há exclusão pela API, e o banco
 *   recusa apagar um anúncio antes de 1 ano depois do `fim` (trigger da
 *   migration `anuncios_consentimentos`). Desativar tira do ar e mantém o registro.
 * - Destino: o WhatsApp do anunciante (wa.me com a mensagem pronta), uma loja
 *   do app (abre a página dela), um link https ou nenhum (só imagem).
 * - O ADMIN declara que a peça não é dirigida a crianças (obrigatório; CHECK).
 * - O app recebe só o que está no ar agora (ativo, dentro do período e, no
 *   destino LOJA, com a loja ativa), sem o documento nem o valor pago.
 * - O mesmo para todos (nada de perfil). O app conta exibições e cliques só
 *   como contagens somadas por anúncio, dia e local (metricaAnuncio.service).
 */
import { ErroHttp } from '../lib/erros.js';
import { prisma } from '../lib/prisma.js';
import * as repo from '../repositories/anuncio.repository.js';
import * as lojaRepo from '../repositories/loja.repository.js';
import { tipoDaImagem } from './identidade.service.js';
import { linkWhatsappDoAnuncio } from '@restaurante/shared/anuncios';
import * as configuracaoPlataforma from './configuracaoPlataforma.service.js';

export const MAX_IMAGEM_BYTES = 500 * 1024;
export const PREFIXO_IMAGEM_ANUNCIO = '/api/publico/anuncios/imagens/';
/** Quantos anúncios podem estar ativos no mesmo período (e o máximo que o app recebe). */
export const LIMITE_NO_AR = 10;
/** Imagem enviada e não usada em nenhum anúncio depois disto é apagada. */
export const IMAGEM_SOLTA_MS = 24 * 60 * 60 * 1000;

export const urlDaImagem = (imagemId) => `${PREFIXO_IMAGEM_ANUNCIO}${imagemId}`;

/** Situação para a retaguarda: NO_AR | AGENDADO | ENCERRADO | DESATIVADO. */
export function situacao(a, agora = new Date()) {
  if (!a.ativo) return 'DESATIVADO';
  if (agora < a.inicio) return 'AGENDADO';
  if (agora >= a.fim) return 'ENCERRADO';
  return 'NO_AR';
}

/** Formato da retaguarda (tudo). */
export function anuncioDaPlataforma(a, agora = new Date()) {
  return {
    id: a.id,
    anuncianteNome: a.anuncianteNome,
    anuncianteDocumento: a.anuncianteDocumento,
    imagemId: a.imagemId,
    imagemUrl: urlDaImagem(a.imagemId),
    imagemVerticalId: a.imagemVerticalId ?? null,
    imagemVerticalUrl: a.imagemVerticalId != null ? urlDaImagem(a.imagemVerticalId) : null,
    destino: a.destino,
    destinoLoja: a.destinoLoja ? { id: a.destinoLoja.id, slug: a.destinoLoja.slug, nome: a.destinoLoja.nome, ativa: a.destinoLoja.ativa } : null,
    destinoUrl: a.destinoUrl,
    destinoWhatsapp: a.destinoWhatsapp,
    inicio: a.inicio,
    fim: a.fim,
    valorPagoCentavos: a.valorPagoCentavos,
    ativo: a.ativo,
    ordem: a.ordem,
    naoDirigidoACriancas: a.naoDirigidoACriancas,
    situacao: situacao(a, agora),
    criadoEm: a.criadoEm,
    atualizadoEm: a.atualizadoEm,
  };
}

/**
 * Destino para o app. O WhatsApp sai como LINK (https://wa.me/...) com
 * `whatsapp: true`: o app da Play (versionCode 4), que só conhece LOJA e LINK,
 * já abre o WhatsApp. NENHUM (só imagem) é novo: o app antigo o descarta.
 */
export function destinoPublico(a) {
  if (a.destino === 'LOJA') return { tipo: 'LOJA', slug: a.destinoLoja.slug, nome: a.destinoLoja.nome };
  if (a.destino === 'WHATSAPP') return { tipo: 'LINK', url: linkWhatsappDoAnuncio(a.destinoWhatsapp), whatsapp: true };
  if (a.destino === 'NENHUM') return { tipo: 'NENHUM' };
  return { tipo: 'LINK', url: a.destinoUrl };
}

/** Formato do app: sem documento nem valor (não são do cliente). */
export function anuncioPublico(a) {
  return {
    id: a.id,
    anunciante: a.anuncianteNome,
    imagemUrl: urlDaImagem(a.imagemId),
    // Tela cheia: a vertical (9:16) se houver; o app antigo ignora o campo.
    imagemVerticalUrl: a.imagemVerticalId != null ? urlDaImagem(a.imagemVerticalId) : null,
    destino: destinoPublico(a),
  };
}

/** Tela cheia depois do pedido: segundos até o X ficar clicável (Configurações da plataforma). */
export async function configTelaCheia() {
  return { segundos: (await configuracaoPlataforma.obter()).anuncioTelaCheiaSegundos };
}

export async function listarParaPlataforma(agora = new Date()) {
  return (await repo.listar()).map((a) => anuncioDaPlataforma(a, agora));
}

/** No ar agora; destino LOJA só com a loja ativa (loja desativada tira o anúncio do carrossel). */
export async function noAr(agora = new Date()) {
  const lista = await repo.noAr(agora, LIMITE_NO_AR * 3);
  return lista
    .filter((a) => a.destino !== 'LOJA' || a.destinoLoja?.ativa)
    .slice(0, LIMITE_NO_AR)
    .map(anuncioPublico);
}

/** Recebe o arquivo (corpo cru), confere tipo (pelos bytes) e tamanho e guarda. */
export async function enviarImagem(arquivo, agora = new Date()) {
  if (!Buffer.isBuffer(arquivo) || arquivo.length === 0) {
    throw new ErroHttp(400, 'Envie a imagem do anúncio', { codigo: 'VALIDACAO' });
  }
  if (arquivo.length > MAX_IMAGEM_BYTES) {
    throw new ErroHttp(413, 'A imagem pode ter no máximo 500 KB', { codigo: 'IMAGEM_GRANDE' });
  }
  const mime = tipoDaImagem(arquivo);
  if (!mime) throw new ErroHttp(415, 'Use uma imagem PNG, JPEG ou WebP', { codigo: 'IMAGEM_INVALIDA' });
  // Faxina: imagens de formulários abandonados.
  await repo.apagarSoltas({ antesDe: new Date(agora.getTime() - IMAGEM_SOLTA_MS) });
  const { id } = await repo.criarImagem({ mime, dados: arquivo });
  return { imagemId: id, imagemUrl: urlDaImagem(id) };
}

export async function imagem(id) {
  const img = await repo.buscarImagem(id);
  if (!img) throw new ErroHttp(404, 'Imagem não encontrada', { codigo: 'NAO_ENCONTRADO' });
  return img;
}

/**
 * Rota pública: só a imagem de um anúncio no ar. A de anúncio agendado (a peça antes do lançamento),
 * encerrado, desativado ou enviada e não usada não sai pelo id (auditoria de segurança, 14/12/2026).
 */
export async function imagemPublica(id, agora = new Date()) {
  if (!(await repo.imagemNoAr(id, agora))) throw new ErroHttp(404, 'Imagem não encontrada', { codigo: 'NAO_ENCONTRADO' });
  return imagem(id);
}

/** ADMIN (retaguarda): qualquer imagem de anúncio, em base64 (a prévia não passa pela rota pública). */
export async function imagemParaAdmin(id) {
  const img = await imagem(id);
  return { mime: img.mime, base64: Buffer.from(img.dados).toString('base64') };
}

const invalido = (campo, mensagem, codigo = 'VALIDACAO', status = 400) =>
  new ErroHttp(status, mensagem, { codigo, detalhes: [{ campo, mensagem }] });

/** Confere imagem, loja de destino e período (o que o zod não vê). */
async function conferir({ imagemId, imagemVerticalId, destinoLojaId, inicio, fim }, db = prisma) {
  if (imagemId != null && !(await repo.imagemExiste(imagemId, db))) {
    throw invalido('imagemId', 'Envie a imagem de novo', 'IMAGEM_INVALIDA', 422);
  }
  if (imagemVerticalId != null && !(await repo.imagemExiste(imagemVerticalId, db))) {
    throw invalido('imagemVerticalId', 'Envie a imagem vertical de novo', 'IMAGEM_INVALIDA', 422);
  }
  if (destinoLojaId != null && !(await lojaRepo.buscarPorId(destinoLojaId, db))) {
    throw invalido('destinoLojaId', 'Loja não encontrada', 'LOJA_NAO_ENCONTRADA', 422);
  }
  if (inicio && fim && fim <= inicio) throw invalido('fim', 'O fim precisa ser depois do início');
}

/** Destino → colunas (os outros campos vão para null; o CHECK do banco exige um só). */
function colunasDoDestino({ destino, destinoLojaId, destinoUrl, destinoWhatsapp }) {
  if (destino === undefined) return {};
  const vazio = { destinoLojaId: null, destinoUrl: null, destinoWhatsapp: null };
  if (destino === 'LOJA') {
    if (destinoLojaId == null) throw invalido('destinoLojaId', 'Escolha a loja');
    return { ...vazio, destino, destinoLojaId };
  }
  if (destino === 'WHATSAPP') {
    if (!destinoWhatsapp) throw invalido('destinoWhatsapp', 'Informe o WhatsApp do anunciante');
    return { ...vazio, destino, destinoWhatsapp };
  }
  if (destino === 'NENHUM') return { ...vazio, destino };
  if (!destinoUrl) throw invalido('destinoUrl', 'Informe o link');
  return { ...vazio, destino, destinoUrl };
}

/**
 * No máximo 10 anúncios ativos no mesmo período (decisão do dono): conta os
 * ativos, não encerrados, cujo período cruza o deste. Trava única para dois
 * cadastros ao mesmo tempo não passarem do limite.
 */
async function conferirLimite(tx, { id, inicio, fim }, agora) {
  if (fim <= agora) return; // já encerrado: não ocupa lugar
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('anuncios-limite', 0))`;
  const outros = await repo.contarAtivosNoPeriodo({ semId: id, inicio, fim, agora }, tx);
  if (outros >= LIMITE_NO_AR) {
    throw new ErroHttp(409, `Já há ${LIMITE_NO_AR} anúncios ativos nesse período (o máximo). Desative um deles ou escolha outro período.`, {
      codigo: 'LIMITE_ANUNCIOS',
      detalhes: { limite: LIMITE_NO_AR },
    });
  }
}

export async function criar(dados, usuarioId, agora = new Date()) {
  const { destino, destinoLojaId, destinoUrl, destinoWhatsapp, ...resto } = dados;
  const colunas = colunasDoDestino({ destino, destinoLojaId, destinoUrl, destinoWhatsapp });
  await conferir({ ...dados, destinoLojaId: colunas.destinoLojaId });
  const a = await prisma.$transaction(async (tx) => {
    if (resto.ativo !== false) await conferirLimite(tx, { inicio: resto.inicio, fim: resto.fim }, agora);
    return repo.criar({ ...resto, ...colunas, criadoPorId: usuarioId }, tx);
  });
  return anuncioDaPlataforma(a, agora);
}

/** Alteração parcial. Trocou a imagem: a antiga é apagada (nenhum outro anúncio a usa). */
export async function alterar(id, dados, agora = new Date()) {
  const a = await prisma.$transaction(async (tx) => {
    const atual = await repo.buscar(id, tx);
    if (!atual) throw new ErroHttp(404, 'Anúncio não encontrado', { codigo: 'NAO_ENCONTRADO' });
    const { destino, destinoLojaId, destinoUrl, destinoWhatsapp, ...resto } = dados;
    const colunas = colunasDoDestino({ destino, destinoLojaId, destinoUrl, destinoWhatsapp });
    await conferir({
      imagemId: resto.imagemId,
      imagemVerticalId: resto.imagemVerticalId,
      destinoLojaId: colunas.destinoLojaId,
      inicio: resto.inicio ?? atual.inicio,
      fim: resto.fim ?? atual.fim,
    }, tx);
    // Ativou, ou mudou o período de um ativo: confere o limite de 10.
    const ficaAtivo = resto.ativo ?? atual.ativo;
    const mudouPeriodo = (resto.inicio && +resto.inicio !== +atual.inicio) || (resto.fim && +resto.fim !== +atual.fim);
    if (ficaAtivo && (!atual.ativo || mudouPeriodo)) {
      await conferirLimite(tx, { id, inicio: resto.inicio ?? atual.inicio, fim: resto.fim ?? atual.fim }, agora);
    }
    const salvo = await repo.atualizar(id, { ...resto, ...colunas }, tx);
    if (resto.imagemId != null && resto.imagemId !== atual.imagemId) await repo.apagarSoltas({ id: atual.imagemId }, tx);
    // Trocou ou tirou a vertical: a antiga sai (se nenhum anúncio usar).
    if (resto.imagemVerticalId !== undefined && atual.imagemVerticalId != null && resto.imagemVerticalId !== atual.imagemVerticalId) {
      await repo.apagarSoltas({ id: atual.imagemVerticalId }, tx);
    }
    return salvo;
  });
  return anuncioDaPlataforma(a, agora);
}
