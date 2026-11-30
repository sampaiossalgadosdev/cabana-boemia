import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  cupomParaTexto,
  formatarDataHora,
  formatarDinheiro,
  limparTexto,
  montarCupom,
  quebrar,
} from '../src/cupom.js';
import {
  cancelamentoIlha,
  cancelamentoItem,
  cancelamentoWhatsapp,
  contaPorItem,
  contaSalao,
  fechamentoCaixa,
  fechamentoComDesfeitos,
  opDeliveryPdv,
  opSalaoAdicional,
  pedidoComAdicionais,
  pedidoIlha,
  pedidoIlhaNaPrincipal,
  pedidoSite,
  preConta,
  relatorioDia,
  ticketRetirada,
} from './fixtures/trabalhos.js';

// Snapshot em texto puro (legível no diff). Para regravar depois de mudar o
// layout de propósito: node --test --test-update-snapshots test/cupom.test.js
const comoTexto = [(v) => v];

describe('cupom.js', () => {
  for (const colunas of [48, 32]) {
    for (const [nome, trabalho] of [
      ['PEDIDO (site, dinheiro com troco)', pedidoSite],
      ['CANCELAMENTO (WhatsApp)', cancelamentoWhatsapp],
      ['CONTA (salão, por kg)', contaSalao],
      ['FECHAMENTO (caixa)', fechamentoCaixa],
      ['RELATORIO_DIA (sexta, virada 04:00)', relatorioDia],
      ['PEDIDO (app, com adicionais)', pedidoComAdicionais],
      ['PEDIDO da ilha Pastel', pedidoIlha],
      ['PEDIDO da ilha Pastel na principal', pedidoIlhaNaPrincipal],
      ['CANCELAMENTO da ilha Pastel', cancelamentoIlha],
      ['OP do delivery do PDV com outras ilhas', opDeliveryPdv],
      ['OP de adicional do salão', opSalaoAdicional],
      ['CANCELAMENTO_ITEM do salão', cancelamentoItem],
      ['Ticket de retirada (encomenda paga)', ticketRetirada],
      ['PRE_CONTA (mesa recebida por item)', preConta],
      ['CONTA recebida por item', contaPorItem],
      ['FECHAMENTO com recebimentos desfeitos', fechamentoComDesfeitos],
    ]) {
      test(`snapshot ${nome} em ${colunas} colunas`, (t) => {
        const linhas = montarCupom(trabalho, { colunas, restaurante: 'Cabana Boemia' });
        for (const l of linhas) {
          assert.equal(l.texto.length, l.grande ? colunas / 2 : colunas, `largura exata: "${l.texto}"`);
        }
        t.assert.snapshot(cupomParaTexto(linhas, colunas), { serializers: comoTexto });
      });
    }
  }

  test('ordem do CLAUDE.md: restaurante, número/origem, cliente, itens, taxa/total, pagamento/troco, data', () => {
    const texto = cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48);
    const posicoes = [
      'CABANA BOEMIA',
      'PEDIDO #12',
      'Site - Delivery',
      'Cliente: Maria',
      'Tel: (43) 99999-0000',
      'End: Rua Coronel',
      'X-Bacon',
      'Taxa de entrega',
      'TOTAL',
      'Pagamento',
      'Troco para',
      '14/11/2026 20:15',
    ].map((trecho) => {
      const i = texto.indexOf(trecho);
      assert.ok(i >= 0, `falta "${trecho}"`);
      return i;
    });
    assert.deepEqual(posicoes, [...posicoes].sort((a, b) => a - b));
  });

  test('observação sai em negrito, em linha própria', () => {
    const linhas = montarCupom(pedidoSite, { colunas: 48 });
    const obs = linhas.filter((l) => l.texto.includes('OBS:'));
    assert.equal(obs.length, 1);
    assert.equal(obs[0].negrito, true);
    assert.match(obs[0].texto, /^ {3}OBS: sem cebola, "bem passado"\s*$/, 'aspas trocadas e emoji removido');
    const item = linhas.find((l) => l.texto.includes('X-Bacon'));
    assert.ok(!item.negrito, 'o item em si não é negrito');
  });

  test('observação longa quebra mantendo o negrito em todas as linhas', () => {
    const trabalho = structuredClone(pedidoSite);
    trabalho.pedido.itens[0].observacao = 'sem cebola, sem tomate, maionese à parte e pão bem tostadinho por favor';
    const linhas = montarCupom(trabalho, { colunas: 32 });
    const i = linhas.findIndex((l) => l.texto.includes('OBS:'));
    const bloco = linhas.slice(i, i + 3);
    assert.ok(bloco.every((l) => l.negrito), 'todas as linhas da observação em negrito');
    assert.ok(bloco.slice(1).every((l) => l.texto.startsWith(' '.repeat(8))), 'continuação alinhada após "OBS: "');
  });

  test('CANCELAMENTO: "PEDIDO CANCELADO" grande e em negrito, sem pagamento', () => {
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(cancelamentoWhatsapp, { colunas });
      const titulo = linhas.find((l) => l.texto.trim() === 'PEDIDO CANCELADO');
      assert.ok(titulo?.grande && titulo.negrito, `título grande em ${colunas}`);
      assert.ok(linhas.some((l) => l.grande && l.texto.trim() === 'CANCELADO'), 'rodapé grande');
      assert.ok(!linhas.some((l) => l.texto.startsWith('Pagamento')));
      assert.ok(linhas.some((l) => l.texto.includes('Cancelado em 14/11/2026 20:40')));
    }
  });

  test('CONTA: nome da comanda, mesa, peso e forma de pagamento; sem telefone nem taxa', () => {
    const texto = cupomParaTexto(montarCupom(contaSalao, { colunas: 48 }), 48);
    assert.match(texto, /Salão - Mesa 4/);
    assert.match(texto, /Cliente: Carlos/);
    assert.match(texto, /0,455 kg Prato por kg +R\$ 27,25/);
    assert.match(texto, /R\$ 59,90\/kg/);
    assert.match(texto, /Pagamento +Débito/);
    assert.match(texto, /4x Refrigerante Lata +R\$ 20,00/, 'toques separados agrupados na conta');
    assert.match(texto, /R\$ 5,00 cada/);
    assert.match(texto, /1x Refrigerante Lata +R\$ 5,00\n.*OBS: bem gelado/, 'com observação fica em linha própria');
    assert.match(texto, /TOTAL +R\$ 63,95/);
    assert.doesNotMatch(texto, /Tel:|Taxa de entrega|Troco/);
    assert.match(texto, /Não é documento fiscal/);
  });

  test('CONTA: unidades com a mesma observação saem juntas, com a OBS em negrito', () => {
    const obs = contaSalao.pedido.itens.find((i) => i.observacao === 'bem gelado');
    const pedido = { ...contaSalao.pedido, itens: [...contaSalao.pedido.itens, { ...obs, id: 9001 }] };
    const linhas = montarCupom({ ...contaSalao, pedido }, { colunas: 48 });
    const texto = cupomParaTexto(linhas, 48);
    assert.match(texto, /2x Refrigerante Lata +R\$ 10,00\n.*R\$ 5,00 cada\n.*OBS: bem gelado/);
    assert.equal(linhas.filter((l) => l.texto.includes('OBS: bem gelado')).length, 1);
    assert.ok(linhas.find((l) => l.texto.includes('OBS: bem gelado')).negrito);
  });

  test('FECHAMENTO: abertura, movimentos, totais por forma e contado; nunca esperado nem diferença', () => {
    const texto = cupomParaTexto(montarCupom(fechamentoCaixa, { colunas: 48 }), 48);
    assert.match(texto, /FECHAMENTO DE CAIXA/);
    assert.match(texto, /Abertura +15\/11\/2026 10:58/);
    assert.match(texto, /Fechado por +Bia/);
    assert.match(texto, /Fundo de troco +R\$ 100,00/);
    assert.match(texto, /12:10 Troco do banco +R\$ 20,00/);
    assert.match(texto, /16:45 Depósito +R\$ 50,00/);
    assert.ok(texto.indexOf('Dinheiro (3)') < texto.indexOf('Pix (1)'), 'formas na ordem fixa');
    assert.match(texto, /Total vendido \(4\) +R\$ 121,27/);
    assert.match(texto, /DINHEIRO CONTADO +R\$ 145,00/);
    assert.match(texto, /Obs: Faltou uma moeda/);
    assert.doesNotMatch(texto, /[Ee]sperado|[Dd]iferen|PEDIDO #/);
    assert.doesNotMatch(texto, /145,37|-R\$/, 'nem o valor esperado/diferença por extenso');
  });

  test('pagamento sem troco: só a forma', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, { formaPagamento: 'PIX', trocoParaCentavos: null });
    const texto = cupomParaTexto(montarCupom(trabalho, { colunas: 48 }), 48);
    assert.match(texto, /Pagamento +Pix/);
    assert.doesNotMatch(texto, /Troco/);
  });

  test('entrega com taxa 0 (frete grátis) sai "Grátis", não R$ 0,00; total sem taxa', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, { taxaEntregaCentavos: 0, totalCentavos: 6700, trocoParaCentavos: null });
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(trabalho, { colunas });
      for (const l of linhas) assert.equal(l.texto.length, l.grande ? colunas / 2 : colunas);
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /Taxa de entrega +Grátis/);
      assert.doesNotMatch(texto, /Taxa de entrega +R\$/);
      assert.match(texto, /TOTAL +R\$ 67,00/);
    }
  });

  test('encomenda retirada no balcão, com desconto, observação do pedido e já paga', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, {
      canal: 'WHATSAPP',
      encomenda: true,
      agendadoPara: '2026-11-14T23:30:00.000Z', // 20:30 em São Paulo
      retirarNoBalcao: true,
      enderecoTexto: null,
      bairroNome: null,
      taxaEntregaCentavos: 0,
      descontoCentavos: 700,
      totalCentavos: 6000,
      formaPagamento: 'PIX',
      trocoParaCentavos: null,
      pagoEm: '2026-11-14T22:00:00.000Z',
      observacao: 'Bolo com vela de 30 anos',
      tempoEstimadoMin: null,
    });
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(trabalho, { colunas });
      for (const l of linhas) assert.equal(l.texto.length, l.grande ? colunas / 2 : colunas);
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /PDV - Balcão - Encomenda/);
      assert.match(texto, /PARA 14\/11\/2026 20:30/);
      assert.match(texto, /RETIRAR NO BALCÃO/);
      assert.match(texto, /OBS DO PEDIDO: Bolo/);
      assert.match(texto, /Desconto +-R\$ 7,00/);
      assert.doesNotMatch(texto, /Taxa de entrega/);
      assert.match(texto, /Pix - JÁ PAGO/);
      assert.doesNotMatch(texto, /Troco|Previsão/);
      assert.ok(linhas.some((l) => l.negrito && l.texto.includes('RETIRAR NO BALC')));
    }
    // Cancelamento não repete a observação do pedido.
    const cancel = cupomParaTexto(montarCupom({ ...trabalho, tipo: 'CANCELAMENTO' }, { colunas: 48 }), 48);
    assert.doesNotMatch(cancel, /OBS DO PEDIDO/);
  });

  test('relatório do dia mostra descontos só quando houver', () => {
    const com = cupomParaTexto(montarCupom({ ...relatorioDia, relatorio: { ...relatorioDia.relatorio, descontoCentavos: 1250 } }), 48);
    assert.match(com, /Descontos +-R\$ 12,50/);
    assert.doesNotMatch(cupomParaTexto(montarCupom(relatorioDia), 48), /Descontos/);
  });

  test('largura e tipo inválidos são recusados', () => {
    assert.throws(() => montarCupom(pedidoSite, { colunas: 40 }), /Largura inválida/);
    assert.throws(() => montarCupom({ ...pedidoSite, tipo: 'OUTRO' }), /Tipo de cupom inválido/);
  });

  test('auxiliares: dinheiro, data local, limpeza e quebra', () => {
    assert.equal(formatarDinheiro(123456), 'R$ 1.234,56');
    assert.equal(formatarDinheiro(5), 'R$ 0,05');
    assert.equal(formatarDinheiro(-2800), '-R$ 28,00');
    assert.equal(formatarDataHora('2026-11-15T02:59:00.000Z'), '14/11/2026 23:59', 'dia local de São Paulo');
    assert.equal(limparTexto(' a\n\tb – c… “d” 😀 '), 'a b - c... "d"');
    assert.deepEqual(quebrar('abc defgh ij', 5), ['abc', 'defgh', 'ij']);
    assert.deepEqual(quebrar('abcdefghijkl', 5), ['abcde', 'fghij', 'kl']);
  });
});

