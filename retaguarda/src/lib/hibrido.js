/**
 * Modo HÍBRIDO na retaguarda (lógica pura, testada): os modos de entrega da tela de Lojas, a ajuda
 * do campo, os avisos da lista (termo do dono e Mercado Pago) e o texto do aceite do termo.
 */

/** Modo de entrega (só o ADMIN muda; toda loja nasce com motoboy próprio). */
export const MODOS_ENTREGA = {
  PROPRIO: 'Motoboy próprio',
  PLATAFORMA: 'Entregadores do Taaki',
  HIBRIDO: 'Híbrido (motoboy da loja e Taaki quando a loja chamar)',
};

/** Ajuda do campo "Entrega" no diálogo da loja. */
export function ajudaDoModoEntrega(modo) {
  if (modo === 'PLATAFORMA') {
    return 'Entregadores do Taaki: a taxa de entrega é a da tabela de bairros do Taaki, e na entrega o cliente paga só em dinheiro.';
  }
  if (modo === 'HIBRIDO') {
    return (
      'Híbrido: para o cliente é uma loja com motoboy próprio (taxa da área da loja, todas as formas de pagamento). ' +
      'Pelo PDV a loja chama um entregador do Taaki no pedido que quiser e deve a taxa da tabela do Taaki no acerto semanal. ' +
      'Só coloque a loja em híbrido depois de instalar nela o PDV 0.3.27; o dono aceita o termo na retaguarda (Configurações) antes de chamar.'
    );
  }
  return 'Motoboy próprio: a taxa da área de entrega é da loja, que aceita as formas de sempre na entrega.';
}

/** Avisos da loja híbrida na lista de Lojas (vazio nas outras). */
export function avisosDoHibrido(loja) {
  if (loja?.modoEntrega !== 'HIBRIDO') return [];
  const avisos = [];
  if (!loja.termoHibrido?.atual) avisos.push('O dono ainda não aceitou o termo do modo híbrido: a loja não chama o Taaki.');
  if (loja.mercadoPago?.status !== 'CONECTADA') avisos.push('Não conectada ao Mercado Pago: o cliente não paga pelo app nesta loja.');
  return avisos;
}

/** "Aceito por Fulano em 16/12/2026" (ou null sem aceite). */
export function textoDoAceiteDoTermo(aceito) {
  if (!aceito) return null;
  const data = new Date(aceito.aceitoEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const quem = aceito.por ? ` por ${aceito.por}` : '';
  return aceito.atual ? `Termo aceito${quem} em ${data}.` : `O termo mudou desde o aceite${quem} em ${data}: leia e aceite a versão nova.`;
}
