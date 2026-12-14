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

// ───────── Resultados (exibições e cliques) ─────────

/** Período máximo do relatório (o mesmo da API). */
export const MAX_DIAS_RESULTADOS = 366;

/** "2026-11-30" + n dias (UTC, sem fuso). */
const somarDias = (dia, n) => {
  const [a, m, d] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Padrão da tela: os últimos 30 dias até hoje (Brasília). */
export const periodoPadrao = (hoje) => ({ de: somarDias(hoje, -29), ate: hoje });

/** Erro do período antes de pedir (a API confere de novo). Vazio = ok. */
export function problemaDoPeriodo({ de, ate }) {
  if (!de || !ate) return 'Escolha o início e o fim';
  if (de > ate) return 'O início precisa ser antes do fim';
  const dias = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000 + 1;
  if (dias > MAX_DIAS_RESULTADOS) return `Escolha um período de até ${MAX_DIAS_RESULTADOS} dias`;
  return '';
}

/** Cliques ÷ exibições: "2,5%"; sem exibição = "—". */
export function taxaDeCliques({ exibicoes, cliques }) {
  if (!exibicoes) return '—';
  return `${((cliques / exibicoes) * 100).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

/** 12345 → "12.345". */
export const formatarNumero = (n) => Number(n ?? 0).toLocaleString('pt-BR');

/** Soma dos anúncios (linha "Total" da tabela). */
export function totalDosAnuncios(anuncios) {
  const soma = (campo) =>
    anuncios.reduce((t, a) => ({ exibicoes: t.exibicoes + a[campo].exibicoes, cliques: t.cliques + a[campo].cliques }), { exibicoes: 0, cliques: 0 });
  return { carrossel: soma('carrossel'), telaCheia: soma('telaCheia'), total: soma('total') };
}

// ───────── Imagem vertical da tela cheia (opcional) ─────────

/**
 * O que mandar sobre a vertical: `undefined` = não mexe (editar sem trocar),
 * o id da enviada agora, ou `null` = tirar. `escolha`: null (sem mudança),
 * `{ imagemId, imagemUrl }` (enviada agora) ou `{ removida: true }`.
 */
export function imagemVerticalParaApi(escolha) {
  if (!escolha) return undefined;
  if (escolha.removida) return null;
  return escolha.imagemId;
}

/** A vertical que aparece no formulário agora (null = nenhuma). */
export function verticalNaTela(escolha, anuncio) {
  if (escolha?.removida) return null;
  return escolha?.imagemUrl ?? anuncio?.imagemVerticalUrl ?? null;
}

/** Na lista: que imagem a tela cheia depois do pedido vai mostrar. */
export const textoDaTelaCheia = (a) => (a.imagemVerticalUrl ? 'Tela cheia: imagem vertical' : 'Tela cheia: faixa 2:1');

/**
 * Id da imagem pelo link dela (`/api/publico/anuncios/imagens/12` → 12). A rota pública só serve a
 * imagem de anúncio no ar: a retaguarda mostra as prévias pela rota do ADMIN (auditoria de 14/12/2026).
 */
export function idDaImagemDeAnuncio(url) {
  const m = /\/api\/publico\/anuncios\/imagens\/(\d+)$/.exec(String(url ?? ''));
  return m ? Number(m[1]) : null;
}
