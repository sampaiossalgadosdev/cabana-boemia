import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  modoDoPedido,
  chamaTaakiSobDemanda,
  problemaParaChamarTaaki,
  cobraComMaquininha,
  pagoAntesDaEntrega,
  textoLevarMaquininha,
  textoObservacaoMaquininha,
  textoDevolverMaquininha,
  tipoDaPendencia,
  textoDoDevido,
  TERMO_HIBRIDO,
  TERMO_HIBRIDO_VERSAO,
  AVISO_PAGAMENTO_NA_ENTREGA,
} from '../src/hibrido.js';
import { calcularSplit } from '../src/split.js';
import { formasDePagamento } from '../src/formasPagamento.js';

test('tradução única: HIBRIDO vira PROPRIO na criação do pedido; os outros ficam', () => {
  assert.equal(modoDoPedido('HIBRIDO'), 'PROPRIO');
  assert.equal(modoDoPedido('PROPRIO'), 'PROPRIO');
  assert.equal(modoDoPedido('PLATAFORMA'), 'PLATAFORMA');
  assert.equal(modoDoPedido(undefined), 'PROPRIO');
  assert.equal(chamaTaakiSobDemanda('HIBRIDO'), true);
  assert.equal(chamaTaakiSobDemanda('PROPRIO'), false);
  assert.equal(chamaTaakiSobDemanda('PLATAFORMA'), false);
  // O split recusa o modo cru (a API sempre passa o traduzido) e aceita o traduzido como o da loja própria.
  assert.throws(() => calcularSplit({ subtotalCentavos: 3000, modoEntrega: 'HIBRIDO', taxaEntregaCentavos: 500 }), RangeError);
  const s = calcularSplit({ subtotalCentavos: 3000, modoEntrega: modoDoPedido('HIBRIDO'), taxaEntregaCentavos: 500 });
  assert.equal(s.valorPlataformaSplitCentavos, 0);
  assert.equal(s.valorEntregadorCentavos, null);
  assert.deepEqual(formasDePagamento({ modoEntrega: modoDoPedido('HIBRIDO') }).naEntrega, ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO']);
});

const base = { canal: 'WHATSAPP', status: 'EM_PREPARO', enderecoTexto: 'Rua A, 1', bairroNome: 'Centro', chamado: null };
const ok = { modoEntrega: 'HIBRIDO', termoAceito: true, taxaTaakiCentavos: 400 };

test('pode chamar: aberto, em preparo ou confirmado, com entrega, termo aceito e bairro na tabela', () => {
  for (const status of ['ABERTO', 'CONFIRMADO', 'EM_PREPARO']) assert.equal(problemaParaChamarTaaki({ ...base, status }, ok), null);
  // Depois de desistir (chamado encerrado sem aceite) chama de novo.
  assert.equal(problemaParaChamarTaaki({ ...base, chamado: { status: 'ENCERRADO' } }, ok), null);
});

test('não pode chamar: o motivo de cada caso', () => {
  const cod = (p, c = ok) => problemaParaChamarTaaki({ ...base, ...p }, c)?.codigo;
  assert.equal(cod({}, { ...ok, modoEntrega: 'PROPRIO' }), 'SO_HIBRIDO');
  assert.equal(cod({}, { ...ok, modoEntrega: 'PLATAFORMA' }), 'SO_HIBRIDO');
  assert.equal(cod({ retirarNoBalcao: true }), 'SEM_ENTREGA');
  assert.equal(cod({ enderecoTexto: null }), 'SEM_ENTREGA');
  assert.equal(cod({ canal: 'SALAO' }), 'SEM_ENTREGA');
  assert.equal(cod({ status: 'AGUARDANDO_ACEITE' }), 'AGUARDANDO_ACEITE');
  assert.equal(cod({ status: 'SAIU_ENTREGA' }), 'SAIU_PARA_ENTREGA');
  assert.equal(cod({ status: 'FINALIZADO' }), 'PEDIDO_ENCERRADO');
  assert.equal(cod({ status: 'CANCELADO' }), 'PEDIDO_ENCERRADO');
  assert.equal(cod({ chamado: { status: 'ACEITO' } }), 'ENTREGA_EM_ANDAMENTO');
  assert.equal(cod({ chamado: { status: 'DISPONIVEL' } }), 'JA_CHAMADO');
  assert.equal(cod({}, { ...ok, termoAceito: false }), 'TERMO_HIBRIDO_PENDENTE');
  const fora = problemaParaChamarTaaki(base, { ...ok, taxaTaakiCentavos: null });
  assert.equal(fora.codigo, 'BAIRRO_FORA_DA_TABELA');
  assert.match(fora.mensagem, /Centro não está na tabela do Taaki/);
});

test('maquininha: pedido não pago que não é em dinheiro (cartão ou Pix na entrega)', () => {
  assert.equal(cobraComMaquininha({ formaPagamento: 'DEBITO' }), true);
  assert.equal(cobraComMaquininha({ formaPagamento: 'CREDITO' }), true);
  assert.equal(cobraComMaquininha({ formaPagamento: 'PIX' }), true);
  assert.equal(cobraComMaquininha({ formaPagamento: 'DINHEIRO' }), false);
  assert.equal(cobraComMaquininha({ formaPagamento: 'PIX', meioOnline: 'PIX' }), false, 'Pix pelo app não é na entrega');
  assert.equal(cobraComMaquininha({ formaPagamento: 'PIX', pagamentoOnline: { meio: 'PIX' } }), false, 'pedido da equipe no PDV');
  assert.equal(cobraComMaquininha({ formaPagamento: 'DEBITO', pagoEm: '2026-12-16T20:00:00Z' }), false, 'pago no balcão');
  assert.equal(pagoAntesDaEntrega({ pagoEm: 'x' }), true);
  assert.equal(tipoDaPendencia({ formaPagamento: 'DINHEIRO' }), 'DINHEIRO');
  assert.equal(tipoDaPendencia({ formaPagamento: 'CREDITO' }), 'MAQUININHA');
});

test('textos: aviso, termo, card, observação, devolver e o devido', () => {
  assert.equal(
    AVISO_PAGAMENTO_NA_ENTREGA,
    'Este pedido NÃO foi pago. Entregue a maquininha da loja ao entregador. A loja é responsável por conferir o valor recebido e a integridade da maquininha.',
  );
  assert.ok(TERMO_HIBRIDO.length >= 3 && /^\d{4}-\d{2}-\d{2}$/.test(TERMO_HIBRIDO_VERSAO));
  assert.equal(textoLevarMaquininha({ totalCentavos: 4250, formaPagamento: 'DEBITO' }), 'Levar a maquininha da loja e cobrar R$ 42,50 no cartão');
  assert.equal(textoLevarMaquininha({ totalCentavos: 4250, formaPagamento: 'PIX' }), 'Levar a maquininha da loja e cobrar R$ 42,50 no Pix');
  assert.equal(textoObservacaoMaquininha({ formaPagamento: 'CREDITO' }), 'LEVAR A MAQUININHA: cobrar no cartão');
  assert.equal(textoDevolverMaquininha('Top Pizza', 7), 'Devolva a maquininha da loja Top Pizza (pedido nº 7) antes de aceitar outro pedido.');
  assert.equal(textoDevolverMaquininha('Top Pizza', null), 'Devolva a maquininha da loja Top Pizza antes de aceitar outro pedido.');
  assert.equal(textoDoDevido(400), 'R$ 4,00 serão cobrados no acerto semanal.');
});
