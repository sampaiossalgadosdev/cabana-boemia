import { test } from 'node:test';
import assert from 'node:assert/strict';

// ───────── Outra cidade (o cliente escolhe a cidade) e a maquininha da loja híbrida ─────────
import * as oc from '../src/logica/outraCidade.js';
import * as chamados from '../src/logica/chamados.js';
import { interpretarErroDoEnvio } from '../src/logica/checkout.js';
import { opcoesDePagamento } from '../src/logica/pagamento.js';
import { resumoDaSacola } from '../src/logica/sacola.js';
import { formatarPreco } from '../src/logica/dinheiro.js';

// Como a API manda desde o lote das cidades: a cidade, o nome curto e a marca de outra cidade.
const ribeirao = { id: 9, nome: 'Centro · Ribeirão do Pinhal', bairro: 'Centro', cidadeId: 2, cidade: 'Ribeirão do Pinhal', taxaCentavos: 2000, outraCidade: true };
const aldeia = { id: 10, nome: 'Aldeia · Santa Amélia', bairro: 'Aldeia', cidadeId: 3, cidade: 'Santa Amélia', taxaCentavos: 2500, outraCidade: true };
const centroSA = { id: 11, nome: 'Centro · Santa Amélia', bairro: 'Centro', cidadeId: 3, cidade: 'Santa Amélia', taxaCentavos: 2000, outraCidade: true };
const centro = { id: 1, nome: 'Centro', bairro: 'Centro', cidadeId: 1, cidade: 'Abatiá', taxaCentavos: 700 };
const vila = { id: 2, nome: 'Vila Nova', bairro: 'Vila Nova', cidadeId: 1, cidade: 'Abatiá', taxaCentavos: 800 };

test('cidade do bairro: só fora da cidade da loja; o nome para mostrar e o nome curto', () => {
  assert.equal(oc.cidadeDoBairro(ribeirao), 'Ribeirão do Pinhal');
  assert.equal(oc.cidadeDoBairro(centro), null);
  assert.equal(oc.cidadeDoBairro(null), null);
  assert.equal(oc.nomeDoLugar(ribeirao), 'Centro · Ribeirão do Pinhal');
  assert.equal(oc.nomeDoBairro(ribeirao), 'Centro');
  assert.equal(oc.nomeDoBairro({ id: 1, nome: 'Centro' }), 'Centro', 'API antiga: o nome');
  assert.equal(oc.ehOutraCidade(ribeirao), true);
  assert.equal(oc.ehOutraCidade(vila), false);
});

test('formulário: agrupa por cidade (a da loja primeiro) com a faixa das taxas; acha a cidade pelo bairro', () => {
  const grupos = oc.agruparPorCidade([centro, vila, ribeirao, centroSA, aldeia]);
  assert.deepEqual(
    grupos.map((g) => [g.cidade, g.bairros.map((b) => b.id), g.faixa]),
    [
      ['Abatiá', [1, 2], { minimoCentavos: 700, maximoCentavos: 800 }],
      ['Ribeirão do Pinhal', [9], { minimoCentavos: 2000, maximoCentavos: 2000 }],
      ['Santa Amélia', [11, 10], { minimoCentavos: 2000, maximoCentavos: 2500 }],
    ],
  );
  assert.equal(oc.agruparPorCidade([centro, vila]).length, 1, 'uma cidade só: o formulário de sempre');
  assert.equal(oc.detalheDaCidade(grupos[1]), `Entrega ${formatarPreco(2000)}`);
  assert.equal(oc.detalheDaCidade(grupos[2]), `Entrega de ${formatarPreco(2000)} a ${formatarPreco(2500)}`);
  // Perfil: os bairros sem taxa.
  const semTaxa = oc.agruparPorCidade([{ id: 1, nome: 'Centro', cidadeId: 1, cidade: 'Abatiá' }]);
  assert.equal(oc.detalheDaCidade(semTaxa[0]), 'Escolha o bairro em seguida');
  assert.equal(oc.cidadeDoFormulario([centro, ribeirao], 9), 2);
  assert.equal(oc.cidadeDoFormulario([centro, ribeirao], 1), 1);
  assert.equal(oc.cidadeDoFormulario([centro, ribeirao], null), null);
  assert.equal(oc.detalheDaTaxa(ribeirao), `Entrega ${formatarPreco(2000)}`);
  assert.equal(oc.detalheDaTaxa({ id: 1, nome: 'Centro' }), undefined, 'Perfil: sem taxa');
});

