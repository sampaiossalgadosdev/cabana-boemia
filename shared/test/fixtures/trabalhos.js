/** Pedidos de exemplo (formato público da API) para os testes do cupom. */
const baseDelivery = {
  id: 501,
  numeroDia: 12,
  canal: 'SITE',
  status: 'CONFIRMADO',
  nomeCliente: 'Maria Aparecida dos Santos Oliveira',
  telefone: '43999990000',
  enderecoTexto: 'Rua Coronel Joaquim Pedro de Oliveira, 1234 - casa dos fundos (Ref.: em frente à praça da matriz)',
  bairroNome: 'Centro',
  subtotalCentavos: 6700,
  taxaEntregaCentavos: 500,
  totalCentavos: 7200,
  formaPagamento: 'DINHEIRO',
  trocoParaCentavos: 10000,
  mesaRotulo: null,
  tempoEstimadoMin: 40,
  criadoEm: '2026-11-14T23:15:00.000Z', // 20:15 em São Paulo
  itens: [
    { id: 1, produtoId: 3, nome: 'X-Bacon', quantidade: 2, pesoGramas: null, precoUnitarioCentavos: 2500,
      totalCentavos: 5000, observacao: 'sem cebola, “bem passado” 🍔' },
    { id: 2, produtoId: 9, nome: 'Porção de batata frita com cheddar e bacon (grande)', quantidade: 1,
      pesoGramas: null, precoUnitarioCentavos: 500, totalCentavos: 500, observacao: null },
    { id: 3, produtoId: 20, nome: 'Coca-Cola 1L', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 1200,
      totalCentavos: 1200, observacao: null },
  ],
};

export const pedidoSite = { id: 9001, tipo: 'PEDIDO', criadoEm: baseDelivery.criadoEm, pedido: baseDelivery };

export const cancelamentoWhatsapp = {
  id: 9002,
  tipo: 'CANCELAMENTO',
  criadoEm: '2026-11-14T23:40:00.000Z',
  pedido: { ...baseDelivery, canal: 'WHATSAPP', status: 'CANCELADO', formaPagamento: 'PIX', trocoParaCentavos: null },
};

export const contaSalao = {
  id: 9003,
  tipo: 'CONTA',
  criadoEm: '2026-11-15T15:05:00.000Z', // 12:05 em São Paulo
  pedido: {
    id: 502,
    numeroDia: 3,
    canal: 'SALAO',
    status: 'FINALIZADO',
    nomeCliente: 'Carlos',
    telefone: null,
    enderecoTexto: null,
    bairroNome: null,
    subtotalCentavos: 6395,
    taxaEntregaCentavos: 0,
    totalCentavos: 6395,
    formaPagamento: 'DEBITO',
    trocoParaCentavos: null,
    mesaRotulo: '4',
    tempoEstimadoMin: null,
    criadoEm: '2026-11-15T14:50:00.000Z',
    itens: [
      { id: 7, produtoId: 30, nome: 'Prato por kg', quantidade: 1, pesoGramas: 455, precoUnitarioCentavos: 5990,
        totalCentavos: 2725, observacao: null },
      { id: 8, produtoId: 21, nome: 'Suco de laranja', quantidade: 2, pesoGramas: null, precoUnitarioCentavos: 585,
        totalCentavos: 1170, observacao: 'sem gelo' },
      // Um ItemPedido por toque: na conta, os 4 sem observação viram "4x Refrigerante Lata".
      ...[9, 10, 11, 12].map((id) => ({ id, produtoId: 22, nome: 'Refrigerante Lata', quantidade: 1, pesoGramas: null,
        precoUnitarioCentavos: 500, totalCentavos: 500, observacao: null })),
      { id: 13, produtoId: 22, nome: 'Refrigerante Lata', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 500,
        totalCentavos: 500, observacao: 'bem gelado' },
    ],
  },
};

