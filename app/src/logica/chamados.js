/**
 * Chamado do entregador do Taaki (Etapa 2), lógica pura da tela (sem React Native): espera ao
 * vivo, textos do card, contatos do pedido aceito, mensagens de erro do aceite e a leitura da
 * notificação. A regra (10 minutos, mesmo bairro) é da API; a tela só mostra.
 */
import { linkLigar, linkWhatsapp, tagDoChamado } from '@restaurante/shared/chamado';
import { formatarPreco } from './dinheiro.js';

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

/**
 * Pedido cobrado na entrega com a MAQUININHA DA LOJA (loja híbrida: cartão ou Pix na entrega, não pago
 * antes). Nas lojas com os entregadores do Taaki o pagamento na entrega é só em dinheiro, então fora
 * da híbrida isto nunca acontece.
 */
export const cobraComMaquininha = (c) => !c?.pagoOnline && !c?.pagoAgora && Boolean(c?.formaPagamento) && c.formaPagamento !== 'DINHEIRO';

/** "cartão" ou "Pix" (o que se cobra na maquininha da loja). */
const meioDaMaquininha = (forma) => (forma === 'PIX' ? 'Pix' : 'cartão');

/** Forma de pagamento do card: "Pago online" ou a forma na entrega. */
export function textoPagamento(c) {
  if (c.pagoOnline) return 'Pago online · não cobrar';
  if (c.pagoAgora) return 'Já pago na loja · não cobrar';
  const forma = NOME_FORMA[c.formaPagamento] ?? 'A combinar';
  return `${forma} na entrega${cobraComMaquininha(c) ? ' (maquininha da loja)' : ''}`;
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

/** Motivos do `chamados:mudou` que trazem o pedido (não tirar da lista nem apagar o alarme). */
export const MOTIVOS_QUE_TRAZEM = ['novo', 'reaberto'];

/** Bônus das reaberturas no card ("Inclui bônus de R$ 0,50", pago pelo Taaki) ou null. */
export function textoBonus(c) {
  return c?.bonusCentavos > 0 ? `Inclui bônus de ${formatarPreco(c.bonusCentavos)}` : null;
}

/** Ainda pode recusar hoje? (API antiga, sem o campo: pode.) */
export const podeRecusar = (lista) => (lista?.recusasRestantes ?? 1) > 0;

/** Quantas recusas restam no dia, para a tela. null sem a informação (API antiga). */
export function textoRecusas(lista) {
  const n = lista?.recusasRestantes;
  if (n == null) return null;
  if (n <= 0) {
    const max = lista.recusasMax != null ? ` ${lista.recusasMax}` : '';
    return `Você já usou as${max} recusas de hoje. Deixe o pedido tocar ou fique offline.`;
  }
  return n === 1 ? 'Você ainda pode recusar 1 pedido hoje.' : `Você ainda pode recusar ${n} pedidos hoje.`;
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
 * campos soltos). → `{ tipo, pedidoId } | null`. Etapa 3: 'refacao-pronta' (alarme do pedido refeito)
 * e 'pedido-cancelado' (o cliente ou a loja cancelou com ele a caminho).
 */
// `pedido-cliente`: push do cliente no aceite manual (aceito, recusado, sem resposta da loja).
export const TIPOS_NOTIFICACAO = ['chamado', 'chamado-removido', 'refacao-pronta', 'pedido-cancelado', 'pedido-cliente'];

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
  if (!TIPOS_NOTIFICACAO.includes(d?.tipo) || !Number.isInteger(pedidoId) || pedidoId <= 0) return null;
  return { tipo: d.tipo, pedidoId };
}

/**
 * Payload da tarefa em segundo plano (Android). Pelo caminho direto chega o RemoteMessage
 * serializado (`{ data: { dataString } }`); pelo JobService, embrulhado em `notification`
 * (`{ notification: { data: { dataString } } }`). Aceita os dois e os formatos do `dadosDaNotificacao`.
 */
export function dadosDaTarefa(payload) {
  for (const origem of [payload?.data, payload?.notification?.data, payload?.notification, payload]) {
    const d = dadosDaNotificacao(origem);
    if (d) return d;
  }
  return null;
}

/** Tag da notificação do chamado (`chamado-<pedidoId>`, a mesma regra da API). */
export { tagDoChamado };

/**
 * Pedido da notificação de CHAMADO presente na cortina, ou null (refação, cancelamento e outras
 * nunca entram). Com o app em segundo plano quem exibe é o sistema, e os dados não ficam na
 * notificação: o identificador que o expo-notifications devolve é
 * `expo-notifications://foreign_notifications?tag=chamado-12&id=0`. Com o app aberto quem exibe é o
 * expo-notifications, com os dados (`tipo: 'chamado'`).
 */
