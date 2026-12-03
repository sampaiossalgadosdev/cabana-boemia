import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliarChamados, etapaDoCliente, linkLigar, linkWhatsapp, ESPERA_PRIORIDADE_MS, dinheiroPendente, esperaParaNaoAtendeu, situacaoDaEntrega, valorDaPerda, partesDoEndereco, TEXTO_ETAPA_CLIENTE } from '../src/chamado.js';

const agora = new Date('2026-12-02T20:00:00Z');
const ha = (min) => new Date(agora.getTime() - min * 60_000);
const ch = (pedidoId, bairroNome, min) => ({ pedidoId, bairroNome, disponivelDesde: ha(min) });

test('lista do mais antigo para o mais novo; o primeiro é o "mais antigo"', () => {
  const r = avaliarChamados([ch(2, 'Centro', 1), ch(1, 'Vila', 5)], { agora });
  assert.deepEqual(r.map((c) => c.pedidoId), [1, 2]);
  assert.equal(r[0].maisAntigo, true);
  assert.equal(r[1].maisAntigo, false);
  assert.ok(r.every((c) => c.podeAceitar));
  assert.equal(r[0].esperaMs, 5 * 60_000);
});

test('regra dos 10 minutos: só o mais antigo acima de 10 min pode ser aceito', () => {
  const r = avaliarChamados([ch(1, 'Centro', 12), ch(2, 'Vila', 11), ch(3, 'Vila', 2)], { agora });
  assert.deepEqual(r.map((c) => c.podeAceitar), [true, false, false]);
  assert.equal(r[0].prioritario, true);
  assert.match(r[1].motivo, /10 minutos/);
  assert.equal(r[1].bloqueio, 'PRIORIDADE');
  // Exatamente 10 min ainda não é prioridade.
  const borda = avaliarChamados([{ pedidoId: 1, bairroNome: 'A', disponivelDesde: new Date(agora - ESPERA_PRIORIDADE_MS) }, ch(2, 'B', 1)], { agora });
  assert.ok(borda.every((c) => c.podeAceitar));
});

test('agrupamento: só o mesmo bairro; a regra dos 10 min vale só entre os que ele pode aceitar', () => {
  const r = avaliarChamados([ch(1, 'Vila', 20), ch(2, 'Centro', 3), ch(3, 'Centro', 1)], { agora, bairrosEmAndamento: ['Centro'] });
  const porId = Object.fromEntries(r.map((c) => [c.pedidoId, c]));
  assert.equal(porId[1].podeAceitar, false);
  assert.match(porId[1].motivo, /mesmo bairro/);
  assert.equal(porId[1].bloqueio, 'BAIRRO');
  assert.equal(porId[2].mesmoBairro, true);
  assert.equal(porId[2].podeAceitar, true);
  assert.equal(porId[3].podeAceitar, true);
  // Com um do mesmo bairro acima de 10 min, só ele.
  const r2 = avaliarChamados([ch(1, 'Centro', 11), ch(2, 'Centro', 1)], { agora, bairrosEmAndamento: ['Centro'] });
  assert.deepEqual(r2.map((c) => c.podeAceitar), [true, false]);
});

test('etapa do cliente: entregador do Taaki, motoboy próprio, retirada, pago online', () => {
  assert.equal(etapaDoCliente({ status: 'CONFIRMADO' }), 'AGUARDANDO_LOJA');
  assert.equal(etapaDoCliente({ status: 'EM_PREPARO' }), 'EM_PREPARO');
  assert.equal(etapaDoCliente({ status: 'EM_PREPARO', chamado: { status: 'DISPONIVEL' } }), 'CHAMANDO_ENTREGADOR');
  assert.equal(etapaDoCliente({ status: 'EM_PREPARO', chamado: { status: 'ACEITO' } }), 'ENTREGADOR_A_CAMINHO');
  assert.equal(etapaDoCliente({ status: 'EM_PREPARO', chamado: { status: 'ACEITO', retiradoEm: ha(1) } }), 'SAIU_PARA_ENTREGA');
  assert.equal(etapaDoCliente({ status: 'SAIU_ENTREGA', chamado: { status: 'ACEITO' } }), 'SAIU_PARA_ENTREGA');
  assert.equal(etapaDoCliente({ status: 'FINALIZADO' }), 'ENTREGUE');
  assert.equal(etapaDoCliente({ status: 'FINALIZADO', retirarNoBalcao: true }), 'RETIRADO');
  assert.equal(etapaDoCliente({ status: 'CANCELADO' }), 'CANCELADO');
  assert.equal(etapaDoCliente({ status: 'CONFIRMADO', meioOnline: 'PIX', aceitoEm: ha(1) }), 'EM_PREPARO');
  assert.equal(etapaDoCliente({ status: 'AGUARDANDO_PAGAMENTO' }), null);
});

test('links de contato', () => {
  assert.equal(linkLigar('43999990000'), 'tel:43999990000');
  assert.equal(linkLigar(''), null);
  assert.equal(linkWhatsapp('43999990000'), 'https://wa.me/5543999990000');
  assert.equal(linkWhatsapp('5543999990000', 'Olá'), 'https://wa.me/5543999990000?text=Ol%C3%A1');
  assert.equal(linkWhatsapp('123'), null);
});

