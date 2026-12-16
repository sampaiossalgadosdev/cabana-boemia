/**
 * Painel de delivery/encomendas: status, filtros, prazo/atraso, ordem e
 * destaque da busca. Lógica pura, testada com node:test.
 */

import { nomeDoPagamentoOnline } from '@restaurante/shared/formasPagamento';
import { NOME_ORIGEM_CURTO, origemDoPedido } from '@restaurante/shared/origem';
import { dinheiroPendente, linkLigar, linkWhatsapp } from '@restaurante/shared/chamado';
import { formatarTelefone } from '@restaurante/shared/telefone';
import { tipoDaPendencia } from '@restaurante/shared/hibrido';
import { horaDoPrazo, minutosParaOPrazo, PRAZO_ACEITE_MS, rotuloDoMotivo, TEXTO_SEM_RESPOSTA } from '@restaurante/shared/aceite';

/**
 * O painel mostra TODOS os canais menos a comanda do salão (que tem a aba própria) e menos os
 * status que não existem para a equipe (pagamento online ainda não aprovado, ou expirado). Lista
 * de exclusão, não de inclusão: um canal novo (como o APP) nunca fica invisível de novo.
 */
export const CANAIS_FORA_DO_PAINEL = ['SALAO'];
export const STATUS_OCULTOS = ['AGUARDANDO_PAGAMENTO', 'EXPIRADO'];

/** Status "ainda aberto" (mesma lista da API: pode finalizar ou cancelar). */
export const STATUS_ABERTOS = ['ABERTO', 'CONFIRMADO', 'EM_PREPARO', 'SAIU_ENTREGA'];

/** Como cada status aparece (CONFIRMADO é o inicial do site/WhatsApp: "Em aberto"). */
export const STATUS = {
  ABERTO: { rotulo: 'Em aberto', classe: 'aberto' },
  CONFIRMADO: { rotulo: 'Em aberto', classe: 'aberto' },
  EM_PREPARO: { rotulo: 'Em preparo', classe: 'preparo' },
  SAIU_ENTREGA: { rotulo: 'Saiu para entrega', classe: 'saiu' },
  FINALIZADO: { rotulo: 'Finalizado', classe: 'finalizado' },
  CANCELADO: { rotulo: 'Cancelado', classe: 'cancelado' },
  // Aceite manual da loja: só "Aceitar pedido" ou "Recusar pedido" (prazo de 15 min).
  AGUARDANDO_ACEITE: { rotulo: 'Aguardando aceite', classe: 'aceite' },
};

/** Status que a atendente escolhe no menu do pedido (o resto é Finalizar/Cancelar). */
export const STATUS_ANDAMENTO = ['ABERTO', 'EM_PREPARO', 'SAIU_ENTREGA'];

/** Filtro de status do painel. "Em andamento" (padrão) = tudo que ainda não terminou. */
export const FILTROS_STATUS = [
  { valor: 'andamento', rotulo: 'Em andamento', status: ['AGUARDANDO_ACEITE', ...STATUS_ABERTOS] },
  { valor: 'aberto', rotulo: 'Em aberto', status: ['ABERTO', 'CONFIRMADO'] },
  { valor: 'preparo', rotulo: 'Em preparo', status: ['EM_PREPARO'] },
  { valor: 'saiu', rotulo: 'Saiu para entrega', status: ['SAIU_ENTREGA'] },
  { valor: 'finalizado', rotulo: 'Finalizado', status: ['FINALIZADO'] },
  { valor: 'cancelado', rotulo: 'Cancelado', status: ['CANCELADO'] },
  { valor: 'todos', rotulo: 'Todos', status: null },
];

export const FILTROS_TIPO = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'delivery', rotulo: 'Delivery' },
  { valor: 'encomenda', rotulo: 'Encomenda' },
];

export const estaAberto = (p) => STATUS_ABERTOS.includes(p.status);
export const entraNoPainel = (p) => Boolean(p?.canal) && !CANAIS_FORA_DO_PAINEL.includes(p.canal) && !STATUS_OCULTOS.includes(p.status);

/**
 * "Delivery #20 - LILIAN" / "Encomenda #18 (Balcão) - DAIANE" / "Retirada #21 - ANA" (retirada no
 * balcão pedida pelo app ou pelo site, sem horário marcado).
 */
