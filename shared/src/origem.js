/**
 * Origem do pedido, calculada pelo servidor a partir do que o pedido já guarda (canal e
 * retirada no balcão); nunca vem do cliente. Pura e testada. Usada pela API (lista da equipe,
 * fila de impressão, relatório), pelo PDV, pelo cupom e pela retaguarda.
 *
 * - APP: canal APP (o app manda `origem: 'APP'` desde o versionCode 5; os anteriores gravaram SITE).
 * - SITE: canal SITE.
 * - PDV_DELIVERY: canal WHATSAPP (lançado no PDV) com entrega, encomenda inclusive.
 * - PDV_BALCAO: canal WHATSAPP para retirar no balcão (hoje só existe na encomenda).
 * - SALAO: canal SALAO (comanda).
 */

export const ORIGENS = Object.freeze(['APP', 'SITE', 'PDV_DELIVERY', 'PDV_BALCAO', 'SALAO']);

/** Nome completo (detalhe do pedido, relatórios). */
export const NOME_ORIGEM = Object.freeze({
  APP: 'App',
  SITE: 'Site',
  PDV_DELIVERY: 'PDV – Delivery',
  PDV_BALCAO: 'PDV – Balcão/Retirada',
  SALAO: 'Salão',
});

/** Nome curto (selo da lista do PDV e cupom). */
export const NOME_ORIGEM_CURTO = Object.freeze({ ...NOME_ORIGEM, PDV_BALCAO: 'PDV – Balcão' });

/**
 * @param {{ canal?: string | null, retirarNoBalcao?: boolean | null } | null} pedido
 * @returns {'APP' | 'SITE' | 'PDV_DELIVERY' | 'PDV_BALCAO' | 'SALAO' | null} null = canal desconhecido
 */
export function origemDoPedido(pedido) {
  switch (pedido?.canal) {
    case 'APP':
      return 'APP';
    case 'SITE':
      return 'SITE';
    case 'WHATSAPP':
      return pedido.retirarNoBalcao ? 'PDV_BALCAO' : 'PDV_DELIVERY';
    case 'SALAO':
      return 'SALAO';
    default:
      return null;
  }
}

/** Nome da origem do pedido; canal desconhecido = o próprio canal. */
export function nomeDaOrigem(pedido, { curto = false } = {}) {
  const o = pedido?.origem && ORIGENS.includes(pedido.origem) ? pedido.origem : origemDoPedido(pedido);
  if (!o) return pedido?.canal ?? '';
  return (curto ? NOME_ORIGEM_CURTO : NOME_ORIGEM)[o];
}
