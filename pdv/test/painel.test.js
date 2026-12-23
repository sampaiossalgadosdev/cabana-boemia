import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  aplicarPedido,
  contatosDoPedido,
  podeChamarEntregador,
  textoDoChamado,
  casaComBusca,
  destacarTrecho,
  filtrarPedidos,
  minutosDeAtraso,
  ordenarPedidos,
  prazoDoPedido,
  tituloDoPedido,
  tocaAlerta,
  entraNoPainel,
  seloOrigem,
  textoRegistro,
  descontosDoPedido,
} from '../src/renderer/src/lib/painel.js';

const pedido = (extra = {}) => ({
  id: 1,
  numeroDia: 20,
  canal: 'WHATSAPP',
  status: 'CONFIRMADO',
  nomeCliente: 'Lílian',
  telefone: '43999990001',
  encomenda: false,
  retirarNoBalcao: false,
  agendadoPara: null,
  tempoEstimadoMin: 40,
  criadoEm: '2026-11-14T23:00:00.000Z', // 20:00 em Brasília
  dataRef: '2026-11-14',
  ...extra,
});

describe('painel de delivery', () => {
  test('título: tipo, número, balcão e cliente', () => {
    assert.equal(tituloDoPedido(pedido()), 'Delivery #20 - Lílian');
    assert.equal(tituloDoPedido(pedido({ encomenda: true, retirarNoBalcao: true, numeroDia: 18, nomeCliente: 'Daiane' })),
      'Encomenda #18 (Balcão) - Daiane');
    // Retirada no balcão sem horário marcado (PDV, app ou site).
    assert.equal(tituloDoPedido(pedido({ canal: 'APP', retirarNoBalcao: true, numeroDia: 21, nomeCliente: 'Ana' })), 'Balcão #21 - Ana');
    assert.equal(tituloDoPedido(pedido({ retirarNoBalcao: true, numeroDia: 22, nomeCliente: 'Bia' })), 'Balcão #22 - Bia');
  });

  test('prazo e atraso: delivery pelo tempo informado, encomenda pelo horário; encerrado não atrasa', () => {
    const p = pedido();
    assert.equal(prazoDoPedido(p).toISOString(), '2026-11-14T23:40:00.000Z');
    assert.equal(minutosDeAtraso(p, new Date('2026-11-14T23:39:00Z')), 0);
    assert.equal(minutosDeAtraso(p, new Date('2026-11-14T23:52:30Z')), 12);
    assert.equal(minutosDeAtraso({ ...p, status: 'FINALIZADO' }, new Date('2026-11-15T03:00:00Z')), 0);
    assert.equal(minutosDeAtraso({ ...p, tempoEstimadoMin: null }, new Date('2026-11-15T03:00:00Z')), 0);
    const e = pedido({ encomenda: true, agendadoPara: '2026-11-15T01:00:00.000Z', tempoEstimadoMin: null });
    assert.equal(minutosDeAtraso(e, new Date('2026-11-15T01:05:00Z')), 5);
    assert.equal(minutosDeAtraso({ ...e, status: 'EM_PREPARO' }, new Date('2026-11-15T01:05:00Z')), 5);
  });

  test('busca: nome sem acento, número do pedido, trecho do telefone com ou sem formatação', () => {
    const p = pedido();
    assert.ok(casaComBusca(p, 'lilian'));
    assert.ok(casaComBusca(p, 'LÍL'));
    assert.ok(casaComBusca(p, '20'));
    assert.ok(casaComBusca(p, '#20'));
    assert.ok(casaComBusca(p, '9999'));
    assert.ok(casaComBusca(p, '(43) 99999'));
    assert.ok(!casaComBusca(p, '21'));
    assert.ok(!casaComBusca(p, 'maria'));
    assert.ok(casaComBusca(p, '  '));
  });

  test('filtros: em andamento (padrão), status, tipo e busca juntos', () => {
    const lista = [
      pedido({ id: 1 }),
      pedido({ id: 2, status: 'EM_PREPARO' }),
      pedido({ id: 3, status: 'SAIU_ENTREGA', encomenda: true }),
      pedido({ id: 4, status: 'FINALIZADO' }),
      pedido({ id: 5, status: 'CANCELADO', nomeCliente: 'Maria' }),
    ];
    const ids = (f) => filtrarPedidos(lista, f).map((p) => p.id);
    assert.deepEqual(ids({}), [1, 2, 3]);
    assert.deepEqual(ids({ status: 'aberto' }), [1]);
    assert.deepEqual(ids({ status: 'preparo' }), [2]);
    assert.deepEqual(ids({ status: 'finalizado' }), [4]);
    assert.deepEqual(ids({ status: 'todos', tipo: 'encomenda' }), [3]);
    assert.deepEqual(ids({ status: 'todos', tipo: 'delivery', busca: 'maria' }), [5]);
  });

  test('ordem: o último que chegou aparece primeiro (prazo não importa), empate pelo id maior', () => {
    const lista = [
      pedido({ id: 1, criadoEm: '2026-11-14T22:00:00.000Z', tempoEstimadoMin: 10 }),
      pedido({ id: 2, criadoEm: '2026-11-14T22:40:00.000Z', tempoEstimadoMin: 60 }),
      pedido({ id: 3, encomenda: true, agendadoPara: '2026-11-14T22:45:00.000Z', criadoEm: '2026-11-14T22:20:00.000Z', tempoEstimadoMin: null }),
      pedido({ id: 4, criadoEm: '2026-11-14T22:40:00.000Z' }),
    ];
    assert.deepEqual(ordenarPedidos(lista).map((p) => p.id), [4, 2, 3, 1]);
  });

  test('evento do socket: só site/WhatsApp do dia na tela; atualização mantém quem registrou', () => {
    let lista = [pedido({ id: 1, registradoPor: 'Ana' })];
    lista = aplicarPedido(lista, { ...pedido({ id: 1, status: 'EM_PREPARO' }), registradoPor: null });
    assert.equal(lista[0].status, 'EM_PREPARO');
    assert.equal(lista[0].registradoPor, 'Ana');
    assert.equal(aplicarPedido(lista, pedido({ id: 2, canal: 'SALAO' }), '2026-11-14').length, 1);
    assert.equal(aplicarPedido(lista, pedido({ id: 3, dataRef: '2026-11-13' }), '2026-11-14').length, 1);
    assert.equal(aplicarPedido(lista, pedido({ id: 4 }), '2026-11-14').length, 2);
    assert.ok(tocaAlerta({ canal: 'SITE' }));
    assert.ok(tocaAlerta({ canal: 'APP' }));
    assert.ok(!tocaAlerta({ canal: 'WHATSAPP' }));
  });

  test('painel: todos os canais menos o salão e os status ocultos; selo e registro por origem', () => {
    assert.ok(entraNoPainel(pedido({ canal: 'APP' })));
    assert.ok(entraNoPainel(pedido({ canal: 'SITE' })));
    assert.ok(entraNoPainel(pedido({ canal: 'WHATSAPP' })));
    assert.ok(entraNoPainel(pedido({ canal: 'CANAL_DO_FUTURO' })), 'canal novo aparece');
    assert.ok(!entraNoPainel(pedido({ canal: 'SALAO' })));
    assert.ok(!entraNoPainel(pedido({ canal: 'APP', status: 'AGUARDANDO_PAGAMENTO' })));
    assert.ok(!entraNoPainel(pedido({ canal: 'APP', status: 'EXPIRADO' })));
    assert.deepEqual(seloOrigem({ canal: 'APP', origem: 'APP' }), { texto: 'App', classe: 'app' });
    assert.deepEqual(seloOrigem({ canal: 'SITE' }), { texto: 'Site', classe: 'site' });
    assert.deepEqual(seloOrigem({ canal: 'WHATSAPP' }), { texto: 'PDV – Delivery', classe: 'pdv' });
    assert.deepEqual(seloOrigem({ canal: 'WHATSAPP', encomenda: true, retirarNoBalcao: true }), { texto: 'PDV – Balcão', classe: 'pdv' });
    assert.equal(seloOrigem({ canal: 'SALAO' }), null);
    assert.deepEqual(seloOrigem({ canal: 'SITE', origem: 'APP' }), { texto: 'App', classe: 'app' }, 'vale a origem da API');
    assert.equal(textoRegistro({ canal: 'APP' }), 'Registrado pelo app');
    assert.equal(textoRegistro({ canal: 'SITE' }), 'Registrado pelo site');
    assert.equal(textoRegistro({ canal: 'WHATSAPP', registradoPor: 'Ana' }), 'Registrado por: Ana');
    assert.equal(textoRegistro({ canal: 'WHATSAPP' }), 'Registrado no PDV');
  });

  test('destaque da busca: sem acento, e dígitos dentro do telefone formatado', () => {
    assert.deepEqual(destacarTrecho('João Silva', 'joao'), [
      { texto: 'João', destaque: true },
      { texto: ' Silva', destaque: false },
    ]);
    assert.deepEqual(destacarTrecho('(43) 99999-0001', '9990001'), [
      { texto: '(43) 99', destaque: false },
      { texto: '999-0001', destaque: true },
    ]);
    assert.deepEqual(destacarTrecho('X-Bacon', 'zzz'), [{ texto: 'X-Bacon', destaque: false }]);
    assert.deepEqual(destacarTrecho('X-Bacon', ''), [{ texto: 'X-Bacon', destaque: false }]);
  });
});

