import { test } from 'node:test';
import assert from 'node:assert/strict';

// ───────── Outra cidade (o cliente escolhe a cidade) e a maquininha da loja híbrida ─────────
import * as oc from '../src/logica/outraCidade.js';
import * as chamados from '../src/logica/chamados.js';
import { interpretarErroDoEnvio } from '../src/logica/checkout.js';
import { opcoesDePagamento } from '../src/logica/pagamento.js';
import { resumoDaSacola } from '../src/logica/sacola.js';
import { formatarPreco } from '../src/logica/dinheiro.js';

const SUFIXO = ' (informe o bairro no complemento)';
// Como a API nova manda (com a marca e a cidade) e como a antiga mandava (só o nome com a instrução).
const ribeiraoNovo = { id: 9, nome: `Ribeirão do Pinhal${SUFIXO}`, taxaCentavos: 2000, outraCidade: true, cidade: 'Ribeirão do Pinhal' };
const ribeiraoAntigo = { id: 9, nome: `Ribeirão do Pinhal${SUFIXO}`, taxaCentavos: 2000 };
const centro = { id: 1, nome: 'Centro', taxaCentavos: 700 };
const vila = { id: 2, nome: 'Vila Nova', taxaCentavos: 800 };

test('cidade da entrada: pela marca da API nova, pelo nome do app antigo ou nenhuma (bairro de Abatiá)', () => {
  assert.equal(oc.cidadeDoBairro(ribeiraoNovo), 'Ribeirão do Pinhal');
  assert.equal(oc.cidadeDoBairro(ribeiraoAntigo), 'Ribeirão do Pinhal');
  assert.equal(oc.cidadeDoBairro({ id: 3, nome: 'Santa Amélia', outraCidade: true }), 'Santa Amélia');
  assert.equal(oc.cidadeDoBairro(centro), null);
  assert.equal(oc.cidadeDoBairro(null), null);
  assert.equal(oc.nomeDoLugar(ribeiraoAntigo), 'Ribeirão do Pinhal');
  assert.equal(oc.nomeDoLugar(centro), 'Centro');
  assert.equal(oc.ehOutraCidade(ribeiraoNovo), true);
  assert.equal(oc.ehOutraCidade(vila), false);
});

test('formulário: separa os bairros de Abatiá das outras cidades e acha a cidade pelo bairro escolhido', () => {
  const bairros = [centro, ribeiraoNovo, vila];
  assert.deepEqual(oc.separarCidades(bairros), { lista: [centro, vila], outras: [ribeiraoNovo] });
  assert.deepEqual(oc.separarCidades([centro, vila]).outras, [], 'sem outra cidade: o formulário de sempre');
  assert.equal(oc.cidadeDoFormulario(bairros, 9), 9);
  assert.equal(oc.cidadeDoFormulario(bairros, 1), oc.CIDADE_LISTA);
  assert.equal(oc.cidadeDoFormulario(bairros, null), oc.CIDADE_LISTA);
  assert.equal(oc.detalheDaTaxa(ribeiraoNovo), `Entrega ${formatarPreco(2000)}`);
  assert.equal(oc.detalheDaTaxa({ id: 1, nome: 'Centro' }), undefined, 'Perfil: sem taxa');
});

test('outra cidade: o bairro vai no "Bairro e complemento" (pelo menos 4 letras, a regra da API)', () => {
  assert.deepEqual(oc.errosDaOutraCidade({ complemento: 'ab' }, ribeiraoNovo), { complemento: 'Escreva o seu bairro em Ribeirão do Pinhal (pelo menos 4 letras)' });
  assert.deepEqual(oc.errosDaOutraCidade({ complemento: '  ab  ' }, ribeiraoAntigo).complemento.startsWith('Escreva o seu bairro em Ribeirão do Pinhal'), true);
  assert.deepEqual(oc.errosDaOutraCidade({ complemento: 'Vila Nova' }, ribeiraoNovo), {});
  assert.deepEqual(oc.errosDaOutraCidade({ complemento: 'ab' }, centro), {}, 'Abatiá: a regra de sempre (2 letras)');
  assert.equal(oc.ajudaDoComplemento('Ribeirão do Pinhal'), 'Escreva o seu bairro em Ribeirão do Pinhal e um complemento (ex.: casa verde).');
});

