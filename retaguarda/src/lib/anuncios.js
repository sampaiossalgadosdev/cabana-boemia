/**
 * Lógica pura da tela Anúncios (plataforma). Testada no Node.
 */
import { MENSAGEM_WHATSAPP_ANUNCIO, MENSAGEM_WHATSAPP_INVALIDO, formatarWhatsappDoAnuncio, numeroWhatsappDoAnuncio } from '@restaurante/shared/anuncios';

export { MENSAGEM_WHATSAPP_ANUNCIO };

/** Máximo de anúncios ativos no mesmo período (a API confere: 409 LIMITE_ANUNCIOS). */
export const LIMITE_ANUNCIOS = 10;

/** Opções do "Ao tocar no anúncio", com o WhatsApp primeiro (padrão do formulário). */
export const DESTINOS_ANUNCIO = [
  ['WHATSAPP', 'Abre o WhatsApp do anunciante'],
  ['LOJA', 'Abre uma loja do app'],
  ['LINK', 'Abre um link (https)'],
  ['NENHUM', 'Nada (só a imagem)'],
];

/** O que aparece na coluna "Destino" da lista. */
export function textoDoDestino(a) {
  if (a.destino === 'WHATSAPP') return `WhatsApp: ${formatarWhatsappDoAnuncio(a.destinoWhatsapp)}`;
  if (a.destino === 'LOJA') return `Loja: ${a.destinoLoja?.nome ?? ''}`;
  if (a.destino === 'NENHUM') return 'Só imagem (sem toque)';
  return a.destinoUrl ?? '';
}

/** Erro do campo WhatsApp antes de mandar (a API confere de novo). Vazio = ok. */
export function problemaDoWhatsapp(texto) {
  if (!String(texto ?? '').trim()) return 'Informe o WhatsApp do anunciante';
  return numeroWhatsappDoAnuncio(texto) ? '' : MENSAGEM_WHATSAPP_INVALIDO;
}

/** Valor do campo ao abrir um anúncio para editar: o número formatado. */
export const whatsappParaCampo = (numero) => (numero ? formatarWhatsappDoAnuncio(numero) : '');