export function tituloDoPedido(p) {
  if (!p.encomenda && p.retirarNoBalcao) return `Retirada #${p.numeroDia} - ${p.nomeCliente}`;
  const tipo = p.encomenda ? 'Encomenda' : 'Delivery';
  return `${tipo} #${p.numeroDia}${p.retirarNoBalcao ? ' (Balcão)' : ''} - ${p.nomeCliente}`;
}

/**
 * Prazo (Date) do pedido: encomenda = horário agendado; delivery = criação +
 * tempo informado ao cliente. Sem tempo = null.
 */
export function prazoDoPedido(p) {
  if (p.encomenda) return p.agendadoPara ? new Date(p.agendadoPara) : null;
  if (!p.tempoEstimadoMin) return null;
  return new Date(new Date(p.criadoEm).getTime() + p.tempoEstimadoMin * 60_000);
}

/** Minutos de atraso (inteiros, 0 se no prazo). Pedido encerrado não atrasa. */
export function minutosDeAtraso(p, agora = new Date()) {
  if (!estaAberto(p)) return 0;
  const prazo = prazoDoPedido(p);
  if (!prazo) return 0;
  return Math.max(0, Math.floor((new Date(agora).getTime() - prazo.getTime()) / 60_000));
}

/** Texto sem acento, minúsculo, com espaços simples (como o `nomeBusca` da API). */
export const paraBusca = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const digitos = (t) => String(t ?? '').replace(/\D/g, '');