export function pedidoDoChamadoNotificado(n) {
  const id = String(n?.request?.identifier ?? '');
  let tag = id;
  const q = id.indexOf('?');
  if (q >= 0) {
    try {
      tag = new URLSearchParams(id.slice(q + 1)).get('tag') ?? '';
    } catch {
      tag = '';
    }
  }
  const m = /^chamado-(\d+)$/.exec(tag);
  if (m) return Number(m[1]);
  const d = dadosDaNotificacao(n?.request?.content?.data);
  return d?.tipo === 'chamado' ? d.pedidoId : null;
}

/**
 * Notificações de chamado que devem sair da cortina.
 * - `pedidoId`: só as daquele pedido (aceito, encerrado, recusado).
 * - `disponiveis` (ids que ainda estão para ele) + `antesDe` (ms do início da consulta): as que
 *   não estão mais disponíveis (offline = nenhum). Só as exibidas antes da consulta começar: a
 *   notificação de um chamado novo que chegou com a consulta em andamento fica.
 * @returns {string[]} identificadores para o `dismissNotificationAsync`
 */
export function notificacoesParaApagar(presentes, { pedidoId = null, disponiveis = null, antesDe = null } = {}) {
  const manter = disponiveis ? new Set(disponiveis.map(Number)) : null;
  return (presentes ?? [])
    .filter((n) => {
      const id = pedidoDoChamadoNotificado(n);
      if (id == null) return false;
      if (pedidoId != null) return id === Number(pedidoId);
      if (!manter || manter.has(id)) return false;
      const quando = typeof n.date === 'number' ? n.date : Date.parse(n.date);
      return antesDe == null || !Number.isFinite(quando) || quando < antesDe;
    })
    .map((n) => n.request.identifier);
}

// ───────── Entrega e exceções (Etapa 3) ─────────

const reais = (c) => `R$ ${(Number(c ?? 0) / 100).toFixed(2).replace('.', ',')}`;

/** Troco a levar (dinheiro com "troco para"): null quando não há. */
export function trocoDoAceito(a) {
  if (!a?.cobrarCentavos || !a.trocoParaCentavos || a.trocoParaCentavos <= a.cobrarCentavos) return null;
  return a.trocoParaCentavos - a.cobrarCentavos;
}

/**
 * O que cobrar do cliente: "Não cobrar (pago online)", "Cobrar R$ 42,50 em dinheiro" ou, com a
 * maquininha da loja (híbrida), "Cobrar R$ 42,50 no cartão com a maquininha da loja".
 */
export function textoCobrar(a) {
  if (!a?.cobrarCentavos) return a?.pagoOnline ? 'Não cobrar: pago online' : 'Não cobrar: já pago na loja';
  if (cobraComMaquininha(a)) return `Cobrar ${reais(a.cobrarCentavos)} no ${meioDaMaquininha(a.formaPagamento)} com a maquininha da loja`;
  const troco = trocoDoAceito(a);
  return `Cobrar ${reais(a.cobrarCentavos)} em dinheiro${troco ? ` · levar troco de ${reais(troco)} (para ${reais(a.trocoParaCentavos)})` : ''}`;
}

/** Título do card do pedido aceito pela situação da entrega. */
export const TITULO_SITUACAO = {
  IR_PARA_LOJA: 'Buscar na loja',
  REFAZENDO: 'A loja está refazendo o pedido',
  REFACAO_PRONTA: 'Pedido refeito pronto: buscar na loja',
  A_CAMINHO: 'A caminho do cliente',
  NO_CLIENTE: 'No endereço do cliente',
  VOLTANDO: 'Cliente não atendeu: leve o pedido de volta à loja',
  DINHEIRO_PENDENTE: 'Leve o dinheiro à loja',
  CONCLUIDO: 'Entregue',
};

/**
 * Botões de um pedido aceito (cada pedido do agrupamento tem os seus), pela situação. O "Cliente
 * não atendeu" só aparece depois do tempo da configuração a partir do "Cheguei" (antes: a contagem).
 * → `{ botoes: [{ acao, rotulo, principal?, perigo? }], faltaNaoAtendeuMs, ligarEmDestaque }`
 */
export function acoesDaEntrega(a, agora = Date.now()) {
  const botoes = [];
  let faltaNaoAtendeuMs = null;
  switch (a?.situacao) {
    case 'IR_PARA_LOJA':
    case 'REFAZENDO':
    case 'REFACAO_PRONTA':
      botoes.push({ acao: 'retirei', rotulo: 'Retirei', principal: true });
      break;
    case 'A_CAMINHO':
      botoes.push({ acao: 'cheguei', rotulo: 'Cheguei' });
      botoes.push({ acao: 'entregue', rotulo: 'Entregue', principal: true });
      botoes.push({ acao: 'perdi', rotulo: 'Perdi/derrubei o pedido', perigo: true });
      break;
    case 'NO_CLIENTE': {
      botoes.push({ acao: 'entregue', rotulo: 'Entregue', principal: true });
      const apos = a.naoAtendeuApos ? new Date(a.naoAtendeuApos).getTime() : null;
      faltaNaoAtendeuMs = apos == null ? null : Math.max(0, apos - agora);
      if (faltaNaoAtendeuMs === 0) botoes.push({ acao: 'nao-atendeu', rotulo: 'Cliente não atendeu', perigo: true });
      botoes.push({ acao: 'perdi', rotulo: 'Perdi/derrubei o pedido', perigo: true });
      break;
    }
    default:
      break;
  }
  return { botoes, faltaNaoAtendeuMs, ligarEmDestaque: a?.situacao === 'NO_CLIENTE' };
}