export const fechamentoCaixa = {
  id: 9004,
  tipo: 'FECHAMENTO',
  criadoEm: '2026-11-16T02:31:00.000Z', // 23:31 em São Paulo
  pedidoId: null,
  caixaId: 7,
  caixa: {
    id: 7,
    abertoEm: '2026-11-15T13:58:00.000Z',
    abertoPor: { id: 2, nome: 'Ana' },
    valorInicialCentavos: 10000,
    fechadoEm: '2026-11-16T02:30:00.000Z',
    fechadoPor: { id: 3, nome: 'Bia' },
    valorContadoCentavos: 14500,
    observacao: 'Faltou uma moeda de R$ 0,50',
    movimentos: [
      { id: 1, tipo: 'SUPRIMENTO', valorCentavos: 2000, motivo: 'Troco do banco', criadoEm: '2026-11-15T15:10:00.000Z', usuario: { id: 2, nome: 'Ana' } },
      { id: 2, tipo: 'SANGRIA', valorCentavos: 5000, motivo: 'Depósito', criadoEm: '2026-11-15T19:45:00.000Z', usuario: { id: 3, nome: 'Bia' } },
    ],
    totaisPorForma: [
      { forma: 'PIX', quantidade: 1, totalCentavos: 4590 },
      { forma: 'DINHEIRO', quantidade: 3, totalCentavos: 7537 },
    ],
  },
};

/** Resumo do dia operacional sexta 13/11 (mesmos números do teste da API). */
export const relatorioDia = {
  id: 9005,
  tipo: 'RELATORIO_DIA',
  criadoEm: '2026-11-14T13:05:00.000Z', // 10:05 em São Paulo
  pedidoId: null,
  caixaId: null,
  dataRelatorio: '2026-11-13',
  relatorio: {
    data: '2026-11-13',
    horaViradaDia: 4,
    totalCentavos: 11517,
    quantidadePedidos: 3,
    ticketMedioCentavos: 3839,
    subtotalCentavos: 10517,
    taxaEntregaCentavos: 1000,
    porFormaPagamento: [
      { forma: 'DINHEIRO', quantidade: 1, totalCentavos: 2700 },
      { forma: 'PIX', quantidade: 1, totalCentavos: 4200 },
      { forma: 'DEBITO', quantidade: 1, totalCentavos: 4617 },
      { forma: 'CREDITO', quantidade: 0, totalCentavos: 0 },
    ],
    porCanal: [
      { canal: 'SITE', quantidade: 1, totalCentavos: 4200 },
      { canal: 'WHATSAPP', quantidade: 1, totalCentavos: 2700 },
      { canal: 'SALAO', quantidade: 1, totalCentavos: 4617 },
    ],
    porOrigem: [
      { origem: 'APP', quantidade: 0, totalCentavos: 0 },
      { origem: 'SITE', quantidade: 1, totalCentavos: 4200 },
      { origem: 'PDV_DELIVERY', quantidade: 1, totalCentavos: 2700 },
      { origem: 'PDV_BALCAO', quantidade: 0, totalCentavos: 0 },
      { origem: 'SALAO', quantidade: 1, totalCentavos: 4617 },
    ],
    topPorQuantidade: [
      { produtoId: 6, nome: 'X-Bacon', quantidade: 2, pesoGramas: null, totalCentavos: 3200 },
      { produtoId: 26, nome: 'Refrigerante Lata', quantidade: 2, pesoGramas: null, totalCentavos: 1000 },
      { produtoId: 31, nome: 'Prato por kg', quantidade: 1, pesoGramas: 487, totalCentavos: 2917 },
      { produtoId: 4, nome: 'X-Salada', quantidade: 1, pesoGramas: null, totalCentavos: 1300 },
      { produtoId: 3, nome: 'X-Burguer', quantidade: 1, pesoGramas: null, totalCentavos: 1200 },
      { produtoId: 27, nome: 'Coca-Cola 1L', quantidade: 1, pesoGramas: null, totalCentavos: 900 },
    ],
    topPorValor: [],
    cancelados: { quantidade: 1, totalCentavos: 5500 },
    itensRemovidos: { quantidade: 1, totalCentavos: 500 },
  },
};

