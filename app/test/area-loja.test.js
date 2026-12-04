import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABAS_DA_LOJA, lojasParaEscolher, situacaoParaAdmin } from '../src/logica/areaLoja.js';

test('abas da área da loja: Início, Pedidos e Perfil', () => {
  assert.deepEqual(ABAS_DA_LOJA.map((a) => a.titulo), ['Início', 'Pedidos', 'Perfil']);
});

test('"Em qual loja?": busca sem acento no nome e no slug, ativas primeiro e por nome', () => {
  const lojas = [
    { slug: 'zeca', nome: 'Zeca Lanches', ativa: true },
    { slug: 'cabana-boemia', nome: 'Cabana Boêmia', ativa: true },
    { slug: 'velha', nome: 'Árvore Velha', ativa: false },
  ];
  assert.deepEqual(lojasParaEscolher(lojas).map((l) => l.slug), ['cabana-boemia', 'zeca', 'velha']);
  assert.deepEqual(lojasParaEscolher(lojas, 'boemia').map((l) => l.slug), ['cabana-boemia']);
  assert.deepEqual(lojasParaEscolher(lojas, 'ARVORE').map((l) => l.slug), ['velha']);
  assert.deepEqual(lojasParaEscolher(null), []);
  assert.equal(situacaoParaAdmin({ ativa: false, oculta: true }), 'inativa · escondida da vitrine');
  assert.equal(situacaoParaAdmin({ ativa: true }), '');
});

import {
  diaDeBrasilia,
  itensParaMostrar,
  linhaDoPedido,
  linhasDasComandas,
  mudarDia,
  pedidosDoDelivery,
  resumoDoRelatorio,
  rotuloDoDia,
  tempoAberta,
  textoDoChamado,
  textoDoPagamento,
} from '../src/logica/areaLoja.js';

const n = (s) => s.replace(/\u00a0/g, ' ');

test('dias do relatório: hoje de Brasília, anterior/seguinte e o rótulo', () => {
  assert.equal(diaDeBrasilia(new Date('2026-12-04T02:30:00Z')), '2026-12-03');
  assert.equal(mudarDia('2026-12-01', -1), '2026-11-30');
  assert.equal(mudarDia('2026-12-31', 1), '2027-01-01');
  assert.equal(rotuloDoDia(null, '2026-12-04'), 'Hoje');
  assert.equal(rotuloDoDia('2026-12-04', '2026-12-04'), 'Hoje');
  assert.equal(rotuloDoDia('2026-12-03', '2026-12-04'), 'Ontem');
  assert.equal(rotuloDoDia('2026-12-02', '2026-12-04'), 'qua, 02/12');
});

test('resumo do relatório: cartões, só as formas e origens que venderam, mais vendidos com peso e cancelados', () => {
  const r = resumoDoRelatorio({
    totalCentavos: 11517,
    quantidadePedidos: 3,
    ticketMedioCentavos: 3839,
    taxaEntregaCentavos: 1000,
    porFormaPagamento: [
      { forma: 'DINHEIRO', quantidade: 2, totalCentavos: 8000 },
      { forma: 'PIX', quantidade: 0, totalCentavos: 0 },
    ],
    pagoOnline: [{ meio: 'PIX', quantidade: 1, totalCentavos: 3517 }],
    porOrigem: [
      { origem: 'APP', quantidade: 1, totalCentavos: 3517 },
      { origem: 'SITE', quantidade: 0, totalCentavos: 0 },
      { origem: 'SALAO', quantidade: 2, totalCentavos: 8000 },
    ],
    topPorQuantidade: [
      { nome: 'X-Burger', quantidade: 4, totalCentavos: 6000 },
      { nome: 'Prato por kg', quantidade: 1, pesoGramas: 487, totalCentavos: 2917 },
    ],
    cancelados: { quantidade: 1, totalCentavos: 2000 },
  });
  assert.deepEqual(r.cartoes.map((c) => [c.rotulo, n(c.valor)]), [
    ['Vendido', 'R$ 115,17'],
    ['Pedidos', '3'],
    ['Ticket médio', 'R$ 38,39'],
    ['Taxas de entrega', 'R$ 10,00'],
  ]);
  assert.deepEqual(r.formas.map((f) => [f.nome, f.quantidade, f.proporcao]), [
    ['Dinheiro', 2, 1],
    ['Pix pelo app', 1, 3517 / 8000],
  ]);
  assert.deepEqual(r.origens.map((o) => o.nome), ['App', 'Salão']);
  assert.deepEqual(r.maisVendidos.map((m) => m.quantidade), ['4×', '1× (487 g)']);
  assert.match(n(r.cancelados), /1 cancelado \(R\$ 20,00\), fora do total/);
  assert.equal(r.vazio, false);
  assert.equal(resumoDoRelatorio(null), null);
  assert.equal(resumoDoRelatorio({ totalCentavos: 0, quantidadePedidos: 0, ticketMedioCentavos: 0, taxaEntregaCentavos: 0 }).vazio, true);
});

