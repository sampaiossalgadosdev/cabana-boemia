/**
 * Tela "Pagamento dos entregadores" (entregadores do Taaki, Etapa 4): textos e regras puras do
 * fechamento diário (03:00 a 03:00) e da visão do Taaki. O Pix é manual: a tela só mostra e registra.
 */
import { formatarReais } from './dinheiro.js';

export const NOME_STATUS = {
  AGUARDANDO_PAGAMENTO: 'Aguardando pagamento',
  PAGO: 'Pago',
  SEM_PAGAMENTO: 'Sem pagamento',
};

export const CLASSE_STATUS = {
  AGUARDANDO_PAGAMENTO: 'etiqueta etiqueta--aviso',
  PAGO: 'etiqueta etiqueta--ok',
  SEM_PAGAMENTO: 'etiqueta',
};

/** Explicação do período de um dia. */
export function periodoDoDia(dia) {
  const [a, m, d] = dia.split('-').map(Number);
  const prox = new Date(Date.UTC(a, m - 1, d + 1));
  const dd = (n) => String(n).padStart(2, '0');
  return `De ${dd(d)}/${dd(m)} às 03:00 até ${dd(prox.getUTCDate())}/${dd(prox.getUTCMonth() + 1)} às 03:00`;
}

/** Saldo do fechamento em palavras. */
export function textoDoSaldo(f) {
  if (f.saldoCentavos > 0) return `A pagar ${formatarReais(f.saldoCentavos)}`;
  if (f.saldoCentavos < 0) return `Negativo ${formatarReais(-f.saldoCentavos)} (passa para o próximo)`;
  return 'Nada a pagar';
}

/** Pode marcar como pago? Só o que aguarda pagamento (saldo positivo). */
export const podeMarcarPago = (f) => f.status === 'AGUARDANDO_PAGAMENTO';

/** Texto da confirmação do "Marcar como pago". */
export function textoConfirmarPago(f) {
  return `Confirma que você fez o Pix de ${formatarReais(f.saldoCentavos)} para ${f.entregador.nome} (chave ${f.entregador.chavePix})? Fica registrado que foi você, com a data e a hora de agora.`;
}

/** Linhas da visão do Taaki, na ordem da tela. */
export function linhasDaVisao(v) {
  return [
    { rotulo: 'Taxas recebidas', valor: v.taxasRecebidasCentavos, ajuda: 'Taxas dos pedidos entregues (pagas online ou a acertar com as lojas na semana).' },
    { rotulo: 'Repassado aos entregadores', valor: v.repassadoCentavos, ajuda: 'Soma do que os entregadores ganharam no dia (antes dos descontos).' },
    { rotulo: 'Taxas bancadas pelo Taaki', valor: v.taxasBancadasCentavos, ajuda: 'Cliente não atendeu em dinheiro, pedido cancelado depois da retirada e o bônus das reaberturas (já dentro do repassado).' },
    ...(v.bonusCentavos > 0 ? [{ rotulo: 'Bônus das reaberturas', valor: v.bonusCentavos, ajuda: 'Chamados recusados por todos que reabriram com bônus para o entregador (já dentro do repassado e das bancadas).' }] : []),
    ...(v.campanhaCentavos > 0 ? [{ rotulo: 'Frete grátis da campanha', valor: v.campanhaCentavos, ajuda: 'Taxas que o Taaki pagou na primeira compra.' }] : []),
    ...(v.descontoFreteCentavos > 0
      ? [{ rotulo: 'Desconto no frete (outra cidade)', valor: v.descontoFreteCentavos, ajuda: 'Pago pelo Taaki: o cliente pagou a taxa menos o desconto e o entregador recebeu a taxa cheia (já fora das recebidas).' }]
      : []),
    ...(v.perdasCentavos > 0 ? [{ rotulo: 'Pedidos perdidos', valor: v.perdasCentavos, ajuda: 'Descontados dos entregadores e creditados às lojas (não muda o resultado).' }] : []),
  ];
}

/** Resultado em palavras. */
export const textoDoResultado = (centavos) => (centavos < 0 ? `−${formatarReais(-centavos)}` : formatarReais(centavos));