/** Pedido do app com adicionais (por unidade): 2 X-Bacon de R$ 25 com 2x bacon e molho grátis. */
export const pedidoComAdicionais = {
  id: 9010,
  tipo: 'PEDIDO',
  criadoEm: baseDelivery.criadoEm,
  pedido: {
    ...baseDelivery,
    canal: 'APP',
    subtotalCentavos: 7400,
    totalCentavos: 7900,
    itens: [
      { id: 1, produtoId: 3, nome: 'X-Bacon', quantidade: 2, pesoGramas: null, precoUnitarioCentavos: 2500,
        totalCentavos: 6200, observacao: 'sem cebola',
        adicionais: [
          { adicionalId: 4, nome: 'Bacon extra', precoUnitarioCentavos: 300, quantidade: 2 },
          { adicionalId: 8, nome: 'Molho da casa', precoUnitarioCentavos: 0, quantidade: 1 },
        ] },
      { id: 3, produtoId: 20, nome: 'Coca-Cola 1L', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 1200,
        totalCentavos: 1200, observacao: null, adicionais: [] },
    ],
  },
};

/** Documento da ilha "Pastel" (itens já filtrados pela API, como no reservar). */
export const pedidoIlha = {
  ...pedidoSite,
  id: 9101,
  ilha: { id: 2, nome: 'Pastel' },
  pedido: { ...pedidoSite.pedido, itens: pedidoSite.pedido.itens.slice(0, 1) },
};
/** O mesmo documento saindo na principal (botão "Imprimir na principal"). */
export const pedidoIlhaNaPrincipal = { ...pedidoIlha, id: 9102, naPrincipal: true };
/** Cancelamento que vai para a ilha. */
export const cancelamentoIlha = {
  ...cancelamentoWhatsapp,
  id: 9103,
  ilha: { id: 2, nome: 'Pastel' },
  pedido: { ...cancelamentoWhatsapp.pedido, itens: cancelamentoWhatsapp.pedido.itens.slice(0, 1) },
};

/** OP do delivery do PDV na ilha Pastel, com itens também no Lanche (rodapé). */
export const opDeliveryPdv = {
  ...pedidoIlha,
  id: 9201,
  outrasIlhas: ['Lanche'],
  pedido: { ...pedidoIlha.pedido, canal: 'WHATSAPP', registradoPor: 'Ana', observacao: 'Tocar a campainha' },
};

const baseComanda = {
  ...contaSalao.pedido,
  id: 510,
  numeroDia: 7,
  status: 'ABERTO',
  nomeCliente: 'João',
  formaPagamento: null,
  registradoPor: 'Bia',
  itens: [
    { id: 71, produtoId: 3, nome: 'X-Burger', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 2000,
      totalCentavos: 2600, observacao: 'sem cebola',
      adicionais: [{ adicionalId: 4, nome: 'Bacon extra', precoUnitarioCentavos: 300, quantidade: 2 }] },
    { id: 72, produtoId: 3, nome: 'X-Burger', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 2000,
      totalCentavos: 2600, observacao: 'sem cebola',
      adicionais: [{ adicionalId: 4, nome: 'Bacon extra', precoUnitarioCentavos: 300, quantidade: 2 }] },
  ],
};

/** Segundo envio da comanda do João à ilha Lanche (enviado pela Ana). */
export const opSalaoAdicional = {
  id: 9202,
  tipo: 'PEDIDO',
  criadoEm: '2026-11-15T15:20:00.000Z', // 12:20 em São Paulo
  ilha: { id: 3, nome: 'Lanche' },
  adicional: true,
  usuario: { nome: 'Ana' },
  outrasIlhas: [],
  pedido: baseComanda,
};

/** Item removido da comanda depois de enviado: CANCELADO na ilha Lanche. */
export const cancelamentoItem = {
  id: 9203,
  tipo: 'CANCELAMENTO_ITEM',
  criadoEm: '2026-11-15T15:30:00.000Z',
  ilha: { id: 3, nome: 'Lanche' },
  usuario: { nome: 'Ana' },
  pedido: { ...baseComanda, itens: baseComanda.itens.slice(0, 1) },
};

