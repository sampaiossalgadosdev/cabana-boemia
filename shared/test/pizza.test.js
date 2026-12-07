import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  chaveDaPizza,
  ehMontar,
  ehPizza,
  ehSabor,
  faixaDePreco,
  fracao,
  linhasDaPizza,
  podeEscolherSabor,
  precoDaPizza,
  problemaNaPizza,
  textoDaFaixa,
  tipoTravado,
  tituloDaPizza,
  valorDaPizza,
} from '../src/pizza.js';
import { agruparItens } from '../src/itens.js';

// Tamanhos do cardápio da Top Pizza (preço / borda).
const broto = { id: 1, nome: 'Broto', precoCentavos: 3500, fatias: 4, maxSabores: 1, bordaPrecoCentavos: 600, ativo: true };
const media = { id: 2, nome: 'Média', precoCentavos: 4500, fatias: 6, maxSabores: 2, bordaPrecoCentavos: 800, ativo: true };
const grande = { id: 3, nome: 'Grande', precoCentavos: 6500, fatias: 8, maxSabores: 2, bordaPrecoCentavos: 1000, ativo: true };
const gigante = { id: 4, nome: 'Gigante', precoCentavos: 8000, fatias: 12, maxSabores: 3, bordaPrecoCentavos: 1200, ativo: true };
const big = { id: 5, nome: 'Big', precoCentavos: 10000, fatias: 16, maxSabores: 4, bordaPrecoCentavos: 1600, ativo: true };
const tamanhos = [broto, media, grande, gigante, big];

const calabresa = { id: 10, nome: '06 · Calabresa', pizza: 'SALGADA' };
const portuguesa = { id: 11, nome: '17 · Portuguesa', pizza: 'SALGADA' };
const atum = { id: 12, nome: '03 · Atum', pizza: 'SALGADA' };
const bacon = { id: 13, nome: '04 · Bacon', pizza: 'SALGADA' };
const brigadeiro = { id: 20, nome: '62 · Brigadeiro', pizza: 'DOCE' };
const prestigio = { id: 21, nome: '63 · Prestígio', pizza: 'DOCE' };
const montar = { id: 30, nome: 'Monte sua pizza', pizza: 'MONTAR' };
const xBurger = { id: 40, nome: 'X-Burger', pizza: null };
const catupiry = { id: 1, nome: 'Catupiry', ativo: true };
const chocolate = { id: 2, nome: 'Chocolate ao leite', ativo: true };

describe('tipo do produto', () => {
  test('sabor salgado e doce são sabores; o Monte sua pizza é pizza mas não sabor', () => {
    assert.ok(ehSabor(calabresa) && ehSabor(brigadeiro));
    assert.ok(ehPizza(montar) && !ehSabor(montar) && ehMontar(montar));
    assert.ok(!ehPizza(xBurger) && !ehPizza(null));
  });
});

describe('preço por tamanho e borda por tamanho', () => {
  test('o preço é o do tamanho; salgada e doce custam igual', () => {
    assert.equal(precoDaPizza(broto), 3500);
    assert.equal(precoDaPizza(grande), 6500);
    assert.equal(precoDaPizza(big, null), 10000);
  });

  test('a borda custa o preço da borda daquele tamanho', () => {
    assert.equal(precoDaPizza(broto, catupiry), 3500 + 600);
    assert.equal(precoDaPizza(media, chocolate), 4500 + 800);
    assert.equal(precoDaPizza(grande, catupiry), 6500 + 1000);
    assert.equal(precoDaPizza(gigante, catupiry), 8000 + 1200);
    assert.equal(precoDaPizza(big, catupiry), 10000 + 1600);
  });

  test('valor da linha = (tamanho + borda) × quantidade', () => {
    assert.equal(valorDaPizza(grande, catupiry, 2), 15000);
    assert.equal(valorDaPizza(media, null, 3), 13500);
  });

  test('faixa de preço do card: do menor ao maior tamanho ativo', () => {
    assert.deepEqual(faixaDePreco(tamanhos), { minCentavos: 3500, maxCentavos: 10000 });
    assert.equal(textoDaFaixa(faixaDePreco(tamanhos)), 'R$ 35,00 a R$ 100,00');
    assert.deepEqual(faixaDePreco([{ ...broto, ativo: false }, media, grande]), { minCentavos: 4500, maxCentavos: 6500 });
    assert.equal(textoDaFaixa(faixaDePreco([media])), 'R$ 45,00', 'um tamanho só = um preço');
    assert.equal(faixaDePreco([]), null);
    assert.equal(textoDaFaixa(null), null);
    assert.equal(textoDaFaixa({ minCentavos: 3500, maxCentavos: 123456 }), 'R$ 35,00 a R$ 1.234,56');
  });
});