describe('pagamento online no painel (Etapa 5)', async () => {
  const p = await import('../src/renderer/src/lib/painel.js');
  const { taxaDaPlataforma } = await import('../src/renderer/src/lib/novoPedido.js');
  const APROVADO = '2026-11-14T23:00:00.000Z'; // 20:00 em Brasília
  const online = (extra = {}, pagamento = {}) =>
    pedido({ canal: 'APP', formaPagamento: 'PIX', pagamentoOnline: { meio: 'PIX', situacao: 'PAGO', aprovadoEm: APROVADO, valorEstornadoCentavos: 0, ...pagamento }, aceitoEm: null, ...extra });
  const min = (m) => new Date(new Date(APROVADO).getTime() + m * 60_000);

  test('faixa "PAGO ONLINE (Pix) — não cobrar na entrega" só enquanto o pagamento vale', () => {
    assert.equal(p.faixaPagoOnline(online()), 'PAGO ONLINE (Pix) — não cobrar na entrega');
    assert.equal(p.faixaPagoOnline(online({}, { meio: 'CARTAO_ONLINE' })), 'PAGO ONLINE (Cartão) — não cobrar na entrega');
    assert.equal(p.faixaPagoOnline(online({}, { meio: 'CARTAO_ONLINE', tipo: 'DEBITO' })), 'PAGO ONLINE (Cartão de débito) — não cobrar na entrega');
    assert.equal(p.faixaPagoOnline(online({}, { situacao: 'ESTORNADO' })), null);
    assert.equal(p.faixaPagoOnline(pedido()), null);
    // Encerrado: a faixa some e fica o selo pequeno.
    assert.equal(p.faixaPagoOnline(online({ status: 'FINALIZADO' })), null);
    assert.equal(p.seloPagoOnline(online({ status: 'FINALIZADO' })), 'Pago online · Pix');
    assert.equal(p.seloPagoOnline(online()), null);
    assert.equal(p.seloPagoOnline(online({ status: 'CANCELADO' }, { situacao: 'ESTORNADO' })), null);
  });

  test('aceite: só pago online, pago, aberto e sem aceite; 5 minutos = destaque e um toque a mais', () => {
    assert.equal(p.precisaAceite(online()), true);
    assert.equal(p.precisaAceite(online({ aceitoEm: APROVADO })), false);
    assert.equal(p.precisaAceite(online({ status: 'CANCELADO' })), false);
    assert.equal(p.precisaAceite(pedido()), false, 'pago na entrega continua como hoje');
    assert.equal(p.aceiteAtrasado(online(), min(4)), false);
    assert.equal(p.aceiteAtrasado(online(), min(5)), true);
    assert.equal(p.minutosSemAceite(online(), min(7)), 7);
    const ja = new Set();
    assert.deepEqual(p.pedidosParaRealertar([online()], ja, min(4)), []);
    assert.deepEqual(p.pedidosParaRealertar([online(), online({ id: 2, aceitoEm: APROVADO })], ja, min(5)), [1]);
    ja.add(1);
    assert.deepEqual(p.pedidosParaRealertar([online()], ja, min(9)), [], 'um toque a mais por pedido');
  });

  test('"Recebi o dinheiro" só em dinheiro na entrega com os entregadores do Taaki', () => {
    // Auditoria: só com um entregador do Taaki no pedido (antes do aceite, quem entrega é a loja).
    const dinheiroTaaki = pedido({ formaPagamento: 'DINHEIRO', entregaPlataforma: true, chamado: { status: 'ACEITO', entregueEm: APROVADO } });
    assert.equal(p.rotuloFinalizar(dinheiroTaaki), 'Recebi o dinheiro');
    assert.equal(p.rotuloFinalizar(pedido({ formaPagamento: 'DINHEIRO', entregaPlataforma: true })), 'Finalizar', 'sem entregador do Taaki');
    assert.equal(p.rotuloFinalizar(pedido({ formaPagamento: 'DINHEIRO', entregaPlataforma: false })), 'Finalizar');
    assert.equal(p.rotuloFinalizar(pedido({ formaPagamento: 'PIX', entregaPlataforma: true, pagoEm: APROVADO })), 'Finalizar');
    assert.equal(p.rotuloFinalizar({ ...dinheiroTaaki, pagoEm: APROVADO }), 'Finalizar', 'já pago no balcão');
    assert.equal(p.rotuloFinalizar(online({ entregaPlataforma: true })), 'Finalizar');
  });

  test('cancelar: pago online aceito só pelo Taaki; selo ESTORNADO no cancelado com estorno', () => {
    assert.equal(p.lojaPodeCancelar(online()), true);
    assert.equal(p.lojaPodeCancelar(online({ aceitoEm: APROVADO })), false);
    assert.equal(p.lojaPodeCancelar(online({ aceitoEm: APROVADO }, { situacao: 'ESTORNADO' })), true, 'estornado por fora: a loja cancela');
    assert.equal(p.lojaPodeCancelar(pedido()), true);
    assert.equal(p.seloEstorno(online({ status: 'CANCELADO' }, { situacao: 'ESTORNADO' })), 'ESTORNADO');
    assert.equal(p.seloEstorno(online({}, { situacao: 'ESTORNO_PENDENTE' })), 'ESTORNO PENDENTE');
    assert.equal(p.seloEstorno(online()), null);
    assert.equal(p.seloEstorno(pedido()), null);
  });

  test('taxa de entrega travada só em loja com os entregadores do Taaki', () => {
    assert.equal(taxaDaPlataforma({ modoEntrega: 'PLATAFORMA' }), true);
    assert.equal(taxaDaPlataforma({ modoEntrega: 'PROPRIO' }), false);
    assert.equal(taxaDaPlataforma(null), false);
  });
});