/** Ticket de retirada (encomenda no balcão, lançada pela Ana no PDV, já paga). */
export const ticketRetirada = {
  id: 9204,
  tipo: 'PEDIDO',
  criadoEm: baseDelivery.criadoEm,
  pedido: {
    ...pedidoComAdicionais.pedido,
    canal: 'WHATSAPP',
    registradoPor: 'Ana',
    enderecoTexto: null,
    bairroNome: null,
    taxaEntregaCentavos: 0,
    totalCentavos: 7400,
    encomenda: true,
    retirarNoBalcao: true,
    agendadoPara: '2026-11-15T00:30:00.000Z',
    tempoEstimadoMin: null,
    formaPagamento: 'PIX',
    trocoParaCentavos: null,
    pagoEm: '2026-11-14T23:16:00.000Z',
  },
};

/**
 * Mesa de várias pessoas, recebida por item: Coca 2L dividida em 3 (uma parte paga em dinheiro),
 * 2 X-Burger (um pago no Pix), um suco removido e um recebimento desfeito (não conta).
 */
const comandaPorItem = {
  id: 610,
  numeroDia: 12,
  canal: 'SALAO',
  status: 'ABERTO',
  nomeCliente: 'Mesa do João',
  telefone: null,
  enderecoTexto: null,
  bairroNome: null,
  subtotalCentavos: 6400,
  taxaEntregaCentavos: 0,
  totalCentavos: 6400,
  formaPagamento: null,
  trocoParaCentavos: null,
  mesaRotulo: '7',
  tempoEstimadoMin: null,
  criadoEm: '2026-11-29T22:00:00.000Z',
  itens: [
    { id: 41, produtoId: 5, nome: 'Coca-Cola 2L', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 1400,
      totalCentavos: 1400, observacao: null, recebimentoId: null,
      partes: [
        { id: 1, numero: 1, partes: 3, valorCentavos: 467, recebimentoId: 2 },
        { id: 2, numero: 2, partes: 3, valorCentavos: 467, recebimentoId: null },
        { id: 3, numero: 3, partes: 3, valorCentavos: 466, recebimentoId: null },
      ] },
    { id: 42, produtoId: 6, nome: 'X-Burger', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 2500,
      totalCentavos: 2500, observacao: null, recebimentoId: 1, partes: [] },
    { id: 43, produtoId: 6, nome: 'X-Burger', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 2500,
      totalCentavos: 2500, observacao: null, recebimentoId: null, partes: [] },
    { id: 44, produtoId: 7, nome: 'Suco', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 800,
      totalCentavos: 800, observacao: null, recebimentoId: null, partes: [], canceladoEm: '2026-11-29T22:10:00.000Z' },
  ],
  recebimentos: [
    { id: 1, formaPagamento: 'PIX', valorCentavos: 2500, trocoParaCentavos: null, criadoEm: '2026-11-29T23:00:00.000Z', desfeitoEm: null },
    { id: 2, formaPagamento: 'DINHEIRO', valorCentavos: 467, trocoParaCentavos: 1000, criadoEm: '2026-11-29T23:02:00.000Z', desfeitoEm: null },
    { id: 3, formaPagamento: 'CREDITO', valorCentavos: 2500, trocoParaCentavos: null, criadoEm: '2026-11-29T22:58:00.000Z', desfeitoEm: '2026-11-29T22:59:00.000Z' },
  ],
};

export const preConta = {
  id: 9020,
  tipo: 'PRE_CONTA',
  criadoEm: '2026-11-29T23:05:00.000Z', // 20:05 em São Paulo
  pedido: comandaPorItem,
};