describe('cupom.js: mapa da entrega', () => {
  const link = 'https://www.google.com/maps/search/?api=1&query=-23.3101,-50.3052';
  const comMapa = { ...pedidoSite, pedido: { ...pedidoSite.pedido, linkMapa: link, distanciaMetros: 3249, distanciaEstimada: false } };

  test('pedido com pino: distância, QR (largura exata) e o link escrito; no texto o QR some', () => {
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(comMapa, { colunas });
      const qr = linhas.filter((l) => l.qr);
      assert.deepEqual(qr.map((l) => l.qr), [link]);
      assert.equal(qr[0].texto.length, colunas);
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /Distância: 3,2 km/);
      assert.match(texto, /Mapa da entrega/);
      assert.ok(texto.replace(/\s+/g, '').includes(link), 'o link vem escrito (quebrado na largura)');
    }
  });

  test('distância estimada aparece marcada; sem pino nem distância o cupom fica como antes', () => {
    const estimada = { ...comMapa, pedido: { ...comMapa.pedido, distanciaEstimada: true } };
    assert.match(cupomParaTexto(montarCupom(estimada, { colunas: 48 }), 48), /Distância: ~3,2 km \(estimada\)/);
    assert.equal(cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48).includes('Mapa'), false);
  });

  test('QR desligado na impressora: sem QR nem link, a distância continua; cancelamento não leva mapa', () => {
    const sem = cupomParaTexto(montarCupom(comMapa, { colunas: 48, qrMapa: false }), 48);
    assert.ok(montarCupom(comMapa, { colunas: 48, qrMapa: false }).every((l) => !l.qr));
    assert.equal(sem.includes(link), false);
    assert.match(sem, /Distância: 3,2 km/);
    const cancel = { ...cancelamentoWhatsapp, pedido: { ...cancelamentoWhatsapp.pedido, linkMapa: link, distanciaMetros: 3249 } };
    const t = cupomParaTexto(montarCupom(cancel, { colunas: 48 }), 48);
    assert.equal(t.includes('Mapa') || t.includes('Distância'), false);
  });
});