describe('texto da pizza (comanda, cupom, sacola)', () => {
  test('título com as fatias e frações iguais', () => {
    assert.equal(tituloDaPizza('Grande', 8), 'Pizza Grande (8 fatias)');
    assert.equal(tituloDaPizza('Mini', 1), 'Pizza Mini (1 fatia)');
    assert.equal(fracao(1), null);
    assert.equal(fracao(2), '1/2');
    assert.equal(fracao(4), '1/4');
    assert.deepEqual(
      linhasDaPizza({ sabores: [{ nome: 'Calabresa' }, { nome: 'Portuguesa' }], borda: 'Catupiry' }),
      ['1/2 Calabresa', '1/2 Portuguesa', 'Borda: Catupiry'],
    );
    assert.deepEqual(linhasDaPizza({ sabores: [{ nome: 'Calabresa' }], borda: null }), ['Calabresa']);
  });

  test('pizzas diferentes não se juntam na comanda; iguais sim', () => {
    const base = { produtoId: 30, nome: 'Pizza Grande (8 fatias)', precoUnitarioCentavos: 6500, quantidade: 1, totalCentavos: 6500 };
    const p1 = { ...base, id: 1, pizza: { tamanhoId: 3, sabores: [{ produtoId: 10 }, { produtoId: 11 }], bordaId: null } };
    const p2 = { ...base, id: 2, pizza: { tamanhoId: 3, sabores: [{ produtoId: 10 }, { produtoId: 11 }], bordaId: null } };
    const p3 = { ...base, id: 3, pizza: { tamanhoId: 3, sabores: [{ produtoId: 10 }, { produtoId: 12 }], bordaId: null } };
    const p4 = { ...base, id: 4, pizza: { tamanhoId: 3, sabores: [{ produtoId: 10 }, { produtoId: 11 }], bordaId: 1, bordaPrecoCentavos: 1000 } };
    const linhas = agruparItens([p1, p2, p3, p4]);
    assert.deepEqual(linhas.map((l) => l.quantidade), [2, 1, 1]);
    assert.notEqual(chaveDaPizza(p1.pizza), chaveDaPizza({ tamanhoId: 3, sabores: [10, 11], bordaId: 1, bordaPrecoCentavos: 1000 }));
    assert.equal(chaveDaPizza(p1.pizza), chaveDaPizza({ tamanhoId: 3, sabores: [10, 11], bordaId: null }), 'formato do corpo e da API');
    assert.equal(chaveDaPizza(null), '');
  });
});

describe('montagem: não mistura doce com salgado', () => {
  test('o tipo trava no primeiro sabor e volta quando não sobra nenhum', () => {
    assert.equal(tipoTravado([]), null);
    assert.equal(tipoTravado([calabresa]), 'SALGADA');
    assert.deepEqual(podeEscolherSabor([calabresa], brigadeiro, 2), { ok: false, motivo: 'TIPO' });
    assert.deepEqual(podeEscolherSabor([brigadeiro], calabresa, 2), { ok: false, motivo: 'TIPO' });
    assert.deepEqual(podeEscolherSabor([brigadeiro], prestigio, 2), { ok: true, motivo: null });
    assert.deepEqual(podeEscolherSabor([], brigadeiro, 2), { ok: true, motivo: null }, 'sem sabor, as duas voltam');
  });

  test('máximo do tamanho e sem repetir', () => {
    assert.deepEqual(podeEscolherSabor([calabresa, portuguesa], atum, 2), { ok: false, motivo: 'LIMITE' });
    assert.deepEqual(podeEscolherSabor([calabresa, portuguesa], atum, 3), { ok: true, motivo: null });
    assert.deepEqual(podeEscolherSabor([calabresa], calabresa, 3), { ok: false, motivo: 'REPETIDO' });
    assert.deepEqual(podeEscolherSabor([calabresa, portuguesa], atum, null), { ok: true, motivo: null }, 'sem tamanho, sem limite');
  });
});