test('pedidos do delivery: sem o salão, o mais novo primeiro; "em andamento" só os abertos', () => {
  const pedidos = [
    { id: 1, canal: 'APP', status: 'FINALIZADO', criadoEm: '2026-12-03T20:00:00Z' },
    { id: 2, canal: 'SALAO', status: 'ABERTO', criadoEm: '2026-12-03T21:00:00Z' },
    { id: 3, canal: 'WHATSAPP', status: 'EM_PREPARO', criadoEm: '2026-12-03T22:00:00Z' },
    { id: 4, canal: 'SITE', status: 'CONFIRMADO', criadoEm: '2026-12-03T21:30:00Z' },
  ];
  assert.deepEqual(pedidosDoDelivery(pedidos).map((p) => p.id), [3, 4]);
  assert.deepEqual(pedidosDoDelivery(pedidos, { andamento: false }).map((p) => p.id), [3, 4, 1]);
});

test('linha do pedido: tipo, número, cliente, status, origem, hora, pagamento e entregador', () => {
  const l = linhaDoPedido({
    id: 9,
    numeroDia: 12,
    canal: 'APP',
    status: 'SAIU_ENTREGA',
    nomeCliente: 'Ana',
    enderecoTexto: 'Rua A, 10',
    bairroNome: 'Centro',
    totalCentavos: 4250,
    formaPagamento: 'DINHEIRO',
    criadoEm: '2026-12-03T22:05:00Z',
    chamado: { status: 'ACEITO', entregador: { nome: 'Marcos' } },
  });
  assert.equal(l.titulo, 'Delivery #12 · Ana');
  assert.equal(l.status, 'Saiu para entrega');
  assert.equal(l.origem, 'App');
  assert.equal(l.quando, '19:05');
  assert.equal(l.pagamento, 'Na entrega · Dinheiro');
  assert.equal(n(l.total), 'R$ 42,50');
  assert.equal(l.onde, 'Rua A, 10 · Centro');
  assert.equal(l.entregador, 'Entregador: Marcos');
  const r = linhaDoPedido({ id: 1, numeroDia: 3, canal: 'WHATSAPP', retirarNoBalcao: true, encomenda: true, agendadoPara: '2026-12-03T23:00:00Z', status: 'ABERTO', nomeCliente: 'Bia', totalCentavos: 100, formaPagamento: 'PIX', pagoEm: '2026-12-03T20:00:00Z', criadoEm: '2026-12-03T20:00:00Z' });
  assert.equal(r.titulo, 'Retirada #3 · Bia');
  assert.equal(r.quando, 'Para 20:00');
  assert.equal(r.onde, 'Retirada no balcão');
  assert.equal(r.pagamento, 'Pago · Pix');
  assert.equal(textoDoPagamento({ pagamentoOnline: { meio: 'CARTAO_ONLINE' } }), 'Pago online · Cartão');
  assert.equal(textoDoChamado({ status: 'DISPONIVEL' }), 'Chamando entregador');
  assert.equal(textoDoChamado(null), null);
});

test('itens agrupados como no PDV, com adicionais, observação e peso', () => {
  const itens = itensParaMostrar([
    { id: 1, produtoId: 5, nome: 'X-Burger', quantidade: 1, precoUnitarioCentavos: 1500, totalCentavos: 1500, observacao: 'sem cebola', adicionais: [] },
    { id: 2, produtoId: 5, nome: 'X-Burger', quantidade: 1, precoUnitarioCentavos: 1500, totalCentavos: 1500, observacao: 'sem cebola', adicionais: [] },
    { id: 3, produtoId: 7, nome: 'Prato por kg', quantidade: 1, pesoGramas: 1250, precoUnitarioCentavos: 5990, totalCentavos: 7488, adicionais: [] },
    { id: 4, produtoId: 5, nome: 'X-Burger', quantidade: 1, precoUnitarioCentavos: 1500, totalCentavos: 1800, adicionais: [{ adicionalId: 1, nome: 'Bacon', precoUnitarioCentavos: 300, quantidade: 1 }] },
  ]);
  assert.deepEqual(itens.map((i) => [i.texto, i.observacao, i.adicionais]), [
    ['2× X-Burger', 'sem cebola', []],
    ['Prato por kg (1,25 kg)', null, []],
    ['1× X-Burger', null, ['+ 1× Bacon']],
  ]);
});

test('comandas do salão: a mais antiga primeiro, com mesa, itens e o tempo aberta', () => {
  const agora = new Date('2026-12-03T22:00:00Z');
  const l = linhasDasComandas(
    [
      { id: 2, numeroDia: 8, nomeCliente: 'Maria', mesaRotulo: null, totalCentavos: 0, itens: [], criadoEm: '2026-12-03T21:55:00Z' },
      { id: 1, numeroDia: 7, nomeCliente: 'João', mesaRotulo: '4', totalCentavos: 3200, abertaPor: 'Ana', itens: [{ quantidade: 2 }, { quantidade: 1, pesoGramas: 400 }], criadoEm: '2026-12-03T20:40:00Z' },
    ],
    agora,
  );
  assert.deepEqual(l.map((c) => [c.titulo, c.mesa, c.itens, c.aberta, c.abertaPor]), [
    ['João', 'Mesa 4', '3 itens', 'há 1 h 20 min', 'por Ana'],
    ['Maria', null, '0 itens', 'há 5 min', null],
  ]);
  assert.equal(tempoAberta('2026-12-03T22:00:00Z', agora), 'há 0 min');
});