describe('pagamento online (Etapa 5)', () => {
  const pedidoOnline = {
    ...pedidoSite,
    pedido: {
      ...pedidoSite.pedido,
      canal: 'APP',
      formaPagamento: 'PIX',
      trocoParaCentavos: null,
      pagamentoOnline: { meio: 'PIX', situacao: 'PAGO', aprovadoEm: null, valorEstornadoCentavos: 0 },
    },
  };

  test('pedido pago online: "Pix - PAGO ONLINE", "NÃO COBRAR NA ENTREGA" e sem troco', () => {
    const texto = cupomParaTexto(montarCupom(pedidoOnline, { colunas: 48 }), 48);
    assert.match(texto, /Pix - PAGO ONLINE/);
    assert.match(texto, /NÃO COBRAR NA ENTREGA/);
    assert.doesNotMatch(texto, /troco/i);
    assert.doesNotMatch(cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48), /PAGO ONLINE/);
  });

  test('cartão pelo app: o tipo real no cupom ("Cartão de débito - PAGO ONLINE"); sem tipo = "Cartão"', () => {
    const cartao = (tipo) => ({
      ...pedidoOnline,
      pedido: { ...pedidoOnline.pedido, formaPagamento: 'DEBITO', pagamentoOnline: { ...pedidoOnline.pedido.pagamentoOnline, meio: 'CARTAO_ONLINE', tipo } },
    });
    assert.match(cupomParaTexto(montarCupom(cartao('DEBITO'), { colunas: 48 }), 48), /Cartão de débito - PAGO ONLINE/);
    assert.match(cupomParaTexto(montarCupom(cartao('PRE_PAGO'), { colunas: 48 }), 48), /Cartão pré-pago - PAGO ONLINE/);
    assert.match(cupomParaTexto(montarCupom(cartao(null), { colunas: 48 }), 48), /Cartão - PAGO ONLINE/);
  });

  test('resumo do dia: o cartão pelo app por tipo quando há mais de um (ou não é crédito)', () => {
    const relatorio = {
      ...relatorioDia.relatorio,
      pagoOnline: [
        { meio: 'PIX', quantidade: 0, totalCentavos: 0 },
        { meio: 'CARTAO_ONLINE', quantidade: 3, totalCentavos: 9000, porTipo: [{ tipo: 'CREDITO', quantidade: 2, totalCentavos: 6000 }, { tipo: 'DEBITO', quantidade: 1, totalCentavos: 3000 }] },
      ],
    };
    const texto = cupomParaTexto(montarCupom({ ...relatorioDia, relatorio }, { colunas: 48 }), 48);
    assert.match(texto, /Cartão online \(3\)\s+R\$ 90,00/);
    assert.match(texto, /Cartão de crédito \(2\)\s+R\$ 60,00/);
    assert.match(texto, /Cartão de débito \(1\)\s+R\$ 30,00/);
    const soCredito = { ...relatorio, pagoOnline: [relatorio.pagoOnline[0], { ...relatorio.pagoOnline[1], porTipo: [{ tipo: 'CREDITO', quantidade: 3, totalCentavos: 9000 }] }] };
    assert.doesNotMatch(cupomParaTexto(montarCupom({ ...relatorioDia, relatorio: soCredito }, { colunas: 48 }), 48), /Cartão de crédito/);
  });

  test('resumo do dia: "Pago na entrega", pago online à parte e estornos de entregues', () => {
    const relatorio = {
      ...relatorioDia.relatorio,
      pagoOnline: [
        { meio: 'PIX', quantidade: 2, totalCentavos: 5000 },
        { meio: 'CARTAO_ONLINE', quantidade: 0, totalCentavos: 0 },
      ],
      estornosDeFinalizados: { quantidade: 1, totalCentavos: 700 },
    };
    const texto = cupomParaTexto(montarCupom({ ...relatorioDia, relatorio }, { colunas: 48 }), 48);
    assert.match(texto, /Pago na entrega/);
    assert.match(texto, /Pago online \(fora do caixa\)/);
    assert.match(texto, /Pix online \(2\)\s+R\$ 50,00/);
    assert.doesNotMatch(texto, /Cartão online/);
    assert.match(texto, /Estornos de entregues \(1\)\s+R\$ 7,00/);
    // Sem online no dia: como antes.
    assert.match(cupomParaTexto(montarCupom(relatorioDia, { colunas: 48 }), 48), /Por forma de pagamento/);
  });
});

