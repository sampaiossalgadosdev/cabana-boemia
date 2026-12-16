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
  ENTREGA_PELA_LOJA: 'Entregue pela loja (motoboy dela)',
};

/** O ADMIN pode finalizar pelo entregador (celular sem bateria)? Não no "cliente não atendeu" (a loja devolve). */
export const podeFinalizarPeloEntregador = (e) => e.situacao !== 'VOLTANDO';

/** Pode liberar o entregador (só com dinheiro pendente). */
export const podeLiberar = (e) => Boolean(e.dinheiroPendente);

/**
 * O que está pendente com o entregador: o dinheiro ou, na loja híbrida, a maquininha da loja (cartão
 * ou Pix na entrega). `pendencia` vem da API (sem ela, API antiga = dinheiro).
 */
export function textoDaPendencia(e) {
  if (!e?.dinheiroPendente) return null;
  const valor = `R$ ${(Number(e.dinheiroCentavos ?? 0) / 100).toFixed(2).replace('.', ',')}`;
  return e.pendencia === 'MAQUININHA' ? `Maquininha da loja pendente (cobrou ${valor})` : `Dinheiro pendente: ${valor}`;
}

/** Texto da confirmação do "Finalizar pelo entregador". */
export function textoFinalizar(e) {
  const n = e.numeroDia ? ` nº ${e.numeroDia}` : '';
  if (e.dinheiroPendente && e.pendencia === 'MAQUININHA') {
    return `Dar a baixa do pedido${n} (${e.loja.nome}) no seu nome e finalizar? Confirme com a loja que a maquininha voltou. O caixa da loja precisa estar aberto.`;
  }
  if (e.dinheiroPendente) {
    return `Dar a baixa do dinheiro do pedido${n} (${e.loja.nome}) no seu nome e finalizar? Confirme com a loja que o dinheiro chegou. O caixa da loja precisa estar aberto.`;
  }
  return `Marcar o pedido${n} (${e.loja.nome}) como entregue pelo ${e.entregador.nome ?? 'entregador'} e finalizar? Fica registrado que foi você. Em dinheiro, a baixa também fica no seu nome e o caixa da loja precisa estar aberto.`;
}

/** Texto da confirmação do "Liberar entregador". */
export function textoLiberar(e) {
  return `Liberar ${e.entregador.nome ?? 'o entregador'} para aceitar pedidos? O pedido${e.numeroDia ? ` nº ${e.numeroDia}` : ''} continua aberto até a loja dar a baixa do dinheiro. Fica registrado que foi você.`;
}

/** Linha do chamado que espera entregador: reaberturas, bônus e recusas (auditoria). */
export function textoEsperando(c, formatarReais) {
  const partes = [];
  if (c.reaberturas) partes.push(c.reaberturas === 1 ? 'reaberto 1 vez' : `reaberto ${c.reaberturas} vezes`);
  if (c.bonusCentavos) partes.push(`bônus de ${formatarReais(c.bonusCentavos)}`);
  if (c.recusas) partes.push(c.recusas === 1 ? '1 recusa agora' : `${c.recusas} recusas agora`);
  return partes.join(' · ');
}

/** Texto da confirmação do "Reabrir chamado" (ADMIN, sem bônus). */
export function textoReabrir(c) {
  return `Reabrir o chamado do pedido${c.numeroDia ? ` nº ${c.numeroDia}` : ''} (${c.loja.nome})? As recusas são apagadas e todos os entregadores online recebem o pedido e o alarme de novo. Sem bônus.`;
}

/** Texto da confirmação do "Finalizar (entrega pela loja)" (ADMIN, pedido sem entregador do Taaki). */
export function textoFinalizarPelaLoja(c) {
  return `Finalizar o pedido${c.numeroDia ? ` nº ${c.numeroDia}` : ''} (${c.loja.nome}) como entregue pela própria loja? O chamado sai dos entregadores e a taxa de entrega fica com a loja. Fica registrado que foi você. Em dinheiro, o caixa da loja precisa estar aberto.`;
}
