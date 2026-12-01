import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRECO_MAXIMO_CENTAVOS,
  conferirReajuste,
  lerPercentual,
  reajustarPreco,
  reajusteValido,
  textoDoPercentual,
} from '../src/reajuste.js';

const pct = (direcao, valor) => ({ modo: 'PERCENTUAL', direcao, valor });
const fixo = (direcao, valor) => ({ modo: 'VALOR', direcao, valor });

test('reajustarPreco: percentual para mais e para menos, arredondado no centavo (meio para cima)', () => {
  assert.equal(reajustarPreco(1000, pct('AUMENTAR', 1000)), 1100); // R$ 10,00 + 10%
  assert.equal(reajustarPreco(1000, pct('DIMINUIR', 1000)), 900);
  assert.equal(reajustarPreco(1999, pct('AUMENTAR', 750)), 2149); // 21,48925 → 21,49
  assert.equal(reajustarPreco(1990, pct('AUMENTAR', 500)), 2090); // 20,895 → 20,90 (meio para cima)
  assert.equal(reajustarPreco(1990, pct('DIMINUIR', 500)), 1891); // 18,905 → 18,91 (meio para cima)
  assert.equal(reajustarPreco(333, pct('DIMINUIR', 3333)), 222); // 222,0111 → 222
  assert.equal(reajustarPreco(1000, pct('DIMINUIR', 10000)), 0, '−100% zera');
});

test('reajustarPreco: valor fixo para mais e para menos', () => {
  assert.equal(reajustarPreco(1000, fixo('AUMENTAR', 250)), 1250);
  assert.equal(reajustarPreco(1000, fixo('DIMINUIR', 250)), 750);
  assert.equal(reajustarPreco(1000, fixo('DIMINUIR', 1500)), -500);
});

test('reajustarPreco: só inteiros (sem erro de ponto flutuante)', () => {
  for (let preco = 1; preco <= 3000; preco += 7) {
    for (const valor of [1, 33, 250, 1000, 1250, 9999]) {
      const novo = reajustarPreco(preco, pct('AUMENTAR', valor));
      assert.ok(Number.isInteger(novo));
      // Diferença ao valor exato (em 1/10000 de centavo) em (-0,5; +0,5] centavo: arredondado, meio para cima.
      const diferenca = novo * 10000 - preco * (10000 + valor);
      assert.ok(diferenca > -5000 && diferenca <= 5000, `${preco} +${valor}`);
    }
  }
});

test('conferirReajuste: atual e novo de cada um; zerados e acima do máximo à parte', () => {
  const produtos = [
    { id: 1, nome: 'X-Burger', precoCentavos: 2000 },
    { id: 2, nome: 'Bala', precoCentavos: 50 },
    { id: 3, nome: 'Marmita', precoCentavos: 0 },
  ];
  const r = conferirReajuste(produtos, fixo('DIMINUIR', 50));
  assert.deepEqual(r.linhas, [
    { id: 1, nome: 'X-Burger', atual: 2000, novo: 1950 },
    { id: 2, nome: 'Bala', atual: 50, novo: 0 },
    { id: 3, nome: 'Marmita', atual: 0, novo: -50 },
  ]);
  assert.deepEqual(r.zerados.map((l) => l.nome), ['Bala', 'Marmita']);
  assert.deepEqual(r.acimaDoMaximo, []);
  assert.deepEqual(conferirReajuste(produtos, pct('AUMENTAR', 1000)).zerados.map((l) => l.nome), ['Marmita'], '0 + 10% continua 0');

  const caro = conferirReajuste([{ id: 4, nome: 'Caro', precoCentavos: PRECO_MAXIMO_CENTAVOS }], fixo('AUMENTAR', 1));
  assert.deepEqual(caro.acimaDoMaximo.map((l) => l.nome), ['Caro']);
});

test('reajusteValido: modo, direção e limites', () => {
  assert.equal(reajusteValido(pct('AUMENTAR', 1)), true);
  assert.equal(reajusteValido(pct('AUMENTAR', 100000)), true);
  assert.equal(reajusteValido(pct('AUMENTAR', 100001)), false);
  assert.equal(reajusteValido(pct('AUMENTAR', 0)), false);
  assert.equal(reajusteValido(pct('AUMENTAR', 1.5)), false);
  assert.equal(reajusteValido(fixo('DIMINUIR', PRECO_MAXIMO_CENTAVOS)), true);
  assert.equal(reajusteValido({ modo: 'DEFINIR', direcao: 'AUMENTAR', valor: 100 }), false, 'não existe "definir"');
  assert.equal(reajusteValido({ modo: 'VALOR', direcao: 'IGUALAR', valor: 100 }), false);
  assert.equal(reajusteValido(null), false);
});

test('lerPercentual e textoDoPercentual', () => {
  assert.equal(lerPercentual('7,5'), 750);
  assert.equal(lerPercentual('7.5'), 750);
  assert.equal(lerPercentual(' 10 '), 1000);
  assert.equal(lerPercentual('0,05'), 5);
  assert.equal(lerPercentual('1,234'), null);
  assert.equal(lerPercentual('-5'), null);
  assert.equal(lerPercentual(''), null);
  assert.equal(lerPercentual('abc'), null);
  assert.equal(textoDoPercentual(750), '7,5%');
  assert.equal(textoDoPercentual(1000), '10%');
  assert.equal(textoDoPercentual(5), '0,05%');
  assert.equal(textoDoPercentual(1234), '12,34%');
});
