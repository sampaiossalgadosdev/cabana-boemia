/**
 * Regras puras dos anúncios do app (carrossel "Patrocinado" e tela cheia
 * depois do pedido), usadas pela API, pela retaguarda e pelo app.
 */
import { dddValido } from './telefone.js';

/** Mensagem que já vem escrita quando o cliente toca num anúncio com WhatsApp. */
export const MENSAGEM_WHATSAPP_ANUNCIO = 'Vi seu anúncio no Taaki Delivery';

export const MENSAGEM_WHATSAPP_INVALIDO = 'Informe o WhatsApp com DDD, ex.: (43) 99999-0000, ou um link wa.me';

/** Só dígitos com o 55: DDD + 8 ou 9 dígitos (fixo também: WhatsApp Business). */
function digitosDoNumero(valor) {
  let d = String(valor ?? '').replace(/\D/g, '');
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (!/^55\d{10,11}$/.test(d) || !dddValido(d.slice(2, 4))) return null;
  return d;
}

/**
 * Número do WhatsApp do anunciante, a partir do que o ADMIN digitou: o número
 * (com ou sem formatação, com ou sem o 55) ou um link pronto do WhatsApp
 * (wa.me/5543..., api.whatsapp.com/send?phone=..., web.whatsapp.com/send?phone=...).
 * Devolve só os dígitos com o 55 ("5543999990000") ou null. Link de outro
 * site, número de outro país ou DDD inexistente = null.
 */
export function numeroWhatsappDoAnuncio(texto) {
  const t = String(texto ?? '').trim();
  if (!t) return null;
  if (/[a-z]/i.test(t)) {
    let url;
    try {
      url = new URL(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'wa.me') return digitosDoNumero(url.pathname.replace(/^\/+/, '').split('/')[0]);
    if (host === 'api.whatsapp.com' || host === 'web.whatsapp.com' || host === 'whatsapp.com') {
      return digitosDoNumero(url.searchParams.get('phone'));
    }
    return null;
  }
  return digitosDoNumero(t);
}

/** Link que o app abre: wa.me com a mensagem pronta. */
export function linkWhatsappDoAnuncio(numero) {
  return `https://wa.me/${numero}?text=${encodeURIComponent(MENSAGEM_WHATSAPP_ANUNCIO)}`;
}

/** "5543999990000" → "(43) 99999-0000"; "554333330000" → "(43) 3333-0000". */
export function formatarWhatsappDoAnuncio(numero) {
  const d = String(numero ?? '').replace(/^55/, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return String(numero ?? '');
}
