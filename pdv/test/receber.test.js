import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  ajustarSelecao,
  alternarLinha,
  alternarParte,
  avaliarRecebido,
  definirNaLinha,
  divisaoDesfazivel,
  linhasParaReceber,
  marcadasNaLinha,
  paraReceber,
  resumoDoPagamento,
  selecaoInicial,
  selecaoVaziaDe,
  textoDasUnidades,
  todosNaoPagos,
  valorDaSelecao,
} from '../src/renderer/src/lib/receber.js';
import { extraDaComanda, idParaDividir, linhasDaComanda, opcoesDoItem, seloDePagamento } from '../src/renderer/src/lib/salao.js';

const item = (id, produtoId, nome, total, extra = {}) => ({
  id, produtoId, nome, quantidade: 1, pesoGramas: null, precoUnitarioCentavos: total, totalCentavos: total,
  observacao: null, adicionais: [], recebimentoId: null, partes: [], ...extra,
});

/** Mesa: 4 Coca lata (2 pagas no Pix), Coca 2L dividida em 3 (uma parte paga), X-Burger, água grátis. */
const comanda = {
  itens: [
    item(1, 10, 'Coca lata', 600, { recebimentoId: 50 }),
    item(2, 10, 'Coca lata', 600),
    item(3, 10, 'Coca lata', 600, { recebimentoId: 50 }),
    item(4, 10, 'Coca lata', 600),
    item(5, 11, 'Coca 2L', 1400, {
      partes: [
        { id: 91, numero: 1, partes: 3, valorCentavos: 467, recebimentoId: 51 },
        { id: 92, numero: 2, partes: 3, valorCentavos: 467, recebimentoId: null },
        { id: 93, numero: 3, partes: 3, valorCentavos: 466, recebimentoId: null },
      ],
    }),
    item(6, 12, 'X-Burger', 2500),
    item(7, 13, 'Água da casa', 0),
  ],
  recebimentos: [
    { id: 50, formaPagamento: 'PIX', valorCentavos: 1200, desfeitoEm: null },
    { id: 51, formaPagamento: 'DINHEIRO', valorCentavos: 467, desfeitoEm: null },
    { id: 49, formaPagamento: 'CREDITO', valorCentavos: 600, desfeitoEm: '2026-11-29T20:00:00Z' },
  ],
};

describe('tela Receber', () => {
  test('linhas: pagas à parte (com a forma), dividida sozinha com as partes, grátis à parte', () => {
    const linhas = linhasParaReceber(comanda);
    assert.deepEqual(
      linhas.map((l) => [l.tipo, l.nome, l.ids, l.forma ?? null]),
      [
        ['pago', 'Coca lata', [1, 3], 'PIX'],
        ['aberto', 'Coca lata', [2, 4], null],
        ['dividido', 'Coca 2L', [5], null],
        ['aberto', 'X-Burger', [6], null],
        ['gratis', 'Água da casa', [7], null],
      ],
    );
    const coca2l = linhas.find((l) => l.tipo === 'dividido');
    assert.deepEqual(coca2l.partes.map((pt) => [pt.id, pt.pago, pt.forma]), [[91, true, 'DINHEIRO'], [92, false, null], [93, false, null]]);
    assert.equal(divisaoDesfazivel(coca2l), false, 'tem parte paga');
  });

  test('Total, Pago e Falta (o desfeito não conta)', () => {
    assert.deepEqual(resumoDoPagamento(comanda), { totalCentavos: 6300, pagoCentavos: 1667, faltaCentavos: 4633, quitada: false });
  });

  test('abre com tudo marcado só quando nada foi pago; "Selecionar todos os não pagos" e "Limpar seleção"', () => {
    const linhas = linhasParaReceber(comanda);
    assert.ok(selecaoVaziaDe(selecaoInicial(comanda, linhas)), 'já houve pagamento: nada marcado');
    const nova = { itens: comanda.itens.map((i) => ({ ...i, recebimentoId: null, partes: [] })), recebimentos: [] };
    const sel = selecaoInicial(nova, linhasParaReceber(nova));
    assert.equal(valorDaSelecao(nova, sel), 6300, 'tudo marcado: o total da mesa');
    const todos = todosNaoPagos(linhas);
    assert.deepEqual(paraReceber(todos), { itemIds: [2, 4, 6], parteIds: [92, 93] });
    assert.equal(valorDaSelecao(comanda, todos), 4633, 'selecionar todos = o que falta');
  });

  test('linha agrupada: receber só algumas unidades (as mais antigas primeiro), caixa alterna', () => {
    const [, cocas] = linhasParaReceber(comanda);
    let sel = definirNaLinha(todosNaoPagos([]), cocas, 1);
    assert.deepEqual(paraReceber(sel).itemIds, [2]);
    assert.equal(textoDasUnidades(marcadasNaLinha(cocas, sel), cocas.ids.length), '1 de 2');
    sel = definirNaLinha(sel, cocas, 5);
    assert.deepEqual(paraReceber(sel).itemIds, [2, 4], 'não passa do que a linha tem');
    sel = alternarLinha(sel, cocas);
    assert.equal(marcadasNaLinha(cocas, sel), 0);
    sel = alternarLinha(sel, cocas);
    assert.equal(marcadasNaLinha(cocas, sel), 2);
    sel = alternarParte(alternarParte(sel, 93), 92);
    assert.equal(valorDaSelecao(comanda, sel), 1200 + 466 + 467);
    sel = alternarParte(sel, 93);
    assert.deepEqual(paraReceber(sel).parteIds, [92]);
  });

  test('comanda mudou: o que foi pago ou removido sai da seleção', () => {
    const sel = todosNaoPagos(linhasParaReceber(comanda));
    const depois = {
      ...comanda,
      itens: comanda.itens
        .filter((i) => i.id !== 6)
        .map((i) => (i.id === 2 ? { ...i, recebimentoId: 52 } : i.id === 5 ? { ...i, partes: i.partes.map((pt) => ({ ...pt, recebimentoId: 52 })) } : i)),
    };
    assert.deepEqual(paraReceber(ajustarSelecao(sel, linhasParaReceber(depois))), { itemIds: [4], parteIds: [] });
  });

  test('dinheiro: "valor recebido" opcional para o troco; menor que o valor = erro; outras formas não têm troco', () => {
    assert.deepEqual(avaliarRecebido('DINHEIRO', '', 1667), { trocoParaCentavos: null, trocoCentavos: null, erro: null });
    assert.deepEqual(avaliarRecebido('DINHEIRO', '20', 1667), { trocoParaCentavos: 2000, trocoCentavos: 333, erro: null });
    assert.deepEqual(avaliarRecebido('DINHEIRO', 'R$ 16,67', 1667), { trocoParaCentavos: null, trocoCentavos: 0, erro: null });
    assert.match(avaliarRecebido('DINHEIRO', '10', 1667).erro, /menor/);
    assert.equal(avaliarRecebido('DINHEIRO', 'abc', 1667).erro, 'Valor inválido');
    assert.deepEqual(avaliarRecebido('PIX', '50', 1667), { trocoParaCentavos: null, trocoCentavos: null, erro: null });
  });
});

