import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliarChamados, etapaDoCliente, linkLigar, linkWhatsapp, ESPERA_PRIORIDADE_MS } from '../src/chamado.js';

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
