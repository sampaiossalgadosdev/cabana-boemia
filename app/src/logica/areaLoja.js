/**
 * Área do dono da loja no app (login de parceiro): regras puras, sem React Native (testadas).
 */
import { linhasDaPizza } from '@restaurante/shared/pizza';
import { paraBusca } from './lojas.js';
import { agruparItens } from '@restaurante/shared/itens';
import { nomeDaOrigem, NOME_ORIGEM } from '@restaurante/shared/origem';
import { formatarPreco } from './dinheiro.js';

/** Abas da área da loja (ícones do Ionicons; a ativa usa o nome cheio, as outras o "-outline"). */
export const ABAS_DA_LOJA = [
  { id: 'inicio', titulo: 'Início', icone: 'home' },
  { id: 'pedidos', titulo: 'Pedidos', icone: 'receipt' },
  { id: 'perfil', titulo: 'Perfil', icone: 'person' },
];

/** "Em qual loja?" do ADMIN: busca sem acento no nome e no slug; ativas primeiro, depois por nome. */
export function lojasParaEscolher(lojas, busca = '') {
  const termo = paraBusca(busca);
  return (lojas ?? [])
    .filter((l) => !termo || paraBusca(`${l.nome} ${l.slug}`).includes(termo))
    .sort((a, b) => Number(b.ativa) - Number(a.ativa) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
}

/** Rótulo de situação da loja no "Em qual loja?". */
export function situacaoParaAdmin(loja) {
  const partes = [];
  if (!loja.ativa) partes.push('inativa');
  if (loja.oculta) partes.push('escondida da vitrine');
  return partes.join(' · ');
}

// ───── Relatório do dia (o mesmo GET /retaguarda/relatorios/dia da retaguarda) ─────


export const NOME_FORMA = { PIX: 'Pix', DINHEIRO: 'Dinheiro', DEBITO: 'Cartão de débito', CREDITO: 'Cartão de crédito' };
const NOME_MEIO_ONLINE = { PIX: 'Pix pelo app', CARTAO_ONLINE: 'Cartão pelo app' };

const FUSO = 'America/Sao_Paulo';
const diaCivil = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });

/** "AAAA-MM-DD" de Brasília (o dia mostrado no seletor; "hoje" quem resolve é a API, pelo dia operacional). */
export const diaDeBrasilia = (agora = new Date()) => diaCivil.format(agora);

/** Dia ± n ("AAAA-MM-DD"), sem fuso (conta no calendário). */
export function mudarDia(dia, delta) {
  const [a, m, d] = dia.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + delta));
  return t.toISOString().slice(0, 10);
}

