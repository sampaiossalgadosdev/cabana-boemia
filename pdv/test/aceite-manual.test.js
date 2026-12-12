/**
 * Aceite manual da loja no PDV: o pedido esperando aceite entra no "Em andamento" e no topo, com o
 * texto do prazo; o som toca de novo a cada minuto enquanto alguém espera; recusado mostra o
 * motivo; o IPC só deixa passar os motivos da lista.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS,
  aplicarPedido,
  aguardandoAceite,
  avisoDoPedido,
  deveTocarAceite,
  entraNoPainel,
  estaAberto,
  faixaPagoOnline,
  filtrarPedidos,
  ordenarPedidos,
  seloPagoOnline,
  temPedidoAguardandoAceite,
  textoDaRecusaNoPdv,
  textoDoAceite,
  INTERVALO_SOM_ACEITE_MS,
} from '../src/renderer/src/lib/painel.js';
import { criarHandlers, executar } from '../src/main/ipc.js';

const base = { canal: 'APP', enderecoTexto: 'Rua A, 1', criadoEm: '2026-11-14T23:00:00.000Z', nomeCliente: 'Ana' };
const esperando = { ...base, id: 3, status: 'AGUARDANDO_ACEITE', aceiteAte: '2026-11-14T23:15:00.000Z' };

describe('aceite manual no painel do PDV', () => {
  test('esperando aceite: no painel, no "Em andamento", não "aberto" (sem finalizar nem mudar status)', () => {
    assert.equal(entraNoPainel(esperando), true);
    assert.equal(aguardandoAceite(esperando), true);
    assert.equal(estaAberto(esperando), false);
    assert.equal(STATUS.AGUARDANDO_ACEITE.rotulo, 'Aguardando aceite');
    const lista = [esperando, { ...base, id: 4, status: 'CONFIRMADO' }, { ...base, id: 5, status: 'FINALIZADO' }];
    assert.deepEqual(filtrarPedidos(lista).map((p) => p.id), [3, 4]);
    assert.deepEqual(filtrarPedidos(lista, { status: 'aberto' }).map((p) => p.id), [4]);
  });

  test('os que esperam aceite vão para o topo (o mais antigo primeiro); o resto segue do mais novo ao mais velho', () => {
    const lista = [
      { ...base, id: 1, status: 'CONFIRMADO', criadoEm: '2026-11-14T22:00:00Z' },
      { ...base, id: 2, status: 'CONFIRMADO', criadoEm: '2026-11-14T23:30:00Z' },
      { ...esperando, id: 3, criadoEm: '2026-11-14T23:10:00Z' },
      { ...esperando, id: 4, criadoEm: '2026-11-14T23:05:00Z' },
    ];
    assert.deepEqual(ordenarPedidos(lista).map((p) => p.id), [4, 3, 2, 1]);
  });

  test('texto do prazo: faltam N min (até HH:MM em Brasília); vencido = cancelando', () => {
    assert.equal(textoDoAceite(esperando, new Date('2026-11-14T23:03:00Z')), 'Aceite ou recuse: faltam 12 min (até 20:15)');
    assert.equal(textoDoAceite(esperando, new Date('2026-11-14T23:16:00Z')), 'Prazo esgotado: cancelando por falta de resposta');
    assert.equal(textoDoAceite({ ...base, status: 'CONFIRMADO' }), null);
    // Relógio do painel atrasado (anda a cada 30 s): nunca "faltam 16 min".
    assert.equal(textoDoAceite(esperando, new Date('2026-11-14T22:59:40Z')), 'Aceite ou recuse: faltam 15 min (até 20:15)');
  });

  test('esperando aceite de OUTRO dia (23:55, ainda esperando depois da virada): entra na lista do dia, no "Em andamento" e toca', () => {
    const deOntem = { ...esperando, id: 30, dataRef: '2026-11-14', criadoEm: '2026-11-15T02:55:00.000Z', aceiteAte: '2026-11-15T03:10:00.000Z' };
    const hoje = '2026-11-15';
    const lista = aplicarPedido([], deOntem, hoje);
    assert.deepEqual(lista.map((p) => p.id), [30], 'o socket não descarta o pedido esperando de outro dia');
    assert.deepEqual(filtrarPedidos(lista).map((p) => p.id), [30]);
    assert.equal(deveTocarAceite(lista, 0, Date.now()), true);
    // Outro pedido de outro dia que NÃO espera aceite continua fora (como sempre).
    assert.equal(aplicarPedido([], { ...deOntem, id: 31, status: 'CONFIRMADO' }, hoje).length, 0);
    // Aceito (vira CONFIRMADO): a linha que já estava na lista é atualizada, não duplicada.
    assert.deepEqual(aplicarPedido(lista, { ...deOntem, status: 'CONFIRMADO' }, hoje).map((p) => p.status), ['CONFIRMADO']);
  });

  test('som a cada minuto enquanto há pedido esperando; para quando ninguém espera', () => {
    const t0 = 1_000_000;
    assert.equal(INTERVALO_SOM_ACEITE_MS, 60_000);
    assert.equal(temPedidoAguardandoAceite([esperando]), true);
    // Acabou de tocar (chegada): só 1 min depois.
    assert.equal(deveTocarAceite([esperando], t0, t0 + 59_000), false);
    assert.equal(deveTocarAceite([esperando], t0, t0 + 60_000), true);
    // Aceito ou recusado (não espera mais): não toca.
    assert.equal(deveTocarAceite([{ ...esperando, status: 'CONFIRMADO' }], t0, t0 + 120_000), false);
    assert.equal(deveTocarAceite([], 0, t0), false);
  });

  test('recusado mostra o motivo; cancelado pelo prazo, o texto próprio; cancelado comum não muda', () => {
    const recusado = { ...base, status: 'CANCELADO', motivoRecusa: 'PRODUTO_EM_FALTA' };
    assert.equal(textoDaRecusaNoPdv(recusado), 'Recusado: Produto em falta');
    assert.deepEqual(avisoDoPedido(recusado), { classe: 'alerta', texto: 'Recusado: Produto em falta' });
    assert.equal(textoDaRecusaNoPdv({ ...recusado, motivoRecusa: 'SEM_RESPOSTA' }), 'Cancelado: a loja não respondeu a tempo');
    assert.equal(avisoDoPedido({ ...base, status: 'CANCELADO' }), null);
  });

  test('pago online esperando aceite: a faixa "não cobrar" aparece; o selo de encerrado não', () => {
    const pago = { ...esperando, pagamentoOnline: { meio: 'PIX', situacao: 'PAGO' } };
    assert.match(faixaPagoOnline(pago), /^PAGO ONLINE \(Pix\)/);
    assert.equal(seloPagoOnline(pago), null);
  });
});

describe('IPC pedidos:recusar', () => {
  function montar() {
    const chamadas = [];
    const api = { requisitar: async (...a) => (chamadas.push(a), { pedido: { id: 7 } }) };
    const h = criarHandlers({ config: {}, api, tempoReal: {}, agente: {}, listarImpressoras: async () => [], versao: 'x', loja: {} });
    return { h, chamadas };
  }

  test('só os motivos da lista e id válido; vai ao PATCH /recusar com o motivo', async () => {
    const { h, chamadas } = montar();
    for (const args of [[7, ''], [7, 'SEM_RESPOSTA'], [7, 'qualquer'], ['7', 'OUTRO'], [0, 'OUTRO']]) {
      assert.equal((await executar(h['pedidos:recusar'], args)).ok, false, JSON.stringify(args));
    }
    assert.equal(chamadas.length, 0);
    await h['pedidos:recusar'](7, 'LOJA_FECHANDO');
    assert.deepEqual(chamadas, [['PATCH', '/equipe/pedidos/7/recusar', { motivo: 'LOJA_FECHANDO' }]]);
  });
});
