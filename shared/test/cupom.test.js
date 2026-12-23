import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  MARCA,
  cupomParaTexto,
  formatarDataHora,
  formatarDinheiro,
  limparTexto,
  montarCupom,
  quebrar,
} from '../src/cupom.js';
import { larguraDaLinha } from '../src/layoutCupom.js';
import * as fixtures from './fixtures/trabalhos.js';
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
  ticketLongo,
  ticketPagoOnline,
  opLonga,
  canceladoLongo,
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
      ['Ticket longo (nomes, endereço, valores grandes, mapa)', ticketLongo],
      ['Ticket longo pago online', ticketPagoOnline],
      ['OP longa', opLonga],
      ['CANCELADO com nome comprido', canceladoLongo],
      ['Ticket de refação (pedido perdido)', fixtures.ticketRefacao],
      ['OP de refação', fixtures.opRefacao],
      ['Ticket com pizza (meio a meio com borda e inteira)', fixtures.ticketPizza],
      ['OP de pizza', fixtures.opPizza],
      ['OP de pizza com 4 sabores e nomes longos', fixtures.opPizzaLonga],
    ]) {
      test(`snapshot ${nome} em ${colunas} colunas`, (t) => {
        const linhas = montarCupom(trabalho, { colunas, restaurante: 'Cabana Boemia' });
        for (const l of linhas) assert.equal(l.texto.length, larguraDaLinha(l, colunas), `largura exata: "${l.texto}"`);
        t.assert.snapshot(cupomParaTexto(linhas, colunas), { serializers: comoTexto });
      });
    }
  }

  test('nenhuma linha passa da largura da sua fonte, em todos os papéis das fixtures, em 80 e 58 mm', () => {
    const trabalhos = Object.entries(fixtures).filter(([, t]) => t?.tipo);
    assert.ok(trabalhos.length >= 20);
    for (const colunas of [48, 32]) {
      for (const [nome, t] of trabalhos) {
        for (const qrMapa of [true, false]) {
          for (const l of montarCupom(t, { colunas, qrMapa, restaurante: 'Lanchonete com um nome bem comprido de Abatiá' })) {
            assert.ok(l.texto.length <= larguraDaLinha(l, colunas), `${nome} em ${colunas}: "${l.texto}" (${l.texto.length})`);
            assert.equal(l.texto.length, larguraDaLinha(l, colunas), `${nome} em ${colunas}: largura exata`);
          }
        }
      }
    }
  });

  test('ordem do ticket: loja, identificação, cliente, itens, pagamento, totais, cobrar, rodapé e marca', () => {
    const texto = cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48);
    const posicoes = [
      'Cabana Boemia',
      'Ticket de entrega',
      'DELIVERY #12',
      'Tempo previsto: 40 minutos (até 20:55)',
      'Cliente: MARIA APARECIDA',
      'Telefone: (43) 99999-0000',
      'Endereço: RUA CORONEL',
      'Produto',
      'X-BACON',
      'Formas de pagamento',
      'DINHEIRO',
      'Troco para: R$ 100,00 | Troco: R$ 28,00',
      'Total de produtos',
      'Taxa de entrega',
      'Total geral',
      'COBRAR: R$ 72,00',
      'Origem: Site · 14/11/2026 20:15',
      MARCA,
    ].map((trecho) => {
      const i = texto.indexOf(trecho);
      assert.ok(i >= 0, `falta "${trecho}"`);
      return i;
    });
    assert.deepEqual(posicoes, [...posicoes].sort((a, b) => a - b));
    assert.match(texto, /DA MATRIZ\) - Centro/, 'bairro junto do endereço, sem cidade fixa');
    assert.doesNotMatch(texto, /Abatiá|Documento auxiliar/);
  });

  test('endereço longo: a continuação começa na margem esquerda', () => {
    const linhas = cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48).split('\n');
    const i = linhas.findIndex((l) => l.startsWith('Endereço: '));
    assert.match(linhas[i + 1], /^\S/);
  });

  test('observação sai em negrito, em linha própria, recuada', () => {
    const linhas = montarCupom(pedidoSite, { colunas: 48 });
    const obs = linhas.filter((l) => l.texto.includes('OBS:'));
    assert.equal(obs.length, 1);
    assert.equal(obs[0].negrito, true);
    assert.match(obs[0].texto, /^ {2}OBS: sem cebola, "bem passado"\s*$/, 'aspas trocadas e emoji removido');
    assert.ok(!linhas.find((l) => l.texto.includes('X-BACON')).negrito, 'o item em si não é negrito');
  });

  test('observação longa quebra mantendo o negrito, continuação com o recuo mínimo de 2', () => {
    const trabalho = structuredClone(pedidoSite);
    trabalho.pedido.itens[0].observacao = 'sem cebola, sem tomate, maionese à parte e pão bem tostadinho por favor';
    const linhas = montarCupom(trabalho, { colunas: 32 });
    const i = linhas.findIndex((l) => l.texto.includes('OBS:'));
    const bloco = linhas.slice(i, i + 3);
    assert.ok(bloco.every((l) => l.negrito));
    assert.ok(bloco.slice(1).every((l) => /^ {2}\S/.test(l.texto)), 'continuação com 2 espaços');
  });

  test('item de nome longo: valores na 1ª linha, continuação com 2 espaços; nome não empurra as colunas', () => {
    const linhas = montarCupom(ticketLongo, { colunas: 48 });
    const i = linhas.findIndex((l) => l.texto.startsWith('1 x PORÇÃO'));
    assert.match(linhas[i].texto, / 1\.155,56  1\.155,56$/);
    assert.match(linhas[i + 1].texto, /^ {2}COM CHEDDAR/);
    const em58 = montarCupom(ticketLongo, { colunas: 32 });
    assert.match(em58.find((l) => l.texto.startsWith('1 x PORÇÃO')).texto, / 1\.155,56$/);
    assert.ok(!em58.some((l) => l.texto.includes('Vlr. unit')), '58 mm sem a coluna do unitário');
  });

  test('palavra maior que o espaço ao lado dos valores desce inteira para a linha de baixo', () => {
    const linhas = montarCupom(ticketLongo, { colunas: 48 }).map((l) => l.texto);
    const i = linhas.findIndex((t) => t.startsWith('12 x '));
    assert.match(linhas[i], /^12 x +1,00 +12,00$/);
    assert.match(linhas[i + 1], /^ {2}SUPERCALIFRAGILISTICEXPIALIDOCIOUS/);
  });

  test('CANCELAMENTO completo: "CANCELADO" e a identificação grandes, sem pagamento, cobrança, OBS nem marca', () => {
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(cancelamentoWhatsapp, { colunas });
      const grandes = linhas.filter((l) => l.grande).map((l) => l.texto.trim());
      assert.deepEqual(grandes.slice(0, 2), ['CANCELADO', 'DELIVERY #12']);
      const texto = cupomParaTexto(linhas, colunas);
      assert.doesNotMatch(texto, /Formas de pagamento|COBRAR|OBS|taakidelivery/);
      assert.match(texto, /Cancelado em 14\/11\/2026 20:40/);
      assert.match(texto.replace(/\s+/g, ' '), /Pedido em 14\/11\/2026 20:15/);
    }
  });

  test('CONTA: comanda, mesa, peso e a forma; só o Total (sem Pago nem Falta)', () => {
    const texto = cupomParaTexto(montarCupom(contaSalao, { colunas: 48 }), 48);
    assert.match(texto, /COMANDA CARLOS/);
    assert.match(texto, /Comanda nº 3 - Mesa 4/);
    assert.match(texto, /0,455 kg x PRATO POR KG +59,90\/kg +27,25/);
    assert.match(texto, /4 x REFRIGERANTE LATA +5,00 +20,00/, 'toques separados agrupados na conta');
    assert.match(texto, /1 x REFRIGERANTE LATA +5,00 +5,00\n {2}OBS: bem gelado/);
    assert.match(texto, /DÉBITO +R\$ 63,95/);
    assert.match(texto, /Total +R\$ 63,95/);
    assert.doesNotMatch(texto, /Telefone|Taxa de entrega|Troco|Pago |Falta|cada/);
    assert.match(texto, /Não é documento fiscal/);
    assert.match(cupomParaTexto(montarCupom(contaSalao, { colunas: 32 }), 32), /R\$ 59,90\/kg/, '58 mm: o preço do quilo embaixo');
  });

  test('CONTA: unidades com a mesma observação saem juntas, com a OBS em negrito', () => {
    const obs = contaSalao.pedido.itens.find((i) => i.observacao === 'bem gelado');
    const pedido = { ...contaSalao.pedido, itens: [...contaSalao.pedido.itens, { ...obs, id: 9001 }] };
    const linhas = montarCupom({ ...contaSalao, pedido }, { colunas: 48 });
    assert.match(cupomParaTexto(linhas, 48), /2 x REFRIGERANTE LATA +5,00 +10,00\n {2}OBS: bem gelado/);
    assert.equal(linhas.filter((l) => l.texto.includes('OBS: bem gelado')).length, 1);
    assert.ok(linhas.find((l) => l.texto.includes('OBS: bem gelado')).negrito);
  });

  test('FECHAMENTO: abertura, movimentos, totais por forma e contado; nunca esperado nem diferença', () => {
    const texto = cupomParaTexto(montarCupom(fechamentoCaixa, { colunas: 48 }), 48);
    assert.match(texto, /Fechamento de caixa/);
    assert.match(texto, /Abertura +15\/11\/2026 10:58/);
    assert.match(texto, /Fechado por +Bia/);
    assert.match(texto, /Fundo de troco +R\$ 100,00/);
    assert.match(texto, /12:10 Troco do banco +R\$ 20,00/);
    assert.match(texto, /16:45 Depósito +R\$ 50,00/);
    assert.ok(texto.indexOf('Dinheiro (3)') < texto.indexOf('Pix (1)'), 'formas na ordem fixa');
    assert.match(texto, /Total vendido \(4\) +R\$ 121,27/);
    assert.match(texto, /DINHEIRO CONTADO +R\$ 145,00/);
    assert.match(texto, /Obs: Faltou uma moeda/);
    assert.doesNotMatch(texto, /[Ee]sperado|[Dd]iferen|PEDIDO #|taakidelivery/);
    assert.doesNotMatch(texto, /145,37|-R\$/, 'nem o valor esperado/diferença por extenso');
  });

  test('pagamento sem troco: só a forma e o valor', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, { formaPagamento: 'PIX', trocoParaCentavos: null });
    const linhas = montarCupom(trabalho, { colunas: 48 });
    const forma = linhas.find((l) => l.texto.startsWith('PIX '));
    assert.ok(forma.alto && forma.negrito);
    assert.match(forma.texto, /R\$ 72,00$/);
    assert.doesNotMatch(cupomParaTexto(linhas, 48), /Troco/);
  });

  test('entrega com taxa 0 (frete grátis) sai "Grátis", não R$ 0,00; total sem taxa', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, { taxaEntregaCentavos: 0, totalCentavos: 6700, trocoParaCentavos: null });
    for (const colunas of [48, 32]) {
      const texto = cupomParaTexto(montarCupom(trabalho, { colunas }), colunas);
      assert.match(texto, /Taxa de entrega +Grátis/);
      assert.doesNotMatch(texto, /Taxa de entrega +R\$/);
      assert.match(texto, /Total geral +R\$ 67,00/);
      assert.match(texto, /COBRAR: R\$ 67,00/);
    }
  });

  test('encomenda retirada no balcão, com desconto, observação do pedido e já paga', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, {
      canal: 'WHATSAPP',
      registradoPor: 'Ana',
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
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /Ticket de retirada/);
      assert.ok(linhas.some((l) => l.grande && l.texto.trim() === 'RETIRADA #12'));
      assert.match(texto, /Encomenda para: 14\/11\/2026 20:30/);
      assert.match(texto.replace(/\n/g, ' '), /OBS DO PEDIDO: Bolo/);
      assert.match(texto, /Desconto +-R\$ 7,00/);
      assert.doesNotMatch(texto, /Taxa de entrega|Endereço|Troco|Tempo previsto/);
      assert.match(texto, /JÁ PAGO - NÃO COBRAR/);
      assert.match(texto, /Atendente: Ana/);
    }
    // Cancelamento não repete a observação do pedido.
    const cancel = cupomParaTexto(montarCupom({ ...trabalho, tipo: 'CANCELAMENTO' }, { colunas: 48 }), 48);
    assert.doesNotMatch(cancel, /OBS DO PEDIDO/);
  });

  test('cupom de lançamento: linha própria, separada do desconto da loja, e o COBRAR com o desconto', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, {
      subtotalCentavos: 3000,
      taxaEntregaCentavos: 500,
      descontoCentavos: 210,
      totalCentavos: 3290,
      trocoParaCentavos: null,
      formaPagamento: 'DINHEIRO',
      cupomLancamento: { descontoCentavos: 210, percentual: 7, tetoCentavos: 300, nome: 'Cupom de lançamento: 7% de desconto, até R$ 3' },
    });
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(trabalho, { colunas });
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /Cupom de lançamento +-R\$ 2,10/);
      assert.doesNotMatch(texto, /^Desconto/m);
      assert.match(texto, /Total geral +R\$ 32,90/);
      assert.match(texto, /COBRAR: R\$ 32,90/);
      for (const l of linhas) if (!l.qr) assert.equal(l.texto.length, larguraDaLinha(l, colunas), JSON.stringify(l));
    }
    // Desconto da loja junto com o cupom: duas linhas.
    trabalho.pedido.descontoCentavos = 710;
    trabalho.pedido.totalCentavos = 2790;
    const texto = cupomParaTexto(montarCupom(trabalho, { colunas: 48 }), 48);
    assert.match(texto, /Desconto +-R\$ 5,00/);
    assert.match(texto, /Cupom de lançamento +-R\$ 2,10/);
  });

  test('cupom da aba Cupons: a linha com o código, separada do desconto da loja', () => {
    const trabalho = structuredClone(pedidoSite);
    Object.assign(trabalho.pedido, {
      subtotalCentavos: 4000,
      taxaEntregaCentavos: 500,
      descontoCentavos: 1000,
      totalCentavos: 3500,
      trocoParaCentavos: null,
      formaPagamento: 'DINHEIRO',
      cupomLancamento: { descontoCentavos: 1000, percentual: null, tetoCentavos: null, nome: 'Cupom BAILE10' },
      cupom: { codigo: 'BAILE10', nome: 'Cupom BAILE10', descontoCentavos: 1000 },
    });
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(trabalho, { colunas });
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /Cupom BAILE10 +-R\$ 10,00/);
      assert.doesNotMatch(texto, /^Desconto/m);
      assert.match(texto, /COBRAR: R\$ 35,00/);
      for (const l of linhas) if (!l.qr) assert.equal(l.texto.length, larguraDaLinha(l, colunas), JSON.stringify(l));
    }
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

  test('marca do Taaki só nos papéis do cliente; OP e CANCELADO sem o nome da loja', () => {
    const tem = (t) => montarCupom(t, { colunas: 48 }).some((l) => l.texto.includes(MARCA));
    for (const t of [pedidoSite, ticketRetirada, preConta, contaPorItem]) assert.ok(tem(t), t.tipo);
    for (const t of [pedidoIlha, opSalaoAdicional, cancelamentoItem, cancelamentoIlha, cancelamentoWhatsapp, fechamentoCaixa, relatorioDia]) {
      assert.ok(!tem(t), `${t.tipo} ${t.id}`);
    }
    for (const t of [pedidoIlha, opSalaoAdicional, cancelamentoItem]) {
      assert.ok(!montarCupom(t, { colunas: 48, restaurante: 'Cabana Boemia' }).some((l) => /cabana boemia/i.test(l.texto)));
    }
  });
});

