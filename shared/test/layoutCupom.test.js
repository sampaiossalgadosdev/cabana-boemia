import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { criarLayout, larguraDaLinha, layoutParaTexto, quebrar, semAcentos, limparTexto } from '../src/layoutCupom.js';

const larguraCerta = (linhas, colunas) => {
  for (const l of linhas) assert.equal(l.texto.length, larguraDaLinha(l, colunas), `largura de "${l.texto}"`);
};

describe('layoutCupom', () => {
  test('quebra por palavra, nunca no meio (só palavra maior que a linha é cortada)', () => {
    assert.deepEqual(quebrar('KARINA WILSON VITOR JOAQUIM', 12), ['KARINA', 'WILSON VITOR', 'JOAQUIM']);
    assert.deepEqual(quebrar('ABCDEFGHIJKLMN', 5), ['ABCDE', 'FGHIJ', 'KLMN']);
    // largura diferente na primeira linha (rótulo na frente)
    assert.deepEqual(quebrar('UM DOIS TRES QUATRO', (i) => (i === 0 ? 7 : 20)), ['UM DOIS', 'TRES QUATRO']);
    assert.deepEqual(quebrar('', 10), []);
  });

  test('rótulo: valor longo continua na margem esquerda, sem recuo', () => {
    const l = criarLayout(32);
    l.rotulo('Endereço:', 'RUA CORONEL JOAQUIM PEDRO DE OLIVEIRA, 1234 - CASA DOS FUNDOS', { negrito: true });
    larguraCerta(l.linhas, 32);
    assert.deepEqual(l.linhas.map((x) => x.texto.trimEnd()), [
      'Endereço: RUA CORONEL JOAQUIM',
      'PEDRO DE OLIVEIRA, 1234 - CASA',
      'DOS FUNDOS',
    ]);
    assert.ok(l.linhas.every((x) => x.negrito));
  });

  test('tabela: nome longo não empurra as colunas de valor; continuação com recuo de 2', () => {
    const l = criarLayout(48);
    l.tabela('1 x ', 'PORÇÃO DE BATATA FRITA COM CHEDDAR E BACON (GRANDE)', ['1.234,56', '1.234,56'], { larguras: [9, 9] });
    larguraCerta(l.linhas, 48);
    const [a, b] = l.linhas.map((x) => x.texto);
    assert.ok(a.endsWith(' 1.234,56  1.234,56'), a);
    assert.ok(a.startsWith('1 x PORÇÃO DE BATATA FRITA'));
    assert.ok(b.startsWith('  COM CHEDDAR'), b);
    assert.ok(!/\d/.test(b), 'valor não vai para a continuação');
  });

  test('tabela em 58 mm: um valor só; sem espaço para o nome, o valor desce', () => {
    const l = criarLayout(32);
    l.tabela('2 x ', 'X-BACON', ['62,00'], { larguras: [9] });
    assert.equal(l.linhas[0].texto, '2 x X-BACON'.padEnd(23) + '    62,00');
    const m = criarLayout(32);
    m.tabela('0,455 kg x ', 'PRATO', ['99.999,99'], { larguras: [9], minimo: 8 });
    larguraCerta(m.linhas, 32);
    assert.equal(m.linhas.length, 1, 'cabe com 8 ou mais caracteres de nome');
    const n = criarLayout(32);
    n.tabela('10,000 kg x ', 'PRATO POR KG', ['99.999,99'], { larguras: [9], minimo: 12 });
    larguraCerta(n.linhas, 32);
    assert.equal(n.linhas.at(-1).texto.trim(), '99.999,99');
  });

  test('esquerda e direita com valores grandes', () => {
    const l = criarLayout(32);
    l.esqDir('Total geral', 'R$ 1.234,56', { negrito: true });
    l.esqDir('Taxa de entrega de um bairro com nome enorme', 'R$ 12.345,67');
    larguraCerta(l.linhas, 32);
    assert.equal(l.linhas[0].texto, 'Total geral          R$ 1.234,56');
    assert.ok(l.linhas.at(-1).texto.endsWith('R$ 12.345,67'));
  });

  test('grande (metade das colunas), pequena (4/3) e alto (largura normal)', () => {
    const l = criarLayout(32);
    l.grande('COMANDA MARIA APARECIDA DOS SANTOS').pequeno('Data e hora do pedido: 14/11/2026 20:15').centro('COBRAR: R$ 1.234,56', { alto: true, negrito: true });
    larguraCerta(l.linhas, 32);
    assert.ok(l.linhas.filter((x) => x.grande).every((x) => x.texto.length === 16));
    assert.equal(l.linhas.find((x) => x.pequeno).texto.length, 42);
    assert.equal(l.linhas.filter((x) => x.pequeno).length, 1, 'cabe numa linha pequena de 42');
  });

  test('acentos contam como um caractere e ficam no texto; semAcentos tira só o acento', () => {
    const l = criarLayout(48);
    l.esqDir('Endereço: Abatiá', 'Grátis');
    larguraCerta(l.linhas, 48);
    assert.match(l.linhas[0].texto, /Abatiá/);
    assert.equal(semAcentos('Ação À VISTA - Abatiá · São João ü Ç'), 'Acao A VISTA - Abatia - Sao Joao u C');
    assert.equal(limparTexto('“bem” passado 🍔'), '"bem" passado');
  });

  test('texto puro centraliza grande e pequena centralizadas na largura do papel', () => {
    const l = criarLayout(32);
    l.grande('CANCELADO', { alinhar: 'centro' }).grande('DELIVERY #6').pequeno('Ticket', { alinhar: 'centro' });
    assert.equal(layoutParaTexto(l.linhas, 32), `           CANCELADO\nDELIVERY #6\n             Ticket\n`);
  });
});
