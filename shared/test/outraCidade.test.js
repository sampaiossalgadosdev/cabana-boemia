import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularSplit } from '../src/split.js';
import { faixaDeTaxas, rotuloDoBairro } from '../src/cidades.js';
import {
  formasPorEndereco,
  problemaNoPagamentoPorEndereco,
  freteGratisValeNoBairro,
  nomeDoDescontoFrete,
  resumoDoDescontoFrete,
  regraDoDescontoValida,
  textoSoOnline,
  TEXTO_SO_NA_ENTREGA,
} from '../src/outraCidade.js';

// Como a API manda (lote das cidades): o nome com a cidade, a cidade e a marca relativa à loja.
const ribeirao = { nome: 'Centro · Ribeirão do Pinhal', cidade: 'Ribeirão do Pinhal', outraCidade: true };
const centro = { nome: 'Centro', cidade: 'Abatiá', outraCidade: false };

test('nome do bairro: só o bairro na sede; com a cidade fora dela', () => {
  assert.equal(rotuloDoBairro('Centro', { nome: 'Abatiá', sede: true }), 'Centro');
  assert.equal(rotuloDoBairro('Centro', { nome: 'Ribeirão do Pinhal', sede: false }), 'Centro · Ribeirão do Pinhal');
  assert.equal(rotuloDoBairro(' Aldeia ', { nome: 'Santa Amélia', sede: false }), 'Aldeia · Santa Amélia');
  assert.equal(rotuloDoBairro('Centro', null), 'Centro', 'sem a cidade: o nome');
});

test('faixa das taxas de uma cidade', () => {
  assert.deepEqual(faixaDeTaxas([2000, 2500, null]), { minimoCentavos: 2000, maximoCentavos: 2500 });
  assert.deepEqual(faixaDeTaxas([0]), { minimoCentavos: 0, maximoCentavos: 0 });
  assert.equal(faixaDeTaxas([null, undefined]), null);
  assert.equal(faixaDeTaxas([]), null);
});