// ───────── Etapa 3 ─────────

test('etapa do cliente: entregue em dinheiro, refação e não entregue', () => {
  const aceito = { status: 'ACEITO', retiradoEm: ha(5) };
  assert.equal(etapaDoCliente({ status: 'SAIU_ENTREGA', chamado: { ...aceito, entregueEm: ha(1) } }), 'ENTREGUE');
  assert.equal(etapaDoCliente({ status: 'SAIU_ENTREGA', chamado: { status: 'ACEITO', retiradoEm: null, refacaoDesde: ha(2) } }), 'ATRASADO');
  assert.equal(etapaDoCliente({ status: 'CANCELADO', naoEntregueEm: ha(1) }), 'NAO_ENTREGUE');
  assert.equal(etapaDoCliente({ status: 'FINALIZADO', naoEntregueEm: ha(1) }), 'NAO_ENTREGUE');
  assert.equal(TEXTO_ETAPA_CLIENTE.NAO_ENTREGUE, 'Não entregue: cliente não atendeu');
  assert.match(TEXTO_ETAPA_CLIENTE.ATRASADO, /refeito/);
});

test('dinheiro pendente: entregue em dinheiro sem baixa nem liberação', () => {
  const c = { entregueEm: ha(1), dinheiroCentavos: 5000 };
  assert.equal(dinheiroPendente(c), true);
  assert.equal(dinheiroPendente({ ...c, dinheiroRecebidoEm: ha(0) }), false);
  assert.equal(dinheiroPendente({ ...c, dinheiroLiberadoEm: ha(0) }), false);
  assert.equal(dinheiroPendente({ entregueEm: ha(1), dinheiroCentavos: null }), false);
  assert.equal(dinheiroPendente(null), false);
});

test('cliente não atendeu: só depois do tempo da configuração a partir do "Cheguei"', () => {
  assert.equal(esperaParaNaoAtendeu(null, 5, agora), null);
  assert.equal(esperaParaNaoAtendeu(ha(2), 5, agora), 3 * 60_000);
  assert.equal(esperaParaNaoAtendeu(ha(5), 5, agora), 0);
  assert.equal(esperaParaNaoAtendeu(ha(9), 5, agora), 0);
});

test('situação da entrega na tela do entregador', () => {
  assert.equal(situacaoDaEntrega({}), 'IR_PARA_LOJA');
  assert.equal(situacaoDaEntrega({ retiradoEm: ha(3) }), 'A_CAMINHO');
  assert.equal(situacaoDaEntrega({ retiradoEm: ha(3), chegouEm: ha(1) }), 'NO_CLIENTE');
  assert.equal(situacaoDaEntrega({ retiradoEm: ha(3), chegouEm: ha(1), naoAtendidoEm: ha(0) }), 'VOLTANDO');
  assert.equal(situacaoDaEntrega({ refacaoDesde: ha(2) }), 'REFAZENDO');
  assert.equal(situacaoDaEntrega({ refacaoDesde: ha(2), refacaoProntaEm: ha(1) }), 'REFACAO_PRONTA');
  assert.equal(situacaoDaEntrega({ retiradoEm: ha(3), entregueEm: ha(1), dinheiroCentavos: 100 }), 'DINHEIRO_PENDENTE');
  assert.equal(situacaoDaEntrega({ retiradoEm: ha(3), entregueEm: ha(1) }), 'CONCLUIDO');
});

test('valor da perda = subtotal − desconto (sem a taxa)', () => {
  assert.equal(valorDaPerda({ subtotalCentavos: 3000, descontoCentavos: 500, taxaEntregaCentavos: 700 }), 2500);
  assert.equal(valorDaPerda({ subtotalCentavos: 3000 }), 3000);
  assert.equal(valorDaPerda({ subtotalCentavos: 100, descontoCentavos: 300 }), 0);
  // Cupom de lançamento: não reduz a perda (a loja perdeu os produtos inteiros).
  assert.equal(valorDaPerda({ subtotalCentavos: 3000, descontoCentavos: 210, cupomLancamentoCentavos: 210 }), 3000);
  assert.equal(valorDaPerda({ subtotalCentavos: 3000, descontoCentavos: 710, cupomLancamentoCentavos: 210 }), 2500);
});

test('partes do endereço do pedido', () => {
  assert.deepEqual(partesDoEndereco('Rua das Flores, 120 - casa verde, portão preto (Ref.: perto da igreja)'), {
    endereco: 'Rua das Flores, 120',
    complemento: 'casa verde, portão preto',
    referencia: 'perto da igreja',
  });
  assert.deepEqual(partesDoEndereco('Rua A, 5'), { endereco: 'Rua A, 5', complemento: null, referencia: null });
  assert.deepEqual(partesDoEndereco('Rua A, 5 (Ref.: igreja)'), { endereco: 'Rua A, 5', complemento: null, referencia: 'igreja' });
  assert.deepEqual(partesDoEndereco(null), { endereco: '', complemento: null, referencia: null });
});
