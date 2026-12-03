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
    .map((a) => ({ ...a, imagem: urlDaImagem(a?.imagemUrl, base), acao: acaoDoAnuncio(a) }))
    .filter((a) => a.id != null && a.imagem && a.acao);
}

/** O toque faz alguma coisa? ("só imagem" não.) */
export const anuncioTocavel = (a) => a?.acao?.tipo === 'loja' || a?.acao?.tipo === 'link';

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
