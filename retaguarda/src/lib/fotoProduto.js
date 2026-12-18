/**
 * Foto do produto enviada do computador. A API aceita PNG, JPEG ou WebP de até 500 KB; aqui a
 * foto escolhida (às vezes do celular, com vários MB) é reduzida antes de enviar: lado maior
 * até 1600 px e JPEG com qualidade caindo até caber. Foto que já cabe vai como está.
 */
import { MAX_LOGO_BYTES, TIPOS_LOGO } from './imagem.js';

export const MAX_FOTO_BYTES = MAX_LOGO_BYTES;
/** Lado maior da foto enviada (o app mostra no máximo a largura do celular). */
export const LADO_MAXIMO_FOTO = 1600;
/** Arquivo escolhido maior que isto nem é aberto (foto de câmera fica bem abaixo). */
export const MAX_ARQUIVO_ESCOLHIDO = 25 * 1024 * 1024;
const QUALIDADES = [0.85, 0.75, 0.65, 0.55, 0.45];
const ENCOLHER = 0.8;
const LADO_MINIMO = 200;

/** Problema do arquivo escolhido antes de abrir, ou null. */
export function problemaDaFoto(arquivo) {
  if (!TIPOS_LOGO.includes(arquivo?.type)) return 'Use uma imagem PNG, JPEG ou WebP.';
  if (arquivo.size > MAX_ARQUIVO_ESCOLHIDO) return 'Essa imagem é grande demais (mais de 25 MB).';
  return null;
}

/** Tamanho que cabe em `maximo` × `maximo` mantendo a proporção (nunca amplia). */
export function tamanhoParaCaber(largura, altura, maximo = LADO_MAXIMO_FOTO) {
  const escala = Math.min(1, maximo / Math.max(largura, altura));
  return { largura: Math.max(1, Math.round(largura * escala)), altura: Math.max(1, Math.round(altura * escala)) };
}

/**
 * Devolve o arquivo a enviar (o próprio, se já cabe, ou um JPEG reduzido de até 500 KB).
 * `abrir(arquivo)` → { largura, altura, desenho } e `codificar(desenho, largura, altura, qualidade)`
 * → Blob são do navegador; os testes passam os seus.
 */
export async function prepararFoto(arquivo, { abrir = abrirNoNavegador, codificar = codificarNoNavegador } = {}) {
  const imagem = await abrir(arquivo);
  try {
    if (arquivo.size <= MAX_FOTO_BYTES && Math.max(imagem.largura, imagem.altura) <= LADO_MAXIMO_FOTO) return arquivo;
    let { largura, altura } = tamanhoParaCaber(imagem.largura, imagem.altura);
    for (;;) {
      for (const q of QUALIDADES) {
        const blob = await codificar(imagem.desenho, largura, altura, q);
        if (blob.size <= MAX_FOTO_BYTES) return blob;
      }
      if (Math.max(largura, altura) * ENCOLHER < LADO_MINIMO) {
        throw new Error('Não foi possível reduzir a foto para 500 KB. Tente outra imagem.');
      }
      largura = Math.max(1, Math.round(largura * ENCOLHER));
      altura = Math.max(1, Math.round(altura * ENCOLHER));
    }
  } finally {
    imagem.desenho?.close?.();
  }
}

async function abrirNoNavegador(arquivo) {
  try {
    const desenho = await createImageBitmap(arquivo, { imageOrientation: 'from-image' });
    return { largura: desenho.width, altura: desenho.height, desenho };
  } catch {
    throw new Error('Não foi possível abrir essa imagem. Use uma foto PNG, JPEG ou WebP.');
  }
}

function codificarNoNavegador(desenho, largura, altura, qualidade) {
  const tela = document.createElement('canvas');
  tela.width = largura;
  tela.height = altura;
  const g = tela.getContext('2d');
  // Fundo branco: a parte transparente de um PNG viraria preta no JPEG (o app mostra a foto no branco).
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, largura, altura);
  g.imageSmoothingQuality = 'high';
  g.drawImage(desenho, 0, 0, largura, altura);
  return new Promise((resolve, reject) =>
    tela.toBlob((b) => (b ? resolve(b) : reject(new Error('Não foi possível preparar a foto.'))), 'image/jpeg', qualidade),
  );
}