test('frete grátis da loja: não vale em outra cidade, a não ser com a opção da loja (sacola e checkout)', () => {
  const regra = { minimoCentavos: 5000 };
  assert.equal(oc.freteGratisNoEndereco(regra, ribeirao, {}), null);
  assert.equal(oc.freteGratisNoEndereco(regra, ribeirao, { freteGratisOutraCidade: false }), null);
  assert.equal(oc.freteGratisNoEndereco(regra, ribeirao, { freteGratisOutraCidade: true }), regra);
  assert.equal(oc.freteGratisNoEndereco(regra, centro, {}), regra);
  assert.equal(oc.freteGratisNoEndereco(regra, null, {}), regra, 'sem endereço: a regra de antes');
  assert.equal(oc.freteGratisNoEndereco(null, centro, {}), null);

  // Sacola acima do mínimo: em Abatiá "Grátis"; em Ribeirão do Pinhal a taxa de lá.
  const itens = [{ id: 'a', produtoId: 1, quantidade: 3, precoCentavos: 2000 }];
  const emAbatia = resumoDaSacola(itens, { taxaBairroCentavos: 700, freteGratis: oc.freteGratisNoEndereco(regra, centro, {}) });
  assert.equal(emAbatia.gratis, true);
  const emRibeirao = resumoDaSacola(itens, { taxaBairroCentavos: 2000, freteGratis: oc.freteGratisNoEndereco(regra, ribeirao, {}) });
  assert.equal(emRibeirao.gratis, false);
  assert.equal(emRibeirao.taxaEntregaCentavos, 2000);
  assert.equal(emRibeirao.totalCentavos, 8000);
  assert.equal(emRibeirao.progresso, null, 'sem a barra "Faltam R$ X para frete grátis"');
});

