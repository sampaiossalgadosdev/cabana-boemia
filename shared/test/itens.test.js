import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { agruparItens, chaveDeAgrupamento } from '../src/itens.js';

const item = (id, produtoId, extra = {}) => ({
  id,
  produtoId,
  nome: `Produto ${produtoId}`,
  quantidade: 1,
  pesoGramas: null,
  precoUnitarioCentavos: 500,
  totalCentavos: 500,
  observacao: null,
  ...extra,
});

describe('agruparItens (exibição da comanda e da conta)', () => {
  test('mesmo produto, mesmo preço, sem observação e sem peso viram uma linha somada', () => {
    const linhas = agruparItens([item(1, 22), item(2, 7), item(3, 22), item(4, 22, { quantidade: 2, totalCentavos: 1000 })]);
    assert.deepEqual(
      linhas.map((l) => [l.produtoId, l.quantidade, l.totalCentavos, l.ids]),
      [
        [22, 4, 2000, [1, 3, 4]],
        [7, 1, 500, [2]],
      ],
      'na ordem do primeiro lançamento; ids do mais antigo para o mais novo',
    );
  });

  test('mesma observação agrupa; observação, peso ou preço diferente não agrupam', () => {
    const linhas = agruparItens([
      item(1, 22),
      item(2, 22, { observacao: 'sem gelo' }),
      item(3, 22, { observacao: 'sem gelo' }),
      item(4, 22, { precoUnitarioCentavos: 600, totalCentavos: 600 }),
      item(5, 30, { pesoGramas: 487, precoUnitarioCentavos: 5990, totalCentavos: 2917 }),
      item(6, 30, { pesoGramas: 487, precoUnitarioCentavos: 5990, totalCentavos: 2917 }),
      item(7, 22, { observacao: 'com gelo' }),
      item(8, 22),
    ]);
    assert.deepEqual(linhas.map((l) => l.ids), [[1, 8], [2, 3], [4], [5], [6], [7]]);
    assert.deepEqual(linhas.map((l) => l.quantidade), [2, 2, 1, 1, 1, 1]);
  });

  test('"4 X-Burger, 1 sem cebola": a unidade com observação sai da linha', () => {
    const linhas = agruparItens([item(1, 9), item(2, 9), item(3, 9, { observacao: 'sem cebola' }), item(4, 9)]);
    assert.deepEqual(linhas.map((l) => [l.quantidade, l.observacao, l.ids]), [
      [3, null, [1, 2, 4]],
      [1, 'sem cebola', [3]],
    ]);
  });

  test('chave: observação vazia = sem observação; peso não agrupa', () => {
    assert.equal(chaveDeAgrupamento(item(1, 22, { observacao: '' })), chaveDeAgrupamento(item(2, 22)));
    assert.notEqual(chaveDeAgrupamento(item(1, 22, { observacao: 'a' })), chaveDeAgrupamento(item(2, 22)));
    assert.equal(chaveDeAgrupamento(item(1, 30, { pesoGramas: 300 })), null);
  });

  test('não altera a lista recebida; vazia ou ausente devolve []', () => {
    const itens = [item(1, 22), item(2, 22)];
    agruparItens(itens);
    assert.equal(itens[0].quantidade, 1);
    assert.deepEqual(agruparItens([]), []);
    assert.deepEqual(agruparItens(), []);
  });
});

describe('agruparItens com adicionais', () => {
  const ad = (adicionalId, quantidade, precoUnitarioCentavos = 300) => ({ adicionalId, nome: `A${adicionalId}`, quantidade, precoUnitarioCentavos });
  test('mesmos adicionais (em qualquer ordem) agrupam; diferentes, não', () => {
    const linhas = agruparItens([
      item(1, 22, { adicionais: [ad(3, 2), ad(7, 1)] }),
      item(2, 22, { adicionais: [ad(7, 1), ad(3, 2)] }),
      item(3, 22, { adicionais: [ad(3, 1)] }),
      item(4, 22),
      item(5, 22, { adicionais: [] }),
      item(6, 22, { adicionais: [ad(3, 1, 400)] }),
    ]);
    assert.deepEqual(linhas.map((l) => l.ids), [[1, 2], [3], [4, 5], [6]], 'preço do snapshot diferente também separa');
  });

  test('extra: separa por mais um atributo só naquela tela (pago e não pago não se juntam)', () => {
    const itens = [item(1, 22, { pago: true }), item(2, 22), item(3, 22, { pago: true }), item(4, 22)];
    assert.deepEqual(agruparItens(itens).map((l) => l.ids), [[1, 2, 3, 4]], 'sem extra: como antes');
    assert.deepEqual(agruparItens(itens, { extra: (i) => Boolean(i.pago) }).map((l) => l.ids), [[1, 3], [2, 4]]);
  });
});