test('frete grátis da loja: não vale em outra cidade, a não ser com a opção da loja (sacola e checkout)', () => {
  const regra = { minimoCentavos: 5000 };
  assert.equal(oc.freteGratisNoEndereco(regra, ribeiraoNovo, {}), null);
  assert.equal(oc.freteGratisNoEndereco(regra, ribeiraoAntigo, { freteGratisOutraCidade: false }), null);
  assert.equal(oc.freteGratisNoEndereco(regra, ribeiraoNovo, { freteGratisOutraCidade: true }), regra);
  assert.equal(oc.freteGratisNoEndereco(regra, centro, {}), regra);
  assert.equal(oc.freteGratisNoEndereco(regra, null, {}), regra, 'sem endereço: a regra de antes');
  assert.equal(oc.freteGratisNoEndereco(null, centro, {}), null);

  // Sacola acima do mínimo: em Abatiá "Grátis"; em Ribeirão do Pinhal a taxa de lá.
  const itens = [{ id: 'a', produtoId: 1, quantidade: 3, precoCentavos: 2000 }];
  const emAbatia = resumoDaSacola(itens, { taxaBairroCentavos: 700, freteGratis: oc.freteGratisNoEndereco(regra, centro, {}) });
  assert.equal(emAbatia.gratis, true);
  const emRibeirao = resumoDaSacola(itens, { taxaBairroCentavos: 2000, freteGratis: oc.freteGratisNoEndereco(regra, ribeiraoNovo, {}) });
  assert.equal(emRibeirao.gratis, false);
  assert.equal(emRibeirao.taxaEntregaCentavos, 2000);
  assert.equal(emRibeirao.totalCentavos, 8000);
  assert.equal(emRibeirao.progresso, null, 'sem a barra "Faltam R$ X para frete grátis"');
});

test('formas sem a prévia: as da loja; na híbrida, outra cidade só pelo app e Abatiá só na entrega; API antiga = como antes', () => {
  const formas = { naEntrega: ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'], online: ['PIX', 'CARTAO_ONLINE'] };
  const propria = { formasPagamento: formas, outraCidadeSoPeloApp: false };
  const hibrida = { formasPagamento: formas, outraCidadeSoPeloApp: true };
  assert.deepEqual(oc.formasSemPrevia(propria, ribeiraoNovo), formas);
  assert.deepEqual(oc.formasSemPrevia(hibrida, ribeiraoNovo), { ...formas, naEntrega: [] });
  assert.deepEqual(oc.formasSemPrevia(hibrida, ribeiraoAntigo), { ...formas, naEntrega: [] });
  assert.deepEqual(oc.formasSemPrevia(hibrida, centro), { ...formas, online: [] });
  assert.deepEqual(oc.formasSemPrevia(hibrida, null), formas);
  assert.equal(oc.formasSemPrevia({}, centro), null, 'sem a configuração: as quatro de antes');
  // Loja com os entregadores do Taaki (a API já manda só dinheiro na entrega): nada de quatro formas.
  const plataforma = { formasPagamento: { naEntrega: ['DINHEIRO'], online: [] } };
  assert.deepEqual(opcoesDePagamento(oc.formasSemPrevia(plataforma, centro)).map((o) => o.valor), ['DINHEIRO']);
});

test('nenhuma forma para o endereço: o aviso explica (outra cidade na híbrida sem o pagamento pelo app)', () => {
  assert.equal(
    oc.avisoSemFormas({ bairro: ribeiraoNovo, loja: { outraCidadeSoPeloApp: true } }),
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
