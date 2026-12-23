/**
 * Papéis da térmica, montados como linhas de texto já alinhadas pelo montador de layout
 * (`layoutCupom.js`: largura de cada fonte, quebra por palavra, colunas). Puro (sem
 * dependências): o PDV converte as linhas em ESC/POS, ou grava em .txt no modo teste, e os
 * testes comparam o texto.
 *
 * Visual (lote "visual da impressão", modelo do ticket de entrega do dono): cabeçalho com o
 * nome da loja em negrito e o tipo do papel em fonte pequena; identificação grande à esquerda
 * ("DELIVERY #60", "BALCÃO #61", "COMANDA MARIA"); blocos separados por linha tracejada;
 * econômico em papel (continuação de texto longo na margem, rodapé numa linha).
 *
 * Papéis:
 * - Ticket de entrega/retirada (PEDIDO sem ilha, impressora principal).
 * - Ordem de produção (PEDIDO com ilha): só os itens da ilha, sem valores, sem o nome da loja.
 * - CANCELADO na ilha (CANCELAMENTO com ilha ou CANCELAMENTO_ITEM), sem o nome da loja.
 * - Cancelamento completo (CANCELAMENTO sem ilha), pré-conta, conta, fechamento de caixa e
 *   resumo do dia.
 * A marca do Taaki sai só nos papéis do cliente (ticket, pré-conta e conta).
 */
import { formatarTelefone } from './telefone.js';
import { agruparItens } from './itens.js';
import { formatarDistancia } from './mapa.js';
import { NOME_TIPO_CARTAO_ONLINE, linhasPorTipo, nomeDoPagamentoOnline } from './formasPagamento.js';
import { NOME_ORIGEM_CURTO } from './origem.js';
import { pagamentosPorForma, recebimentosValidos, resumoDoPagamento } from './recebimento.js';
import { criarLayout, layoutParaTexto, limparTexto, quebrar } from './layoutCupom.js';
import { fracao } from './pizza.js';

export { limparTexto, quebrar };

export const LARGURAS = [48, 32];
export const TIPOS_CUPOM = ['PEDIDO', 'CANCELAMENTO', 'CONTA', 'FECHAMENTO', 'RELATORIO_DIA', 'CANCELAMENTO_ITEM', 'PRE_CONTA'];
/** Rodapé dos papéis do cliente. */
export const MARCA = 'Taaki Delivery - taakidelivery.com.br';

const FUSO = 'America/Sao_Paulo';
const NOME_CANAL = { SITE: 'Site', APP: 'App', WHATSAPP: 'WhatsApp', SALAO: 'Salão' };
const NOME_PAGAMENTO = { PIX: 'Pix', DINHEIRO: 'Dinheiro', DEBITO: 'Débito', CREDITO: 'Crédito' };
/** Meio do pagamento online (pedido.pagamentoOnline.meio). */
const NOME_MEIO_ONLINE = { PIX: 'Pix', CARTAO_ONLINE: 'Cartão' };

