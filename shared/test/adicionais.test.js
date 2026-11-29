import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADICIONAIS_POR_ITEM_MAX,
  QUANTIDADE_ADICIONAL_MAX,
  chaveDosAdicionais,
  mudarAdicional,
  normalizarAdicionais,
  quantidadeDoAdicional,
  resumoDosAdicionais,
  valorDaLinha,
  valorDaUnidade,
  valorDosAdicionais,
} from '../src/adicionais.js';

const bacon = { id: 3, nome: 'Bacon extra', precoCentavos: 300 };
const ovo = { id: 7, nome: 'Ovo', precoCentavos: 200 };
const molho = { id: 9, nome: 'Molho grátis', precoCentavos: 0 };

describe('valor do item com adicionais (por unidade)', () => {
  test('3 X-Burger de R$ 20 com 2x bacon e 1x ovo = (2000 + 600 + 200) × 3', () => {
    const adicionais = [
      { adicionalId: 3, precoUnitarioCentavos: 300, quantidade: 2 },
      { adicionalId: 7, precoUnitarioCentavos: 200, quantidade: 1 },
    ];
    assert.equal(valorDosAdicionais(adicionais), 800);
    assert.equal(valorDaUnidade(2000, adicionais), 2800);
    assert.equal(valorDaLinha(2000, 3, adicionais), 8400, '6 bacons e 3 ovos cobrados');
  });

  test('sem adicionais é o preço do produto × quantidade; aceita o formato da sacola', () => {
    assert.equal(valorDaLinha(1500, 2), 3000);
    assert.equal(valorDaLinha(1500, 2, []), 3000);
    assert.equal(valorDaLinha(1500, 1, [{ adicionalId: 3, precoCentavos: 300, quantidade: 1 }]), 1800);
    assert.equal(valorDaLinha(1500, 1, [{ adicionalId: 9, precoCentavos: 0, quantidade: 4 }]), 1500, 'grátis');
  });
});

describe('normalizarAdicionais e chave', () => {
  test('tira zero e inválidos, junta repetidos, limita a 10 e ordena por id', () => {
    const n = normalizarAdicionais([
      { adicionalId: 7, quantidade: 1 },
      { adicionalId: 3, quantidade: 6 },
      { adicionalId: 3, quantidade: 6 },
      { adicionalId: 5, quantidade: 0 },
      { adicionalId: 'x', quantidade: 1 },
      null,
    ]);
    assert.deepEqual(n.map((a) => [a.adicionalId, a.quantidade]), [[3, QUANTIDADE_ADICIONAL_MAX], [7, 1]]);
  });

  test('a ordem não muda a chave; quantidade diferente muda; vazio = ""', () => {
    const a = [{ adicionalId: 7, quantidade: 1 }, { adicionalId: 3, quantidade: 2 }];
    const b = [{ adicionalId: 3, quantidade: 2 }, { adicionalId: 7, quantidade: 1 }];
    assert.equal(chaveDosAdicionais(a), '3:2,7:1');
    assert.equal(chaveDosAdicionais(a), chaveDosAdicionais(b));
    assert.notEqual(chaveDosAdicionais(a), chaveDosAdicionais([{ adicionalId: 3, quantidade: 1 }, { adicionalId: 7, quantidade: 1 }]));
    assert.equal(chaveDosAdicionais(), '');
    assert.equal(chaveDosAdicionais(null), '');
  });
});

describe('mudarAdicional (botões − e +)', () => {
  test('+ põe, + soma até 10, − tira e 0 sai da lista', () => {
    let e = mudarAdicional([], bacon, +1);
    assert.deepEqual(e, [{ adicionalId: 3, nome: 'Bacon extra', precoCentavos: 300, quantidade: 1 }]);
    e = mudarAdicional(e, ovo, +1);
    e = mudarAdicional(e, bacon, +1);
    assert.equal(quantidadeDoAdicional(e, 3), 2);
    assert.equal(quantidadeDoAdicional(e, 7), 1);
    for (let i = 0; i < 20; i += 1) e = mudarAdicional(e, bacon, +1);
    assert.equal(quantidadeDoAdicional(e, 3), 10);
    e = mudarAdicional(e, ovo, -1);
    assert.equal(quantidadeDoAdicional(e, 7), 0);
    assert.deepEqual(e.map((a) => a.adicionalId), [3]);
    assert.deepEqual(mudarAdicional([], ovo, -1), [], '− sem nada não faz nada');
  });

  test('não passa de 20 adicionais diferentes; preço zero entra', () => {
    let e = [];
    for (let id = 1; id <= ADICIONAIS_POR_ITEM_MAX; id += 1) e = mudarAdicional(e, { id, nome: `A${id}`, precoCentavos: 100 }, +1);
    assert.equal(e.length, 20);
    assert.equal(mudarAdicional(e, { id: 99, nome: 'Mais um', precoCentavos: 100 }, +1), e);
    assert.equal(mudarAdicional(mudarAdicional(e, { id: 1, nome: 'A1', precoCentavos: 100 }, +1), molho, +1).length, 20);
    assert.equal(mudarAdicional([], molho, +1)[0].precoCentavos, 0);
  });
});

test('resumoDosAdicionais', () => {
  assert.equal(resumoDosAdicionais([{ nome: 'Bacon', quantidade: 2 }, { nome: 'Ovo', quantidade: 1 }]), '2x Bacon, 1x Ovo');
  assert.equal(resumoDosAdicionais([]), '');
  assert.equal(resumoDosAdicionais(undefined), '');
});