describe('cupom.js: mapa da entrega', () => {
  const link = 'https://www.google.com/maps/search/?api=1&query=-23.3101,-50.3052';
  const comMapa = { ...pedidoSite, pedido: { ...pedidoSite.pedido, linkMapa: link, distanciaMetros: 3249, distanciaEstimada: false } };

  test('pedido com pino: distância, "Mapa da entrega" e o QR depois do COBRAR; sem o link escrito', () => {
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(comMapa, { colunas });
      const qr = linhas.filter((l) => l.qr);
      assert.deepEqual(qr.map((l) => l.qr), [link]);
      assert.equal(qr[0].texto.length, colunas);
      assert.ok(linhas.findIndex((l) => l.qr) > linhas.findIndex((l) => l.texto.includes('COBRAR:')));
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /Distância: 3,2 km/);
      assert.match(texto, /Mapa da entrega/);
      assert.ok(!texto.replace(/\s+/g, '').includes('google.com'), 'o link não vem escrito');
    }
  });

  test('distância estimada aparece marcada; sem pino nem distância não há mapa', () => {
    const estimada = { ...comMapa, pedido: { ...comMapa.pedido, distanciaEstimada: true } };
    assert.match(cupomParaTexto(montarCupom(estimada, { colunas: 48 }), 48), /Distância: ~3,2 km \(estimada\)/);
    assert.equal(cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48).includes('Mapa'), false);
  });

  test('QR desligado na impressora: sem QR nem "Mapa", a distância continua; cancelamento não leva mapa', () => {
    const linhas = montarCupom(comMapa, { colunas: 48, qrMapa: false });
    assert.ok(linhas.every((l) => !l.qr));
    const sem = cupomParaTexto(linhas, 48);
    assert.doesNotMatch(sem, /Mapa da entrega/);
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

  test('pedido pago online: "PAGO ONLINE - NÃO COBRAR" numa linha alta, sem troco', () => {
    const linhas = montarCupom(pedidoOnline, { colunas: 48 });
    const texto = cupomParaTexto(linhas, 48);
    assert.match(texto, /^PIX +R\$ 72,00$/m);
    const aviso = linhas.find((l) => l.texto.includes('PAGO ONLINE - NÃO COBRAR'));
    assert.ok(aviso.alto && aviso.negrito);
    assert.doesNotMatch(texto, /troco|COBRAR:/i);
    assert.doesNotMatch(cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48), /PAGO ONLINE/);
    assert.equal(montarCupom(pedidoOnline, { colunas: 32 }).filter((l) => l.texto.includes('NÃO COBRAR')).length, 1, 'cabe numa linha em 58 mm');
  });

  test('cartão pelo app: o tipo real ("CARTÃO DE DÉBITO"); sem tipo = "CARTÃO"', () => {
    const cartao = (tipo) => ({
      ...pedidoOnline,
      pedido: { ...pedidoOnline.pedido, formaPagamento: 'DEBITO', pagamentoOnline: { ...pedidoOnline.pedido.pagamentoOnline, meio: 'CARTAO_ONLINE', tipo } },
    });
    assert.match(cupomParaTexto(montarCupom(cartao('DEBITO'), { colunas: 48 }), 48), /^CARTÃO DE DÉBITO +R\$/m);
    assert.match(cupomParaTexto(montarCupom(cartao('PRE_PAGO'), { colunas: 48 }), 48), /^CARTÃO PRÉ-PAGO +R\$/m);
    assert.match(cupomParaTexto(montarCupom(cartao(null), { colunas: 48 }), 48), /^CARTÃO +R\$/m);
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
    assert.match(cupomParaTexto(montarCupom(relatorioDia, { colunas: 48 }), 48), /Por forma de pagamento/);
  });
});

