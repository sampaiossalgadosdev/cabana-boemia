import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  avaliarInformes,
  avisoDoLancar,
  conferirNovasPendencias,
  estoquePrevisto,
  lerQuantidade,
  linhasBloqueadas,
  linhasDaJanela,
  motivoDoBloqueio,
  textosDaFaixa,
} from '../src/renderer/src/lib/insumos.js';

const pao = { id: 7, nome: 'Pão de lanche', estoque: 4, produtos: [{ id: 1, nome: 'X-Burguer' }, { id: 2, nome: 'X-Salada' }] };
const massa = { id: 9, nome: 'Massa de pizza', estoque: 2, produtos: [{ id: 3, nome: 'Pizza Calabresa' }] };
const situacao = {
  pendentes: [pao],
  marcados: [
    { id: 9, nome: 'Massa de pizza', estoque: 2, pendente: false },
    { id: 7, nome: 'Pão de lanche', estoque: 4, pendente: true },
  ],
};

describe('insumos do dia no PDV', () => {
  test('quantidade: só inteiro de 0 a 1.000.000; vazio = null', () => {
    assert.equal(lerQuantidade(' 30 '), 30);
    assert.equal(lerQuantidade('0'), 0);
    assert.equal(lerQuantidade(''), null);
    assert.ok(Number.isNaN(lerQuantidade('1,5')));
    assert.ok(Number.isNaN(lerQuantidade('-2')));
    assert.ok(Number.isNaN(lerQuantidade('abc')));
    assert.ok(Number.isNaN(lerQuantidade('1000001')));
  });

  test('prévia do estoque: substituir define, somar adiciona, sem tipo ou quantidade = null', () => {
    assert.equal(estoquePrevisto(4, 'SUBSTITUIR', 30), 30);
    assert.equal(estoquePrevisto(4, 'SOMAR', 30), 34);
    assert.equal(estoquePrevisto(4, null, 30), null);
    assert.equal(estoquePrevisto(4, 'SOMAR', null), null);
    assert.equal(estoquePrevisto(4, 'SOMAR', NaN), null);
  });

  test('linhas: pendência só os pendentes; atualizar todos os marcados, pendentes primeiro', () => {
    assert.deepEqual(linhasDaJanela(situacao, 'pendencia').map((l) => l.id), [7]);
    const todas = linhasDaJanela(situacao, 'atualizar');
    assert.deepEqual(todas.map((l) => [l.id, l.pendente]), [[7, true], [9, false]]);
    assert.equal(todas[0].produtos.length, 2);
    assert.deepEqual(todas[1].produtos, []);
    // Sem `marcados` (API antiga): o pendente aparece assim mesmo.
    assert.deepEqual(linhasDaJanela({ pendentes: [pao] }, 'atualizar').map((l) => l.id), [7]);
    assert.deepEqual(linhasDaJanela(null, 'atualizar'), []);
  });

  test('pendência: todas as linhas obrigatórias; confirma só com tipo e quantidade em todas', () => {
    const linhas = linhasDaJanela({ pendentes: [pao, massa] }, 'pendencia');
    let r = avaliarInformes(linhas, {}, 'pendencia');
    assert.equal(r.pode, false);
    assert.deepEqual(r.incompletas, [7, 9]);
    r = avaliarInformes(linhas, { 7: { tipo: 'SUBSTITUIR', quantidade: '30' } }, 'pendencia');
    assert.equal(r.pode, false);
    assert.deepEqual(r.incompletas, [9]);
    r = avaliarInformes(linhas, { 7: { tipo: 'SUBSTITUIR', quantidade: '30' }, 9: { tipo: 'SOMAR', quantidade: '0' } }, 'pendencia');
    assert.equal(r.pode, true);
    assert.deepEqual(r.informes, [
      { insumoId: 7, tipo: 'SUBSTITUIR', quantidade: 30 },
      { insumoId: 9, tipo: 'SOMAR', quantidade: 0 },
    ]);
  });

  test('atualizar: linha em branco é ignorada, basta uma; linha pela metade trava e é destacada', () => {
    const linhas = linhasDaJanela(situacao, 'atualizar');
    assert.match(avaliarInformes(linhas, {}, 'atualizar').motivo, /pelo menos um/);
    const ok = avaliarInformes(linhas, { 9: { tipo: 'SOMAR', quantidade: '10' } }, 'atualizar');
    assert.equal(ok.pode, true);
    assert.deepEqual(ok.informes, [{ insumoId: 9, tipo: 'SOMAR', quantidade: 10 }]);
    const semQuantidade = avaliarInformes(linhas, { 9: { tipo: 'SOMAR', quantidade: '10' }, 7: { tipo: 'SOMAR' } }, 'atualizar');
    assert.equal(semQuantidade.pode, false);
    assert.deepEqual(semQuantidade.incompletas, [7]);
    const semTipo = avaliarInformes(linhas, { 9: { quantidade: '10' } }, 'atualizar');
    assert.deepEqual(semTipo.incompletas, [9]);
    const invalida = avaliarInformes(linhas, { 9: { tipo: 'SOMAR', quantidade: '1,5' } }, 'atualizar');
    assert.deepEqual(invalida.incompletas, [9]);
    assert.equal(avaliarInformes([], {}, 'atualizar').pode, false);
  });

  test('faixa: um texto por insumo, singular e plural', () => {
    assert.deepEqual(textosDaFaixa([pao, massa]), [
      'Pão de lanche não informado: X-Burguer e X-Salada bloqueados no app e no PDV',
      'Massa de pizza não informado: Pizza Calabresa bloqueado no app e no PDV',
    ]);
    assert.deepEqual(textosDaFaixa([]), []);
  });

  test('reabrir sozinha: só com um pendente que não estava na lista anterior', () => {
    let r = conferirNovasPendencias(new Set(), [pao]);
    assert.equal(r.abrir, true);
    r = conferirNovasPendencias(r.vistos, [pao]);
    assert.equal(r.abrir, false, 'o mesmo pendente não reabre depois de fechada');
    r = conferirNovasPendencias(r.vistos, [pao, massa]);
    assert.equal(r.abrir, true, 'apareceu a massa');
    r = conferirNovasPendencias(r.vistos, [massa]);
    assert.equal(r.abrir, false, 'o pão foi informado');
    r = conferirNovasPendencias(r.vistos, [massa, pao]);
    assert.equal(r.abrir, true, 'o pão voltou a ficar pendente');
    assert.equal(conferirNovasPendencias(new Set(), []).abrir, false);
  });

  test('bloqueio do produto e das linhas do novo pedido', () => {
    const bloqueado = { id: 1, bloqueado: true, bloqueadoPorInsumo: [{ id: 7, nome: 'Pão de lanche' }] };
    assert.equal(motivoDoBloqueio(bloqueado), 'Falta informar: Pão de lanche');
    assert.equal(motivoDoBloqueio({ id: 1, bloqueado: false }), null);
    assert.equal(motivoDoBloqueio({ id: 1 }), null);
    const porId = new Map([[1, bloqueado], [2, { id: 2, bloqueado: false }]]);
    const r = linhasBloqueadas([{ chave: 'a', produtoId: 1 }, { chave: 'b', produtoId: 2 }, { chave: 'c', produtoId: 99 }], porId);
    assert.deepEqual([...r], [['a', 'Bloqueado · falta informar Pão de lanche']]);
  });

  test('Lançar: explicação com os itens bloqueados; nenhum = pode lançar', () => {
    const linhas = [{ chave: 'a', nome: 'X-Burguer' }, { chave: 'b', nome: 'Coca' }, { chave: 'c', nome: 'X-Burguer' }];
    assert.equal(avisoDoLancar(linhas, new Map()), null);
    assert.equal(
      avisoDoLancar(linhas, new Map([['a', 'x'], ['c', 'x']])),
      'Remova o item bloqueado para lançar (X-Burguer): falta informar o estoque de hoje.',
    );
    assert.match(avisoDoLancar([...linhas, { chave: 'd', nome: 'X-Salada' }], new Map([['a', 'x'], ['d', 'x']])), /os itens bloqueados para lançar \(X-Burguer e X-Salada\)/);
  });
});