const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
/** "Hoje" | "Ontem" | "qua, 02/12". `dia` null = hoje. */
export function rotuloDoDia(dia, hoje) {
  if (!dia || dia === hoje) return 'Hoje';
  if (dia === mudarDia(hoje, -1)) return 'Ontem';
  const [a, m, d] = dia.split('-').map(Number);
  const semana = SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
  return `${semana}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

const peso = (g) => (g >= 1000 ? `${(g / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} kg` : `${g} g`);

/**
 * Relatório da API → o que a tela mostra: cartões (total, pedidos, ticket médio, taxas), formas de
 * pagamento (na entrega e online, só as que venderam), origens que venderam, os 5 mais vendidos e
 * os cancelados. Sem relatório = null.
 */
export function resumoDoRelatorio(r) {
  if (!r) return null;
  const cartoes = [
    { rotulo: 'Vendido', valor: formatarPreco(r.totalCentavos) },
    { rotulo: 'Pedidos', valor: String(r.quantidadePedidos) },
    { rotulo: 'Ticket médio', valor: formatarPreco(r.ticketMedioCentavos) },
    { rotulo: 'Taxas de entrega', valor: formatarPreco(r.taxaEntregaCentavos) },
  ];
  const formas = [
    ...(r.porFormaPagamento ?? [])
      .filter((f) => f.quantidade > 0)
      .map((f) => ({ nome: NOME_FORMA[f.forma] ?? f.forma, quantidade: f.quantidade, total: formatarPreco(f.totalCentavos), centavos: f.totalCentavos })),
    ...(r.pagoOnline ?? [])
      .filter((f) => f.quantidade > 0)
      .map((f) => ({ nome: NOME_MEIO_ONLINE[f.meio] ?? f.meio, quantidade: f.quantidade, total: formatarPreco(f.totalCentavos), centavos: f.totalCentavos })),
  ];
  const origens = (r.porOrigem ?? [])
    .filter((o) => o.quantidade > 0)
    .map((o) => ({ nome: NOME_ORIGEM[o.origem] ?? o.origem, quantidade: o.quantidade, total: formatarPreco(o.totalCentavos) }));
  const maisVendidos = (r.topPorQuantidade ?? []).slice(0, 5).map((p) => ({
    nome: p.nome,
    quantidade: p.pesoGramas ? `${p.quantidade}× (${peso(p.pesoGramas)})` : `${p.quantidade}×`,
    total: formatarPreco(p.totalCentavos),
  }));
  const maior = Math.max(1, ...formas.map((f) => f.centavos));
  return {
    cartoes,
    formas: formas.map((f) => ({ ...f, proporcao: f.centavos / maior })),
    origens,
    maisVendidos,
    cancelados: r.cancelados?.quantidade ? `${r.cancelados.quantidade} cancelado${r.cancelados.quantidade > 1 ? 's' : ''} (${formatarPreco(r.cancelados.totalCentavos)}), fora do total` : null,
    vazio: r.quantidadePedidos === 0,
  };
}

// ───── Pedidos (só visualização: o balcão continua no PDV) ─────

export const ABAS_DE_PEDIDOS = [
  { id: 'delivery', titulo: 'Delivery' },
  { id: 'salao', titulo: 'Salão' },
];

// Aceite manual: o pedido esperando o aceite (no PDV) também está em andamento (só leitura aqui).
const STATUS_ABERTOS = ['AGUARDANDO_ACEITE', 'ABERTO', 'CONFIRMADO', 'EM_PREPARO', 'SAIU_ENTREGA'];
export const NOME_STATUS = {
  AGUARDANDO_ACEITE: 'Aguardando aceite',
  ABERTO: 'Em aberto',
  CONFIRMADO: 'Em aberto',
  EM_PREPARO: 'Em preparo',
  SAIU_ENTREGA: 'Saiu para entrega',
  FINALIZADO: 'Finalizado',
  CANCELADO: 'Cancelado',
};

/** Delivery, retirada e encomendas do dia (sem o salão), o mais novo primeiro; `andamento` = só os abertos. */
export function pedidosDoDelivery(pedidos, { andamento = true } = {}) {
  return (pedidos ?? [])
    .filter((p) => p.canal !== 'SALAO' && (!andamento || STATUS_ABERTOS.includes(p.status)))
    .sort((a, b) => new Date(b.criadoEm) - new Date(a.criadoEm) || b.id - a.id);
}

const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
export const horaDe = (instante) => hora.format(new Date(instante));

/** "Pago online · Pix" | "Pago · Pix" | "Na entrega · Dinheiro". */
export function textoDoPagamento(p) {
  if (p.pagamentoOnline?.meio) return `Pago online · ${p.pagamentoOnline.meio === 'PIX' ? 'Pix' : 'Cartão'}`;
  const forma = NOME_FORMA[p.formaPagamento] ?? '';
  if (p.pagoEm) return `Pago · ${forma}`;
  return forma ? `Na entrega · ${forma}` : '';
}

/** Linha do pedido na lista: título, status, origem, quando, pagamento, total e onde entregar. */
export function linhaDoPedido(p) {
  const tipo = p.retirarNoBalcao ? 'Retirada' : p.encomenda ? 'Encomenda' : 'Delivery';
  return {
    id: p.id,
    titulo: `${tipo} #${p.numeroDia ?? '—'} · ${p.nomeCliente ?? ''}`.trim(),
    status: NOME_STATUS[p.status] ?? p.status,
    aberto: STATUS_ABERTOS.includes(p.status),
    cancelado: p.status === 'CANCELADO',
    origem: nomeDaOrigem(p),
    quando: p.encomenda && p.agendadoPara ? `Para ${horaDe(p.agendadoPara)}` : horaDe(p.criadoEm),
    pagamento: textoDoPagamento(p),
    total: formatarPreco(p.totalCentavos),
    onde: p.retirarNoBalcao ? 'Retirada no balcão' : [p.enderecoTexto, p.bairroNome].filter(Boolean).join(' · '),
    // Entregador do Taaki: chamando, ou quem aceitou.
    entregador: textoDoChamado(p.chamado),
  };
}

/** "Chamando entregador" | "Entregador: Marcos" | null (sem chamado). */
export function textoDoChamado(chamado) {
  if (!chamado || chamado.status === 'ENCERRADO') return chamado?.entregador?.nome ? `Entregador: ${chamado.entregador.nome}` : null;
  if (chamado.status === 'DISPONIVEL') return 'Chamando entregador';
  return chamado.entregador?.nome ? `Entregador: ${chamado.entregador.nome}` : null;
}

/** Itens agrupados como no PDV ("3× X-Burger"), com adicionais e observação. */
export function itensParaMostrar(itens) {
  return agruparItens((itens ?? []).filter((i) => !i.canceladoEm)).map((i) => ({
    chave: i.ids.join('-'),
    texto: i.pesoGramas ? `${i.nome} (${peso(i.pesoGramas)})` : `${i.quantidade}× ${i.nome}`,
    total: formatarPreco(i.totalCentavos),
    // Pizza: sabores (com a fração) e a borda, antes dos adicionais.
    adicionais: [...(i.pizza ? linhasDaPizza(i.pizza) : []), ...(i.adicionais ?? []).map((a) => `+ ${a.quantidade}× ${a.nome}`)],
    observacao: i.observacao || null,
  }));
}

/** "há 5 min" | "há 1 h 20 min". */
export function tempoAberta(criadoEm, agora = new Date()) {
  const min = Math.max(0, Math.floor((agora - new Date(criadoEm)) / 60000));
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return `há ${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
}

/** Comanda do salão (aberta): nome, mesa, total, itens e o tempo aberta; a mais antiga primeiro (como o PDV). */
export function linhasDasComandas(comandas, agora = new Date()) {
  return [...(comandas ?? [])]
    .sort((a, b) => new Date(a.criadoEm) - new Date(b.criadoEm))
    .map((c) => {
      const unidades = (c.itens ?? []).filter((i) => !i.canceladoEm).reduce((s, i) => s + (i.pesoGramas ? 1 : i.quantidade), 0);
      return {
        id: c.id,
        titulo: c.nomeCliente ?? `Comanda #${c.numeroDia}`,
        mesa: c.mesaRotulo ? `Mesa ${c.mesaRotulo}` : null,
        total: formatarPreco(c.totalCentavos),
        itens: `${unidades} ${unidades === 1 ? 'item' : 'itens'}`,
        aberta: tempoAberta(c.criadoEm, agora),
        abertaPor: c.abertaPor ? `por ${c.abertaPor}` : null,
      };
    });
}
