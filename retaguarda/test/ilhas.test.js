import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alternar, ilhaDoProduto, resumoDaImpressora, textoDaIlha } from '../src/lib/ilhas.js';

describe('ilhas de impressão (retaguarda)', () => {
  const ilhas = [
    { id: 1, nome: 'Cozinha', padrao: true, ativa: true },
    { id: 2, nome: 'Pastel', padrao: false, ativa: true },
    { id: 3, nome: 'Lanche', padrao: false, ativa: false },
  ];
  const categorias = [{ id: 10, ilhaId: 2 }, { id: 11, ilhaId: null }, { id: 12, ilhaId: 3 }];

  test('ilha do produto: própria > categoria > padrão (desativada é pulada)', () => {
    assert.deepEqual(textoDaIlha(ilhaDoProduto({ ilhaId: 2, categoria: { id: 11 } }, categorias, ilhas)), 'Pastel');
    assert.deepEqual(textoDaIlha(ilhaDoProduto({ ilhaId: null, categoria: { id: 10 } }, categorias, ilhas)), 'Pastel (da categoria)');
    assert.deepEqual(textoDaIlha(ilhaDoProduto({ ilhaId: null, categoria: { id: 11 } }, categorias, ilhas)), 'Cozinha (padrão)');
    assert.deepEqual(textoDaIlha(ilhaDoProduto({ ilhaId: 3, categoria: { id: 12 } }, categorias, ilhas)), 'Cozinha (padrão)');
  });

  test('resumo da impressora da ilha', () => {
    assert.equal(resumoDaImpressora(null), 'Sai na impressora principal');
    assert.equal(resumoDaImpressora({ tipo: 'REDE', ip: '192.168.0.50', porta: 9100 }), 'Rede · 192.168.0.50:9100');
    assert.equal(resumoDaImpressora({ tipo: 'USB', nomeWindows: 'EPSON' }), 'USB · EPSON');
  });

  test('marcar em lote', () => {
    assert.deepEqual(alternar([1, 2], 2), [1]);
    assert.deepEqual(alternar([1], 3), [1, 3]);
  });

  test('aba "Ilhas de impressão" no menu da loja, depois de Adicionais', () => {
    const rotas = readFileSync(new URL('../src/lib/rotas.js', import.meta.url), 'utf8');
    assert.match(rotas, /caminho: 'adicionais'[^\n]*\n\s*\{ caminho: 'ilhas', titulo: 'Ilhas de impressão' \}/);
  });
});