test('origem do pedido no cupom: App, Site, PDV – Delivery, PDV – Balcão e Salão', () => {
  const linha = (pedido) =>
    cupomParaTexto(montarCupom({ ...pedidoSite, pedido: { ...pedidoSite.pedido, ...pedido } }, { colunas: 32 }), 32)
      .split('\n')
      .map((l) => l.trim());
  assert.ok(linha({ canal: 'APP', origem: 'APP' }).includes('App - Delivery'));
  assert.ok(linha({ canal: 'SITE' }).includes('Site - Delivery'));
  assert.ok(linha({ canal: 'WHATSAPP', origem: 'PDV_DELIVERY' }).includes('PDV - Delivery'));
  assert.ok(linha({ canal: 'WHATSAPP', encomenda: true, agendadoPara: '2026-11-14T00:00:00Z' }).includes('PDV - Delivery - Encomenda'));
  const balcao = linha({ canal: 'WHATSAPP', origem: 'PDV_BALCAO', encomenda: true, retirarNoBalcao: true, agendadoPara: '2026-11-14T00:00:00Z', enderecoTexto: null });
  assert.ok(balcao.includes('PDV - Balcão - Encomenda'));
  assert.ok(!balcao.some((l) => /WhatsApp/.test(l)), 'o canal interno não aparece');
});

