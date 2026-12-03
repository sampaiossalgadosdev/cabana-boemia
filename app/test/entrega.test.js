import { test } from 'node:test';
import assert from 'node:assert/strict';

// ───────── Etapa 3: entrega e exceções ─────────
import * as entrega from '../src/logica/chamados.js';
import { formasDaRetirada } from '../src/logica/checkout.js';
import { avisoDoPedidoOnline, mensagemDoCancelamento, textoDoCancelamento } from '../src/logica/pagamento.js';
import { etapaEmAndamento, textoDaEtapa } from '../src/logica/pedido.js';

const aceito = (extra = {}) => ({ pedidoId: 7, numeroDia: 12, cobrarCentavos: 4250, trocoParaCentavos: 5000, valorPerdaCentavos: 3650, ...extra });

test('botões da entrega por situação (cada pedido os seus)', () => {
  const acoes = (a, agora) => entrega.acoesDaEntrega(a, agora).botoes.map((b) => b.acao);
  assert.deepEqual(acoes(aceito({ situacao: 'IR_PARA_LOJA' })), ['retirei']);
  assert.deepEqual(acoes(aceito({ situacao: 'REFACAO_PRONTA' })), ['retirei']);
  assert.deepEqual(acoes(aceito({ situacao: 'A_CAMINHO' })), ['cheguei', 'entregue', 'perdi']);
  assert.deepEqual(acoes(aceito({ situacao: 'VOLTANDO' })), []);
  assert.deepEqual(acoes(aceito({ situacao: 'DINHEIRO_PENDENTE' })), []);
});

test('"Cliente não atendeu" só depois do tempo, com o Ligar em destaque e a contagem', () => {
  const apos = new Date('2026-12-02T20:05:00Z');
  const a = aceito({ situacao: 'NO_CLIENTE', naoAtendeuApos: apos.toISOString() });
  const cedo = entrega.acoesDaEntrega(a, apos.getTime() - 65_000);
  assert.deepEqual(cedo.botoes.map((b) => b.acao), ['entregue', 'perdi']);
  assert.equal(cedo.faltaNaoAtendeuMs, 65_000);
  assert.equal(cedo.ligarEmDestaque, true);
  assert.equal(entrega.textoContagem(cedo.faltaNaoAtendeuMs), '1:05');
  const depois = entrega.acoesDaEntrega(a, apos.getTime());
  assert.deepEqual(depois.botoes.map((b) => b.acao), ['entregue', 'nao-atendeu', 'perdi']);
});

test('o que cobrar, o troco e as confirmações', () => {
  assert.equal(entrega.trocoDoAceito(aceito()), 750);
  assert.equal(entrega.textoCobrar(aceito()), 'Cobrar R$ 42,50 em dinheiro · levar troco de R$ 7,50 (para R$ 50,00)');
  assert.equal(entrega.textoCobrar(aceito({ cobrarCentavos: 0, pagoOnline: true })), 'Não cobrar: pago online');
  assert.equal(entrega.textoCobrar(aceito({ trocoParaCentavos: null })), 'Cobrar R$ 42,50 em dinheiro');
  assert.match(entrega.confirmacaoDoPasso(aceito(), 'entregue').mensagem, /recebeu R\$ 42,50/);
  assert.match(entrega.confirmacaoDoPasso(aceito(), 'perdi').mensagem, /R\$ 36,50.*descontado da sua diária/);
  assert.equal(entrega.confirmacaoDoPasso(aceito(), 'retirei'), null);
});

test('aviso do dinheiro pendente', () => {
  assert.equal(entrega.avisoDinheiroPendente({ aceitos: [aceito({ dinheiroPendente: false })] }), null);
  const lista = { aceitos: [aceito({ dinheiroPendente: true, dinheiroCentavos: 4250 }), aceito({ pedidoId: 8, numeroDia: 13 })] };
  assert.equal(entrega.avisoDinheiroPendente(lista), 'Leve R$ 42,50 à loja (pedido nº 12) antes de pegar outro pedido.');
});

test('notificações novas: refação pronta e pedido cancelado', () => {
  assert.deepEqual(entrega.dadosDaNotificacao({ tipo: 'refacao-pronta', pedidoId: 7 }), { tipo: 'refacao-pronta', pedidoId: 7 });
  assert.deepEqual(entrega.dadosDaNotificacao({ tipo: 'pedido-cancelado', pedidoId: '9' }), { tipo: 'pedido-cancelado', pedidoId: 9 });
  assert.equal(entrega.dadosDaNotificacao({ tipo: 'outro', pedidoId: 7 }), null);
});

test('cliente: cancelar (texto e erro do "Pronto"), cliente marcado e etapas novas', () => {
  assert.match(textoDoCancelamento({ numeroDia: 5, pagamentoOnline: null }), /não pagou nada/);
  assert.match(textoDoCancelamento({ numeroDia: 5, pagamentoOnline: { meio: 'PIX' }, aceitoEm: '2026-12-02' }), /ainda não ficou pronto.*Mercado Pago/);
  assert.match(textoDoCancelamento({ numeroDia: 5, pagamentoOnline: { meio: 'PIX' } }), /ainda não aceitou/);
  assert.equal(mensagemDoCancelamento({ codigo: 'PEDIDO_PRONTO' }), 'O pedido já está pronto. Fale com a loja.');
  assert.equal(avisoDoPedidoOnline({ podeCancelar: true, aceitoEm: '2026-12-02', pagamentoOnline: { meio: 'PIX', situacao: 'PAGO' } }), null);
  assert.deepEqual(formasDaRetirada({ online: ['PIX'] }, true), { online: ['PIX'], naEntrega: [] });
  assert.equal(formasDaRetirada({ online: [] }).naEntrega.length, 4);
  assert.equal(textoDaEtapa({ etapa: 'NAO_ENTREGUE' }), 'Não entregue: cliente não atendeu');
  assert.equal(etapaEmAndamento({ etapa: 'ATRASADO' }), true);
  assert.equal(etapaEmAndamento({ etapa: 'NAO_ENTREGUE' }), false);
});
