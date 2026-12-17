/**
 * Divisão do dinheiro do pedido entre a loja, a plataforma e o entregador (pagamento
 * online com Mercado Pago, Split 1:1). Pura e testada; a API decide o valor oficial.
 * Decisões em docs/pagamento-online.md (2, 4, 12, 16 e as da Etapa 2).
 *
 * - Loja PROPRIO (motoboy da loja): a taxa é da loja; nada vai à plataforma.
 *   Campanha da primeira compra: o cliente não paga a taxa e ela vira CRÉDITO da loja.
 * - Loja PLATAFORMA (entregador do Taaki): a taxa é da plataforma (o split do Mercado Pago leva a
 *   taxa inteira para a conta do Taaki), dividida entre o entregador (o percentual da configuração
 *   da plataforma, `ConfiguracaoPlataforma.percentualEntregador`, padrão 100; meio para cima) e o
 *   resto para a plataforma, mesmo com frete grátis. O percentual só decide essa divisão interna.
 *   Frete grátis da loja: a loja paga a taxa cheia. Campanha: a plataforma paga (zero da loja).
 * - Os dois frete grátis no mesmo pedido: vale o da loja e a campanha não é consumida.
 * - Desconto no frete de outra cidade (`descontoFreteTaakiCentavos`, pago pelo Taaki): só sem frete
 *   grátis e nunca mais que a taxa. O cliente paga a taxa menos o desconto; o entregador continua com
 *   a divisão da taxa CHEIA; a loja PLATAFORMA deve a taxa menos o desconto; a loja PROPRIO recebe o
 *   desconto de crédito. A campanha é o mesmo caso com a taxa inteira paga pelo Taaki.
 * - Trava: o que a loja deve à plataforma passa de 50% do valor cobrado do cliente? O split
 *   leva só 50% (arredondado para baixo) e o resto vira débito da loja no livro-razão
 *   (TAXA_ENTREGA_COMPLEMENTO), com alerta para o ADMIN.
 *
 * Esta função não escolhe entre taxa por km e da área: recebe a taxa já resolvida e a origem.
 */

import { ganhouFreteGratis } from './frete.js';

export const MODOS_ENTREGA = Object.freeze(['PLATAFORMA', 'PROPRIO']);
export const ORIGENS_TAXA = Object.freeze(['KM', 'AREA', 'TABELA_TAAKI']);
/** Parte da taxa que fica com o entregador da plataforma (%), quando a configuração não informa. */
export const PERCENTUAL_ENTREGADOR_PADRAO = 100;
/** Teto do valor da plataforma no split, em % do valor cobrado do cliente. */
export const LIMITE_SPLIT_PERCENTUAL = 50;

const inteiroNaoNegativo = (v) => Number.isInteger(v) && v >= 0;

/**
 * Taxa cheia dividida entre o entregador (o percentual, meio para cima) e a plataforma (o resto):
 * a soma bate sempre com a taxa.
 * @param {number} taxaCentavos
 * @param {number} [percentualEntregador] inteiro de 0 a 100
 * @returns {{ entregadorCentavos: number, plataformaCentavos: number }}
 */
export function dividirTaxaEntrega(taxaCentavos, percentualEntregador = PERCENTUAL_ENTREGADOR_PADRAO) {
  if (!inteiroNaoNegativo(taxaCentavos)) throw new RangeError('taxa inválida');
  if (!Number.isInteger(percentualEntregador) || percentualEntregador < 0 || percentualEntregador > 100) {
    throw new RangeError('percentual do entregador inválido');
  }
  const entregadorCentavos = Math.floor((taxaCentavos * percentualEntregador + 50) / 100);
  return { entregadorCentavos, plataformaCentavos: taxaCentavos - entregadorCentavos };
}

/**
 * @param {{
 *   subtotalCentavos: number,           // itens
 *   descontoCentavos?: number,          // desconto da loja (PDV); padrão 0
 *   modoEntrega: 'PLATAFORMA' | 'PROPRIO',
 *   comEntrega?: boolean,               // false = retirada no balcão (sem taxa nem entregador); padrão true
 *   taxaEntregaCentavos: number,        // taxa cheia já resolvida (km ou área)
 *   origemTaxa?: 'KM' | 'AREA' | 'TABELA_TAAKI', // obrigatória em PLATAFORMA com entrega
 *   percentualEntregador?: number,      // parte do entregador na taxa (%); padrão 100
 *   freteGratisLoja?: { minimoCentavos: number } | null,  // freteGratisDaConfig(loja, { canal })
 *   campanhaElegivel?: boolean,         // primeira compra: telefone verificado, app, sem uso nem reserva
 *   descontoFreteTaakiCentavos?: number, // desconto no frete de outra cidade (o Taaki paga); padrão 0
 * }} entrada
 * @returns {{
 *   taxaCheiaCentavos: number,
 *   taxaCobradaCentavos: number,
 *   valorCobradoCentavos: number,
 *   origemFreteGratis: 'NENHUM' | 'LOJA' | 'CAMPANHA',
 *   consumirCampanha: boolean,
 *   origemTaxaEntrega: 'KM' | 'AREA' | 'TABELA_TAAKI' | null,
 *   valorEntregadorCentavos: number | null,
 *   valorPlataformaEntregaCentavos: number | null,
 *   devidoPelaLojaCentavos: number,
 *   valorPlataformaSplitCentavos: number,
 *   complementoLojaCentavos: number,
 *   alertaAdmin: boolean,
 *   creditoLojaCentavos: number,
 * }}
 *   `devidoPelaLojaCentavos`: tudo que a loja deve à plataforma pelo pedido. No pagamento
 *   online, `valorPlataformaSplitCentavos` vai no split (0 = omitir o campo) e
 *   `complementoLojaCentavos` vai para o livro-razão; pago na entrega, o livro-razão
 *   recebe o devido inteiro. `creditoLojaCentavos`: a plataforma deve à loja.
 */
