/**
 * Chamado do entregador do Taaki (Etapa 2), lógica pura da tela (sem React Native): espera ao
 * vivo, textos do card, contatos do pedido aceito, mensagens de erro do aceite e a leitura da
 * notificação. A regra (10 minutos, mesmo bairro) é da API; a tela só mostra.
 */
import { linkLigar, linkWhatsapp } from '@restaurante/shared/chamado';

/** De quanto em quanto tempo a lista é consultada sem socket (rede ruim) e a espera é redesenhada. */
export const INTERVALO_CHAMADOS_MS = 30_000;
export const INTERVALO_RELOGIO_MS = 15_000;

/** "agora", "há 1 min", "há 12 min", "há 1 h 05". */
export function textoEspera(ms) {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  return `há ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/**
 * Espera de agora: a que o servidor mandou + o tempo desde que a lista chegou (relógio do
 * aparelho só para a diferença: um relógio errado no celular não muda nada).
 */
export const esperaAgora = (card, recebidoEm, agora = Date.now()) => (card.esperaMs ?? 0) + Math.max(0, agora - recebidoEm);

const NOME_FORMA = { PIX: 'Pix', DINHEIRO: 'Dinheiro', DEBITO: 'Cartão de débito', CREDITO: 'Cartão de crédito' };

/** Forma de pagamento do card: "Pago online" ou a forma na entrega. */
export function textoPagamento(c) {
  if (c.pagoOnline) return 'Pago online · não cobrar';
  if (c.pagoAgora) return 'Já pago na loja · não cobrar';
  const forma = NOME_FORMA[c.formaPagamento] ?? 'A combinar';
  return `${forma} na entrega`;
}

/** Selo do card: "Mesmo bairro" (agrupamento) ou "Esperando há mais de 10 min" (prioridade). */
export function seloDoCard(c) {
  if (c.mesmoBairro) return { tipo: 'bairro', texto: 'Mesmo bairro' };
  if (c.prioritario) return { tipo: 'prioridade', texto: 'Esperando há mais de 10 min' };
  return null;
}

/** Tira o pedido da lista na hora (aceito por outro, encerrado, recusado), antes de recarregar. */
export function semOPedido(lista, pedidoId) {
  if (!lista) return lista;
  return { ...lista, chamados: (lista.chamados ?? []).filter((c) => c.pedidoId !== Number(pedidoId)) };
}

/** O pedido ainda está para ele (disponível ou aceito por ele)? Senão: "já aceito por outro". */
export function pedidoAindaMeu(lista, pedidoId) {
  const id = Number(pedidoId);
  return Boolean(lista?.chamados?.some((c) => c.pedidoId === id) || lista?.aceitos?.some((a) => a.pedidoId === id));
}

/** Mensagem do erro do aceite/recusa para a tela. */
export function mensagemDoChamado(err) {
  if (!err?.status) return 'Sem conexão. Confira a internet e tente de novo.';
  if (err.codigo === 'CHAMADO_JA_ACEITO') return 'Pedido já aceito por outro entregador.';
  return err.message || 'Não foi possível. Tente de novo.';
}

/** Botões de contato do pedido aceito: cliente e loja (Ligar e WhatsApp, só com número). */
export function contatosDoAceito(a) {
  const n = a.numeroDia ? ` nº ${a.numeroDia}` : '';
  const lista = [
    { chave: 'cliente-ligar', rotulo: 'Ligar', quem: 'Cliente', icone: 'call', link: linkLigar(a.cliente?.telefone) },
    {
      chave: 'cliente-whats',
      rotulo: 'WhatsApp',
      quem: 'Cliente',
      icone: 'logo-whatsapp',
      link: linkWhatsapp(a.cliente?.telefone, `Olá! Sou o entregador do Taaki com o seu pedido${n} de ${a.loja?.nome ?? 'a loja'}.`),
    },
    { chave: 'loja-ligar', rotulo: 'Ligar', quem: 'Loja', icone: 'call', link: linkLigar(a.loja?.whatsapp) },
    {
      chave: 'loja-whats',
      rotulo: 'WhatsApp',
      quem: 'Loja',
      icone: 'logo-whatsapp',
      link: linkWhatsapp(a.loja?.whatsapp, `Olá! Sou o entregador do Taaki e vou buscar o pedido${n}.`),
    },
  ];
  return lista.filter((c) => c.link);
}

/**
 * Dados de uma notificação do chamado (no toque ou na tarefa em segundo plano). Aceita o
 * `content.data` da notificação e o payload cru da tarefa (`data.dataString` em JSON, ou os
 * campos soltos). → `{ tipo: 'chamado' | 'chamado-removido', pedidoId } | null`.
 */
export function dadosDaNotificacao(origem) {
  let d = origem ?? null;
  if (d && typeof d.dataString === 'string') {
    try {
      d = JSON.parse(d.dataString);
    } catch {
      return null;
    }
  } else if (d && typeof d.body === 'string' && !d.tipo) {
    try {
      d = JSON.parse(d.body);
    } catch {
      return null;
    }
  }
  const pedidoId = Number(d?.pedidoId);
  if (!['chamado', 'chamado-removido'].includes(d?.tipo) || !Number.isInteger(pedidoId) || pedidoId <= 0) return null;
  return { tipo: d.tipo, pedidoId };
}
