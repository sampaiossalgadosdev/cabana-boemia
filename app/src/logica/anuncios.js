/**
 * Anúncios "Patrocinado" do app (GET /publico/anuncios). Sem React Native:
 * testado no Node.
 */
import { urlDaImagem } from './lojas.js';

/** Etiqueta que aparece em todo anúncio, sempre visível. */
export const ETIQUETA_ANUNCIO = 'Patrocinado';

const ehHttps = (url) => typeof url === 'string' && /^https:\/\/\S+$/.test(url);

/**
 * Para onde o toque leva: a página da loja no app, um link https (aberto fora
 * do app; o WhatsApp do anunciante chega como link wa.me com `whatsapp: true`)
 * ou nada ("só imagem"). Destino estranho (link sem https, loja sem slug) = null.
 * @returns {{ tipo: 'loja', caminho: string } | { tipo: 'link', url: string, whatsapp: boolean } | { tipo: 'nenhum' } | null}
 */
export function acaoDoAnuncio(anuncio) {
  const d = anuncio?.destino;
  if (d?.tipo === 'LOJA' && typeof d.slug === 'string' && /^[a-z0-9-]+$/.test(d.slug)) return { tipo: 'loja', caminho: `/loja/${d.slug}` };
  if (d?.tipo === 'LINK' && ehHttps(d.url)) return { tipo: 'link', url: d.url, whatsapp: d.whatsapp === true };
  if (d?.tipo === 'NENHUM') return { tipo: 'nenhum' };
  return null;
}

/**
 * Anúncios que dá para mostrar (imagem e destino válidos), com a URL completa
 * da imagem. `base` = base da API (a imagem vem como caminho relativo).
 */
export function anunciosParaMostrar(lista, base) {
  if (!Array.isArray(lista)) return [];
  return lista
    .map((a) => ({
      ...a,
      imagem: urlDaImagem(a?.imagemUrl, base),
      // Tela cheia: a vertical (9:16), se houver; sem ela, a faixa 2:1.
      imagemVertical: urlDaImagem(a?.imagemVerticalUrl, base),
      acao: acaoDoAnuncio(a),
    }))
    .filter((a) => a.id != null && a.imagem && a.acao);
}

/** O toque faz alguma coisa? ("só imagem" não.) */
export const anuncioTocavel = (a) => a?.acao?.tipo === 'loja' || a?.acao?.tipo === 'link';

/**
 * Toque (rápido) numa peça do carrossel: abre e conta o clique só no anúncio com destino. O "só
 * imagem" continua recebendo o toque (segurar o dedo pausa o carrossel, como nos outros), mas o
 * toque não abre nada nem conta clique. Devolve se abriu.
 */
export function tocarNoAnuncio(a, { contarClique, abrir }) {
  if (!anuncioTocavel(a)) return false;
  contarClique(a);
  abrir(a);
  return true;
}

/** Leitor de tela: "Patrocinado: Mercado do Zé. Abre o WhatsApp do anunciante." */
export function rotuloDoAnuncio(a) {
  const t = a.acao?.tipo;
  const destino =
    t === 'loja'
      ? ` Abre a loja ${a.destino.nome ?? ''}`.trimEnd() + '.'
      : t === 'link'
        ? a.acao.whatsapp
          ? ' Abre o WhatsApp do anunciante.'
          : ' Abre o site do anunciante.'
        : '';
  return `${ETIQUETA_ANUNCIO}: ${a.anunciante}.${destino}`;
}

/** Carrossel: passa para o próximo a cada 3 s (fixo, decisão do dono). */
export const CARROSSEL_AVANCO_MS = 3000;
/** Depois de o cliente arrastar, fica parado no anúncio por 15 s (fixo). */
export const CARROSSEL_PAUSA_ARRASTO_MS = 15000;

/**
 * Quanto esperar até passar para o próximo, ou null (não passa): parado com
 * o dedo em cima, com 0 ou 1 anúncio ou fora de vista (outra tela, app em
 * segundo plano, carrossel fora da tela, busca, leitor de tela). Depois de
 * arrastar, o que falta dos 15 s; senão 3 s.
 */
export function esperaDoCarrossel({ ativo, segurando, quantidade, arrastadoEm, agora }) {
  if (!ativo || segurando || quantidade < 2) return null;
  if (arrastadoEm != null) {
    const passou = agora - arrastadoEm;
    if (passou < CARROSSEL_PAUSA_ARRASTO_MS) return CARROSSEL_PAUSA_ARRASTO_MS - passou;
  }
  return CARROSSEL_AVANCO_MS;
}

/**
 * Um evento de rolagem do carrossel é arrasto do cliente? (Arrasto = 15 s parado no anúncio.)
 * - Android e iPhone: NUNCA pelo `onScroll`. O avanço automático, o encaixe no anúncio e a
 *   sequência crescendo no fim da rodada também rolam, e eram contados como arrasto (o carrossel
 *   parava 15 s a cada 2 ou 3 giros, nos testes no aparelho). Lá o dedo é percebido pelos eventos
 *   de arrastar (`onScrollBeginDrag`).
 * - Web (não tem os eventos de arrastar): rolagem com deslocamento, fora da janela do avanço
 *   automático (a janela vale até o fim, mesmo depois de chegar ao alvo: o encaixe rola de novo).
 * @param {{ web: boolean, x: number, ultimoX: number, auto: { ate: number } | null, agora: number }} e
 */
export function rolagemDoCliente({ web, x, ultimoX, auto, agora }) {
  if (!web) return false;
  if (Math.abs(x - ultimoX) < 1) return false;
  return !(auto && agora < auto.ate);
}

/**
 * Sequência do carrossel a partir da rodada: o que falta da rodada atual, com
 * a posição de cada um nela (para as bolinhas) e uma chave única (o mesmo
 * anúncio volta nas próximas rodadas).
 */
export function sequenciaDaRodada(estado, contador = { n: 0 }) {
  const base = estado.vistos.length;
  return estado.fila.map((id, i) => ({ id, pos: base + i, chave: `s${contador.n++}` }));
}

/** Tela cheia depois do pedido: segundos até o X (Configurações da plataforma; 1 a 15, padrão 3). */
export const TELA_CHEIA_SEGUNDOS_PADRAO = 3;
export function segundosDoX(telaCheia) {
  const n = telaCheia?.segundos;
  return Number.isInteger(n) && n >= 1 && n <= 15 ? n : TELA_CHEIA_SEGUNDOS_PADRAO;
}

/** Segundos que faltam para o X liberar (0 = liberado). */
export function faltaParaOX(inicioMs, agoraMs, segundos) {
  if (inicioMs == null) return segundos;
  return Math.max(0, Math.ceil((inicioMs + segundos * 1000 - agoraMs) / 1000));
}

/**
 * Ordem das imagens a tentar na tela cheia: a vertical primeiro (ocupa a tela),
 * depois a faixa 2:1. Cada uma: `{ url, vertical }`.
 */
export function imagensDaTelaCheia(anuncio) {
  const r = [];
  if (anuncio?.imagemVertical) r.push({ url: anuncio.imagemVertical, vertical: true });
  if (anuncio?.imagem) r.push({ url: anuncio.imagem, vertical: false });
  return r;
}

/** Botão embaixo da peça na tela cheia (null = só imagem). */
export function textoDaAcao(anuncio) {
  const a = anuncio?.acao;
  if (a?.tipo === 'loja') return 'Ver a loja';
  if (a?.tipo === 'link') return a.whatsapp ? 'Falar no WhatsApp' : 'Saiba mais';
  return null;
}
