import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DESTINO_PRINCIPAL, chaveDaIlha, destinoDoTrabalho, ilhaDoProduto, ilhasDasOrdens, ilhasDosDocumentos, itensDaIlha, itensPorIlha, outrasIlhas } from '../src/ilhas.js';

describe('ilhas.js', () => {
  const ilhas = { ativas: [1, 2, 3], padraoId: 1 };

  test('ilha do produto: a dele, senão a da categoria, senão a padrão', () => {
    assert.equal(ilhaDoProduto({ ilhaId: 2, categoriaIlhaId: 3 }, ilhas), 2);
    assert.equal(ilhaDoProduto({ ilhaId: null, categoriaIlhaId: 3 }, ilhas), 3);
    assert.equal(ilhaDoProduto({ ilhaId: null, categoriaIlhaId: null }, ilhas), 1);
    assert.equal(ilhaDoProduto({}, ilhas), 1);
  });

  test('ilha desativada é pulada (vale a seguinte)', () => {
    assert.equal(ilhaDoProduto({ ilhaId: 9, categoriaIlhaId: 3 }, ilhas), 3);
    assert.equal(ilhaDoProduto({ ilhaId: 9, categoriaIlhaId: 8 }, ilhas), 1);
  });

  test('loja sem ilha padrão: null', () => {
    assert.equal(ilhaDoProduto({}, { ativas: [] }), null);
  });

  test('documentos: só ilhas com impressora própria e com item, sem repetir, em ordem', () => {
    const itens = [{ ilhaId: 3 }, { ilhaId: 2 }, { ilhaId: 3 }, { ilhaId: 1 }, { ilhaId: null }];
    assert.deepEqual(ilhasDosDocumentos(itens, [2, 3]), [2, 3]);
    assert.deepEqual(ilhasDosDocumentos(itens, new Set([3])), [3]);
  });

  test('loja com uma impressora só (nenhuma ilha com impressora própria): nenhum documento a mais', () => {
    assert.deepEqual(ilhasDosDocumentos([{ ilhaId: 1 }, { ilhaId: 1 }], []), []);
  });

  test('item cancelado não gera documento', () => {
    assert.deepEqual(ilhasDosDocumentos([{ ilhaId: 2, canceladoEm: new Date() }], [2]), []);
  });

  test('itens da ilha', () => {
    const itens = [{ id: 1, ilhaId: 2 }, { id: 2, ilhaId: 3 }, { id: 3, ilhaId: 2 }];
    assert.deepEqual(itensDaIlha(itens, 2).map((i) => i.id), [1, 3]);
  });

  test('destino: sem ilha = principal; ilha com impressora = a dela', () => {
    assert.deepEqual(destinoDoTrabalho({ ilha: null }, [2]), { chave: DESTINO_PRINCIPAL, naPrincipal: false });
    assert.deepEqual(destinoDoTrabalho({ ilha: { id: 2 } }, [2]), { chave: chaveDaIlha(2), naPrincipal: false });
  });

  test('destino: impressora da ilha removida ou botão "Imprimir na principal" = principal com destaque', () => {
    assert.deepEqual(destinoDoTrabalho({ ilha: { id: 2 } }, []), { chave: DESTINO_PRINCIPAL, naPrincipal: true });
    assert.deepEqual(destinoDoTrabalho({ ilha: { id: 2 }, naPrincipal: true }, [2]), { chave: DESTINO_PRINCIPAL, naPrincipal: true });
  });
});

describe('ilhas.js: ordem de produção', () => {
  const itens = [{ ilhaId: 1 }, { ilhaId: 2 }, { ilhaId: 3, canceladoEm: new Date() }, { ilhaId: null }];

  test('opção desligada: só as ilhas com impressora própria recebem a OP', () => {
    assert.deepEqual(ilhasDasOrdens(itens, { comImpressora: [2], padraoId: 1 }), [2]);
    assert.deepEqual(ilhasDasOrdens(itens, { comImpressora: [], padraoId: 1 }), [], 'uma impressora só: nenhuma OP');
  });

  test('opção ligada (ou salão): toda ilha com item recebe; item sem ilha conta na padrão; cancelado não', () => {
    assert.deepEqual(ilhasDasOrdens(itens, { comImpressora: [2], todas: true, padraoId: 1 }), [1, 2]);
    assert.deepEqual(ilhasDasOrdens([{ ilhaId: null }], { comImpressora: [], todas: true, padraoId: 7 }), [7]);
    assert.deepEqual(ilhasDasOrdens([{ ilhaId: null }], { comImpressora: [], todas: true }), [], 'sem padrão: nada');
  });

  test('itens por ilha, em ordem de id', () => {
    const mapa = itensPorIlha([{ id: 1, ilhaId: 3 }, { id: 2, ilhaId: null }, { id: 3, ilhaId: 3 }], 1);
    assert.deepEqual([...mapa.keys()], [1, 3]);
    assert.deepEqual(mapa.get(3).map((i) => i.id), [1, 3]);
  });

  test('outras ilhas do rodapé: sem a própria, sem repetir, só as com nome', () => {
    const nomes = new Map([[1, 'Cozinha'], [2, 'Lanche'], [3, 'Pastel']]);
    const lista = [{ ilhaId: 3 }, { ilhaId: 2 }, { ilhaId: 2 }, { ilhaId: null }, { ilhaId: 9 }];
    assert.deepEqual(outrasIlhas(3, lista, nomes, 1), ['Cozinha', 'Lanche']);
    assert.deepEqual(outrasIlhas(2, [{ ilhaId: 2 }], nomes), []);
  });
});