test('loja híbrida: outra cidade só online, bairro da cidade só na entrega, retirada e outras lojas como sempre', () => {
  const formas = { naEntrega: ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'], online: ['PIX', 'CARTAO_ONLINE'] };
  assert.deepEqual(formasPorEndereco(formas, { modoEntrega: 'HIBRIDO', bairro: ribeirao }), { ...formas, naEntrega: [] });
  assert.deepEqual(formasPorEndereco(formas, { modoEntrega: 'HIBRIDO', bairro: centro }), { ...formas, online: [] });
  assert.deepEqual(formasPorEndereco(formas, { modoEntrega: 'HIBRIDO', bairro: null }), formas);
  assert.deepEqual(formasPorEndereco(formas, { modoEntrega: 'PROPRIO', bairro: ribeirao }), formas);
  const p = (extra) => problemaNoPagamentoPorEndereco({ modoEntrega: 'HIBRIDO', canal: 'APP', ...extra });
  assert.equal(p({ bairro: ribeirao, pagamentoOnline: null }).codigo, 'SOMENTE_ONLINE_OUTRA_CIDADE');
  assert.equal(p({ bairro: ribeirao, pagamentoOnline: null }).mensagem, 'Para Ribeirão do Pinhal, o pagamento é só pelo app (Pix ou cartão).');
  assert.equal(p({ bairro: ribeirao, canal: 'SITE' }).mensagem, textoSoOnline('Ribeirão do Pinhal', 'SITE'));
  assert.match(textoSoOnline('X', 'SITE'), /Atualize o app/);
  assert.equal(p({ bairro: ribeirao, pagamentoOnline: 'PIX' }), null);
  assert.deepEqual(p({ bairro: centro, pagamentoOnline: 'CARTAO' }), { codigo: 'SOMENTE_NA_ENTREGA', mensagem: TEXTO_SO_NA_ENTREGA });
  assert.equal(p({ bairro: centro, pagamentoOnline: null }), null);
  assert.equal(p({ bairro: ribeirao, canal: 'WHATSAPP' }), null, 'PDV: a loja decide');
  assert.equal(p({ bairro: ribeirao, pagoAgora: true }), null);
  assert.equal(p({ bairro: null }), null, 'retirada');
  assert.equal(problemaNoPagamentoPorEndereco({ modoEntrega: 'PROPRIO', bairro: ribeirao, canal: 'APP' }), null);
});

test('frete grátis da loja em outra cidade só com a opção da loja', () => {
  assert.equal(freteGratisValeNoBairro({}, centro), true);
  assert.equal(freteGratisValeNoBairro({ freteGratisOutraCidade: false }, ribeirao), false);
  assert.equal(freteGratisValeNoBairro({ freteGratisOutraCidade: true }, ribeirao), true);
});

test('desconto no frete: nome, resumo e as faixas', () => {
  assert.equal(nomeDoDescontoFrete(1, 2), 'Desconto no frete (1ª de 2 compras)');
  assert.equal(nomeDoDescontoFrete(1, 1), 'Desconto no frete (1ª de 1 compra)');
  assert.equal(resumoDoDescontoFrete({ valorCentavos: 500, compras: 2 }), 'Desconto no frete: R$ 5,00 nas 2 primeiras compras');
  assert.equal(regraDoDescontoValida({ valorCentavos: 500, compras: 2 }), true);
  assert.equal(regraDoDescontoValida({ valorCentavos: 0, compras: 2 }), false);
  assert.equal(regraDoDescontoValida({ valorCentavos: 500, compras: 21 }), false);
});

test('split com o desconto no frete pago pelo Taaki: PLATAFORMA, PROPRIO, frete grátis vence, nunca mais que a taxa', () => {
  const base = { subtotalCentavos: 3000, taxaEntregaCentavos: 2000, descontoFreteTaakiCentavos: 500 };
  const pl = calcularSplit({ ...base, modoEntrega: 'PLATAFORMA', origemTaxa: 'TABELA_TAAKI', percentualEntregador: 100 });
  assert.equal(pl.taxaCobradaCentavos, 1500, 'o cliente paga a taxa menos o desconto');
  assert.equal(pl.valorEntregadorCentavos, 2000, 'o entregador recebe a taxa cheia');
  assert.equal(pl.devidoPelaLojaCentavos, 1500, 'a loja deve a taxa menos o desconto');
  assert.equal(pl.valorPlataformaSplitCentavos, 1500);
  assert.equal(pl.creditoLojaCentavos, 0);
  assert.equal(pl.valorCobradoCentavos, 4500);
  const pr = calcularSplit({ ...base, modoEntrega: 'PROPRIO' });
  assert.equal(pr.taxaCobradaCentavos, 1500);
  assert.equal(pr.creditoLojaCentavos, 500, 'o Taaki deve o desconto à loja');
  assert.equal(pr.devidoPelaLojaCentavos, 0);
  // Frete grátis da loja vence: sem desconto.
  const fg = calcularSplit({ ...base, modoEntrega: 'PROPRIO', freteGratisLoja: { minimoCentavos: 1000 } });
  assert.equal(fg.taxaCobradaCentavos, 0);
  assert.equal(fg.creditoLojaCentavos, 0);
  // Nunca mais que a taxa.
  const pequena = calcularSplit({ ...base, taxaEntregaCentavos: 300, modoEntrega: 'PROPRIO' });
  assert.equal(pequena.taxaCobradaCentavos, 0);
  assert.equal(pequena.creditoLojaCentavos, 300);
  // Retirada: nada.
  assert.equal(calcularSplit({ ...base, modoEntrega: 'PROPRIO', comEntrega: false }).creditoLojaCentavos, 0);
  assert.throws(() => calcularSplit({ ...base, modoEntrega: 'PROPRIO', descontoFreteTaakiCentavos: -1 }), RangeError);
});

test('campanha de frete grátis com os mesmos números de antes (com e sem o desconto informado)', () => {
  for (const descontoFreteTaakiCentavos of [0, 500]) {
    const pl = calcularSplit({ subtotalCentavos: 3000, taxaEntregaCentavos: 2000, modoEntrega: 'PLATAFORMA', origemTaxa: 'TABELA_TAAKI', campanhaElegivel: true, descontoFreteTaakiCentavos });
    assert.equal(pl.origemFreteGratis, 'CAMPANHA');
    assert.equal(pl.taxaCobradaCentavos, 0);
    assert.equal(pl.devidoPelaLojaCentavos, 0);
    assert.equal(pl.valorEntregadorCentavos, 2000);
    assert.equal(pl.consumirCampanha, true);
    const pr = calcularSplit({ subtotalCentavos: 3000, taxaEntregaCentavos: 2000, modoEntrega: 'PROPRIO', campanhaElegivel: true, descontoFreteTaakiCentavos });
    assert.equal(pr.creditoLojaCentavos, 2000);
    assert.equal(pr.taxaCobradaCentavos, 0);
  }
});
