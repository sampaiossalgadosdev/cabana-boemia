/**
 * Agora (stories das lojas) no app: regras puras (testadas). O dono posta pela área da loja (até 5
 * no ar, 24 h); o cliente vê o anel na logo, abre e pode denunciar.
 */
import { ErroApi } from '../lib/api.js';
import { gravarTexto, lerTexto } from './armazenamento.js';

/** Quanto tempo cada foto fica na tela antes de passar para a próxima. */
export const TEMPO_POR_FOTO_MS = 5000;
/** Limites da foto enviada (a API confere de novo: 600 KB). */
export const LARGURA_MAX = 1080;
export const ALTURA_MAX = 1920;
export const TAMANHO_MAX = 600 * 1024;
/** Qualidades tentadas no JPEG até caber; depois, reduz o tamanho e tenta de novo. */
export const QUALIDADES = [0.8, 0.7, 0.6, 0.5, 0.4];

/**
 * Tamanho final da foto: cabe em 1080 × 1920 mantendo a proporção (nunca aumenta).
 * @returns {{ largura: number, altura: number, reduzir: boolean }}
 */
export function tamanhoReduzido(largura, altura, { maxLargura = LARGURA_MAX, maxAltura = ALTURA_MAX } = {}) {
  if (!(largura > 0) || !(altura > 0)) return { largura: maxLargura, altura: maxAltura, reduzir: false };
  const escala = Math.min(1, maxLargura / largura, maxAltura / altura);
  return { largura: Math.round(largura * escala), altura: Math.round(altura * escala), reduzir: escala < 1 };
}

export const MOTIVOS_DENUNCIA = [
  { id: 'IMPROPRIO', nome: 'Conteúdo impróprio' },
  { id: 'ENGANOSO', nome: 'Enganoso ou falso' },
  { id: 'OFENSIVO', nome: 'Ofensivo' },
  { id: 'OUTRO', nome: 'Outro motivo' },
];

/** "agora" | "há 5 min" | "há 3 h" (desde quando a foto foi postada). */
export function tempoDesde(criadoEm, agora = new Date()) {
  const min = Math.max(0, Math.floor((agora - new Date(criadoEm)) / 60000));
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  return `há ${Math.floor(min / 60)} h`;
}

/** Próxima foto (null = acabou: fecha o visualizador). */
export const proximaFoto = (indice, total) => (indice + 1 < total ? indice + 1 : null);
/** Foto anterior (fica na primeira). */
export const fotoAnterior = (indice) => Math.max(0, indice - 1);
/** Toque à esquerda: volta uma foto; na primeira, recomeça a mesma do início. */
export const aoVoltar = (indice) => (indice > 0 ? { indice: indice - 1, recomecar: false } : { indice: 0, recomecar: true });
/**
 * Segurar o dedo por mais que isto é pausa (não toque): ao soltar, a foto continua de onde parou,
 * sem passar nem voltar. O toque rápido passa (metade direita) ou volta (metade esquerda).
 */
export const SEGURAR_PARA_PAUSAR_MS = 250;

/** Mensagem do erro ao postar, para a tela. */
export function mensagemAoPostar(erro) {
  if (erro instanceof ErroApi) {
    if (erro.codigo === 'LIMITE_AGORA') return erro.message;
    if (erro.codigo === 'IMAGEM_GRANDE') return 'A foto ficou grande demais mesmo reduzida. Tente outra foto.';
    if (erro.codigo === 'IMAGEM_INVALIDA') return 'Use uma foto JPEG ou PNG.';
    return erro.message;
  }
  if (erro?.name === 'TypeError') return 'Sem conexão. Confira a internet e tente de novo.';
  return erro?.message || 'Não foi possível postar a foto.';
}

/** Textos das permissões negadas (a galeria do sistema não precisa de permissão; a câmera, sim). */
export const TEXTO_CAMERA_NEGADA =
  'Sem acesso à câmera o app não consegue tirar a foto. Você pode liberar nas configurações do celular ou escolher uma foto da galeria.';
export const TEXTO_GALERIA_NEGADA = 'Sem acesso às fotos o app não consegue escolher uma imagem. Você pode liberar nas configurações do celular.';

/** "1 de 5 no ar" para o dono (o limite vem da API). */
export const textoDoLimite = (quantidade, limite = 5) => `${quantidade} de ${limite} no ar`;

/** "Postado agora" | "Postado há 5 min" | "Postado há 3 h" (lista do dono). */
export const textoPostado = (criadoEm, agora = new Date()) => `Postado ${tempoDesde(criadoEm, agora)}`;