test('formas sem a prévia: as da loja; na híbrida, outra cidade só pelo app e Abatiá só na entrega; API antiga = como antes', () => {
  const formas = { naEntrega: ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'], online: ['PIX', 'CARTAO_ONLINE'] };
  const propria = { formasPagamento: formas, outraCidadeSoPeloApp: false };
  const hibrida = { formasPagamento: formas, outraCidadeSoPeloApp: true };
  assert.deepEqual(oc.formasSemPrevia(propria, ribeirao), formas);
  assert.deepEqual(oc.formasSemPrevia(hibrida, ribeirao), { ...formas, naEntrega: [] });
  assert.deepEqual(oc.formasSemPrevia(hibrida, ribeirao), { ...formas, naEntrega: [] });
  assert.deepEqual(oc.formasSemPrevia(hibrida, centro), { ...formas, online: [] });
  assert.deepEqual(oc.formasSemPrevia(hibrida, null), formas);
  assert.equal(oc.formasSemPrevia({}, centro), null, 'sem a configuração: as quatro de antes');
  // Loja com os entregadores do Taaki (a API já manda só dinheiro na entrega): nada de quatro formas.
  const plataforma = { formasPagamento: { naEntrega: ['DINHEIRO'], online: [] } };
  assert.deepEqual(opcoesDePagamento(oc.formasSemPrevia(plataforma, centro)).map((o) => o.valor), ['DINHEIRO']);
});

test('nenhuma forma para o endereço: o aviso explica (outra cidade na híbrida sem o pagamento pelo app)', () => {
  assert.equal(
    oc.avisoSemFormas({ bairro: ribeirao, loja: { outraCidadeSoPeloApp: true } }),
    'Para Ribeirão do Pinhal, o pagamento é só pelo app (Pix ou cartão), e esta loja não está recebendo pelo app agora. Escolha outro endereço ou tente mais tarde.',
  );
  assert.match(oc.avisoSemFormas({ bairro: centro, loja: {} }), /Nenhuma forma de pagamento/);
});

test('desconto no frete: a taxa riscada com o valor pago; a linha verde só com o cupom; o total não muda', () => {
  const df = { nome: 'Desconto no frete (1ª de 2 compras)', descontoCentavos: 500 };
  // Prévia da API: taxa cheia 2000 e a linha junta.
  const so = { subtotalCentavos: 3000, taxaEntregaCentavos: 2000, totalCentavos: 4500, cupom: { nome: df.nome, descontoCentavos: 500 } };
  const r = oc.resumoComDescontoFrete(so, { descontoFrete: df });
  assert.equal(r.taxaCheiaCentavos, 2000);
  assert.equal(r.taxaEntregaCentavos, 1500);
  assert.deepEqual(r.descontoFrete, df);
  assert.equal(r.cupom, null);
  assert.equal(r.totalCentavos, 4500);
  assert.equal(r.subtotalCentavos + r.taxaEntregaCentavos - (r.cupom?.descontoCentavos ?? 0), r.totalCentavos);

  const comCupom = { subtotalCentavos: 3000, taxaEntregaCentavos: 2000, totalCentavos: 4290, cupom: { nome: `Cupom de lançamento: 7% de desconto, até R$ 3 + ${df.nome}`, descontoCentavos: 710 } };
  const c = oc.resumoComDescontoFrete(comCupom, { descontoFrete: df });
  assert.deepEqual(c.cupom, { nome: 'Cupom de lançamento: 7% de desconto, até R$ 3', descontoCentavos: 210 });
  assert.equal(c.subtotalCentavos + c.taxaEntregaCentavos - c.cupom.descontoCentavos, c.totalCentavos);

  // Desconto do tamanho da taxa: "Grátis".
  assert.equal(oc.resumoComDescontoFrete({ ...so, taxaEntregaCentavos: 500, totalCentavos: 3000 }, { descontoFrete: df }).taxaEntregaCentavos, 0);
  // Sem desconto (ou sem prévia): igual ao de antes.
  const sem = { subtotalCentavos: 3000, taxaEntregaCentavos: 700, totalCentavos: 3700, cupom: null };
  assert.deepEqual(oc.resumoComDescontoFrete(sem, null), { ...sem, taxaCheiaCentavos: null, descontoFrete: null });
  assert.deepEqual(oc.resumoComDescontoFrete(sem, { descontoFrete: null }), { ...sem, taxaCheiaCentavos: null, descontoFrete: null });
});

test('faixa da loja: as outras cidades, o pagamento pelo app na híbrida e o desconto; nenhuma = sem faixa', () => {
  assert.equal(oc.faixaOutrasCidades(null), null);
  assert.equal(oc.faixaOutrasCidades({}), null, 'API antiga');
  assert.equal(oc.faixaOutrasCidades({ outrasCidades: [] }), null);
  assert.deepEqual(oc.faixaOutrasCidades({ outrasCidades: [{ id: 9, nome: 'Ribeirão do Pinhal', taxaCentavos: 2000 }] }), {
    titulo: 'Também entregamos em Ribeirão do Pinhal.',
    texto: '',
  });
  assert.deepEqual(
    oc.faixaOutrasCidades({
      outrasCidades: [{ nome: 'Ribeirão do Pinhal' }, { nome: 'Santa Amélia' }],
      outraCidadeSoPeloApp: true,
      descontoFrete: { valorCentavos: 500, compras: 2 },
    }),
    {
      titulo: 'Também entregamos em Ribeirão do Pinhal e Santa Amélia.',
      texto: `Para essas cidades, o pagamento é pelo app (Pix ou cartão). Desconto de ${formatarPreco(500)} no frete nas 2 primeiras compras pelo app (com o celular confirmado).`,
    },
  );
  assert.equal(
    oc.faixaOutrasCidades({ outrasCidades: [{ nome: 'Ribeirão do Pinhal' }], outraCidadeSoPeloApp: true, descontoFrete: { valorCentavos: 500, compras: 1 } }).texto,
    `Para lá, o pagamento é pelo app (Pix ou cartão). Desconto de ${formatarPreco(500)} no frete na primeira compra pelo app (com o celular confirmado).`,
  );
  assert.equal(oc.juntarNomes(['A', 'B', 'C']), 'A, B e C');
});

test('envio recusado pela forma do endereço (loja híbrida): refaz a prévia e mostra o texto da API', () => {
  const r = interpretarErroDoEnvio(
    { status: 422, codigo: 'SOMENTE_ONLINE_OUTRA_CIDADE', message: 'Para Ribeirão do Pinhal, o pagamento é só pelo app (Pix ou cartão).' },
    { itens: [], taxaBairroCentavos: 2000, taxaEntregaCentavos: 2000 },
  );
  assert.deepEqual(r, { acao: 'formas', mensagem: 'Para Ribeirão do Pinhal, o pagamento é só pelo app (Pix ou cartão).' });
  assert.equal(interpretarErroDoEnvio({ status: 422, codigo: 'SOMENTE_NA_ENTREGA', message: 'Nesta loja o pagamento é na entrega.' }, { itens: [] }).acao, 'formas');
});

// ───────── App do entregador: pedido cobrado com a maquininha da loja (híbrida) ─────────

const aceito = (extra = {}) => ({ pedidoId: 7, numeroDia: 12, cobrarCentavos: 4250, trocoParaCentavos: null, loja: { nome: 'Cabana' }, ...extra });

test('maquininha: cobrar no cartão ou no Pix, nunca "em dinheiro"; o dinheiro continua como antes', () => {
  assert.equal(chamados.textoCobrar(aceito({ formaPagamento: 'CREDITO' })), 'Cobrar R$ 42,50 no cartão com a maquininha da loja');
  assert.equal(chamados.textoCobrar(aceito({ formaPagamento: 'DEBITO' })), 'Cobrar R$ 42,50 no cartão com a maquininha da loja');
  assert.equal(chamados.textoCobrar(aceito({ formaPagamento: 'PIX' })), 'Cobrar R$ 42,50 no Pix com a maquininha da loja');
  assert.equal(chamados.textoCobrar(aceito({ formaPagamento: 'DINHEIRO', trocoParaCentavos: 5000 })), 'Cobrar R$ 42,50 em dinheiro · levar troco de R$ 7,50 (para R$ 50,00)');
  assert.equal(chamados.textoCobrar(aceito({ formaPagamento: 'PIX', pagoOnline: true, cobrarCentavos: 0 })), 'Não cobrar: pago online');
  assert.equal(chamados.textoCobrar(aceito({ formaPagamento: 'DEBITO', pagoAgora: true, cobrarCentavos: 0 })), 'Não cobrar: já pago na loja');
});

test('maquininha: a forma no card e no pedido aceito', () => {
  assert.equal(chamados.textoPagamento({ formaPagamento: 'CREDITO' }), 'Cartão de crédito na entrega (maquininha da loja)');
  assert.equal(chamados.textoPagamento({ formaPagamento: 'PIX' }), 'Pix na entrega (maquininha da loja)');
  assert.equal(chamados.textoPagamento({ formaPagamento: 'DINHEIRO' }), 'Dinheiro na entrega');
  assert.equal(chamados.textoPagamento({ formaPagamento: 'DEBITO', pagoAgora: true }), 'Já pago na loja · não cobrar');
  assert.equal(chamados.textoPagamento({ formaPagamento: 'PIX', pagoOnline: true }), 'Pago online · não cobrar');
});

test('maquininha: a confirmação do "Entregue" e o aviso depois (devolver a maquininha, não levar dinheiro)', () => {
  const c = chamados.confirmacaoDoPasso(aceito({ formaPagamento: 'DEBITO' }), 'entregue');
  assert.equal(c.mensagem, 'Confirme que cobrou R$ 42,50 no cartão na maquininha da loja e que o pagamento foi aprovado (pedido nº 12). Depois, devolva a maquininha à loja.');
  assert.match(chamados.confirmacaoDoPasso(aceito({ formaPagamento: 'DINHEIRO' }), 'entregue').mensagem, /em dinheiro/);

  const resposta = (extra) => ({ dinheiroPendente: true, dinheiroCentavos: 4250, ...extra });
  assert.deepEqual(chamados.avisoDepoisDoEntregue(resposta({ formaPagamento: 'CREDITO' }), aceito()), {
    titulo: 'Devolva a maquininha',
    mensagem: 'Devolva a maquininha à loja Cabana antes de pegar outro pedido.',
  });
  assert.deepEqual(chamados.avisoDepoisDoEntregue(resposta({ formaPagamento: 'DINHEIRO' }), aceito()), {
    titulo: 'Leve o dinheiro à loja',
    mensagem: 'Leve R$ 42,50 à loja antes de pegar outro pedido.',
  });
  assert.equal(chamados.avisoDepoisDoEntregue({ dinheiroPendente: false, formaPagamento: 'DINHEIRO' }, aceito()), null, 'pago: nada a levar');
});