/** A mesma mesa quitada e finalizada: conta com os pagamentos por forma. */
export const contaPorItem = {
  id: 9021,
  tipo: 'CONTA',
  criadoEm: '2026-11-29T23:30:00.000Z',
  pedido: {
    ...comandaPorItem,
    status: 'FINALIZADO',
    formaPagamento: 'PIX',
    itens: comandaPorItem.itens.map((i) => ({
      ...i,
      recebimentoId: i.partes.length ? null : (i.recebimentoId ?? 4),
      partes: i.partes.map((p) => ({ ...p, recebimentoId: p.recebimentoId ?? 5 })),
    })),
    recebimentos: [
      ...comandaPorItem.recebimentos,
      { id: 4, formaPagamento: 'PIX', valorCentavos: 2500, criadoEm: '2026-11-29T23:20:00.000Z', desfeitoEm: null },
      { id: 5, formaPagamento: 'DEBITO', valorCentavos: 933, criadoEm: '2026-11-29T23:21:00.000Z', desfeitoEm: null },
    ],
  },
};

/** Fechamento com recebimentos desfeitos (seção própria). */
export const fechamentoComDesfeitos = {
  ...fechamentoCaixa,
  id: 9022,
  caixa: {
    ...fechamentoCaixa.caixa,
    recebimentosDesfeitos: [
      { id: 3, comanda: { id: 610, numeroDia: 12, nomeCliente: 'Mesa do João' }, valorCentavos: 2500, formaPagamento: 'CREDITO',
        desfeitoEm: '2026-11-15T22:59:00.000Z', desfeitoPor: { id: 3, nome: 'Bia' } },
    ],
  },
};

/**
 * Ticket do app com tudo comprido: nome e endereço longos, nome de produto enorme, palavra sem
 * espaço maior que a linha, valores grandes (R$ 1.234,56), adicionais, OBS, pino e distância.
 */
export const ticketLongo = {
  id: 9301,
  tipo: 'PEDIDO',
  criadoEm: baseDelivery.criadoEm,
  pedido: {
    ...baseDelivery,
    numeroDia: 60,
    canal: 'APP',
    tempoEstimadoMin: 34,
    distanciaMetros: 3200,
    distanciaEstimada: false,
    linkMapa: 'https://www.google.com/maps/search/?api=1&query=-23.304900,-50.313300',
    nomeCliente: 'Maria Aparecida dos Santos Oliveira de Albuquerque Wilson Joaquim',
    enderecoTexto: 'Rua Coronel Joaquim Pedro de Oliveira, 1234 - casa dos fundos (Ref.: em frente à praça da matriz, portão azul)',
    bairroNome: 'Jardim Primavera',
    observacao: 'Tocar a campainha do portão azul e esperar, o cachorro é bravo',
    subtotalCentavos: 122956,
    taxaEntregaCentavos: 500,
    totalCentavos: 123456,
    formaPagamento: 'DINHEIRO',
    trocoParaCentavos: 130000,
    itens: [
      { id: 1, produtoId: 3, nome: 'X-Bacon', quantidade: 2, pesoGramas: null, precoUnitarioCentavos: 2500,
        totalCentavos: 6200, observacao: 'sem cebola, sem tomate, maionese à parte e pão bem tostadinho por favor',
        adicionais: [
          { adicionalId: 4, nome: 'Bacon extra crocante defumado da casa', precoUnitarioCentavos: 300, quantidade: 2 },
          { adicionalId: 8, nome: 'Molho da casa', precoUnitarioCentavos: 0, quantidade: 1 },
        ] },
      { id: 2, produtoId: 9, nome: 'Porção de batata frita com cheddar e bacon (grande) para compartilhar', quantidade: 1,
        pesoGramas: null, precoUnitarioCentavos: 115556, totalCentavos: 115556, observacao: null, adicionais: [] },
      { id: 3, produtoId: 30, nome: 'Prato por kg', quantidade: 1, pesoGramas: 1455, precoUnitarioCentavos: 5990,
        totalCentavos: 8715, observacao: null, adicionais: [] },
      { id: 4, produtoId: 31, nome: 'Supercalifragilisticexpialidocious', quantidade: 12, pesoGramas: null,
        precoUnitarioCentavos: 100, totalCentavos: 1200, observacao: null, adicionais: [] },
    ],
  },
};