/** "3:05" (contagem do "Cliente não atendeu"). */
export function textoContagem(ms) {
  const s = Math.ceil(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Confirmação antes dos passos que não têm volta (null = não pergunta). */
export function confirmacaoDoPasso(a, acao) {
  const n = a?.numeroDia ? ` nº ${a.numeroDia}` : '';
  if (acao === 'entregue') {
    if (a?.cobrarCentavos && cobraComMaquininha(a)) {
      return {
        titulo: 'Entregou o pedido?',
        mensagem: `Confirme que cobrou ${reais(a.cobrarCentavos)} no ${meioDaMaquininha(a.formaPagamento)} na maquininha da loja e que o pagamento foi aprovado (pedido${n}). Depois, devolva a maquininha à loja.`,
        botao: 'Entregue',
      };
    }
    return a?.cobrarCentavos
      ? { titulo: 'Entregou o pedido?', mensagem: `Confirme que recebeu ${reais(a.cobrarCentavos)} em dinheiro do cliente (pedido${n}).`, botao: 'Entregue' }
      : { titulo: 'Entregou o pedido?', mensagem: `Pedido${n} entregue ao cliente.`, botao: 'Entregue' };
  }
  if (acao === 'nao-atendeu') {
    return { titulo: 'O cliente não atendeu?', mensagem: 'Ligue antes. Confirmando, você leva o pedido de volta à loja e recebe a sua taxa.', botao: 'Cliente não atendeu' };
  }
  if (acao === 'perdi') {
    return {
      titulo: 'Perdeu ou derrubou o pedido?',
      mensagem: `O valor dos produtos do pedido${n} (${reais(a?.valorPerdaCentavos ?? 0)}) é descontado da sua diária. A loja refaz o pedido e avisa você quando estiver pronto.`,
      botao: 'Confirmar',
    };
  }
  return null;
}

/**
 * Aviso depois do "Entregue" de um pedido não pago (`p` = a resposta da API; `a` = o pedido da tela):
 * levar o dinheiro à loja ou, com a maquininha da loja, devolvê-la. null = nada a levar.
 */
export function avisoDepoisDoEntregue(p, a) {
  if (!p?.dinheiroPendente) return null;
  const loja = a?.loja?.nome ?? p?.loja?.nome;
  if (cobraComMaquininha(p)) {
    return { titulo: 'Devolva a maquininha', mensagem: `Devolva a maquininha à loja${loja ? ` ${loja}` : ''} antes de pegar outro pedido.` };
  }
  return { titulo: 'Leve o dinheiro à loja', mensagem: `Leve ${reais(p.dinheiroCentavos)} à loja antes de pegar outro pedido.` };
}

/** Aviso grande do dinheiro pendente (null sem pendência). */
export function avisoDinheiroPendente(lista) {
  const pendentes = (lista?.aceitos ?? []).filter((a) => a.dinheiroPendente);
  if (!pendentes.length) return null;
  const total = pendentes.reduce((s, a) => s + (a.dinheiroCentavos ?? 0), 0);
  const nums = pendentes.map((a) => (a.numeroDia ? `nº ${a.numeroDia}` : null)).filter(Boolean);
  return `Leve ${reais(total)} à loja${nums.length ? ` (pedido ${nums.join(', ')})` : ''} antes de pegar outro pedido.`;
}

/** Mensagem dos erros dos passos (Retirei, Entregue…). */
export function mensagemDoPasso(err) {
  if (!err?.status) return 'Sem conexão. Confira a internet e tente de novo.';
  return err.message || 'Não foi possível. Tente de novo.';
}

// ───────── Não perturbe (testes no aparelho, 06 a 08/12/2026) ─────────

/**
 * O canal do chamado não fura o Não perturbe sozinho (o Android só aceita isso de quem tem o acesso
 * especial ao Não perturbe, que o app não pede, decisão do dono). O entregador põe o Taaki nas
 * exceções: o botão da área abre as configurações de notificação do app.
 */
export const TEXTO_NAO_PERTURBE =
  'Para o alarme do chamado tocar com o Não perturbe ligado, ponha o Taaki nas exceções do Não perturbe: em "Chamados de entrega", ligue a opção de ignorar o Não perturbe.';

/** Telas a tentar no Android, da mais direta para a mais geral (`Linking.sendIntent`). */
export function intencoesDasNotificacoes(pacote) {
  return [{ acao: 'android.settings.APP_NOTIFICATION_SETTINGS', extras: [{ key: 'android.provider.extra.APP_PACKAGE', value: pacote }] }];
}
