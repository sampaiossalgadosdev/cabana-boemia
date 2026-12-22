import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ajudaDoValor, diferencaNoHibrido, origemDaLinha, porCidade, semValor, textoDaDiferenca, textoDaTaxa } from '../src/lib/freteLoja.js';

const linha = (x) => ({ id: 1, cidadeId: 1, cidade: 'Abatiá', local: false, propria: false, taxaCentavos: 300, taxaTaakiCentavos: 300, ...x });

test('texto da taxa: valor, grátis e sem valor', () => {
  assert.equal(textoDaTaxa(500), 'R$ 5,00');
  assert.equal(textoDaTaxa(0), 'Grátis');
  assert.equal(textoDaTaxa(null), 'Sem valor');
});

test('origem da taxa: local, sem valor, da loja e do Taaki', () => {
  assert.equal(origemDaLinha(linha({ local: true, propria: true })), 'LOCAL');
  assert.equal(origemDaLinha(linha({ taxaCentavos: null, taxaTaakiCentavos: null })), 'SEM_VALOR');
  assert.equal(origemDaLinha(linha({ propria: true, taxaCentavos: 100 })), 'LOJA');
  assert.equal(origemDaLinha(linha()), 'TAAKI');
});

test('agrupa por cidade na ordem que veio', () => {
  const g = porCidade([linha({ id: 1 }), linha({ id: 2, cidadeId: 2, cidade: 'Ribeirão do Pinhal' }), linha({ id: 3 })]);
  assert.deepEqual(
    g.map((x) => [x.cidade, x.bairros.map((b) => b.id)]),
    [
      ['Abatiá', [1, 3]],
      ['Ribeirão do Pinhal', [2]],
    ],
  );
});

test('bairros sem valor (os locais não contam)', () => {
  const lista = [linha({ id: 1, taxaCentavos: null }), linha({ id: 2 }), linha({ id: 3, local: true, taxaCentavos: null })];
  assert.deepEqual(semValor(lista).map((b) => b.id), [1]);
});

test('diferença na loja híbrida: a loja cobre, sobra ou igual', () => {
  assert.equal(diferencaNoHibrido(linha({ taxaCentavos: 100, taxaTaakiCentavos: 300 })), 200);
  assert.equal(textoDaDiferenca(200), 'A loja cobre R$ 2,00');
  assert.equal(textoDaDiferenca(-500), 'Sobra R$ 5,00 para a loja');
  assert.equal(textoDaDiferenca(0), 'Igual');
  assert.equal(diferencaNoHibrido(linha({ taxaTaakiCentavos: null })), null);
  assert.equal(textoDaDiferenca(null), '—');
});

test('ajuda do valor com e sem o valor do Taaki', () => {
  assert.equal(ajudaDoValor(linha({ taxaTaakiCentavos: 300 })), 'Padrão do Taaki: R$ 3,00. Vale para pedidos novos.');
  assert.match(ajudaDoValor(linha({ taxaTaakiCentavos: null })), /não tem valor/);
});
