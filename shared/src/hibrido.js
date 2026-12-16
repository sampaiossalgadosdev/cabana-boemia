/**
 * Modo HÍBRIDO da loja: motoboy da loja e, pedido a pedido, o entregador do Taaki chamado pela loja
 * ("Chamar entregador Taaki" do PDV). Regras puras, iguais na API e no PDV.
 *
 * - Na criação do pedido a loja HÍBRIDA é uma loja com motoboy próprio (taxa da área da loja, todas
 *   as formas de pagamento, sem "sem entregadores"): `modoDoPedido` é a ÚNICA tradução. Ela não vale
 *   na chamada do Taaki, na validação do ADMIN, na tela de Lojas nem no aviso da tabela do Taaki.
 * - Chamar: pedido com entrega, aberto e ainda não saído com o motoboy da loja (Em aberto, Confirmado
 *   ou Em preparo), bairro na tabela do Taaki e o termo aceito pelo dono. Pago online, pago no balcão,
 *   em dinheiro, na maquininha ou no Pix na entrega; nesses dois últimos a loja confirma o aviso.
 * - Quem deve: o cliente paga a taxa da loja; a loja deve a taxa da tabela do Taaki no acerto semanal.
 */
import { formatarDinheiro } from './cupom.js';

export const MODOS_ENTREGA_LOJA = Object.freeze(['PROPRIO', 'PLATAFORMA', 'HIBRIDO']);

/**
 * Tradução única: o modo que vale na CRIAÇÃO do pedido (split, formas de pagamento, taxa,
 * entregadores disponíveis) e nas respostas que os apps e o PDV já instalados recebem.
 * HIBRIDO vira PROPRIO; os outros ficam como estão (ausente = PROPRIO).
 */
export const modoDoPedido = (modo) => (modo === 'HIBRIDO' ? 'PROPRIO' : (modo ?? 'PROPRIO'));

/** A loja chama o entregador do Taaki pedido a pedido? */
export const chamaTaakiSobDemanda = (modo) => modo === 'HIBRIDO';

/** Versão do termo (mudou o texto: troque a versão, e o dono aceita de novo). */
export const TERMO_HIBRIDO_VERSAO = '2026-12-16';

/** Texto do termo que o dono aceita na retaguarda (um parágrafo por item). */
export const TERMO_HIBRIDO = Object.freeze([
  'No modo híbrido, a loja entrega com o motoboy dela e pode chamar um entregador do Taaki em qualquer pedido com entrega, pelo botão "Chamar entregador Taaki" do PDV.',
  'O cliente paga a taxa de entrega da loja. Quando a loja chama o entregador do Taaki, ela deve ao Taaki a taxa da tabela do Taaki para o bairro do pedido, cobrada no acerto semanal, também nos pedidos com frete grátis da loja e nos pagos pelo app.',
  'Em pedido não pago que será cobrado na maquininha ou no Pix na entrega, a loja entrega a maquininha dela ao entregador. A loja é responsável por conferir o valor recebido e a integridade da maquininha. O entregador fica sem receber outro pedido até a loja confirmar no PDV que recebeu a maquininha de volta.',
  'Antes de um entregador aceitar, a loja pode desistir da chamada pelo "Entregar com motoboy da loja". Depois do aceite, quem finaliza a entrega é o entregador.',
]);

/** Aviso do PDV antes de chamar o Taaki num pedido não pago que não é em dinheiro. */
export const AVISO_PAGAMENTO_NA_ENTREGA =
  'Este pedido NÃO foi pago. Entregue a maquininha da loja ao entregador. A loja é responsável por conferir o valor recebido e a integridade da maquininha.';

/** Status em que a loja ainda pode chamar o Taaki (o motoboy dela ainda não saiu). */
export const STATUS_PARA_CHAMAR = Object.freeze(['ABERTO', 'CONFIRMADO', 'EM_PREPARO']);

/** Pago antes da entrega: online (`meioOnline` na API, `pagamentoOnline` no PDV) ou no balcão (`pagoEm`). */
export const pagoAntesDaEntrega = (p) => Boolean(p?.meioOnline || p?.pagamentoOnline || p?.pagoEm);

/** Cobrado na entrega com a maquininha da loja (cartão ou Pix na entrega, não pago antes). */
export const cobraComMaquininha = (p) => !pagoAntesDaEntrega(p) && Boolean(p?.formaPagamento) && p.formaPagamento !== 'DINHEIRO';