describe('chamado do entregador do Taaki', () => {
  const agora = new Date('2026-12-02T20:10:00Z');
  const base = { id: 1, numeroDia: 5, status: 'EM_PREPARO', entregaPlataforma: true, enderecoTexto: 'Rua A, 1', telefone: '43999990000' };

  test('"Pronto" só com entrega pelo Taaki, aberto e sem chamado', () => {
    assert.equal(podeChamarEntregador(base), true);
    assert.equal(podeChamarEntregador({ ...base, entregaPlataforma: false }), false);
    assert.equal(podeChamarEntregador({ ...base, retirarNoBalcao: true }), false);
    assert.equal(podeChamarEntregador({ ...base, status: 'FINALIZADO' }), false);
    assert.equal(podeChamarEntregador({ ...base, chamado: { status: 'DISPONIVEL' } }), false);
  });

  test('situação: chamando há N min; aceito com nome e telefone; encerrado não aparece', () => {
    const chamando = { ...base, chamado: { status: 'DISPONIVEL', disponivelDesde: '2026-12-02T20:06:00Z' } };
    assert.deepEqual(textoDoChamado(chamando, agora), { classe: 'chamando', texto: 'Chamando entregador há 4 min' });
    assert.equal(textoDoChamado({ ...base, chamado: { status: 'DISPONIVEL', disponivelDesde: agora } }, agora).texto, 'Chamando entregador agora');
    const aceito = { ...base, chamado: { status: 'ACEITO', entregador: { nome: 'Marcos', telefone: '43988887777' } } };
    assert.deepEqual(textoDoChamado(aceito, agora), { classe: 'aceito', texto: 'Aceito por Marcos · indo buscar na loja · (43) 98888-7777' });
    assert.equal(textoDoChamado({ ...base, chamado: { status: 'ACEITO', entregador: { nome: 'Marcos' } } }, agora).texto, 'Aceito por Marcos · indo buscar na loja');
    assert.equal(textoDoChamado({ ...base, chamado: { status: 'ENCERRADO' } }, agora), null);
    assert.equal(textoDoChamado(base, agora), null);
  });

  test('aviso de sucesso do detalhe: vale só enquanto o chamado está como depois da ação (some no aceite)', async () => {
    const { chaveDoChamado } = await import('../src/renderer/src/lib/painel.js');
    const chamando = { ...base, chamado: { status: 'DISPONIVEL', disponivelDesde: '2026-12-02T20:06:00Z' } };
    const aceito = { ...base, chamado: { ...chamando.chamado, status: 'ACEITO', aceitoEm: agora, entregador: { nome: 'Marcos' } } };
    assert.equal(chaveDoChamado(chamando), chaveDoChamado({ ...chamando, observacao: 'outra coisa' }), 'só o chamado conta');
    assert.notEqual(chaveDoChamado(chamando), chaveDoChamado(aceito), 'aceito: o "Chamando os entregadores" some');
    assert.notEqual(chaveDoChamado(aceito), chaveDoChamado({ ...aceito, chamado: { ...aceito.chamado, retiradoEm: agora } }));
    assert.notEqual(chaveDoChamado(base), chaveDoChamado(chamando), 'o "Pronto" muda a chave (o aviso nasce com a de depois)');
    assert.equal(chaveDoChamado({ ...base, entregaPelaLojaEm: agora }), 'loja');
  });

  test('contatos: cliente sempre; entregador só depois do aceite', () => {
    assert.deepEqual(contatosDoPedido(base).map((c) => c.chave), ['cliente-ligar', 'cliente-whats']);
    const aceito = { ...base, chamado: { status: 'ACEITO', entregador: { nome: 'Marcos', telefone: '43988887777' } } };
    const c = contatosDoPedido(aceito);
    assert.deepEqual(c.map((x) => x.chave), ['cliente-ligar', 'cliente-whats', 'entregador-ligar', 'entregador-whats']);
    assert.equal(c[2].link, 'tel:43988887777');
    assert.match(c[3].link, /^https:\/\/wa\.me\/5543988887777\?text=/);
    assert.deepEqual(contatosDoPedido({ ...base, telefone: null }), []);
  });
});