const dataHora = new Intl.DateTimeFormat('en-US', {
  timeZone: FUSO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Instante → "14/11/2026 20:15" no horário de São Paulo. */
export function formatarDataHora(instante) {
  const p = Object.fromEntries(dataHora.formatToParts(new Date(instante)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

/** Centavos → "R$ 1.234,56" (sem Intl: mesmo texto em qualquer máquina). */
export function formatarDinheiro(centavos) {
  const v = Math.round(Number(centavos) || 0);
  const sinal = v < 0 ? '-' : '';
  const abs = Math.abs(v);
  const reais = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sinal}R$ ${reais},${String(abs % 100).padStart(2, '0')}`;
}

/** Gramas → "0,450 kg". */
export const formatarPeso = (g) => `${(g / 1000).toFixed(3).replace('.', ',')} kg`;

/** "3,2 km" ou "~3,2 km (estimada)" (linha reta × 1,3 quando a rota falhou). */
export function textoDistancia(pedido) {
  if (!Number.isInteger(pedido?.distanciaMetros)) return null;
  const d = formatarDistancia(pedido.distanciaMetros);
  return pedido.distanciaEstimada ? `~${d} (estimada)` : d;
}

/**
 * Quem originou: "Aplicativo" ou "Site" nos pedidos do cliente; nos do PDV (e do salão), o
 * atendente: quem enviou à cozinha (`usuario` do trabalho) ou quem registrou o pedido.
 * @returns {{ origem: string | null, atendente: string | null }}
 */
export function responsavelDoPedido(pedido, usuario = null) {
  if (pedido.canal === 'APP') return { origem: 'Aplicativo', atendente: null };
  if (pedido.canal === 'SITE') return { origem: 'Site', atendente: null };
  return { origem: null, atendente: usuario?.nome ?? pedido.registradoPor ?? null };
}

const hora = (instante) => formatarDataHora(instante).slice(11);
const maiusculas = (t) => limparTexto(t).toUpperCase();
/** Valor da tabela de itens: sem "R$" (mais espaço para o nome). */
const valorDeItem = (centavos) => formatarDinheiro(centavos).replace('R$ ', '');
const nomeDaForma = (forma) => NOME_PAGAMENTO[forma] ?? forma;

// ---------------------------------------------------------------- blocos comuns

/** Nome da loja em negrito e o tipo do papel em fonte pequena, centralizados. */
function cabecalho(l, restaurante, tipoDoPapel) {
  l.centro(restaurante, { negrito: true });
  l.pequeno(tipoDoPapel, { alinhar: 'centro' });
  l.separador();
}

/** Cabeçalho da OP e do CANCELADO: sem o nome da loja, só o tipo e a ilha. */
function cabecalhoDaIlha(l, titulo) {
  l.centro(titulo, { negrito: true });
  l.separador();
}

/** "DELIVERY #60", "BALCÃO #61" (retirada no balcão) ou "COMANDA MARIA". */
function identificacao(pedido) {
  if (pedido.canal === 'SALAO') return `COMANDA ${maiusculas(pedido.nomeCliente)}`;
  return `${pedido.retirarNoBalcao ? 'BALCÃO' : 'DELIVERY'} #${pedido.numeroDia}`;
}

/** Comanda: o número e a mesa, logo abaixo do nome grande. */
function linhaDaComanda(l, pedido) {
  if (pedido.canal !== 'SALAO') return;
  l.texto(`Comanda nº ${pedido.numeroDia}${pedido.mesaRotulo ? ` - Mesa ${pedido.mesaRotulo}` : ''}`, { negrito: true });
}

function linhaEncomenda(l, pedido) {
  if (pedido.encomenda && pedido.agendadoPara) l.texto(`Encomenda para: ${formatarDataHora(pedido.agendadoPara)}`, { negrito: true });
}

/**
 * Cliente em negrito, rótulo e valor na mesma linha (continuação na margem). Endereço com o
 * complemento/referência e o bairro (o pedido não guarda a cidade).
 */
function blocoCliente(l, pedido, { distancia = false } = {}) {
  l.rotulo('Cliente:', maiusculas(pedido.nomeCliente), { negrito: true });
  if (pedido.telefone) l.rotulo('Telefone:', formatarTelefone(pedido.telefone), { negrito: true });
  if (pedido.enderecoTexto) {
    const bairro = pedido.bairroNome ? ` - ${limparTexto(pedido.bairroNome)}` : '';
    l.rotulo('Endereço:', `${maiusculas(pedido.enderecoTexto)}${bairro}`, { negrito: true });
    const d = distancia && textoDistancia(pedido);
    if (d) l.rotulo('Distância:', d);
  }
}

/** Colunas de valor da tabela de itens: 80 mm com "Vlr. unit" e "Valor"; 58 mm só "Valor". */
const colunasDeValor = (colunas) => (colunas >= 48 ? [9, 9] : [9]);

/** Cabeçalho da tabela: uma linha só, logo depois do bloco anterior, com o separador embaixo. */
function cabecalhoDosItens(l) {
  const larguras = colunasDeValor(l.colunas);
  l.tabela('', 'Produto', larguras.length === 2 ? ['Vlr. unit', 'Valor'] : ['Valor'], { larguras, recuo: 0 });
  l.separador();
}

/**
 * Itens com valores: "2 x X-BACON  25,00  62,00" (em 58 mm só o valor da linha). Adicionais
 * (valor por unidade do item) e OBS em negrito logo abaixo, recuados.
 * `Vlr. unit` = preço do produto (por quilo no prato por kg); `Valor` = total da linha, já com
 * os adicionais. Pizza: "1 x PIZZA GRANDE (8 FATIAS)" (unitário = preço do tamanho), os sabores
 * ("- 1/2 06 · Calabresa"), a borda com o preço dela no tamanho e "- Obs:".
 */
function itensComValor(l, itens, { observacoes = true } = {}) {
  const larguras = colunasDeValor(l.colunas);
  const duas = larguras.length === 2;
  for (const item of itens) {
    const qtd = item.pesoGramas ? `${formatarPeso(item.pesoGramas)} x ` : `${item.quantidade} x `;
    const unit = item.pesoGramas ? `${valorDeItem(item.precoUnitarioCentavos)}/kg` : valorDeItem(item.precoUnitarioCentavos);
    l.tabela(qtd, maiusculas(item.nome), duas ? [unit, valorDeItem(item.totalCentavos)] : [valorDeItem(item.totalCentavos)], { larguras });
    // 58 mm sem a coluna do unitário: o preço do quilo vai embaixo (o do produto por unidade não).
    if (!duas && item.pesoGramas) l.texto(`R$ ${unit}`, { recuo: 2 });
    for (const a of item.adicionais ?? []) {
      const valor = a.precoUnitarioCentavos ? valorDeItem(a.precoUnitarioCentavos * a.quantidade) : 'grátis';
      l.tabela('  + ', `${a.quantidade}x ${a.nome}`, duas ? [valor, ''] : [valor], { larguras, recuo: 4, negrito: true });
    }
    if (item.pizza) {
      for (const sabor of saboresDaPizza(item.pizza)) l.tabela('  - ', sabor, [], { larguras: [], recuo: 4, negrito: true });
      if (item.pizza.borda) {
        const valor = item.pizza.bordaPrecoCentavos ? valorDeItem(item.pizza.bordaPrecoCentavos) : 'grátis';
        l.tabela('  - ', `Borda: ${item.pizza.borda}`, duas ? [valor, ''] : [valor], { larguras, recuo: 4, negrito: true });
      }
    }
    // Nota da conta (ex.: "Dividido em 3 partes"): não é observação do cliente.
    if (item.nota) l.texto(item.nota, { recuo: 2 });
    if (observacoes && item.observacao) l.rotulo(item.pizza ? '  - Obs:' : '  OBS:', item.observacao, { negrito: true, recuo: item.pizza ? 4 : 2 });
  }
}

/** Sabores da pizza com a fração ("1/2 06 · Calabresa"; um sabor só, sem fração). */
function saboresDaPizza(pizza) {
  const f = fracao(pizza.sabores?.length ?? 0);
  return (pizza.sabores ?? []).map((s) => (f ? `${f} ${s.nome}` : s.nome));
}

function obsDoPedido(l, pedido) {
  if (pedido.observacao) l.rotulo('OBS DO PEDIDO:', pedido.observacao, { negrito: true });
}

/**
 * "Total de produtos" (com entrega ou desconto), taxa ("Grátis" com entrega sem taxa), desconto da
 * loja, cupom de lançamento (a parte dele dentro do desconto total, linha própria) e "Total geral".
 */
/** Rótulo do cupom pago pelo Taaki: "Cupom BAILE10" (aba Cupons do app) ou "Cupom de lançamento". */
export function rotuloDoCupom(pedido) {
  return pedido?.cupom?.codigo ? `Cupom ${pedido.cupom.codigo}` : 'Cupom de lançamento';
}

function blocoTotais(l, pedido) {
  const entrega = pedido.taxaEntregaCentavos > 0 || pedido.enderecoTexto;
  const cupom = pedido.cupomLancamento?.descontoCentavos ?? 0;
  const daLoja = (pedido.descontoCentavos ?? 0) - cupom;
  if (entrega || pedido.descontoCentavos > 0) l.esqDir('Total de produtos', formatarDinheiro(pedido.subtotalCentavos));
  if (entrega) {
    const gratis = pedido.enderecoTexto && pedido.taxaEntregaCentavos === 0;
    l.esqDir('Taxa de entrega', gratis ? 'Grátis' : formatarDinheiro(pedido.taxaEntregaCentavos));
  }
  if (daLoja > 0) l.esqDir('Desconto', `-${formatarDinheiro(daLoja)}`);
  if (cupom > 0) l.esqDir(rotuloDoCupom(pedido), `-${formatarDinheiro(cupom)}`);
  l.esqDir('Total geral', formatarDinheiro(pedido.totalCentavos), { negrito: true });
}

/** "Troco para: R$ 50,00 | Troco: R$ 13,00" (em duas linhas se não couber). */
function linhaTroco(l, pedido) {
  const para = `Troco para: ${formatarDinheiro(pedido.trocoParaCentavos)}`;
  const troco = `Troco: ${formatarDinheiro(pedido.trocoParaCentavos - pedido.totalCentavos)}`;
  if (para.length + 3 + troco.length <= l.colunas) l.texto(`${para} | ${troco}`, { negrito: true });
  else l.texto(para, { negrito: true }).texto(troco, { negrito: true });
}

/** Forma de pagamento e valor, em negrito e altura dupla; troco do dinheiro a cobrar. */
function blocoFormaDoPedido(l, pedido) {
  if (!pedido.formaPagamento) return;
  l.pequeno('Formas de pagamento');
  const online = pedido.pagamentoOnline;
  const forma = online && online.meio in NOME_MEIO_ONLINE ? nomeDoPagamentoOnline(online) : nomeDaForma(pedido.formaPagamento);
  l.esqDir(maiusculas(forma), formatarDinheiro(pedido.totalCentavos), { negrito: true, alto: true });
  if (!online && !pedido.pagoEm && pedido.formaPagamento === 'DINHEIRO' && pedido.trocoParaCentavos) linhaTroco(l, pedido);
}

/**
 * O que o entregador (ou o balcão) faz: "COBRAR: R$ X"; pago online pelo app ou já pago no
 * balcão: não cobra nada.
 */
function linhaCobrar(l, pedido) {
  let texto = `COBRAR: ${formatarDinheiro(pedido.totalCentavos)}`;
  if (pedido.pagamentoOnline) texto = 'PAGO ONLINE - NÃO COBRAR';
  else if (pedido.pagoEm) texto = 'JÁ PAGO - NÃO COBRAR';
  l.centro(texto, { negrito: true, alto: true });
}

/** Rodapé numa linha (fonte pequena): "Origem: Aplicativo · 14/11/2026 20:15" ou "Atendente: Ana · …". */
function rodape(l, pedido, { usuario = null, quando, prefixoData = '', rotulo = 'Atendente' } = {}) {
  const { origem, atendente } = responsavelDoPedido(pedido, usuario);
  const quem = origem ? `Origem: ${origem}` : atendente ? `${rotulo}: ${atendente}` : '';
  const data = `${prefixoData}${formatarDataHora(quando)}`;
  l.pequeno(quem ? `${quem} · ${data}` : data);
}

const marca = (l) => l.pequeno(MARCA, { alinhar: 'centro' });

/**
 * Pedido com bebida alcoólica (categoria marcada +18): quem entrega confere o documento (venda para
 * menor de 18 é proibida; o cliente declarou ter 18 anos ou mais no app). Depois do "COBRAR".
 */
function avisoDeAlcool(l, pedido) {
  if (!pedido.temBebidaAlcoolica) return;
  l.separador('*');
  l.centro('BEBIDA ALCOÓLICA (+18)', { negrito: true, alto: true });
  l.centro('Conferir documento na entrega', { negrito: true });
}

/**
 * Comanda de refação (Etapa 3 dos entregadores): o pedido foi perdido ou derrubado pelo
 * entregador do Taaki e a loja refaz. Aviso grande no topo, com o número do pedido original e o
 * nome do entregador (o pedido refeito volta para ele).
 */
function avisoDeRefacao(l, trabalho) {
  if (!trabalho.refacao) return;
  l.grande('REFAÇÃO', { alinhar: 'centro' });
  l.centro('Pedido perdido pelo entregador', { negrito: true, alto: true });
  l.rotulo('Pedido original:', `#${trabalho.pedido.numeroDia}`, { negrito: true });
  if (trabalho.refacao.entregador) l.rotulo('Entregador:', maiusculas(trabalho.refacao.entregador), { negrito: true });
  l.separador('*');
}

// ---------------------------------------------------------------- papéis

/** Ticket de entrega (ou de retirada): o papel que vai com o pedido. */
function ticket(l, trabalho, restaurante, { qrMapa }) {
  const { pedido } = trabalho;
  const salao = pedido.canal === 'SALAO';
  avisoDeRefacao(l, trabalho);
  cabecalho(l, restaurante, salao ? 'Pedido' : pedido.retirarNoBalcao ? 'Retirada no balcão' : 'Ticket de entrega');
  l.grande(identificacao(pedido));
  linhaDaComanda(l, pedido);
  // Refação: o "tempo previsto" era do pedido original (já passou); não repete (auditoria).
  if (pedido.tempoEstimadoMin && !trabalho.refacao) {
    const ate = hora(new Date(new Date(pedido.criadoEm).getTime() + pedido.tempoEstimadoMin * 60_000));
    l.pequeno(`Tempo previsto: ${pedido.tempoEstimadoMin} minutos (até ${ate})`);
  }
  linhaEncomenda(l, pedido);
  l.separador();
  if (!salao) blocoCliente(l, pedido, { distancia: true });
  cabecalhoDosItens(l);
  itensComValor(l, pedido.itens);
  obsDoPedido(l, pedido);
  l.separador();
  if (pedido.formaPagamento) {
    blocoFormaDoPedido(l, pedido);
    l.separador();
  }
  blocoTotais(l, pedido);
  l.separador();
  linhaCobrar(l, pedido);
  if (!salao) avisoDeAlcool(l, pedido);
  // QR do pino do cliente: o entregador abre no celular.
  if (qrMapa && pedido.linkMapa && pedido.enderecoTexto) {
    l.pequeno('Mapa da entrega', { alinhar: 'centro' });
    l.qr(pedido.linkMapa);
  }
  l.separador();
  rodape(l, pedido, { quando: pedido.criadoEm });
  marca(l);
  return l.linhas;
}

/** Cancelamento do pedido inteiro, na principal: o mesmo estilo do ticket, sem cobrança nem OBS. */
function cancelamentoCompleto(l, trabalho, restaurante) {
  const { pedido } = trabalho;
  cabecalho(l, restaurante, 'Pedido cancelado');
  l.grande('CANCELADO');
  l.grande(identificacao(pedido));
  linhaDaComanda(l, pedido);
  l.separador();
  if (pedido.canal !== 'SALAO') blocoCliente(l, pedido);
  cabecalhoDosItens(l);
  itensComValor(l, pedido.itens, { observacoes: false });
  l.separador();
  blocoTotais(l, pedido);
  l.separador();
  l.texto(`Cancelado em ${formatarDataHora(trabalho.criadoEm)}`, { negrito: true });
  rodape(l, pedido, { quando: pedido.criadoEm, prefixoData: 'Pedido em ' });
  return l.linhas;
}

/**
 * Itens a produzir: quantidade e nome em altura dupla e negrito; adicionais e OBS em negrito.
 * Pizza: os sabores (com a fração) e a borda também em altura dupla (a cozinha lê de longe).
 */
function itensDeProducao(l, itens, { observacoes = true } = {}) {
  for (const item of agruparItens(itens)) {
    const qtd = item.pesoGramas ? `${formatarPeso(item.pesoGramas)} x ` : `${item.quantidade} x `;
    l.tabela(qtd, maiusculas(item.nome), [], { larguras: [], negrito: true, alto: true });
    for (const a of item.adicionais ?? []) l.texto(`+ ${a.quantidade}x ${a.nome}`, { negrito: true, recuo: 2 });
    if (item.pizza) {
      const linha = (t) => l.tabela('  - ', t, [], { larguras: [], recuo: 4, negrito: true, alto: true });
      for (const sabor of saboresDaPizza(item.pizza)) linha(sabor);
      if (item.pizza.borda) linha(`Borda: ${item.pizza.borda}`);
    }
    if (observacoes && item.observacao) l.rotulo(item.pizza ? '  - Obs:' : '  OBS:', item.observacao, { negrito: true, recuo: item.pizza ? 4 : 2 });
  }
}

/** Quem é: o cliente (delivery/retirada) ou o número e a mesa (comanda). */
function quemNaIlha(l, pedido) {
  if (pedido.canal === 'SALAO') linhaDaComanda(l, pedido);
  else l.rotulo('Cliente:', maiusculas(pedido.nomeCliente), { negrito: true });
}

/**
 * Ordem de produção da ilha (cozinha): só os itens dela (a API manda filtrado), sem valores.
 * Salão: "COMANDA NOME" com a hora do envio e, do segundo envio em diante, "ADICIONAL" acima.
 */
function ordemDeProducao(l, trabalho) {
  const { pedido } = trabalho;
  const salao = pedido.canal === 'SALAO';
  avisoDeRefacao(l, trabalho);
  cabecalhoDaIlha(l, `Ordem de produção - ${limparTexto(trabalho.ilha?.nome ?? '')}`);
  if (trabalho.adicional) l.grande('ADICIONAL');
  l.grande(identificacao(pedido));
  quemNaIlha(l, pedido);
  linhaEncomenda(l, pedido);
  l.separador();
  itensDeProducao(l, pedido.itens);
  if (!salao) obsDoPedido(l, pedido);
  l.separador();
  if (trabalho.outrasIlhas?.length) l.texto(`Também tem itens em: ${trabalho.outrasIlhas.join(', ')}`, { negrito: true });
  // Salão: a hora do envio à cozinha (na reimpressão continua a do envio, não a de agora).
  // Lote do app do garçom: "Garçom: Ana" (a cozinha sabe de onde veio).
  if (salao) {
    rodape(l, pedido, {
      usuario: trabalho.usuario,
      quando: trabalho.enviadoEm ?? trabalho.criadoEm,
      prefixoData: 'Enviado em ',
      rotulo: trabalho.garcom ? 'Garçom' : 'Atendente',
    });
  }
  else rodape(l, pedido, { usuario: trabalho.usuario, quando: pedido.criadoEm });
  return l.linhas;
}

/**
 * "CANCELADO" na ilha: item removido depois de enviado à cozinha (CANCELAMENTO_ITEM) ou o
 * pedido inteiro cancelado (CANCELAMENTO com ilha), com o número, os itens e as quantidades.
 */
function avisoDeCancelamento(l, trabalho) {
  const { pedido } = trabalho;
  cabecalhoDaIlha(l, `Cancelamento - ${limparTexto(trabalho.ilha?.nome ?? '')}`);
  l.grande('CANCELADO');
  l.grande(identificacao(pedido));
  quemNaIlha(l, pedido);
  l.separador();
  itensDeProducao(l, pedido.itens, { observacoes: false });
  l.separador();
  const quem = trabalho.usuario?.nome;
  l.texto(`Cancelado${quem ? ` por ${quem}` : ''} em ${formatarDataHora(trabalho.criadoEm)}`, { negrito: true });
  return l.linhas;
}

/**
 * Itens da conta e da pré-conta agrupados ("4 x COCA"); a unidade dividida fica numa linha
 * própria com "Dividido em 3 partes".
 */
function itensDaConta(pedido) {
  const ativos = (pedido.itens ?? []).filter((i) => !i.canceladoEm);
  return agruparItens(ativos, { extra: (i) => (i.partes?.length ? `d${i.id}` : '') }).map((x) =>
    x.partes?.length ? { ...x, nota: `Dividido em ${x.partes.length} partes` } : x,
  );
}

/** Topo da pré-conta e da conta: "COMANDA NOME", número/mesa e a tabela de itens. */
function topoDaComanda(l, trabalho, restaurante, tipoDoPapel) {
  const { pedido } = trabalho;
  cabecalho(l, restaurante, tipoDoPapel);
  l.grande(identificacao(pedido));
  linhaDaComanda(l, pedido);
  cabecalhoDosItens(l);
  itensComValor(l, itensDaConta(pedido));
  l.separador();
}

/**
 * Pré-conta do salão: itens com valores, pagamentos já recebidos (hora, forma e valor) e
 * "Total", "Pago" e "Falta". Não fecha nada; não é comprovante de pagamento.
 */
function preConta(l, trabalho, restaurante) {
  const { pedido } = trabalho;
  topoDaComanda(l, trabalho, restaurante, 'Pré-conta');
  const recebidos = recebimentosValidos(pedido.recebimentos);
  if (recebidos.length) {
    l.pequeno('Pagamentos recebidos');
    for (const r of recebidos) l.esqDir(`${hora(r.criadoEm)} ${nomeDaForma(r.formaPagamento)}`, formatarDinheiro(r.valorCentavos), { negrito: true });
    l.separador();
  }
  const { totalCentavos, pagoCentavos, faltaCentavos } = resumoDoPagamento(pedido);
  l.esqDir('Total', formatarDinheiro(totalCentavos), { negrito: true });
  l.esqDir('Pago', formatarDinheiro(pagoCentavos), { negrito: true });
  l.esqDir('Falta', formatarDinheiro(faltaCentavos), { negrito: true, alto: true });
  l.separador();
  l.pequeno(`Emitida em ${formatarDataHora(trabalho.criadoEm)}`);
  l.pequeno('Pré-conta - não é comprovante de pagamento');
  marca(l);
  return l.linhas;
}

/** Ticket da conta (comanda finalizada): formas de pagamento e o total. */
function conta(l, trabalho, restaurante) {
  const { pedido } = trabalho;
  topoDaComanda(l, trabalho, restaurante, 'Conta');
  // Recebido por item (vários pagamentos): por forma; comanda antiga: a forma do pedido.
  const recebidos = recebimentosValidos(pedido.recebimentos).length ? pagamentosPorForma(pedido.recebimentos) : null;
  const formas = recebidos ?? (pedido.formaPagamento ? [{ formaPagamento: pedido.formaPagamento, valorCentavos: pedido.totalCentavos }] : []);
  if (formas.length) {
    l.pequeno('Formas de pagamento');
    for (const f of formas) l.esqDir(maiusculas(nomeDaForma(f.formaPagamento)), formatarDinheiro(f.valorCentavos), { negrito: true });
    l.separador();
  }
  l.esqDir('Total', formatarDinheiro(pedido.totalCentavos), { negrito: true, alto: true });
  l.separador();
  l.pequeno(`Emitida em ${formatarDataHora(trabalho.criadoEm)}`);
  l.pequeno('Não é documento fiscal');
  marca(l);
  return l.linhas;
}

/**
 * Resumo do fechamento de caixa. NUNCA mostra o esperado nem a diferença
 * (fechamento cego; só o dono vê na retaguarda). Sai depois que o contado já
 * foi gravado, então os totais por forma não revelam nada a tempo.
 */
function cupomFechamento(l, trabalho, restaurante) {
  const c = trabalho.caixa;
  cabecalho(l, restaurante, 'Fechamento de caixa');
  l.esqDir('Abertura', formatarDataHora(c.abertoEm));
  l.esqDir('Aberto por', c.abertoPor?.nome ?? '-');
  l.esqDir('Fechamento', formatarDataHora(c.fechadoEm));
  l.esqDir('Fechado por', c.fechadoPor?.nome ?? '-');
  l.separador();
  l.esqDir('Fundo de troco', formatarDinheiro(c.valorInicialCentavos));
  for (const [tipo, titulo] of [['SUPRIMENTO', 'Suprimentos'], ['SANGRIA', 'Sangrias']]) {
    const lista = c.movimentos.filter((mv) => mv.tipo === tipo);
    if (!lista.length) continue;
    l.texto(`${titulo}:`, { negrito: true });
    for (const mv of lista) l.esqDir(`${hora(mv.criadoEm)} ${mv.motivo}`, formatarDinheiro(mv.valorCentavos));
  }
  l.separador();
  l.texto('Vendas por forma de pagamento', { negrito: true });
  // Dinheiro primeiro: é o que foi contado na gaveta.
  const ordem = ['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO'];
  const totais = [...(c.totaisPorForma ?? [])].sort((a, b) => ordem.indexOf(a.forma) - ordem.indexOf(b.forma));
  if (!totais.length) l.texto('Nenhuma venda');
  for (const t of totais) l.esqDir(`${nomeDaForma(t.forma)} (${t.quantidade})`, formatarDinheiro(t.totalCentavos));
  const qtd = totais.reduce((s, t) => s + t.quantidade, 0);
  const total = totais.reduce((s, t) => s + t.totalCentavos, 0);
  l.esqDir(`Total vendido (${qtd})`, formatarDinheiro(total), { negrito: true });
  // Recebimentos de comanda desfeitos neste caixa (só aparece quando houve algum).
  const desfeitos = c.recebimentosDesfeitos ?? [];
  if (desfeitos.length) {
    l.separador();
    l.texto('Recebimentos desfeitos', { negrito: true });
    for (const r of desfeitos) {
      l.esqDir(`Comanda #${r.comanda?.numeroDia ?? '-'} ${r.comanda?.nomeCliente ?? ''}`.trim(), formatarDinheiro(r.valorCentavos));
      l.texto(`${hora(r.desfeitoEm)} ${nomeDaForma(r.formaPagamento)} - desfeito por ${r.desfeitoPor?.nome ?? '-'}`, { recuo: 2 });
    }
  }
  l.separador();
  l.esqDir('DINHEIRO CONTADO', formatarDinheiro(c.valorContadoCentavos), { negrito: true });
  if (c.observacao) l.rotulo('Obs:', c.observacao);
  l.separador();
  l.pequeno(`Emitido em ${formatarDataHora(trabalho.criadoEm)}`);
  return l.linhas;
}

const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "2026-11-13" → "13/11/2026 (sexta)". */
function formatarDia(dia) {
  const [a, m, d] = dia.split('-').map(Number);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${a} (${DIAS_SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]})`;
}

/**
 * Resumo do dia OPERACIONAL (vira às horaViradaDia): totais, formas, canais,
 * mais vendidos e cancelados. Sem nada do caixa (esperado/diferença).
 */
function cupomRelatorioDia(l, trabalho, restaurante) {
  const r = trabalho.relatorio;
  const hh = `${String(r.horaViradaDia).padStart(2, '0')}:00`;
  cabecalho(l, restaurante, 'Resumo do dia');
  l.centro(formatarDia(r.data), { negrito: true });
  l.pequeno(`Expediente das ${hh} às ${hh} do dia seguinte`, { alinhar: 'centro' });
  l.separador();
  l.esqDir('Pedidos finalizados', String(r.quantidadePedidos));
  l.esqDir('TOTAL VENDIDO', formatarDinheiro(r.totalCentavos), { negrito: true });
  l.esqDir('Ticket médio', formatarDinheiro(r.ticketMedioCentavos));
  l.esqDir('Taxas de entrega', formatarDinheiro(r.taxaEntregaCentavos));
  if (r.descontoCentavos > 0) l.esqDir('Descontos', `-${formatarDinheiro(r.descontoCentavos)}`);
  l.separador();
  // Com pago online no dia, as formas abaixo são só as pagas na entrega (Decisão 19).
  const comOnline = r.pagoOnline?.some((p) => p.quantidade > 0);
  l.texto(comOnline ? 'Pago na entrega' : 'Por forma de pagamento', { negrito: true });
  for (const f of r.porFormaPagamento) l.esqDir(`${nomeDaForma(f.forma)} (${f.quantidade})`, formatarDinheiro(f.totalCentavos));
  if (comOnline) {
    l.texto('Pago online (fora do caixa)', { negrito: true });
    for (const p of r.pagoOnline) {
      if (!p.quantidade) continue;
      l.esqDir(`${NOME_MEIO_ONLINE[p.meio] ?? p.meio} online (${p.quantidade})`, formatarDinheiro(p.totalCentavos));
      // Cartão pelo app: o tipo real (crédito, débito, pré-pago, saldo), quando há mais de um ou não é crédito.
      for (const t of linhasPorTipo(p)) l.esqDir(`  ${NOME_TIPO_CARTAO_ONLINE[t.tipo] ?? t.tipo} (${t.quantidade})`, formatarDinheiro(t.totalCentavos));
    }
  }
  // API anterior à origem (sem porOrigem): por canal, como antes.
  if (Array.isArray(r.porOrigem)) {
    l.texto('Por origem', { negrito: true });
    for (const o of r.porOrigem) l.esqDir(`${NOME_ORIGEM_CURTO[o.origem] ?? o.origem} (${o.quantidade})`, formatarDinheiro(o.totalCentavos));
  } else {
    l.texto('Por canal', { negrito: true });
    for (const c of r.porCanal) l.esqDir(`${NOME_CANAL[c.canal] ?? c.canal} (${c.quantidade})`, formatarDinheiro(c.totalCentavos));
  }
  l.separador();
  l.texto('Mais vendidos', { negrito: true });
  if (!r.topPorQuantidade.length) l.texto('Nenhuma venda');
  for (const p of r.topPorQuantidade) {
    const peso = p.pesoGramas ? ` (${formatarPeso(p.pesoGramas)})` : '';
    l.esqDir(`${p.quantidade}x ${p.nome}${peso}`, formatarDinheiro(p.totalCentavos));
  }
  l.separador();
  l.esqDir(`Pedidos cancelados (${r.cancelados.quantidade})`, formatarDinheiro(r.cancelados.totalCentavos));
  l.esqDir(`Itens removidos (${r.itensRemovidos.quantidade})`, formatarDinheiro(r.itensRemovidos.totalCentavos));
  if (r.estornosDeFinalizados?.quantidade) {
    l.esqDir(`Estornos de entregues (${r.estornosDeFinalizados.quantidade})`, formatarDinheiro(r.estornosDeFinalizados.totalCentavos));
  }
  l.separador();
  l.pequeno(`Emitido em ${formatarDataHora(trabalho.criadoEm)}`);
  return l.linhas;
}

/**
 * @param {{ id: number, tipo: 'PEDIDO' | 'CANCELAMENTO' | 'CONTA' | 'PRE_CONTA' | 'FECHAMENTO' | 'RELATORIO_DIA' | 'CANCELAMENTO_ITEM', criadoEm: string | Date, pedido?: object, caixa?: object, relatorio?: object, ilha?: { id: number, nome: string } | null, naPrincipal?: boolean, adicional?: boolean, garcom?: boolean, usuario?: { nome: string } | null, outrasIlhas?: string[], enviadoEm?: string }} trabalho
 *   `ilha` (PEDIDO/CANCELAMENTO) = documento da ilha: só os itens dela, sem valores
 *   (ordem de produção ou "CANCELADO"); CANCELAMENTO_ITEM traz só os itens removidos;
 *   `adicional` = envio do salão depois do primeiro; `usuario` = quem enviou ou removeu;
 *   `outrasIlhas` = nomes das outras ilhas com itens (rodapé da OP);
 *   `pedido` no formato público da API (itens com nome, quantidade, totais em centavos);
 *   FECHAMENTO traz `caixa` (resumo sem esperado nem diferença) no lugar do pedido;
 *   RELATORIO_DIA traz `relatorio` (GET /retaguarda/relatorios/dia).
 * @param {{ colunas?: 48 | 32, restaurante?: string, qrMapa?: boolean }} [opcoes]
 *   `qrMapa`: QR do mapa da entrega no ticket (padrão ligado; opção da tela Impressora).
 * @returns {{ texto: string, negrito?: boolean, grande?: boolean, alto?: boolean, pequeno?: boolean, alinhar?: string, qr?: string }[]}
 */
export function montarCupom(trabalho, { colunas = 48, restaurante = 'Cabana Boemia', qrMapa = true } = {}) {
  if (!LARGURAS.includes(colunas)) throw new Error(`Largura inválida: ${colunas} (use ${LARGURAS.join(' ou ')})`);
  if (!TIPOS_CUPOM.includes(trabalho?.tipo)) throw new Error(`Tipo de cupom inválido: ${trabalho?.tipo}`);
  const { tipo } = trabalho;
  const l = criarLayout(colunas);

  if (tipo === 'FECHAMENTO') return cupomFechamento(l, trabalho, restaurante);
  if (tipo === 'RELATORIO_DIA') return cupomRelatorioDia(l, trabalho, restaurante);
  if (tipo === 'CANCELAMENTO_ITEM' || (trabalho.ilha && tipo === 'CANCELAMENTO')) return avisoDeCancelamento(l, trabalho);
  if (trabalho.ilha && tipo === 'PEDIDO') return ordemDeProducao(l, trabalho);
  if (tipo === 'CANCELAMENTO') return cancelamentoCompleto(l, trabalho, restaurante);
  if (tipo === 'CONTA') return conta(l, trabalho, restaurante);
  if (tipo === 'PRE_CONTA') return preConta(l, trabalho, restaurante);
  return ticket(l, trabalho, restaurante, { qrMapa });
}

/**
 * Texto puro do cupom (modo teste .txt e snapshots). Grande e pequena centralizadas ficam no
 * meio do papel, como saem; o QR só existe no papel.
 */
export function cupomParaTexto(linhas, colunas = 48) {
  return layoutParaTexto(linhas, colunas);
}