describe('comanda: linhas pagas e divididas, menu do item', () => {
  test('a comanda não junta pago com não pago; a dividida fica sozinha; selo da linha', () => {
    const linhas = linhasDaComanda(comanda.itens);
    assert.deepEqual(linhas.map((l) => [l.nome, l.ids, seloDePagamento(l)]), [
      ['Coca lata', [1, 3], 'Pago'],
      ['Coca lata', [2, 4], null],
      ['Coca 2L', [5], 'Dividida em 3 · 1 paga'],
      ['X-Burger', [6], null],
      ['Água da casa', [7], null],
    ]);
    assert.equal(extraDaComanda(item(9, 1, 'x', 100)), '');
    assert.equal(seloDePagamento({ partes: [{ recebimentoId: null }, { recebimentoId: null }] }), 'Dividida em 2');
    assert.equal(seloDePagamento({ partes: [{ recebimentoId: 1 }, { recebimentoId: 2 }] }), 'Pago');
  });

  test('menu do salão: pago = nenhuma opção; dividida = observação, desfazer e remover; senão com "Dividir em partes…"', () => {
    const [paga, aberta, dividida] = linhasDaComanda(comanda.itens);
    assert.deepEqual(opcoesDoItem(paga, { salao: true }), []);
    assert.deepEqual(opcoesDoItem(dividida, { salao: true }), [], 'dividida com parte paga também trava');
    const semPaga = linhasDaComanda([item(5, 11, 'Coca 2L', 1400, { partes: [{ id: 1, recebimentoId: null }, { id: 2, recebimentoId: null }] })])[0];
    assert.deepEqual(opcoesDoItem(semPaga, { salao: true }).map((o) => o.id), ['observacao', 'desfazerDivisao', 'remover']);
    assert.deepEqual(opcoesDoItem(aberta, { salao: true }).map((o) => o.id), ['observacao', 'quantidade', 'dividir', 'remover']);
    assert.equal(idParaDividir(aberta), 4, 'a unidade mais recente da linha');
    // Delivery (sem `salao`): como antes, sem "Dividir".
    assert.deepEqual(opcoesDoItem(aberta).map((o) => o.id), ['observacao', 'quantidade', 'remover']);
    assert.ok(!opcoesDoItem(item(8, 1, 'Grátis', 0), { salao: true }).some((o) => o.id === 'dividir'));
  });
});