/** A busca casa com o pedido? Nome (sem acento), nº do pedido ou trecho do telefone (3+ dígitos). */
export function casaComBusca(p, busca) {
  const termo = paraBusca(busca).replace(/^#/, '');
  if (!termo) return true;
  if (paraBusca(p.nomeCliente).includes(termo)) return true;
  // Só número (com ou sem formatação de telefone): nº do pedido ou trecho do telefone.
  if (/^[\d\s()+.-]+$/.test(termo)) {
    const d = digitos(termo);
    if (String(p.numeroDia) === d) return true;
    if (d.length >= 3 && digitos(p.telefone).includes(d)) return true;
  }
  return false;
}

/**
 * Filtra por status, tipo e busca.
 * @param {{ status?: string, tipo?: string, busca?: string }} filtro
 */
export function filtrarPedidos(pedidos, { status = 'andamento', tipo = 'todos', busca = '' } = {}) {
  const lista = FILTROS_STATUS.find((f) => f.valor === status)?.status ?? null;
  return pedidos.filter(
    (p) =>
      (!lista || lista.includes(p.status)) &&
      (tipo === 'todos' || (tipo === 'encomenda') === Boolean(p.encomenda)) &&
      casaComBusca(p, busca),
  );
}

/** Último que chegou primeiro (decisão do dono): pela criação, mais nova no topo; empate pelo id maior. */
export function ordenarPedidos(pedidos) {
  const chave = (p) => new Date(p.criadoEm).getTime() || 0;
  // Aceite manual: os que esperam o aceite ficam no topo (o mais antigo primeiro: vence antes).
  const esperando = (p) => (aguardandoAceite(p) ? 1 : 0);
  return [...pedidos].sort(
    (a, b) => esperando(b) - esperando(a) || (esperando(a) ? chave(a) - chave(b) : chave(b) - chave(a)) || b.id - a.id,
  );
}

/**
 * Pedido novo/atualizado vindo do socket. Só site e WhatsApp, e só do dia
 * que está na tela (`dataRef`); pedido já na lista é sempre substituído.
 */
export function aplicarPedido(lista, pedido, dataRef) {
  if (!entraNoPainel(pedido)) return lista;
  const i = lista.findIndex((p) => p.id === pedido.id);
  if (i >= 0) return lista.map((p, j) => (j === i ? { ...p, ...pedido, registradoPor: pedido.registradoPor ?? p.registradoPor } : p));
  // Aceite manual: o que espera o aceite entra mesmo sendo de outro dia (aparece e toca até resolver).
  if (dataRef && pedido.dataRef && pedido.dataRef !== dataRef && !aguardandoAceite(pedido)) return lista;
  return [...lista, pedido];
}

/** Alerta sonoro para pedido novo do cliente (site ou app); o do WhatsApp foi lançado aqui. */
export const tocaAlerta = (pedido) => pedido?.canal === 'SITE' || pedido?.canal === 'APP';

/** Origem do pedido: a que a API mandou ou, sem ela (API anterior), a calculada pelo canal. */
export const origem = (p) => p?.origem ?? origemDoPedido(p);

const CLASSE_SELO = { APP: 'app', SITE: 'site', PDV_DELIVERY: 'pdv', PDV_BALCAO: 'pdv' };

/** Selo da origem na lista: App, Site, PDV – Delivery ou PDV – Balcão (o salão não entra no painel). */
export function seloOrigem(p) {
  const o = origem(p);
  return CLASSE_SELO[o] ? { texto: NOME_ORIGEM_CURTO[o], classe: CLASSE_SELO[o] } : null;
}

/** "Registrado por: Ana" / "Registrado pelo app" / "Registrado pelo site" / "Registrado no PDV". */
export function textoRegistro(p) {
  if (p.registradoPor) return `Registrado por: ${p.registradoPor}`;
  const o = origem(p);
  if (o === 'APP') return 'Registrado pelo app';
  if (o === 'SITE') return 'Registrado pelo site';
  return 'Registrado no PDV';
}

/**
 * Divide `texto` em partes para pôr em negrito o trecho buscado. Compara sem
 * acento e sem maiúscula ("joao" acha "João"); se não achar e a busca tiver
 * 3+ dígitos, procura só os dígitos (telefone formatado "(43) 99999-0000").
 * @returns {{ texto: string, destaque: boolean }[]}
 */
export function destacarTrecho(texto, busca) {
  const original = String(texto ?? '');
  const termo = paraBusca(busca);
  if (!original || !termo) return [{ texto: original, destaque: false }];

  // Uma posição normalizada por caractere original (letra latina com acento vira 1 letra).
  const base = [...original].map((c) => {
    const b = paraBusca(c);
    return b.length === 1 ? b : c.toLowerCase();
  });
  let inicio = base.join('').indexOf(termo);
  let fim = inicio + termo.length;

  if (inicio < 0) {
    const d = digitos(busca);
    if (d.length < 3) return [{ texto: original, destaque: false }];
    const posicoes = [...original].map((c, i) => (/\d/.test(c) ? i : -1)).filter((i) => i >= 0);
    const k = posicoes.map((i) => original[i]).join('').indexOf(d);
    if (k < 0) return [{ texto: original, destaque: false }];
    inicio = posicoes[k];
    fim = posicoes[k + d.length - 1] + 1;
  }
  const chars = [...original];
  return [
    { texto: chars.slice(0, inicio).join(''), destaque: false },
    { texto: chars.slice(inicio, fim).join(''), destaque: true },
    { texto: chars.slice(fim).join(''), destaque: false },
  ].filter((p) => p.texto);
}

// ───────── NFC-e ─────────

/** Só os números da chave digitada ou colada (até 44). */
export const digitosNfce = (texto) => String(texto ?? '').replace(/\D/g, '').slice(0, 44);

/** "4126…" → "4126 1112 3456 …" (grupos de 4, como na DANFE). */
export const formatarChaveNfce = (chave) => digitosNfce(chave).replace(/(\d{4})(?=\d)/g, '$1 ');

/** Problema da chave antes de mandar (a API confere o modelo e o dígito), ou null. Vazio = apagar. */
export function problemaNaChaveNfce(texto) {
  const d = digitosNfce(texto);
  if (d.length === 0) return null;
  if (d.length !== 44) return `A chave tem 44 números (faltam ${44 - d.length})`;
  if (d.slice(20, 22) !== '65') return 'Não é chave de NFC-e (modelo 65)';
  return null;
}

// ───────── Aceite manual da loja ─────────

/** O pedido espera "Aceitar" ou "Recusar" (loja em aceite manual). */
export const aguardandoAceite = (p) => p?.status === 'AGUARDANDO_ACEITE';

/** O PDV toca o alerta de novo a cada minuto enquanto houver pedido esperando o aceite. */
export const INTERVALO_SOM_ACEITE_MS = 60_000;

/** Há pedido esperando o aceite (o som do minuto toca)? */
export const temPedidoAguardandoAceite = (pedidos) => pedidos.some(aguardandoAceite);

/**
 * Toca de novo agora? Há pedido esperando o aceite e já passou 1 minuto do último som (a chegada
 * de um pedido também conta como som). Para na hora em que ninguém mais espera.
 */
export const deveTocarAceite = (pedidos, ultimoSomMs, agoraMs) =>
  temPedidoAguardandoAceite(pedidos) && agoraMs - (ultimoSomMs ?? 0) >= INTERVALO_SOM_ACEITE_MS;

/** "Aceite ou recuse: faltam 12 min (até 20:15)" (null fora do aceite manual; o status já diz "Aguardando aceite"). */
export function textoDoAceite(p, agora = new Date()) {
  if (!aguardandoAceite(p)) return null;
  // O relógio do painel anda a cada 30 s: nunca mostra mais que o prazo inteiro (15 min).
  const min = Math.min(minutosParaOPrazo(p.aceiteAte, agora), PRAZO_ACEITE_MS / 60_000);
  const hora = horaDoPrazo(p.aceiteAte);
  if (min <= 0) return 'Prazo esgotado: cancelando por falta de resposta';
  return `Aceite ou recuse: faltam ${min} min${hora ? ` (até ${hora})` : ''}`;
}

/** Recusado no aceite manual: "Recusado: Produto em falta" / "Cancelado: a loja não respondeu a tempo". */
export function textoDaRecusaNoPdv(p) {
  if (p?.status !== 'CANCELADO' || !p.motivoRecusa) return null;
  return p.motivoRecusa === 'SEM_RESPOSTA' ? TEXTO_SEM_RESPOSTA : `Recusado: ${rotuloDoMotivo(p.motivoRecusa)}`;
}

// ───────── Pagamento online (Etapa 5) ─────────

/** Pedido pago online sem aceite há 5 minutos: o PDV toca de novo e destaca (Decisão 7). */
export const SEM_ACEITE_ALERTA_MS = 5 * 60_000;


/** Pago online pelo app (com o meio). */
export const pagoOnline = (p) => Boolean(p?.pagamentoOnline);

/** Pago online, pago de fato (não estornado/contestado), aberto e sem o aceite da loja. */
export const precisaAceite = (p) => pagoOnline(p) && p.pagamentoOnline.situacao === 'PAGO' && estaAberto(p) && !p.aceitoEm;

/** Minutos desde que o pagamento foi aprovado (chegada ao PDV), para o pedido sem aceite. */
export function minutosSemAceite(p, agora = new Date()) {
  if (!precisaAceite(p)) return 0;
  const desde = new Date(p.pagamentoOnline.aprovadoEm ?? p.criadoEm).getTime();
  return Math.max(0, Math.floor((new Date(agora).getTime() - desde) / 60_000));
}

/** Passou dos 5 minutos sem aceite: destaque e alerta sonoro de novo. */
export const aceiteAtrasado = (p, agora = new Date()) =>
  precisaAceite(p) && new Date(agora).getTime() - new Date(p.pagamentoOnline.aprovadoEm ?? p.criadoEm).getTime() >= SEM_ACEITE_ALERTA_MS;

const pagamentoValendo = (p) => pagoOnline(p) && ['PAGO', 'ESTORNADO_PARCIAL'].includes(p.pagamentoOnline.situacao);

/** "PAGO ONLINE (Pix) — não cobrar na entrega": pedido aberto com o pagamento valendo. */
export function faixaPagoOnline(p) {
  if (!pagamentoValendo(p) || !(estaAberto(p) || aguardandoAceite(p))) return null;
  return `PAGO ONLINE (${nomeDoPagamentoOnline(p.pagamentoOnline)}) — não cobrar na entrega`;
}

/** Pedido encerrado que foi pago online: selo pequeno "Pago online · Pix" no lugar da faixa. */
export const seloPagoOnline = (p) => (pagamentoValendo(p) && !estaAberto(p) && !aguardandoAceite(p) ? `Pago online · ${nomeDoPagamentoOnline(p.pagamentoOnline)}` : null);

/** Selo do estorno/contestação (o pedido cancelado com estorno mostra "ESTORNADO"). */
const SELOS_ESTORNO = {
  ESTORNADO: 'ESTORNADO',
  ESTORNADO_PARCIAL: 'ESTORNO PARCIAL',
  ESTORNO_PENDENTE: 'ESTORNO PENDENTE',
  CONTESTADO: 'CONTESTADO',
};
export const seloEstorno = (p) => (pagoOnline(p) ? (SELOS_ESTORNO[p.pagamentoOnline.situacao] ?? null) : null);

/**
 * "Recebi o dinheiro" (Decisão 22): é o próprio Finalizar nos pedidos em dinheiro, pagos na
 * entrega, com os entregadores do Taaki (`entregaPlataforma`). Os outros: "Finalizar".
 */
export const recebeDinheiro = (p) =>
  !pagoOnline(p) &&
  Boolean(p?.entregaPlataforma) &&
  !p.entregaPelaLojaEm &&
  p.chamado?.status === 'ACEITO' &&
  p.formaPagamento === 'DINHEIRO' &&
  !p.pagoEm;
export const rotuloFinalizar = (p) =>
  maquininhaPendente(p)
    ? 'Recebi a maquininha de volta'
    : dinheiroPendente(p?.chamado)
      ? 'Recebi o dinheiro do entregador'
      : recebeDinheiro(p)
        ? 'Recebi o dinheiro'
        : 'Finalizar';

/**
 * Modo HÍBRIDO: o entregador do Taaki entregou um pedido cobrado com a maquininha da loja (cartão
 * ou Pix na entrega) e a loja ainda não confirmou que recebeu a maquininha de volta. O tipo sai da
 * forma do pedido; a baixa mantém essa forma (nunca vira dinheiro no caixa).
 */
export const maquininhaPendente = (p) => dinheiroPendente(p?.chamado) && tipoDaPendencia(p) === 'MAQUININHA';

// ───────── Modo HÍBRIDO: "Chamar entregador Taaki" ─────────

/** Códigos em que o botão nem aparece (a loja não é híbrida, sem entrega, já chamou, encerrado). */
const SEM_BOTAO_TAAKI = ['SO_HIBRIDO', 'SEM_ENTREGA', 'JA_CHAMADO', 'ENTREGA_EM_ANDAMENTO', 'PEDIDO_ENCERRADO'];

/**
 * O botão "Chamar entregador Taaki" a partir da prévia da API (`GET /equipe/pedidos/:id/chamar-taaki`):
 * null = não aparece (API antiga, loja não híbrida…); `{ bloqueado, motivo }` = aparece, travado com
 * o motivo (bairro fora da tabela, termo não aceito, saiu com o motoboy, esperando o aceite).
 */
export function botaoChamarTaaki(previa) {
  if (!previa) return null;
  if (previa.podeChamar) return { bloqueado: false, motivo: '' };
  if (SEM_BOTAO_TAAKI.includes(previa.codigo)) return null;
  return { bloqueado: true, motivo: previa.mensagem ?? '' };
}

/** Linha "Entrega:" do detalhe na loja híbrida (prévia já carregada). */
export function textoEntregaHibrido(p, previa) {
  if (!previa || previa.codigo === 'SO_HIBRIDO' || p?.retirarNoBalcao || !p?.enderecoTexto) return null;
  return p.taakiChamadoEm ? 'Entrega: entregador do Taaki (chamado pela loja)' : 'Entrega: motoboy da loja';
}

/** A loja pode cancelar no PDV? Pago online e já aceito: não (só o Taaki, Decisão 1). */
export const lojaPodeCancelar = (p) =>
  estaAberto(p) && !(pagoOnline(p) && p.aceitoEm && !['ESTORNADO', 'CONTESTADO'].includes(p.pagamentoOnline.situacao));

/**
 * Pedidos que passaram dos 5 minutos sem aceite e ainda não tocaram de novo (um toque extra
 * por pedido). `jaAlertados`: ids que já tocaram.
 */
export const pedidosParaRealertar = (pedidos, jaAlertados, agora = new Date()) =>
  pedidos.filter((p) => aceiteAtrasado(p, agora) && !jaAlertados.has(p.id)).map((p) => p.id);

// ───────── Chamado do entregador do Taaki (Etapa 2) ─────────

/** "Pronto (chamar entregador)": pedido aberto, com entrega pelos entregadores do Taaki, sem chamado. */
export const podeChamarEntregador = (p) =>
  estaAberto(p) && Boolean(p?.entregaPlataforma) && !p.retirarNoBalcao && Boolean(p.enderecoTexto) && !p.chamado;

/**
 * "Entregar com motoboy da loja" (auditoria): só enquanto o chamado está disponível (ninguém do
 * Taaki aceitou). Depois do aceite, quem finaliza é o entregador (ENTREGA_EM_ANDAMENTO).
 */
export const podeEntregarPelaLoja = (p) => estaAberto(p) && Boolean(p?.entregaPlataforma) && p.chamado?.status === 'DISPONIVEL';

// ───────── Entrega e exceções (Etapa 3) ─────────

const aceito = (p) => (p?.chamado?.status === 'ACEITO' ? p.chamado : null);

/** Entregador do Taaki com o pedido e ainda sem "Entregue": quem finaliza é ele (a API recusa). */
export const entregaEmAndamento = (p) => Boolean(aceito(p) && !aceito(p).entregueEm);

/**
 * A loja pode finalizar (ou dar a baixa do dinheiro)? Não com o entregador do Taaki levando, nem
 * com o chamado ainda chamando (auditoria: o caminho é "Entregar com motoboy da loja", que tira o
 * pedido dos entregadores; finalizar direto seria uma entrega da loja sem ela perceber).
 */
export const podeFinalizar = (p) => estaAberto(p) && !entregaEmAndamento(p) && p?.chamado?.status !== 'DISPONIVEL';

/** Refação (pedido perdido pelo entregador): o "Pronto" avisa só o entregador dele. */
export const podeMarcarRefacaoPronta = (p) => estaAberto(p) && Boolean(aceito(p)?.refacaoDesde && !aceito(p).refacaoProntaEm);

/**
 * "Pedido devolvido: cliente não atendeu": pedido de entrega aberto. Com entregador do Taaki, só
 * depois de ele marcar "Cliente não atendeu"; com motoboy próprio, a loja decide.
 */
export const podeDevolver = (p) =>
  estaAberto(p) &&
  p.canal !== 'SALAO' &&
  Boolean(p.enderecoTexto) &&
  !p.retirarNoBalcao &&
  (p.entregaPlataforma && !p.entregaPelaLojaEm ? Boolean(aceito(p)?.naoAtendidoEm) : true);

/**
 * Status do menu: com entregador do Taaki, "Saiu para entrega" é o "Retirei" dele; depois que ele
 * retirou (ou entregou, ou o cliente não atendeu), a loja não muda mais o status (lista vazia).
 */
export function statusDoMenu(p) {
  const c = aceito(p);
  if (c && (c.retiradoEm || c.entregueEm || c.naoAtendidoEm)) return [];
  // Entrega pela loja: o motoboy dela leva, a loja marca a saída.
  return STATUS_ANDAMENTO.filter((s) => s !== 'SAIU_ENTREGA' || p?.entregaPelaLojaEm || !(p?.entregaPlataforma && !p.retirarNoBalcao && p.enderecoTexto));
}

/** Aviso do pedido encerrado: não entregue (cliente não atendeu) ou cancelado pelo cliente. */
export function avisoDoPedido(p) {
  if (p?.naoEntregueEm) return { classe: 'alerta', texto: 'Não entregue: cliente não atendeu. Entre em contato com o cliente.' };
  if (p?.status === 'CANCELADO' && p.canceladoPeloCliente) return { classe: 'alerta', texto: 'Cancelado pelo cliente' };
  // Aceite manual: recusado pela loja (com o motivo) ou cancelado pelo prazo.
  const recusa = textoDaRecusaNoPdv(p);
  if (recusa) return { classe: 'alerta', texto: recusa };
  return null;
}

/** O pedido acabou de ser cancelado pelo cliente (para tocar o alerta uma vez). */
export const canceladoPeloClienteAgora = (antes, depois) =>
  Boolean(depois?.status === 'CANCELADO' && depois.canceladoPeloCliente && antes && antes.status !== 'CANCELADO');

const minutosDesde = (d, agora) => Math.max(0, Math.floor((new Date(agora).getTime() - new Date(d).getTime()) / 60_000));

/**
 * Situação do chamado no painel: "Chamando entregador há 4 min" ou "Entregador: Marcos ·
 * (43) 99999-1234". null sem chamado (ou já encerrado).
 */
export function textoDoChamado(p, agora = new Date()) {
  const c = p?.chamado;
  if (p?.entregaPelaLojaEm) return { classe: 'aceito', texto: 'Entrega pelo motoboy da loja (a taxa fica com a loja)' };
  if (!c || c.status === 'ENCERRADO') return null;
  if (c.status === 'DISPONIVEL') {
    const min = minutosDesde(c.disponivelDesde, agora);
    const base = min < 1 ? 'Chamando entregador agora' : `Chamando entregador há ${min} min`;
    // Recusado por todos e reaberto sozinho (o Taaki paga um bônus ao entregador).
    const reaberto = c.reaberturas ? ` · reaberto ${c.reaberturas === 1 ? '1 vez' : `${c.reaberturas} vezes`}` : '';
    return { classe: 'chamando', texto: `${base}${reaberto}` };
  }
  const e = c.entregador;
  const nome = e?.nome ?? '—';
  // Etapa 3: a situação da entrega.
  if (c.entregueEm && dinheiroPendente(c) && tipoDaPendencia(p) === 'MAQUININHA') {
    return { classe: 'alerta', texto: `Maquininha da loja com ${nome}: cobrou ${formatarCentavos(c.dinheiroCentavos)} (dar baixa ao receber a maquininha)` };
  }
  if (c.entregueEm && dinheiroPendente(c)) {
    return { classe: 'alerta', texto: `Dinheiro pendente com ${nome}: ${formatarCentavos(c.dinheiroCentavos)} (dar baixa ao receber)` };
  }
  if (c.entregueEm) return { classe: 'aceito', texto: `Entregue por ${nome}` };
  if (c.naoAtendidoEm) return { classe: 'alerta', texto: `Cliente não atendeu: ${nome} voltando para a loja` };
  if (c.refacaoDesde && c.refacaoProntaEm) return { classe: 'aceito', texto: `Refação pronta: ${nome} vem buscar` };
  if (c.refacaoDesde) return { classe: 'alerta', texto: `REFAÇÃO: pedido perdido por ${nome}. Refaça e marque "Refação pronta".` };
  if (c.chegouEm) return { classe: 'aceito', texto: `${nome} chegou no endereço do cliente` };
  if (c.retiradoEm) return { classe: 'aceito', texto: `${nome} saiu para entrega` };
  // Aceito, ainda sem o "Retirei": quem aceitou e que está indo buscar.
  return { classe: 'aceito', texto: `Aceito por ${nome} · indo buscar na loja${e?.telefone ? ` · ${formatarTelefone(e.telefone)}` : ''}` };
}

/**
 * Situação do chamado numa chave: muda a cada passo (chamado, aceite, retirada, chegada, entrega…).
 * O aviso de sucesso do detalhe ("Chamando os entregadores do Taaki.") vale só enquanto a chave é a
 * de depois da ação: com o aceite de um entregador ele some e fica a situação de verdade.
 */
export function chaveDoChamado(p) {
  const c = p?.chamado;
  if (!c) return p?.entregaPelaLojaEm ? 'loja' : '';
  return [c.status, c.aceitoEm, c.retiradoEm, c.chegouEm, c.naoAtendidoEm, c.entregueEm, c.refacaoDesde, c.refacaoProntaEm, c.entregador?.nome]
    .map((v) => v ?? '')
    .join('|');
}

const formatarCentavos = (c) => `R$ ${(Number(c ?? 0) / 100).toFixed(2).replace('.', ',')}`;

/** Botões de contato do detalhe: cliente e, depois do aceite, o entregador (só os que têm número). */
export function contatosDoPedido(p) {
  const lista = [];
  const n = p?.numeroDia ? ` nº ${p.numeroDia}` : '';
  if (p?.telefone) {
    lista.push({ chave: 'cliente-ligar', rotulo: 'Ligar para o cliente', link: linkLigar(p.telefone) });
    lista.push({ chave: 'cliente-whats', rotulo: 'WhatsApp do cliente', link: linkWhatsapp(p.telefone, `Olá! Sobre o seu pedido${n}.`) });
  }
  const e = p?.chamado?.status === 'ACEITO' ? p.chamado.entregador : null;
  if (e?.telefone) {
    lista.push({ chave: 'entregador-ligar', rotulo: 'Ligar para o entregador', link: linkLigar(e.telefone) });
    lista.push({ chave: 'entregador-whats', rotulo: 'WhatsApp do entregador', link: linkWhatsapp(e.telefone, `Olá! Sobre o pedido${n}.`) });
  }
  return lista.filter((c) => c.link);
}

/**
 * Descontos do pedido separados: o da loja (digitado no PDV) e o cupom de lançamento do app (Etapa 5
 * dos entregadores; pago pelo Taaki, a parte dele já está dentro de `descontoCentavos`). API antiga
 * sem `cupomLancamento` = tudo como desconto da loja.
 */
export function descontosDoPedido(p) {
  const cupom = p?.cupomLancamento?.descontoCentavos ?? 0;
  return { lojaCentavos: Math.max(0, (p?.descontoCentavos ?? 0) - cupom), cupomCentavos: cupom };
}