/** "Sai do ar em 21 h" | "em 40 min" | "em menos de 1 min" (lista do dono). */
export function textoSaiDoAr(expiraEm, agora = new Date()) {
  const min = Math.floor((new Date(expiraEm) - agora) / 60000);
  if (min < 1) return 'Sai do ar em menos de 1 min';
  if (min < 60) return `Sai do ar em ${min} min`;
  return `Sai do ar em ${Math.floor(min / 60)} h`;
}

/** "Nenhuma visualização" | "1 visualização" | "12 visualizações" (leitor de tela e lista do dono). */
export function textoVisualizacoes(n) {
  const total = Number.isInteger(n) && n > 0 ? n : 0;
  if (total === 0) return 'Nenhuma visualização';
  return total === 1 ? '1 visualização' : `${total} visualizações`;
}

// ───── Visualizações (decisão do dono, 2026-12-13): uma por aparelho, só o total, só o dono vê ─────

/** Depois de quanto tempo na tela (com a imagem carregada) a foto conta como vista. */
export const TEMPO_PARA_CONTAR_MS = 1000;
/** O aparelho lembra o que já contou (a foto fica 24 h no ar; com folga). */
export const CHAVE_VISTOS = 'delivery-abatia:agora:vistos:v1';
export const GUARDA_VISTO_MS = 26 * 60 * 60 * 1000;

/** Tira do registro do aparelho o que já saiu do ar (e o que não é data válida). */
export function vistosValidos(mapa, agora = Date.now()) {
  const fora = {};
  if (!mapa || typeof mapa !== 'object') return fora;
  for (const [id, quando] of Object.entries(mapa)) {
    if (Number.isFinite(quando) && agora - quando < GUARDA_VISTO_MS && quando <= agora) fora[id] = quando;
  }
  return fora;
}

const contando = new Set();

/**
 * Conta a visualização da foto uma vez por aparelho: só manda se ainda não contou; grava no
 * aparelho só depois que a API recebeu (sem rede, tenta de novo na próxima vez que a foto aparecer).
 * Nada de quem viu vai para a API. Nunca lança.
 * @param {{ enviar: (id: number) => Promise<unknown>, storage?: object, agora?: number }} opcoes
 * @returns {Promise<boolean>} se mandou agora
 */
export async function contarVisualizacao(id, { enviar, storage, agora = Date.now() } = {}) {
  const chave = String(id);
  if (contando.has(chave)) return false;
  contando.add(chave);
  try {
    let mapa = {};
    try {
      mapa = JSON.parse((await lerTexto(CHAVE_VISTOS, storage)) ?? '{}');
    } catch {
      mapa = {};
    }
    mapa = vistosValidos(mapa, agora);
    if (mapa[chave]) return false;
    try {
      await enviar(id);
    } catch {
      return false;
    }
    mapa[chave] = agora;
    await gravarTexto(CHAVE_VISTOS, JSON.stringify(mapa), storage);
    return true;
  } finally {
    contando.delete(chave);
  }
}

// ───── Ocultar o Agora de uma loja (pedido do dono, 2026-12-15; diretriz 1.2 da App Store) ─────

/**
 * Lojas cujo Agora o cliente ocultou neste aparelho (os slugs). Fica só no aparelho: a API não sabe
 * nem guarda. Oculta = sem o anel e sem abrir as fotos; a loja e o cardápio continuam normais.
 */
export const CHAVE_OCULTAS = 'delivery-abatia:agora:ocultas:v1';

/** Lista válida de slugs (sem repetir); qualquer outra coisa vira lista vazia. */
export function ocultasValidas(valor) {
  if (!Array.isArray(valor)) return [];
  return [...new Set(valor.filter((s) => typeof s === 'string' && s.length > 0 && s.length <= 80))];
}

export async function lerOcultas(storage) {
  try {
    return ocultasValidas(JSON.parse((await lerTexto(CHAVE_OCULTAS, storage)) ?? '[]'));
  } catch {
    return [];
  }
}

/** Oculta (`ocultar` true) ou volta a mostrar o Agora da loja; devolve a lista nova, já gravada. */
export async function definirOculta(slug, ocultar, { storage } = {}) {
  const atuais = await lerOcultas(storage);
  const novas = ocultar ? ocultasValidas([...atuais, slug]) : atuais.filter((s) => s !== slug);
  await gravarTexto(CHAVE_OCULTAS, JSON.stringify(novas), storage);
  return novas;
}

/** O anel aparece? A loja tem foto no ar e o cliente não ocultou o Agora dela. */
export const agoraVisivel = (temAgora, slug, ocultas) => Boolean(temAgora) && !(ocultas ?? []).includes(slug);