describe('entrega e exceções (Etapa 3)', async () => {
  const m = await import('../src/renderer/src/lib/painel.js');
  const agora = new Date('2026-12-02T20:10:00Z');
  const e = { nome: 'Marcos', telefone: '43988887777' };
  const base = { id: 1, numeroDia: 5, canal: 'APP', status: 'SAIU_ENTREGA', entregaPlataforma: true, enderecoTexto: 'Rua A, 1', formaPagamento: 'DINHEIRO' };
  const comChamado = (c) => ({ ...base, chamado: { status: 'ACEITO', entregador: e, ...c } });

  test('situação da entrega no painel', () => {
    assert.equal(m.textoDoChamado(comChamado({ retiradoEm: agora }), agora).texto, 'Marcos saiu para entrega');
    assert.equal(m.textoDoChamado(comChamado({ retiradoEm: agora, chegouEm: agora }), agora).texto, 'Marcos chegou no endereço do cliente');
    const voltando = m.textoDoChamado(comChamado({ retiradoEm: agora, chegouEm: agora, naoAtendidoEm: agora }), agora);
    assert.deepEqual(voltando, { classe: 'alerta', texto: 'Cliente não atendeu: Marcos voltando para a loja' });
    assert.match(m.textoDoChamado(comChamado({ refacaoDesde: agora }), agora).texto, /REFAÇÃO: pedido perdido por Marcos/);
    assert.equal(m.textoDoChamado(comChamado({ refacaoDesde: agora, refacaoProntaEm: agora }), agora).texto, 'Refação pronta: Marcos vem buscar');
    const pendente = m.textoDoChamado(comChamado({ retiradoEm: agora, entregueEm: agora, dinheiroCentavos: 4250 }), agora);
    assert.deepEqual(pendente, { classe: 'alerta', texto: 'Dinheiro pendente com Marcos: R$ 42,50 (dar baixa ao receber)' });
  });

  test('finalizar só depois do "Entregue"; a baixa vira "Recebi o dinheiro do entregador"', () => {
    assert.equal(m.podeFinalizar(comChamado({ retiradoEm: agora })), false);
    assert.equal(m.entregaEmAndamento(comChamado({ retiradoEm: agora })), true);
    const entregue = comChamado({ retiradoEm: agora, entregueEm: agora, dinheiroCentavos: 4250 });
    assert.equal(m.podeFinalizar(entregue), true);
    assert.equal(m.rotuloFinalizar(entregue), 'Recebi o dinheiro do entregador');
    // Auditoria: chamando entregador, a loja usa "Entregar com motoboy da loja" (sem Finalizar direto).
    assert.equal(m.podeFinalizar({ ...base, chamado: { status: 'DISPONIVEL' } }), false, 'chamando entregador');
    assert.equal(m.podeFinalizar({ ...base, chamado: null }), true, 'antes do Pronto');
  });

  test('refação pronta, devolvido e "Saiu para entrega" fora do menu com entregador do Taaki', () => {
    assert.equal(m.podeMarcarRefacaoPronta(comChamado({ refacaoDesde: agora })), true);
    assert.equal(m.podeMarcarRefacaoPronta(comChamado({ refacaoDesde: agora, refacaoProntaEm: agora })), false);
    assert.equal(m.podeDevolver(comChamado({ retiradoEm: agora })), false, 'só depois do "Cliente não atendeu"');
    assert.equal(m.podeDevolver(comChamado({ retiradoEm: agora, chegouEm: agora, naoAtendidoEm: agora })), true);
    assert.equal(m.podeDevolver({ ...base, entregaPlataforma: false }), true, 'motoboy próprio: a loja decide');
    assert.equal(m.podeDevolver({ ...base, entregaPlataforma: false, retirarNoBalcao: true, enderecoTexto: null }), false);
    assert.deepEqual(m.statusDoMenu(base), ['ABERTO', 'EM_PREPARO']);
    assert.deepEqual(m.statusDoMenu({ ...base, entregaPlataforma: false }), ['ABERTO', 'EM_PREPARO', 'SAIU_ENTREGA']);
    assert.deepEqual(m.statusDoMenu(comChamado({ retiradoEm: agora })), [], 'depois do Retirei a loja não muda o status');
    assert.deepEqual(m.statusDoMenu(comChamado({})), ['ABERTO', 'EM_PREPARO'], 'antes do Retirei ainda muda');
  });

  test('avisos: não entregue e cancelado pelo cliente (toca uma vez)', () => {
    assert.match(m.avisoDoPedido({ ...base, status: 'CANCELADO', naoEntregueEm: agora }).texto, /Não entregue: cliente não atendeu/);
    assert.equal(m.avisoDoPedido({ ...base, status: 'CANCELADO', canceladoPeloCliente: true }).texto, 'Cancelado pelo cliente');
    assert.equal(m.avisoDoPedido(base), null);
    const cancelado = { ...base, status: 'CANCELADO', canceladoPeloCliente: true };
    assert.equal(m.canceladoPeloClienteAgora(base, cancelado), true);
    assert.equal(m.canceladoPeloClienteAgora(cancelado, cancelado), false);
    assert.equal(m.canceladoPeloClienteAgora(base, { ...cancelado, canceladoPeloCliente: false }), false);
  });
});