test('origem do pedido no rodapé: Aplicativo, Site ou o atendente do PDV; encomenda marcada', () => {
  const texto = (pedido) => cupomParaTexto(montarCupom({ ...pedidoSite, pedido: { ...pedidoSite.pedido, ...pedido } }, { colunas: 32 }), 32);
  assert.match(texto({ canal: 'APP', origem: 'APP' }), /Origem: Aplicativo · 14\/11\/2026 20:15/);
  assert.match(texto({ canal: 'SITE' }), /Origem: Site ·/);
  assert.match(texto({ canal: 'WHATSAPP', registradoPor: 'Bia' }), /Atendente: Bia · 14\/11\/2026 20:15/);
  assert.match(texto({ canal: 'WHATSAPP', encomenda: true, agendadoPara: '2026-11-14T00:00:00Z' }), /Encomenda para: 13\/11\/2026 21:00/);
  const balcao = texto({ canal: 'WHATSAPP', origem: 'PDV_BALCAO', encomenda: true, retirarNoBalcao: true, agendadoPara: '2026-11-14T00:00:00Z', enderecoTexto: null });
  assert.match(balcao, /RETIRADA #12/);
  assert.doesNotMatch(balcao, /WhatsApp/, 'o canal interno não aparece');
});

test('resumo do dia: "Por origem" com as 5 linhas; sem porOrigem (API antiga) = "Por canal"', () => {
  const linhas = montarCupom(relatorioDia, { colunas: 32 });
  const texto = cupomParaTexto(linhas, 32);
  assert.match(texto, /Por origem/);
  assert.match(texto, /PDV - Balcão \(0\)/);
  for (const l of linhas) assert.ok(l.texto.length <= larguraDaLinha(l, 32), l.texto);
  const { porOrigem, ...antigo } = relatorioDia.relatorio;
  const velho = cupomParaTexto(montarCupom({ ...relatorioDia, relatorio: antigo }, { colunas: 32 }), 32);
  assert.match(velho, /Por canal/);
  assert.doesNotMatch(velho, /Por origem/);
});

describe('adicionais e ilhas no cupom', () => {
  test('adicionais em negrito abaixo do item, valor por unidade na coluna do unitário, antes da OBS', () => {
    const linhas = montarCupom(pedidoComAdicionais, { colunas: 48 });
    const i = (trecho) => linhas.findIndex((l) => l.texto.includes(trecho));
    const bacon = linhas[i('+ 2x Bacon extra')];
    assert.ok(bacon.negrito);
    assert.match(bacon.texto, /^ {2}\+ 2x Bacon extra +6,00 {10}$/, 'na coluna Vlr. unit');
    assert.match(linhas[i('+ 1x Molho da casa')].texto, /grátis {10}$/);
    assert.ok(linhas[i('+ 1x Molho da casa')].negrito);
    assert.ok(i('2 x X-BACON') < i('+ 2x Bacon extra') && i('+ 1x Molho da casa') < i('OBS: sem cebola'));
    assert.match(linhas[i('2 x X-BACON')].texto, / 25,00 {5}62,00$/, 'unitário = preço do produto; valor = total da linha');
    assert.equal(i('cada'), -1);
    const em58 = montarCupom(pedidoComAdicionais, { colunas: 32 });
    assert.match(em58.find((l) => l.texto.includes('+ 2x Bacon extra')).texto, / 6,00$/);
    assert.match(em58.find((l) => l.texto.includes('2 x X-BACON')).texto, / 62,00$/);
  });

  test('item sem adicionais: sem linhas "+" (pedido antigo sem o campo)', () => {
    assert.doesNotMatch(cupomParaTexto(montarCupom(pedidoSite, { colunas: 48 }), 48), /^ *\+ /m);
  });

  test('OP da ilha: "Ordem de produção - Pastel", só os itens dela, sem totais, pagamento nem QR', () => {
    const linhas = montarCupom(pedidoIlha, { colunas: 48 });
    assert.equal(linhas[0].texto.trim(), 'Ordem de produção - Pastel');
    const texto = cupomParaTexto(linhas, 48);
    assert.doesNotMatch(texto, /Total|Formas de pagamento|Troco|Taxa de entrega|Mapa da entrega|COBRAR|R\$/i);
    for (const item of pedidoSite.pedido.itens.slice(1)) assert.ok(!texto.includes(item.nome.toUpperCase()), item.nome);
  });

  test('OP saindo na principal: o mesmo cabeçalho da ilha identifica', () => {
    assert.equal(montarCupom(pedidoIlhaNaPrincipal, { colunas: 48 })[0].texto.trim(), 'Ordem de produção - Pastel');
  });

  test('cupom sem ilha continua igual (principal)', () => {
    const { ilha, ...semIlha } = { ...pedidoSite, ilha: null };
    assert.deepEqual(montarCupom({ ...pedidoSite, ilha: null }), montarCupom(semIlha));
  });
});

describe('layouts de impressão: OP, CANCELADO e ticket', () => {
  const texto = (t, colunas = 48) => cupomParaTexto(montarCupom(t, { colunas, restaurante: 'Cabana Boemia' }), colunas);
  const linhasDe = (t, colunas = 48) => montarCupom(t, { colunas, restaurante: 'Cabana Boemia' });

  test('OP: comanda grande, itens altos em negrito, adicionais/OBS em negrito, sem valores', () => {
    const linhas = linhasDe(opSalaoAdicional);
    assert.ok(linhas.find((l) => l.texto.trim() === 'COMANDA JOÃO').grande);
    const item = linhas.find((l) => l.texto.includes('2 x X-BURGER'));
    assert.ok(item.alto && item.negrito, 'as duas unidades iguais viram "2 x"');
    assert.equal(item.texto.length, 48, 'alto não muda a largura');
    assert.ok(linhas.find((l) => l.texto.includes('+ 2x Bacon extra')).negrito);
    assert.ok(linhas.find((l) => l.texto.includes('OBS: sem cebola')).negrito);
    assert.doesNotMatch(cupomParaTexto(linhas, 48), /R\$|Total|Formas/);
  });

  test('OP do salão: "ADICIONAL" grande acima da comanda, número e mesa, quem enviou e a hora do envio', () => {
    const linhas = linhasDe(opSalaoAdicional);
    assert.deepEqual(linhas.filter((l) => l.grande).map((l) => l.texto.trim()), ['ADICIONAL', 'COMANDA JOÃO']);
    const t = texto(opSalaoAdicional);
    assert.match(t, /Comanda nº 7 - Mesa 4/);
    assert.match(t, /Atendente: Ana · Enviado em 15\/11\/2026 12:20/);
    assert.doesNotMatch(texto({ ...opSalaoAdicional, adicional: false }), /ADICIONAL/, 'primeiro envio: sem o ADICIONAL');
    const reimpressa = texto({ ...opSalaoAdicional, criadoEm: '2026-11-15T16:45:00.000Z', enviadoEm: '2026-11-15T15:20:00.000Z' });
    assert.match(reimpressa, /Enviado em 15\/11\/2026 12:20/);
  });

  test('OP do salão lançada pelo app do garçom: rodapé "Garçom: <nome>"', () => {
    const t = texto({ ...opSalaoAdicional, garcom: true });
    assert.match(t, /Garçom: Ana · Enviado em 15\/11\/2026 12:20/);
    assert.doesNotMatch(t, /Atendente:/);
  });

  test('OP: origem "Aplicativo" / "Site"; PDV com o atendente; outras ilhas em negrito', () => {
    assert.match(texto({ ...pedidoIlha, pedido: { ...pedidoIlha.pedido, canal: 'APP' } }), /Origem: Aplicativo/);
    assert.match(texto(pedidoIlha), /Origem: Site/);
    const linhas = linhasDe(opDeliveryPdv);
    const pdv = cupomParaTexto(linhas, 48);
    assert.match(pdv, /DELIVERY #12/);
    assert.match(pdv, /Cliente: MARIA/);
    assert.match(pdv, /Atendente: Ana · 14\/11\/2026 20:15/);
    assert.match(pdv, /OBS DO PEDIDO: Tocar a campainha/);
    assert.ok(linhas.find((l) => l.texto.includes('Também tem itens em: Lanche')).negrito);
    assert.doesNotMatch(texto(pedidoIlha), /Também tem itens/, 'sem outras ilhas: sem a linha');
  });

  test('CANCELADO na ilha: "CANCELADO" e a comanda grandes, item e quantidade, quem removeu', () => {
    const linhas = linhasDe(cancelamentoItem, 32);
    const t = cupomParaTexto(linhas, 32);
    assert.equal(linhas[0].texto.trim(), 'Cancelamento - Lanche');
    assert.deepEqual(linhas.filter((l) => l.grande).map((l) => l.texto.trim()), ['CANCELADO', 'COMANDA JOÃO']);
    assert.match(t, /1 x X-BURGER/);
    assert.match(t, /\+ 2x Bacon extra/);
    assert.match(t.replace(/\s+/g, ' '), /Cancelado por Ana em 15\/11\/2026 12:30/, 'em 58 mm a linha quebra');
  });

  test('ticket de entrega: DELIVERY grande, cliente, tempo previsto e rodapé com a origem e a data', () => {
    const linhas = linhasDe(pedidoComAdicionais);
    assert.ok(linhas.find((l) => l.texto.trim() === 'DELIVERY #12').grande);
    const t = cupomParaTexto(linhas, 48);
    assert.match(t, /Telefone: \(43\) 99999-0000/);
    assert.match(t, /Tempo previsto: 40 minutos \(até 20:55\)/);
    assert.match(t, /Origem: Aplicativo · 14\/11\/2026 20:15/);
    assert.doesNotMatch(t, /Atendente/, 'pedido do app não tem atendente');
  });

  test('pedido do salão pela principal (reimpressão): sem "DELIVERY" nem "RETIRADA"', () => {
    assert.doesNotMatch(texto({ ...opSalaoAdicional, ilha: null, adicional: false }), /DELIVERY|RETIRADA/);
  });

  test('ticket de retirada: "RETIRADA", atendente do PDV, sem endereço nem taxa de entrega', () => {
    const t = texto(ticketRetirada);
    assert.match(t, /^RETIRADA #12/m);
    assert.match(t, /Atendente: Ana/);
    assert.match(t, /Encomenda para:/);
    assert.match(t, /JÁ PAGO - NÃO COBRAR/);
    assert.doesNotMatch(t, /Endereço|Taxa de entrega|DELIVERY/);
  });

  test('ticket: valor da linha, total de produtos e total geral incluem os adicionais e batem com o pedido', () => {
    const item = {
      id: 1, produtoId: 5, nome: 'Pastel de carne', quantidade: 2, pesoGramas: null, precoUnitarioCentavos: 1500,
      totalCentavos: 3600, observacao: 'bem frito',
      adicionais: [{ adicionalId: 1, nome: 'Catupiry', precoUnitarioCentavos: 300, quantidade: 1 }],
    };
    const pedido = { ...pedidoComAdicionais.pedido, itens: [item], subtotalCentavos: 3600, taxaEntregaCentavos: 500, totalCentavos: 4100 };
    const linhas = linhasDe({ ...pedidoComAdicionais, pedido });
    const valor = (rotulo) => linhas.find((l) => l.texto.startsWith(rotulo)).texto.trim().split(/ {2,}/).at(-1);
    assert.match(linhas.find((l) => l.texto.includes('2 x PASTEL DE CARNE')).texto, / 15,00 {5}36,00$/);
    assert.match(linhas.find((l) => l.texto.includes('+ 1x Catupiry')).texto, / 3,00 {10}$/);
    assert.equal(valor('Total de produtos'), 'R$ 36,00');
    assert.equal(valor('Total geral'), 'R$ 41,00');
    assert.ok(linhas.some((l) => l.texto.includes('COBRAR: R$ 41,00')));
  });

  test('PRE_CONTA: itens ativos, a Coca dividida, pagamentos que valem, Total/Pago/Falta e o aviso', () => {
    const linhas = montarCupom(preConta, { colunas: 48 });
    const texto = cupomParaTexto(linhas, 48);
    assert.match(texto, /Pré-conta/);
    assert.match(texto, /COMANDA MESA DO JOÃO/);
    assert.match(texto, /Dividido em 3 partes/);
    assert.match(texto, /2 x X-BURGER +25,00 +50,00/);
    assert.doesNotMatch(texto, /SUCO/, 'item removido não aparece');
    assert.doesNotMatch(texto, /Crédito/, 'recebimento desfeito não aparece');
    assert.match(texto, /20:00 Pix +R\$ 25,00/);
    assert.match(texto, /20:02 Dinheiro +R\$ 4,67/);
    assert.match(texto, /Total +R\$ 64,00/);
    assert.match(texto, /Pago +R\$ 29,67/);
    assert.ok(linhas.find((l) => /^Falta +R\$ 34,33$/.test(l.texto)).alto);
    assert.equal(linhas.find((l) => l.texto.includes('não é comprovante')).pequeno, true);
    assert.ok(linhas.at(-1).texto.includes(MARCA));
  });

  test('CONTA recebida por item: pagamentos somados por forma; só o Total', () => {
    const texto = cupomParaTexto(montarCupom(contaPorItem, { colunas: 48 }), 48);
    assert.match(texto, /Formas de pagamento/);
    assert.match(texto, /PIX +R\$ 50,00/);
    assert.match(texto, /DINHEIRO +R\$ 4,67/);
    assert.match(texto, /DÉBITO +R\$ 9,33/);
    assert.match(texto, /Total +R\$ 64,00/);
    assert.doesNotMatch(texto, /CRÉDITO|Pago |Falta/);
  });

  test('FECHAMENTO: "Recebimentos desfeitos" só aparece quando houve algum', () => {
    const com = cupomParaTexto(montarCupom(fechamentoComDesfeitos, { colunas: 48 }), 48);
    assert.match(com, /Recebimentos desfeitos/);
    assert.match(com, /Comanda #12 Mesa do João +R\$ 25,00/);
    assert.match(com, /19:59 Crédito - desfeito por Bia/);
    assert.doesNotMatch(cupomParaTexto(montarCupom(fechamentoCaixa, { colunas: 48 }), 48), /desfeitos/);
  });
});

test('refação: aviso grande no topo com o número original e o entregador, no ticket e na OP', () => {
  for (const t of [fixtures.ticketRefacao, fixtures.opRefacao]) {
    for (const colunas of [48, 32]) {
      const linhas = montarCupom(t, { colunas, restaurante: 'Cabana Boemia' });
      assert.equal(linhas[0].grande, true);
      assert.match(linhas[0].texto, /REFAÇÃO/);
      const texto = cupomParaTexto(linhas, colunas);
      assert.match(texto, /Pedido perdido pelo entregador/);
      assert.match(texto, new RegExp(`Pedido original: #${t.pedido.numeroDia}`));
      assert.match(texto, /MARCOS DA SILVA/);
    }
  }
  // Sem refação, nada muda.
  assert.ok(!cupomParaTexto(montarCupom(fixtures.pedidoSite, { colunas: 48 }), 48).includes('REFAÇÃO'));
});

test('pedido com bebida alcoólica: aviso para conferir o documento no ticket (não na OP nem no salão)', async () => {
  const { ticketLongo } = await import('./fixtures/trabalhos.js');
  const comAlcool = { ...ticketLongo, pedido: { ...ticketLongo.pedido, temBebidaAlcoolica: true } };
  for (const colunas of [48, 32]) {
    const texto = cupomParaTexto(montarCupom(comAlcool, { colunas }));
    assert.match(texto, /BEBIDA ALCOÓLICA \(\+18\)/);
    assert.match(texto, /Conferir documento na entrega/);
    assert.ok(texto.indexOf('BEBIDA ALCOÓLICA') > texto.indexOf('COBRAR') || texto.indexOf('BEBIDA ALCOÓLICA') > texto.indexOf('NÃO COBRAR'));
  }
  const semAlcool = cupomParaTexto(montarCupom(ticketLongo, { colunas: 48 }));
  assert.doesNotMatch(semAlcool, /BEBIDA ALCOÓLICA/);
});
