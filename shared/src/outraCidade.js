/**
 * Regras de OUTRA CIDADE (a cidade do bairro não é a da loja; lote das cidades, 2026-12-20) e o
 * desconto no frete para elas. Regras puras, iguais na API, no app, no PDV e nos testes. O "bairro"
 * aqui traz `outraCidade` (calculado pela API: a cidade do bairro é outra que a da loja) e `cidade`
 * (o nome da cidade).
 *
 * - Loja HÍBRIDA: outra cidade = só pagamento pelo app (Pix ou cartão); bairro da cidade da loja =
 *   só pagamento na entrega; retirada = todas as formas. O PDV lança como quiser.
 * - O frete grátis da loja não vale em outra cidade (em nenhum modo), a não ser com a opção da loja.
 * - Desconto no frete (pago pelo Taaki): só no app, só em outra cidade, nas N primeiras compras do
 *   telefone verificado, nunca mais que a taxa.
 */
import { formatarDinheiro } from './cupom.js';

/** Loja HÍBRIDA, outra cidade: a mensagem do pagamento na entrega recusado (app 4 = SITE: atualizar o app). */
export const textoSoOnline = (cidade, canal) =>
  `Para ${cidade}, o pagamento é só pelo app (Pix ou cartão).${canal === 'SITE' ? ' Atualize o app para pagar pelo app.' : ''}`;

/** Loja HÍBRIDA, bairro da cidade: a mensagem do pagamento pelo app recusado. */
export const TEXTO_SO_NA_ENTREGA = 'Nesta loja o pagamento é na entrega.';

/**
 * Formas que o cliente pode escolher na loja pelo endereço. Só a loja HÍBRIDA muda: outra cidade =
 * sem pagamento na entrega; bairro da cidade da loja = sem pagamento pelo app. Retirada (sem bairro) e as
 * outras lojas: as formas de sempre.
 * @param {{ naEntrega: string[], online: string[] }} formas
 */
export function formasPorEndereco(formas, { modoEntrega, bairro }) {
  if (modoEntrega !== 'HIBRIDO' || !bairro) return formas;
  return bairro.outraCidade ? { ...formas, naEntrega: [] } : { ...formas, online: [] };
}

/**
 * O pagamento escolhido vale na loja pelo endereço? `{ codigo, mensagem }` ou null. Só a loja
 * HÍBRIDA, pedido do cliente (app/site) com entrega e não pago no balcão.
 */
export function problemaNoPagamentoPorEndereco({ modoEntrega, bairro, canal, pagamentoOnline, pagoAgora = false }) {
  if (modoEntrega !== 'HIBRIDO' || !bairro || pagoAgora || !['APP', 'SITE'].includes(canal)) return null;
  if (bairro.outraCidade && !pagamentoOnline) {
    return { codigo: 'SOMENTE_ONLINE_OUTRA_CIDADE', mensagem: textoSoOnline(bairro.cidade ?? bairro.nome, canal) };
  }
  if (!bairro.outraCidade && pagamentoOnline) return { codigo: 'SOMENTE_NA_ENTREGA', mensagem: TEXTO_SO_NA_ENTREGA };
  return null;
}

/** O frete grátis da loja vale no bairro? Outra cidade: só com a opção da loja. */
export const freteGratisValeNoBairro = (loja, bairro) => !bairro?.outraCidade || Boolean(loja?.freteGratisOutraCidade);

// ───────── Desconto no frete (outra cidade) ─────────

/** Faixas da configuração do ADMIN. */
export const DESCONTO_FRETE_MAX_CENTAVOS = 10_000;
export const DESCONTO_FRETE_COMPRAS_MAX = 20;

export const regraDoDescontoValida = (r) =>
  Number.isInteger(r?.valorCentavos) &&
  r.valorCentavos >= 1 &&
  r.valorCentavos <= DESCONTO_FRETE_MAX_CENTAVOS &&
  Number.isInteger(r?.compras) &&
  r.compras >= 1 &&
  r.compras <= DESCONTO_FRETE_COMPRAS_MAX;

/** "Desconto no frete (1ª de 2 compras)". */
export const nomeDoDescontoFrete = (compra, compras) => `Desconto no frete (${compra}ª de ${compras} compra${compras === 1 ? '' : 's'})`;

/** "Desconto no frete: R$ 5,00 nas 2 primeiras compras" (para a tela do ADMIN). */
export const resumoDoDescontoFrete = (r) =>
  `Desconto no frete: ${formatarDinheiro(r.valorCentavos)} ${r.compras === 1 ? 'na primeira compra' : `nas ${r.compras} primeiras compras`}`;