test('resumo do dia: "Por origem" com as 5 linhas; sem porOrigem (API antiga) = "Por canal"', () => {
  const texto = cupomParaTexto(montarCupom(relatorioDia, { colunas: 32 }), 32);
  assert.match(texto, /Por origem/);
  assert.match(texto, /PDV - Balcão \(0\)/);
  for (const l of texto.split('\n')) assert.ok(l.length <= 32, l);
  const { porOrigem, ...antigo } = relatorioDia.relatorio;
  const velho = cupomParaTexto(montarCupom({ ...relatorioDia, relatorio: antigo }, { colunas: 32 }), 32);
  assert.match(velho, /Por canal/);
  assert.doesNotMatch(velho, /Por origem/);

  test('adicionais em negrito abaixo do item, valor por unidade à direita, "cada" com os adicionais, antes da OBS', () => {
    const linhas = montarCupom(pedidoComAdicionais, { colunas: 48 });
    const i = (trecho) => linhas.findIndex((l) => l.texto.includes(trecho));
    const bacon = linhas[i('+ 2x Bacon extra')];
    assert.ok(bacon.negrito);
    assert.match(bacon.texto, /^ {3}\+ 2x Bacon extra +R\$ 6,00$/);
    assert.match(linhas[i('+ 1x Molho da casa')].texto, /grátis$/);
    assert.ok(linhas[i('+ 1x Molho da casa')].negrito);
    assert.match(linhas[i('cada')].texto, /R\$ 31,00 cada/, '25 + 2 × 3 + 0');
    assert.ok(i('2x X-Bacon') < i('+ 2x Bacon extra') && i('+ 1x Molho da casa') < i('cada') && i('cada') < i('OBS: sem cebola'));
    assert.match(linhas[i('2x X-Bacon')].texto, /R\$ 62,00$/);
  });

  test('item sem adicionais sai como antes (pedido antigo sem o campo)', () => {
    const texto = cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48);
    assert.doesNotMatch(texto, /^ *\+ /m);
    assert.match(texto, /R\$ 25,00 cada/);
  });

  test('OP da ilha: "ILHA: PASTEL", só os itens dela, sem totais, pagamento nem QR', () => {
    const texto = cupomParaTexto(montarCupom(pedidoIlha, { colunas: 48 }), 48);
    assert.match(texto, /ILHA: PASTEL/);
    assert.doesNotMatch(texto, /TOTAL|Pagamento|Troco|Taxa de entrega|Mapa da entrega/i);
    for (const item of pedidoSite.pedido.itens.slice(1)) assert.ok(!texto.includes(item.nome), item.nome);
  });

  test('OP saindo na principal: o "ILHA: X" no topo identifica; sem o nome da loja nem valores', () => {
    const linhas = montarCupom(pedidoIlhaNaPrincipal, { colunas: 48, restaurante: 'Cabana Boemia' });
    assert.equal(linhas[1].texto.trim(), 'ILHA: PASTEL');
    assert.equal(linhas[1].grande, true);
    assert.ok(!linhas.some((l) => l.texto.includes('CABANA BOEMIA')));
  });

  test('cupom sem ilha continua igual (principal)', () => {
    const { ilha, ...semIlha } = { ...pedidoSite, ilha: null };
    assert.deepEqual(montarCupom({ ...pedidoSite, ilha: null }), montarCupom(semIlha));
  });
});

