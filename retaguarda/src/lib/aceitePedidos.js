/**
 * Aceite dos pedidos do app e do site, por loja (só o ADMIN muda, em Lojas; vale para os pedidos
 * novos). AUTOMATICO: entra aceito e imprime na hora (como sempre). MANUAL: chega no PDV esperando
 * "Aceitar" ou "Recusar"; 15 min sem resposta = cancelado sozinho.
 */
export const ACEITE_PEDIDOS = { AUTOMATICO: 'Automático', MANUAL: 'Manual (a loja aceita ou recusa no PDV)' };

/** Versão do PDV que tem o "Aceitar pedido" e o "Recusar pedido". */
export const PDV_DO_ACEITE_MANUAL = '0.3.23';

/** Texto de ajuda do campo. */
export function ajudaDoAceite(valor) {
  if (valor === 'MANUAL') {
    return (
      'O pedido chega no PDV esperando o aceite; a loja tem 15 minutos para aceitar ou recusar (com o motivo), ' +
      `senão ele é cancelado sozinho. Exige o Taaki PDV ${PDV_DO_ACEITE_MANUAL} na loja. Vale para os pedidos novos.`
    );
  }
  return 'O pedido entra aceito e já imprime, como sempre.';
}

/** "aceite manual" na lista de lojas (null no automático). */
export const etiquetaDoAceite = (loja) => (loja?.aceitePedidos === 'MANUAL' ? 'aceite manual' : null);
