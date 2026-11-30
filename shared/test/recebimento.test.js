import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  dividirValor,
  emAberto,
  itemComPagamento,
  itemQuitado,
  pagamentosPorForma,
  resumoDoPagamento,
} from '../src/recebimento.js';

describe('dividirValor', () => {
  test('exemplo do dono: R$ 14,00 em 3 = 4,67 + 4,67 + 4,66', () => {
    assert.deepEqual(dividirValor(1400, 3), [467, 467, 466]);
  });

  test('exato: R$ 12,00 em 3 = 4,00 cada', () => {
    assert.deepEqual(dividirValor(1200, 3), [400, 400, 400]);
  });

  test('arredonda para baixo quando o resto é menor que meio: R$ 10,00 em 3 = 3,33 + 3,33 + 3,34', () => {
    assert.deepEqual(dividirValor(1000, 3), [333, 333, 334]);
  });

  test('valor pequeno em muitas partes: a última nunca fica abaixo de 1 centavo (regra de reserva)', () => {
    // Arredondando daria 2 centavos × 19 = 38 > 30 (última negativa): usa o piso.
    assert.deepEqual(dividirValor(30, 20), [...Array(19).fill(1), 11]);
  });

  test('cada parte precisa de 1 centavo; partes fora de 2–20 ou valor inválido = null', () => {
    assert.equal(dividirValor(19, 20), null);
    assert.deepEqual(dividirValor(20, 20), Array(20).fill(1));
    assert.equal(dividirValor(1000, 1), null);
    assert.equal(dividirValor(1000, 21), null);
    assert.equal(dividirValor(10.5, 2), null);
    assert.equal(dividirValor(0, 2), null);
  });

  test('para todo N de 2 a 20 e muitos valores: soma igual, todas >= 1, só a última difere', () => {
    const valores = [];
    for (let v = 1; v <= 600; v++) valores.push(v);
    valores.push(999, 1001, 1400, 2999, 12345, 99999, 100000, 1234567);
    for (let n = 2; n <= 20; n++) {
      for (const v of valores) {
        const partes = dividirValor(v, n);
        if (v < n) {
          assert.equal(partes, null, `${v} em ${n}`);
          continue;
        }
        assert.equal(partes.length, n, `${v} em ${n}`);
        assert.equal(partes.reduce((s, x) => s + x, 0), v, `soma de ${v} em ${n}`);
        assert.ok(partes.every((x) => Number.isInteger(x) && x >= 1), `${v} em ${n}: ${partes}`);
        assert.ok(partes.slice(0, -1).every((x) => x === partes[0]), `${v} em ${n}: só a última difere`);
        // Regra principal (arredonda e a última fica com a diferença) sempre que ela dá a última >= 1.
        const base = Math.round(v / n);
        if (v - base * (n - 1) >= 1) assert.equal(partes[0], base, `${v} em ${n}: arredondada`);
        else assert.equal(partes[0], Math.floor(v / n), `${v} em ${n}: reserva`);
      }
    }
  });
});

const item = (id, total, extra = {}) => ({ id, totalCentavos: total, recebimentoId: null, partes: [], canceladoEm: null, ...extra });

describe('situação dos itens', () => {
  test('item pago inteiro, dividido (parcial e total) e de valor zero', () => {
    const pago = item(1, 500, { recebimentoId: 9 });
    const dividido = item(2, 1400, {
      partes: [
        { id: 1, valorCentavos: 467, recebimentoId: 9 },
        { id: 2, valorCentavos: 467, recebimentoId: null },
        { id: 3, valorCentavos: 466, recebimentoId: null },
      ],
    });
    const gratis = item(3, 0);
    assert.equal(itemQuitado(pago), true);
    assert.equal(itemComPagamento(dividido), true, 'uma parte paga já trava o item');
    assert.equal(itemQuitado(dividido), false);
    assert.equal(emAberto(dividido), 933);
    assert.equal(itemQuitado(gratis), true);
    assert.equal(itemComPagamento(gratis), false, 'grátis pode ser removido');
    assert.equal(itemQuitado(item(4, 500)), false);
  });

  test('Total, Pago e Falta: removidos e recebimentos desfeitos ficam de fora', () => {
    const comanda = {
      itens: [
        item(1, 1000, { recebimentoId: 1 }),
        item(2, 1400, { partes: [{ valorCentavos: 467, recebimentoId: 2 }, { valorCentavos: 467, recebimentoId: null }, { valorCentavos: 466, recebimentoId: null }] }),
        item(3, 800),
        item(4, 600, { canceladoEm: '2026-11-29T20:00:00Z' }),
      ],
      recebimentos: [
        { id: 1, formaPagamento: 'PIX', valorCentavos: 1000 },
        { id: 2, formaPagamento: 'DINHEIRO', valorCentavos: 467 },
        { id: 3, formaPagamento: 'CREDITO', valorCentavos: 800, desfeitoEm: '2026-11-29T20:10:00Z' },
      ],
    };
    assert.deepEqual(resumoDoPagamento(comanda), { totalCentavos: 3200, pagoCentavos: 1467, faltaCentavos: 1733, quitada: false });
    assert.deepEqual(pagamentosPorForma(comanda.recebimentos), [
      { formaPagamento: 'PIX', valorCentavos: 1000, quantidade: 1 },
      { formaPagamento: 'DINHEIRO', valorCentavos: 467, quantidade: 1 },
    ]);
  });

  test('comanda vazia nunca está quitada; tudo pago está', () => {
    assert.equal(resumoDoPagamento({ itens: [] }).quitada, false);
    assert.equal(resumoDoPagamento({ itens: [item(1, 500, { recebimentoId: 1 })], recebimentos: [{ valorCentavos: 500 }] }).quitada, true);
  });
});
