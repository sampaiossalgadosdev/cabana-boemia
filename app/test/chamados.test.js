import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contatosDoAceito,
  dadosDaNotificacao,
  esperaAgora,
  mensagemDoChamado,
  pedidoAindaMeu,
  seloDoCard,
  semOPedido,
  textoEspera,
  textoPagamento,
} from '../src/logica/chamados.js';

test('espera: texto e ao vivo (sem depender do relógio do celular)', () => {
  assert.equal(textoEspera(20_000), 'agora');
  assert.equal(textoEspera(60_000), 'há 1 min');
  assert.equal(textoEspera(12 * 60_000 + 5_000), 'há 12 min');
  assert.equal(textoEspera(65 * 60_000), 'há 1 h 05');
  assert.equal(esperaAgora({ esperaMs: 60_000 }, 1_000, 31_000), 90_000);
  assert.equal(esperaAgora({ esperaMs: 60_000 }, 1_000, 0), 60_000);
});

test('pagamento e selos do card', () => {
  assert.equal(textoPagamento({ formaPagamento: 'DINHEIRO' }), 'Dinheiro na entrega');
  assert.equal(textoPagamento({ formaPagamento: 'PIX', pagoOnline: true }), 'Pago online · não cobrar');
  assert.deepEqual(seloDoCard({ mesmoBairro: true }), { tipo: 'bairro', texto: 'Mesmo bairro' });
  assert.equal(seloDoCard({ prioritario: true }).tipo, 'prioridade');
  assert.equal(seloDoCard({}), null);
});

test('some na hora e "já aceito por outro"', () => {
  const lista = { chamados: [{ pedidoId: 1 }, { pedidoId: 2 }], aceitos: [{ pedidoId: 3 }] };
  assert.deepEqual(semOPedido(lista, '1').chamados, [{ pedidoId: 2 }]);
  assert.equal(pedidoAindaMeu(lista, 2), true);
  assert.equal(pedidoAindaMeu(lista, 3), true);
  assert.equal(pedidoAindaMeu(lista, 1), true);
  assert.equal(pedidoAindaMeu(semOPedido(lista, 1), 1), false);
  assert.equal(mensagemDoChamado({ status: 409, codigo: 'CHAMADO_JA_ACEITO', message: 'x' }), 'Pedido já aceito por outro entregador.');
  assert.match(mensagemDoChamado(new Error('rede')), /Sem conexão/);
  assert.equal(mensagemDoChamado({ status: 409, codigo: 'SO_MESMO_BAIRRO', message: 'Só do mesmo bairro.' }), 'Só do mesmo bairro.');
});

test('contatos do pedido aceito: cliente e loja, só com número', () => {
  const c = contatosDoAceito({ numeroDia: 7, cliente: { telefone: '43999990000' }, loja: { nome: 'Lanchonete', whatsapp: '5543988887777' } });
  assert.deepEqual(c.map((x) => x.chave), ['cliente-ligar', 'cliente-whats', 'loja-ligar', 'loja-whats']);
  assert.equal(c[0].link, 'tel:43999990000');
  assert.match(c[1].link, /^https:\/\/wa\.me\/5543999990000\?text=/);
  assert.equal(c[2].link, 'tel:5543988887777');
  assert.deepEqual(contatosDoAceito({ cliente: {}, loja: {} }), []);
});

test('notificação: content.data, dataString da tarefa e o inválido', () => {
  assert.deepEqual(dadosDaNotificacao({ tipo: 'chamado', pedidoId: 5 }), { tipo: 'chamado', pedidoId: 5 });
  assert.deepEqual(dadosDaNotificacao({ dataString: '{"tipo":"chamado-removido","pedidoId":9}' }), { tipo: 'chamado-removido', pedidoId: 9 });
  assert.equal(dadosDaNotificacao({ dataString: '{oops' }), null);
  assert.equal(dadosDaNotificacao({ tipo: 'outro', pedidoId: 1 }), null);
  assert.equal(dadosDaNotificacao(null), null);
});

test('cliente: texto da etapa, em andamento e juntar a primeira página', async () => {
  const { textoDaEtapa, etapaEmAndamento, juntarPedidos } = await import('../src/logica/pedido.js');
  assert.equal(textoDaEtapa({ etapa: 'CHAMANDO_ENTREGADOR' }), 'Pronto, chamando entregador');
  assert.equal(textoDaEtapa({ etapa: 'ENTREGADOR_A_CAMINHO' }), 'Entregador a caminho da loja');
  assert.equal(textoDaEtapa({ etapa: 'CANCELADO' }), null);
  assert.equal(textoDaEtapa({}), null);
  assert.equal(etapaEmAndamento({ etapa: 'EM_PREPARO' }), true);
  assert.equal(etapaEmAndamento({ etapa: 'ENTREGUE' }), false);
  const atual = [{ id: 30, etapa: 'EM_PREPARO' }, { id: 10, etapa: 'ENTREGUE' }];
  assert.deepEqual(juntarPedidos(atual, [{ id: 31 }, { id: 30, etapa: 'CHAMANDO_ENTREGADOR' }]).map((p) => [p.id, p.etapa]), [
    [31, undefined],
    [30, 'CHAMANDO_ENTREGADOR'],
    [10, 'ENTREGUE'],
  ]);
});

test('auditoria: bônus no card, recusas restantes no dia e o "reaberto" do socket traz o pedido', async () => {
  const { textoBonus, podeRecusar, textoRecusas, MOTIVOS_QUE_TRAZEM, mensagemDoChamado } = await import('../src/logica/chamados.js');
  assert.match(textoBonus({ bonusCentavos: 50 }), /^Inclui bônus de R\$\s0,50$/);
  assert.equal(textoBonus({ bonusCentavos: 0 }), null);
  assert.equal(textoBonus({}), null);
  assert.equal(podeRecusar({ recusasRestantes: 2 }), true);
  assert.equal(podeRecusar({ recusasRestantes: 0 }), false);
  assert.equal(podeRecusar({}), true, 'API antiga: pode');
  assert.equal(textoRecusas({ recusasRestantes: 3, recusasMax: 5 }), 'Você ainda pode recusar 3 pedidos hoje.');
  assert.equal(textoRecusas({ recusasRestantes: 1, recusasMax: 5 }), 'Você ainda pode recusar 1 pedido hoje.');
  assert.equal(textoRecusas({ recusasRestantes: 0, recusasMax: 5 }), 'Você já usou as 5 recusas de hoje. Deixe o pedido tocar ou fique offline.');
  assert.equal(textoRecusas({}), null);
  assert.deepEqual(MOTIVOS_QUE_TRAZEM, ['novo', 'reaberto']);
  const erro = Object.assign(new Error('Você já usou as 5 recusas de hoje. Deixe o pedido tocar ou fique offline.'), { status: 409, codigo: 'LIMITE_RECUSAS' });
  assert.match(mensagemDoChamado(erro), /5 recusas de hoje/);
});