test('descontos do pedido: o da loja e o cupom de lançamento separados', () => {
  assert.deepEqual(descontosDoPedido({ descontoCentavos: 0 }), { lojaCentavos: 0, cupomCentavos: 0 });
  assert.deepEqual(descontosDoPedido({ descontoCentavos: 700 }), { lojaCentavos: 700, cupomCentavos: 0 });
  assert.deepEqual(descontosDoPedido({ descontoCentavos: 210, cupomLancamento: { descontoCentavos: 210 } }), { lojaCentavos: 0, cupomCentavos: 210 });
  assert.deepEqual(descontosDoPedido({ descontoCentavos: 710, cupomLancamento: { descontoCentavos: 210 } }), { lojaCentavos: 500, cupomCentavos: 210 });
});

test('auditoria: "Entregar com motoboy da loja" só com o chamado disponível; depois segue como entrega própria', async () => {
  const { podeEntregarPelaLoja, statusDoMenu, textoDoChamado, recebeDinheiro, rotuloFinalizar, podeDevolver, podeChamarEntregador } = await import('../src/renderer/src/lib/painel.js');
  const base = { status: 'EM_PREPARO', canal: 'APP', entregaPlataforma: true, enderecoTexto: 'Rua A, 1', retirarNoBalcao: false, formaPagamento: 'DINHEIRO' };
  const agora = new Date('2026-12-05T20:10:00Z');
  const disponivel = { ...base, chamado: { status: 'DISPONIVEL', disponivelDesde: '2026-12-05T20:00:00Z', reaberturas: 2 } };
  assert.equal(podeEntregarPelaLoja(disponivel), true);
  assert.equal(podeEntregarPelaLoja({ ...base, chamado: null }), false, 'sem chamado: não');
  assert.equal(podeEntregarPelaLoja({ ...base, chamado: { status: 'ACEITO', entregador: { nome: 'Marcos' } } }), false, 'aceito: não');
  assert.equal(podeEntregarPelaLoja({ ...disponivel, status: 'FINALIZADO' }), false);
  assert.equal(textoDoChamado(disponivel, agora).texto, 'Chamando entregador há 10 min · reaberto 2 vezes');
  // Entregue pela loja: "Saiu para entrega" volta ao menu, Finalizar (não "Recebi o dinheiro"), devolução liberada.
  const pelaLoja = { ...base, entregaPelaLojaEm: '2026-12-05T20:11:00Z', chamado: { status: 'ENCERRADO' } };
  assert.ok(statusDoMenu(pelaLoja).includes('SAIU_ENTREGA'));
  assert.ok(!statusDoMenu(disponivel).includes('SAIU_ENTREGA'));
  assert.equal(recebeDinheiro(pelaLoja), false);
  assert.equal(rotuloFinalizar(pelaLoja), 'Finalizar');
  assert.equal(podeDevolver(pelaLoja), true);
  assert.equal(podeChamarEntregador(pelaLoja), false);
  assert.match(textoDoChamado(pelaLoja, agora).texto, /motoboy da loja/);
  // Chamando entregador: sem Finalizar (o caminho é o botão); antes do Pronto: "Finalizar", não "Recebi o dinheiro".
  const { podeFinalizar } = await import('../src/renderer/src/lib/painel.js');
  assert.equal(podeFinalizar(disponivel), false);
  assert.equal(rotuloFinalizar({ ...base, chamado: null }), 'Finalizar');
  assert.equal(rotuloFinalizar({ ...base, chamado: { status: 'ACEITO', entregueEm: '2026-12-05T20:30:00Z', dinheiroCentavos: 3000 } }), 'Recebi o dinheiro do entregador');
});
