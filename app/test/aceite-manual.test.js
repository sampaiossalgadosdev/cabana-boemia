/**
 * Aceite manual da loja no app do cliente: textos da etapa (com o prazo e o motivo), consulta a cada
 * 15 s enquanto o pedido espera, o topo da tela do pedido enviado, o aviso antigo escondido, o push
 * reconhecido e a área do dono com o status novo. O aceite automático não muda.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  consultasDaAbaPedidos,
  esperandoAceite,
  etapaEmAndamento,
  textoDaEtapa,
  topoDoPedidoEnviado,
  INTERVALO_ACEITE_MS,
  INTERVALO_PEDIDOS_MS,
} from '../src/logica/pedido.js';
import { avisoDoPedidoOnline } from '../src/logica/pagamento.js';
import { dadosDaNotificacao } from '../src/logica/chamados.js';
import { NOME_STATUS, linhaDoPedido, pedidosDoDelivery } from '../src/logica/areaLoja.js';

const PRAZO = '2026-11-14T23:15:00.000Z'; // 20:15 em Brasília
const esperando = { id: 9, numeroDia: 12, status: 'AGUARDANDO_ACEITE', etapa: 'AGUARDANDO_ACEITE', aceiteAte: PRAZO, itens: [] };

test('etapa: "Esperando a loja aceitar (até 20:15)", recusado com o motivo e o prazo com texto próprio', () => {
  assert.equal(textoDaEtapa(esperando), 'Esperando a loja aceitar (até 20:15)');
  assert.equal(textoDaEtapa({ etapa: 'RECUSADO', motivoRecusa: 'PRODUTO_EM_FALTA' }), 'Recusado pela loja: produto em falta');
  assert.equal(textoDaEtapa({ etapa: 'RECUSADO', motivoRecusa: 'OUTRO' }), 'Recusado pela loja: a loja não pôde aceitar o pedido');
  assert.equal(textoDaEtapa({ etapa: 'SEM_RESPOSTA', motivoRecusa: 'SEM_RESPOSTA' }), 'Cancelado: a loja não respondeu a tempo');
  // Aceite automático: os textos de sempre.
  assert.equal(textoDaEtapa({ etapa: 'AGUARDANDO_LOJA' }), 'Aguardando a loja');
  assert.equal(textoDaEtapa({ etapa: 'CANCELADO' }), null);
  assert.equal(etapaEmAndamento(esperando), true);
  assert.equal(etapaEmAndamento({ etapa: 'RECUSADO' }), false);
  assert.equal(esperandoAceite(esperando), true);
});

test('aba Pedidos: 15 s com pedido esperando o aceite; 30 s nos outros em andamento', () => {
  assert.equal(INTERVALO_ACEITE_MS, 15_000);
  const c1 = consultasDaAbaPedidos({ logado: true, pedidos: [esperando] });
  assert.equal(c1.aCada30s, true);
  assert.equal(c1.intervaloMs, INTERVALO_ACEITE_MS);
  const c2 = consultasDaAbaPedidos({ logado: true, pedidos: [{ etapa: 'EM_PREPARO' }] });
  assert.equal(c2.intervaloMs, INTERVALO_PEDIDOS_MS);
  assert.equal(consultasDaAbaPedidos({ logado: false, pedidos: null }).aCada30s, false);
});

test('topo do pedido enviado: esperando, aceito pela loja, recusado, prazo; o automático igual a antes', () => {
  const t1 = topoDoPedidoEnviado(esperando);
  assert.equal(t1.titulo, 'Pedido nº 12 enviado!');
  assert.equal(t1.subtitulo, 'Esperando a loja aceitar (até 20:15)');
  assert.equal(t1.tom, 'espera');
  assert.equal(t1.consultar, true);
  assert.equal(t1.previsao, false);
  const aceito = topoDoPedidoEnviado({ ...esperando, status: 'CONFIRMADO', etapa: 'AGUARDANDO_LOJA' });
  assert.equal(aceito.titulo, 'Pedido nº 12 aceito pela loja!');
  assert.equal(aceito.consultar, false);
  assert.equal(aceito.previsao, true);
  const recusado = topoDoPedidoEnviado({ ...esperando, status: 'CANCELADO', etapa: 'RECUSADO', motivoRecusa: 'LOJA_FECHANDO' });
  assert.equal(recusado.titulo, 'Pedido nº 12 não foi aceito');
  assert.equal(recusado.subtitulo, 'Recusado pela loja: a loja está fechando');
  assert.equal(recusado.tom, 'erro');
  assert.equal(recusado.cancelamento, false);
  const prazo = topoDoPedidoEnviado({ ...esperando, status: 'CANCELADO', etapa: 'SEM_RESPOSTA', motivoRecusa: 'SEM_RESPOSTA' });
  assert.equal(prazo.titulo, 'Pedido nº 12 cancelado');
  assert.equal(prazo.subtitulo, 'Cancelado: a loja não respondeu a tempo');
  // Aceite automático: o mesmo de sempre.
  const auto = topoDoPedidoEnviado({ id: 1, numeroDia: 3, status: 'CONFIRMADO', etapa: 'AGUARDANDO_LOJA', aceiteAte: null });
  assert.deepEqual([auto.titulo, auto.icone, auto.tom, auto.previsao], ['Pedido nº 3 recebido!', 'checkmark', 'sucesso', true]);
});

test('pago online esperando o aceite manual: some o "Pago. Aguardando a loja aceitar."; no automático continua', () => {
  const pago = { pagamentoOnline: { meio: 'PIX', situacao: 'PAGO' }, podeCancelar: true, aceitoEm: null };
  assert.equal(avisoDoPedidoOnline({ ...pago, status: 'AGUARDANDO_ACEITE', etapa: 'AGUARDANDO_ACEITE' }), null);
  assert.deepEqual(avisoDoPedidoOnline({ ...pago, status: 'CONFIRMADO', etapa: 'AGUARDANDO_LOJA' }), { tipo: 'aguardando', texto: 'Pago. Aguardando a loja aceitar.' });
});

test('push do pedido do cliente é reconhecido (para mostrar com o app aberto e abrir a aba Pedidos)', () => {
  assert.deepEqual(dadosDaNotificacao({ tipo: 'pedido-cliente', pedidoId: 9, evento: 'ACEITO' })?.tipo, 'pedido-cliente');
  assert.equal(dadosDaNotificacao({ tipo: 'outra-coisa', pedidoId: 9 }), null);
});

test('área do dono (só leitura): "Aguardando aceite" e em andamento', () => {
  assert.equal(NOME_STATUS.AGUARDANDO_ACEITE, 'Aguardando aceite');
  const p = { id: 1, canal: 'APP', status: 'AGUARDANDO_ACEITE', criadoEm: '2026-11-14T23:00:00Z', itens: [], nomeCliente: 'Ana', totalCentavos: 1000 };
  assert.equal(pedidosDoDelivery([p]).length, 1);
  assert.equal(linhaDoPedido(p).status, 'Aguardando aceite');
});