describe('layouts de impressão: OP, CANCELADO e ticket', () => {
  const texto = (t, colunas = 48) => cupomParaTexto(montarCupom(t, { colunas, restaurante: 'Cabana Boemia' }), colunas);
  const linhasDe = (t, colunas = 48) => montarCupom(t, { colunas, restaurante: 'Cabana Boemia' });

  test('OP: número grande, itens altos em negrito, adicionais/OBS em negrito, sem valores nem loja', () => {
    const linhas = linhasDe(opSalaoAdicional);
    const t = cupomParaTexto(linhas, 48);
    assert.ok(linhas.find((l) => l.texto.trim() === 'COMANDA #7').grande);
    const item = linhas.find((l) => l.texto.includes('2x X-Burger'));
    assert.ok(item.alto && item.negrito, 'as duas unidades iguais viram "2x"');
    assert.equal(item.texto.length, 48, 'alto não muda a largura');
    assert.ok(linhas.find((l) => l.texto.includes('+ 2x Bacon extra')).negrito);
    assert.ok(linhas.find((l) => l.texto.includes('OBS: sem cebola')).negrito);
    assert.doesNotMatch(t, /R\$|TOTAL|Pagamento|CABANA BOEMIA/);
  });

  test('OP do salão: faixa "ADICIONAL - Comanda João" no topo, quem enviou e a hora do envio', () => {
    const t = texto(opSalaoAdicional);
    assert.match(t.split('\n')[1], /ADICIONAL - Comanda/);
    assert.match(t, /Comanda: João/);
    assert.match(t, /Mesa: 4/);
    assert.match(t, /Atendente: Ana/);
    assert.match(t, /Enviado: 15\/11\/2026 12:20/);
    assert.doesNotMatch(texto({ ...opSalaoAdicional, adicional: false }), /ADICIONAL/, 'primeiro envio: sem a faixa');
    // Reimpressão (trabalho novo, mais tarde): a hora continua a do envio.
    const reimpressa = texto({ ...opSalaoAdicional, criadoEm: '2026-11-15T16:45:00.000Z', enviadoEm: '2026-11-15T15:20:00.000Z' });
    assert.match(reimpressa, /Enviado: 15\/11\/2026 12:20/);
  });

  test('OP: origem "Aplicativo" / "Site"; PDV com o atendente; rodapé das outras ilhas', () => {
    assert.match(texto({ ...pedidoIlha, pedido: { ...pedidoIlha.pedido, canal: 'APP' } }), /Origem: Aplicativo/);
    assert.match(texto(pedidoIlha), /Origem: Site/);
    const pdv = texto(opDeliveryPdv);
    assert.match(pdv, /Origem: PDV - Delivery/);
    assert.match(pdv, /Atendente: Ana/);
    assert.match(pdv, /Pedido: 14\/11\/2026 20:15/);
    assert.match(pdv, /OBS DO PEDIDO: Tocar a campainha/);
    assert.match(pdv, /Este pedido também tem itens em: Lanche/);
    assert.doesNotMatch(texto(pedidoIlha), /também tem itens/, 'sem outras ilhas: sem rodapé');
  });

  test('CANCELADO na ilha: número da comanda, item e quantidade, quem removeu', () => {
    const linhas = linhasDe(cancelamentoItem, 32);
    const t = cupomParaTexto(linhas, 32);
    assert.equal(linhas[1].texto.trim(), 'CANCELADO');
    assert.match(t, /ILHA: LANCHE/);
    assert.match(t, /COMANDA #7/);
    assert.match(t, /1x X-Burger/);
    assert.match(t, /\+ 2x Bacon extra/);
    assert.match(t.replace(/\s+/g, ' '), /Cancelado por Ana em 15\/11\/2026 12:30/, 'em 58 mm a linha quebra');
    for (const l of linhas) assert.equal(l.texto.length, l.grande ? 16 : 32);
  });

  test('ticket de entrega: DELIVERY, origem, cliente, previsão com o horário e a data do pedido', () => {
    const t = texto(pedidoComAdicionais);
    assert.match(t, /^ *DELIVERY *$/m);
    assert.match(t, /App - Delivery/);
    assert.match(t, /Tel: \(43\) 99999-0000/);
    assert.match(t, /Previsão de entrega: 40 min \(até 20:55\)/);
    assert.match(t, /Pedido em 14\/11\/2026 20:15/);
    assert.doesNotMatch(t, /Atendente/, 'pedido do app não tem atendente');
  });

  test('pedido do salão pela principal (reimpressão): sem "DELIVERY" nem "RETIRADA"', () => {
    const t = texto({ ...opSalaoAdicional, ilha: null, adicional: false });
    assert.doesNotMatch(t, /DELIVERY|RETIRADA/);
  });

  test('ticket de retirada: "RETIRADA", atendente do PDV, sem endereço nem taxa de entrega', () => {
    const t = texto(ticketRetirada);
    assert.match(t, /^ *RETIRADA *$/m);
    assert.match(t, /Atendente: Ana/);
    assert.match(t, /RETIRAR NO BALCÃO/);
    assert.doesNotMatch(t, /End:|Taxa de entrega|DELIVERY/);
  });

  test('ticket: valor da linha, subtotal e total incluem os adicionais e batem com o pedido gravado', () => {
    // 2 pastéis de R$ 15,00 com + 1x Catupiry (R$ 3,00 por unidade) = R$ 36,00; entrega R$ 5,00.
    const item = {
      id: 1, produtoId: 5, nome: 'Pastel de carne', quantidade: 2, pesoGramas: null, precoUnitarioCentavos: 1500,
      totalCentavos: 3600, observacao: 'bem frito',
      adicionais: [{ adicionalId: 1, nome: 'Catupiry', precoUnitarioCentavos: 300, quantidade: 1 }],
    };
    const pedido = { ...pedidoComAdicionais.pedido, itens: [item], subtotalCentavos: 3600, taxaEntregaCentavos: 500, totalCentavos: 4100 };
    const linhas = linhasDe({ ...pedidoComAdicionais, pedido });
    const valor = (rotulo) => linhas.find((l) => l.texto.startsWith(rotulo)).texto.trim().split(/ {2,}/).at(-1);
    assert.match(linhas.find((l) => l.texto.includes('2x Pastel de carne')).texto, /R\$ 36,00$/);
    assert.match(linhas.find((l) => l.texto.includes('cada')).texto, /R\$ 18,00 cada/);
    assert.equal(valor('Subtotal'), 'R$ 36,00');
    assert.equal(valor('TOTAL'), 'R$ 41,00');
  });

  test('PRE_CONTA: itens ativos, a Coca dividida, pagamentos que valem, Total/Pago/Falta e o aviso em fonte pequena', () => {
    const linhas = montarCupom(preConta, { colunas: 48 });
    const texto = cupomParaTexto(linhas, 48);
    assert.match(texto, /PRÉ-CONTA/);
    assert.match(texto, /Dividido em 3 partes/);
    assert.match(texto, /2x X-Burger +R\$ 50,00/);
    assert.doesNotMatch(texto, /Suco/, 'item removido não aparece');
    assert.doesNotMatch(texto, /Crédito/, 'recebimento desfeito não aparece');
    assert.match(texto, /20:00 Pix +R\$ 25,00/);
    assert.match(texto, /20:02 Dinheiro +R\$ 4,67/);
    assert.match(texto, /Total +R\$ 64,00/);
    assert.match(texto, /Pago +R\$ 29,67/);
    assert.match(texto, /FALTA +R\$ 34,33/);
    const aviso = linhas.at(-1);
    assert.equal(aviso.pequeno, true);
    assert.match(aviso.texto, /Pré-conta - não é comprovante de pagamento/);
  });

  test('CONTA recebida por item: pagamentos somados por forma no lugar da forma única', () => {
    const texto = cupomParaTexto(montarCupom(contaPorItem, { colunas: 48 }), 48);
    assert.match(texto, /Pagamentos/);
    assert.match(texto, /Pix +R\$ 50,00/);
    assert.match(texto, /Dinheiro +R\$ 4,67/);
    assert.match(texto, /Débito +R\$ 9,33/);
    assert.doesNotMatch(texto, /Crédito/);
  });

  test('FECHAMENTO: "Recebimentos desfeitos" só aparece quando houve algum', () => {
    const com = cupomParaTexto(montarCupom(fechamentoComDesfeitos, { colunas: 48 }), 48);
    assert.match(com, /Recebimentos desfeitos/);
    assert.match(com, /Comanda #12 Mesa do João +R\$ 25,00/);
    assert.match(com, /19:59 Crédito - desfeito por Bia/);
    const sem = cupomParaTexto(montarCupom(fechamentoCaixa, { colunas: 48 }), 48);
    assert.doesNotMatch(sem, /desfeitos/);
  });
});