/** "cartão" ou "Pix" (o que o entregador cobra na maquininha). */
const meioDaMaquininha = (forma) => (forma === 'PIX' ? 'Pix' : 'cartão');

/** Card do chamado, antes do aceite (aviso em vermelho no app do entregador). */
export const textoLevarMaquininha = (p) => `Levar a maquininha da loja e cobrar ${formatarDinheiro(p.totalCentavos ?? 0)} no ${meioDaMaquininha(p.formaPagamento)}`;

/** Começo da observação do pedido aceito (o app mostra "Obs.: …"). */
export const textoObservacaoMaquininha = (p) => `LEVAR A MAQUININHA: cobrar no ${meioDaMaquininha(p.formaPagamento)}`;

/** Card e erro do aceite com a maquininha ainda com o entregador. */
export const textoDevolverMaquininha = (lojaNome, numeroDia) =>
  `Devolva a maquininha da loja${lojaNome ? ` ${lojaNome}` : ''}${numeroDia ? ` (pedido nº ${numeroDia})` : ''} antes de aceitar outro pedido.`;

/** Pendência do entregador depois do "Entregue" num pedido não pago: o que ele leva de volta à loja. */
export const tipoDaPendencia = (p) => (p?.formaPagamento && p.formaPagamento !== 'DINHEIRO' ? 'MAQUININHA' : 'DINHEIRO');

/** Confirmação do PDV: o que a loja vai dever. */
export const textoDoDevido = (centavos) => `${formatarDinheiro(centavos ?? 0)} serão cobrados no acerto semanal.`;

/**
 * A loja pode chamar o Taaki neste pedido? `{ codigo, mensagem }` com o motivo, ou null.
 * `p` = o pedido (da API ou o pedido da equipe no PDV: status, canal, retirada, endereço, bairro,
 * chamado); `taxaTaakiCentavos` = a taxa da tabela do Taaki para o bairro (null = fora da tabela).
 * Chamado já disponível ou aceito: não chama de novo (a API devolve o pedido como está).
 */
export function problemaParaChamarTaaki(p, { modoEntrega, termoAceito, taxaTaakiCentavos }) {
  if (modoEntrega !== 'HIBRIDO') return { codigo: 'SO_HIBRIDO', mensagem: 'Esta loja não chama o entregador do Taaki pedido a pedido.' };
  if (!p || p.canal === 'SALAO' || p.retirarNoBalcao || !p.enderecoTexto) {
    return { codigo: 'SEM_ENTREGA', mensagem: 'Só pedidos com entrega chamam o entregador do Taaki.' };
  }
  if (p.status === 'AGUARDANDO_ACEITE') return { codigo: 'AGUARDANDO_ACEITE', mensagem: 'Aceite o pedido antes de chamar o entregador do Taaki.' };
  if (p.status === 'SAIU_ENTREGA') return { codigo: 'SAIU_PARA_ENTREGA', mensagem: 'O pedido já saiu com o motoboy da loja.' };
  if (!STATUS_PARA_CHAMAR.includes(p.status)) {
    return { codigo: 'PEDIDO_ENCERRADO', mensagem: `Pedido já está ${p.status === 'CANCELADO' ? 'cancelado' : 'finalizado'}` };
  }
  if (p.chamado?.status === 'ACEITO') return { codigo: 'ENTREGA_EM_ANDAMENTO', mensagem: 'Um entregador do Taaki já aceitou este pedido.' };
  if (p.chamado?.status === 'DISPONIVEL') return { codigo: 'JA_CHAMADO', mensagem: 'Já está chamando os entregadores do Taaki.' };
  if (!termoAceito) {
    return {
      codigo: 'TERMO_HIBRIDO_PENDENTE',
      mensagem: 'O dono da loja precisa aceitar o termo do modo híbrido na retaguarda (Configurações) antes de chamar o entregador do Taaki.',
    };
  }
  if (taxaTaakiCentavos == null) {
    return { codigo: 'BAIRRO_FORA_DA_TABELA', mensagem: `O bairro ${p.bairroNome ?? 'do pedido'} não está na tabela do Taaki: chame o motoboy da loja.` };
  }
  return null;
}
