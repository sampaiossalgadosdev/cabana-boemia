/**
 * Agora (stories das lojas) no app: regras puras (testadas). O dono posta pela área da loja (até 5
 * no ar, 24 h); o cliente vê o anel na logo, abre e pode denunciar.
 */
import { ErroApi } from '../lib/api.js';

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
