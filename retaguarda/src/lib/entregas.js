/**
 * Tela "Entregas" da plataforma (entregadores do Taaki, Etapa 3): textos e regras puras das
 * entregas em andamento, do dinheiro pendente e das ocorrências.
 */

/** Situação da entrega (a mesma da API, `situacaoDaEntrega` do shared). */
export const NOME_SITUACAO = {
  IR_PARA_LOJA: 'Indo buscar na loja',
  REFAZENDO: 'Loja refazendo (pedido perdido)',
  REFACAO_PRONTA: 'Refação pronta, indo buscar',
  A_CAMINHO: 'A caminho do cliente',
  NO_CLIENTE: 'No endereço do cliente',
  VOLTANDO: 'Cliente não atendeu: voltando à loja',
  DINHEIRO_PENDENTE: 'Entregue: dinheiro pendente',
  CONCLUIDO: 'Entregue',
};

export const NOME_OCORRENCIA = {
  CLIENTE_NAO_ATENDEU: 'Cliente não atendeu',
  CANCELADO_APOS_ACEITE: 'Cancelado depois do aceite',
  PEDIDO_PERDIDO: 'Pedido perdido/refeito',
  CANCELADO_COM_DINHEIRO: 'Cancelado com o dinheiro com o entregador',
};

/** O ADMIN pode finalizar pelo entregador (celular sem bateria)? Não no "cliente não atendeu" (a loja devolve). */
export const podeFinalizarPeloEntregador = (e) => e.situacao !== 'VOLTANDO';

/** Pode liberar o entregador (só com dinheiro pendente). */
export const podeLiberar = (e) => Boolean(e.dinheiroPendente);

/** Texto da confirmação do "Finalizar pelo entregador". */
export function textoFinalizar(e) {
  const n = e.numeroDia ? ` nº ${e.numeroDia}` : '';
  if (e.dinheiroPendente) {
    return `Dar a baixa do dinheiro do pedido${n} (${e.loja.nome}) no seu nome e finalizar? Confirme com a loja que o dinheiro chegou. O caixa da loja precisa estar aberto.`;
  }
  return `Marcar o pedido${n} (${e.loja.nome}) como entregue pelo ${e.entregador.nome ?? 'entregador'} e finalizar? Fica registrado que foi você. Em dinheiro, a baixa também fica no seu nome e o caixa da loja precisa estar aberto.`;
}

/** Texto da confirmação do "Liberar entregador". */
export function textoLiberar(e) {
  return `Liberar ${e.entregador.nome ?? 'o entregador'} para aceitar pedidos? O pedido${e.numeroDia ? ` nº ${e.numeroDia}` : ''} continua aberto até a loja dar a baixa do dinheiro. Fica registrado que foi você.`;
}