export function calcularSplit({
  subtotalCentavos,
  descontoCentavos = 0,
  modoEntrega,
  comEntrega = true,
  taxaEntregaCentavos,
  origemTaxa,
  percentualEntregador = PERCENTUAL_ENTREGADOR_PADRAO,
  freteGratisLoja = null,
  campanhaElegivel = false,
  descontoFreteTaakiCentavos = 0,
}) {
  if (!inteiroNaoNegativo(subtotalCentavos)) throw new RangeError('subtotal inválido');
  if (!inteiroNaoNegativo(descontoCentavos)) throw new RangeError('desconto inválido');
  if (!MODOS_ENTREGA.includes(modoEntrega)) throw new RangeError('modo de entrega inválido');
  const taxaCheia = comEntrega ? taxaEntregaCentavos : 0;
  if (!inteiroNaoNegativo(taxaCheia)) throw new RangeError('taxa inválida');
  const plataforma = modoEntrega === 'PLATAFORMA' && comEntrega;
  if (plataforma && !ORIGENS_TAXA.includes(origemTaxa)) throw new RangeError('origem da taxa inválida');
  if (!inteiroNaoNegativo(descontoFreteTaakiCentavos)) throw new RangeError('desconto no frete inválido');

  // Frete grátis só existe com taxa a perdoar. O da loja vence a campanha (que fica para depois).
  let origemFreteGratis = 'NENHUM';
  if (comEntrega && taxaCheia > 0) {
    if (ganhouFreteGratis(subtotalCentavos, freteGratisLoja)) origemFreteGratis = 'LOJA';
    else if (campanhaElegivel) origemFreteGratis = 'CAMPANHA';
  }
  // Desconto no frete de outra cidade: só sem frete grátis (o grátis vence e o desconto não é usado).
  const descontoFrete = comEntrega && origemFreteGratis === 'NENHUM' ? Math.min(descontoFreteTaakiCentavos, taxaCheia) : 0;
  const taxaCobrada = origemFreteGratis === 'NENHUM' ? taxaCheia - descontoFrete : 0;
  const valorCobrado = subtotalCentavos + taxaCobrada - descontoCentavos;
  if (valorCobrado < 0) throw new RangeError('desconto maior que o valor do pedido');

  const divisao = plataforma ? dividirTaxaEntrega(taxaCheia, percentualEntregador) : null;
  // Quanto da taxa o Taaki paga: a taxa inteira na campanha, o desconto no frete, ou nada.
  const freteTaaki = origemFreteGratis === 'CAMPANHA' ? taxaCheia : descontoFrete;
  // Entregador da plataforma: a loja deve a taxa cheia menos o que o Taaki paga.
  const devido = plataforma ? taxaCheia - freteTaaki : 0;
  // Trava: o split nunca leva mais que 50% do valor cobrado (o resto, a loja deve no livro-razão).
  const teto = Math.floor((valorCobrado * LIMITE_SPLIT_PERCENTUAL) / 100);
  const noSplit = Math.min(devido, teto);
  const complemento = devido - noSplit;

  return {
    taxaCheiaCentavos: taxaCheia,
    taxaCobradaCentavos: taxaCobrada,
    valorCobradoCentavos: valorCobrado,
    origemFreteGratis,
    consumirCampanha: origemFreteGratis === 'CAMPANHA',
    origemTaxaEntrega: plataforma ? origemTaxa : null,
    valorEntregadorCentavos: divisao ? divisao.entregadorCentavos : null,
    valorPlataformaEntregaCentavos: divisao ? divisao.plataformaCentavos : null,
    devidoPelaLojaCentavos: devido,
    valorPlataformaSplitCentavos: noSplit,
    complementoLojaCentavos: complemento,
    alertaAdmin: complemento > 0,
    // O desconto no frete aplicado é `taxaCheiaCentavos - taxaCobradaCentavos` (sem frete grátis).
    creditoLojaCentavos: !plataforma ? freteTaaki : 0,
  };
}
