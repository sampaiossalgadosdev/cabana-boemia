/**
 * Anúncio em tela cheia depois do pedido: preparado ainda no checkout (busca a
 * lista, sorteia o próximo da rodada da tela cheia e pré-carrega a imagem),
 * para aparecer na hora em que a tela "Pedido recebido" abre. Nada aqui pode
 * atrapalhar o pedido: qualquer falha = sem anúncio (a tela é pulada).
 */
import { Image } from 'expo-image';
import { BASE, buscarAnuncios } from './api.js';
import { anunciosParaMostrar, imagensDaTelaCheia, segundosDoX } from '../logica/anuncios.js';
import { gravarRodada, lerRodada, proximoDaRodada } from '../logica/rodada.js';

/** Preparação velha não serve (o anúncio pode ter saído do ar). */
const VALIDADE_MS = 10 * 60 * 1000;
/** Na tela "Pedido recebido", espera a preparação no máximo isto; depois pula o anúncio. */
const ESPERA_MAXIMA_MS = 2500;

let preparado = null; // { em, promessa }

async function preparar() {
  const { anuncios, telaCheia } = await buscarAnuncios(undefined, {});
  const lista = anunciosParaMostrar(anuncios, BASE);
  if (!lista.length) return null;
  const { id, estado } = proximoDaRodada(await lerRodada('TELA_CHEIA'), lista.map((a) => a.id));
  const anuncio = lista.find((a) => a.id === id);
  if (!anuncio) return null;
  // A vertical primeiro; se ela não carregar, a faixa 2:1; nenhuma = sem anúncio.
  for (const imagem of imagensDaTelaCheia(anuncio)) {
    const carregou = await Image.prefetch(imagem.url, 'memory-disk').catch(() => false);
    if (carregou) return { anuncio, imagem, estadoDaRodada: estado, segundos: segundosDoX(telaCheia) };
  }
  return null;
}

/** Começa a preparar (checkout, Pix, cartão). Repetir dentro da validade não busca de novo. */
export function prepararAnuncioTelaCheia() {
  if (preparado && Date.now() - preparado.em < VALIDADE_MS) return;
  preparado = { em: Date.now(), promessa: preparar().catch(() => null) };
}

/**
 * O anúncio para mostrar agora (ou null). Usa a preparação do checkout; sem ela
 * (o app reabriu direto no Pix, por exemplo), prepara agora. Cada preparação
 * serve a um pedido só.
 */
export async function escolherAnuncioTelaCheia() {
  prepararAnuncioTelaCheia();
  const { promessa } = preparado;
  preparado = null;
  const limite = new Promise((r) => setTimeout(() => r(null), ESPERA_MAXIMA_MS));
  return Promise.race([promessa, limite]);
}

/** O anúncio apareceu: a rodada da tela cheia anda (guardada no aparelho). */
export const confirmarExibido = (escolhido) => gravarRodada('TELA_CHEIA', escolhido.estadoDaRodada);