describe('problemaNaPizza (validação da API)', () => {
  const tamanhosPorId = new Map(tamanhos.map((t) => [t.id, t]));
  const sabores = new Map([calabresa, portuguesa, atum, bacon, brigadeiro, prestigio, montar, xBurger].map((p) => [p.id, p]));
  const bordas = new Map([catupiry, chocolate].map((b) => [b.id, b]));
  const conferir = (produto, pizza) =>
    problemaNaPizza({
      produto,
      pizza,
      tamanho: pizza?.tamanhoId != null ? tamanhosPorId.get(pizza.tamanhoId) : null,
      sabores: (pizza?.sabores ?? []).map((id) => sabores.get(id)),
      borda: pizza?.bordaId != null ? bordas.get(pizza.bordaId) : null,
    });
  const codigo = (...a) => conferir(...a)?.codigo ?? null;

  test('válidas', () => {
    assert.equal(conferir(calabresa, { tamanhoId: 3, sabores: [10], bordaId: null }), null);
    assert.equal(conferir(montar, { tamanhoId: 3, sabores: [10, 11], bordaId: 1 }), null);
    assert.equal(conferir(montar, { tamanhoId: 5, sabores: [10, 11, 12, 13], bordaId: null }), null);
    assert.equal(conferir(montar, { tamanhoId: 2, sabores: [20, 21], bordaId: 2 }), null);
    assert.equal(conferir(montar, { tamanhoId: 1, sabores: [20], bordaId: 1 }), null, 'borda salgada em pizza doce vale');
    assert.equal(conferir(xBurger, undefined), null, 'produto comum sem pizza');
  });

  test('tamanho obrigatório, existente e ativo', () => {
    assert.equal(codigo(calabresa, undefined), 'PIZZA_INCOMPLETA');
    assert.equal(codigo(calabresa, { sabores: [10] }), 'PIZZA_INCOMPLETA');
    assert.equal(codigo(calabresa, { tamanhoId: 99, sabores: [10] }), 'TAMANHO_INDISPONIVEL');
    tamanhosPorId.set(9, { ...grande, id: 9, ativo: false });
    const p = conferir(calabresa, { tamanhoId: 9, sabores: [10] });
    assert.equal(p.codigo, 'TAMANHO_INDISPONIVEL');
    assert.equal(p.status, 409);
  });

  test('quantidade de sabores dentro do máximo do tamanho', () => {
    assert.equal(codigo(montar, { tamanhoId: 1, sabores: [10, 11] }), 'SABORES_DEMAIS');
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [10, 11, 12] }), 'SABORES_DEMAIS');
    assert.equal(codigo(montar, { tamanhoId: 4, sabores: [10, 11, 12] }), null);
    assert.equal(codigo(montar, { tamanhoId: 5, sabores: [10, 11, 12, 13, 20] }), 'SABORES_DEMAIS');
    assert.equal(conferir(montar, { tamanhoId: 3, sabores: [10, 11, 12] }).mensagem, 'A pizza Grande tem até 2 sabores');
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [] }), 'PIZZA_INCOMPLETA');
  });

  test('não mistura doce com salgado', () => {
    const p = conferir(montar, { tamanhoId: 3, sabores: [10, 20] });
    assert.equal(p.codigo, 'PIZZA_MISTURADA');
    assert.equal(p.status, 422);
    assert.equal(codigo(montar, { tamanhoId: 5, sabores: [20, 21, 10] }), 'PIZZA_MISTURADA');
  });

  test('sabor repetido, sabor que não é sabor e o card do sabor com outro sabor', () => {
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [10, 10] }), 'SABOR_REPETIDO');
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [10, 40] }), 'SABOR_INVALIDO', 'X-Burger não é sabor');
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [30] }), 'SABOR_INVALIDO', 'o Monte não é sabor');
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [10, 77] }), 'SABOR_INVALIDO', 'sabor de outra loja');
    assert.equal(codigo(calabresa, { tamanhoId: 3, sabores: [11] }), 'SABOR_INVALIDO');
    assert.equal(codigo(calabresa, { tamanhoId: 3, sabores: [10, 11] }), 'SABOR_INVALIDO');
  });

  test('borda existente e ativa', () => {
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [10], bordaId: 99 }), 'BORDA_INDISPONIVEL');
    bordas.set(5, { id: 5, nome: 'Cheddar', ativo: false });
    assert.equal(codigo(montar, { tamanhoId: 3, sabores: [10], bordaId: 5 }), 'BORDA_INDISPONIVEL');
  });

  test('produto comum com pizza no corpo', () => {
    assert.equal(codigo(xBurger, { tamanhoId: 3, sabores: [10] }), 'PIZZA_INVALIDA');
  });
});