/** O mesmo pedido longo pago online pelo app (cartão de débito). */
export const ticketPagoOnline = {
  ...ticketLongo,
  id: 9302,
  pedido: {
    ...ticketLongo.pedido,
    numeroDia: 62,
    formaPagamento: 'DEBITO',
    trocoParaCentavos: null,
    pagamentoOnline: { meio: 'CARTAO_ONLINE', tipo: 'DEBITO', situacao: 'PAGO' },
  },
};

/** OP da ilha Pastel com o pedido longo e comanda com nome comprido (cancelado na ilha). */
export const opLonga = { ...ticketLongo, id: 9303, ilha: { id: 2, nome: 'Pastel e Salgados Fritos' }, outrasIlhas: ['Lanche', 'Bebidas', 'Sobremesas'] };
export const canceladoLongo = {
  ...cancelamentoItem,
  id: 9304,
  pedido: { ...cancelamentoItem.pedido, nomeCliente: 'Mesa da família Albuquerque Wilson Joaquim', mesaRotulo: '12A' },
};

/** Refação (Etapa 3 dos entregadores): ticket e OP do pedido perdido pelo entregador. */
export const ticketRefacao = { ...pedidoSite, id: 9901, refacao: { entregador: 'Marcos da Silva' } };
export const opRefacao = { ...opDeliveryPdv, id: 9902, refacao: { entregador: 'Marcos da Silva' } };

/** Pizza: sabor inteiro, meio a meio com borda e observação (formato público da API). */
const pizzaMeio = {
  id: 81, produtoId: 30, nome: 'Pizza Grande (8 fatias)', quantidade: 1, pesoGramas: null, precoUnitarioCentavos: 6500,
  totalCentavos: 7500, observacao: 'sem cebola', adicionais: [],
  pizza: { tamanhoId: 3, tamanho: 'Grande', fatias: 8, bordaId: 1, borda: 'Catupiry', bordaPrecoCentavos: 1000,
    sabores: [{ produtoId: 10, nome: '06 · Calabresa' }, { produtoId: 11, nome: '17 · Portuguesa' }] },
};
const pizzaInteira = {
  id: 82, produtoId: 20, nome: 'Pizza Broto (4 fatias)', quantidade: 2, pesoGramas: null, precoUnitarioCentavos: 3500,
  totalCentavos: 7000, observacao: null, adicionais: [],
  pizza: { tamanhoId: 1, tamanho: 'Broto', fatias: 4, bordaId: null, borda: null, bordaPrecoCentavos: null,
    sabores: [{ produtoId: 20, nome: '62 · Brigadeiro' }] },
};
export const ticketPizza = {
  id: 9501,
  tipo: 'PEDIDO',
  criadoEm: baseDelivery.criadoEm,
  pedido: { ...baseDelivery, canal: 'APP', subtotalCentavos: 14500, totalCentavos: 15000, trocoParaCentavos: 20000, itens: [pizzaMeio, pizzaInteira] },
};
export const opPizza = { ...ticketPizza, id: 9502, ilha: { id: 5, nome: 'Pizza' } };
/** Big com 4 sabores de nomes longos e borda de nome longo (largura em 58 mm). */
export const ticketPizzaLonga = {
  ...ticketPizza,
  id: 9503,
  pedido: {
    ...ticketPizza.pedido,
    itens: [{
      ...pizzaMeio, nome: 'Pizza Big (16 fatias)', precoUnitarioCentavos: 10000, totalCentavos: 11600,
      observacao: 'metade da massa bem assada e a outra metade normal, por favor',
      pizza: { ...pizzaMeio.pizza, tamanhoId: 5, tamanho: 'Big', fatias: 16, borda: 'Romeu e Julieta (catupiry e goiabada)', bordaPrecoCentavos: 1600,
        sabores: [
          { produtoId: 50, nome: '53 · Salpicão de frango ao molho rosé' },
          { produtoId: 51, nome: '47 · Mignon ao molho madeira' },
          { produtoId: 52, nome: '44 · Bolonhesa especial' },
          { produtoId: 53, nome: '08 · Escarola' },
        ] },
    }],
  },
};
export const opPizzaLonga = { ...ticketPizzaLonga, id: 9504, ilha: { id: 5, nome: 'Pizza' } };
