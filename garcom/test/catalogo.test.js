import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ehCampoDeTexto, seguirTeclado } from '../src/lib/teclado.js';
import { adicionar, bloqueiosDaSacola, chaveDaLinha, motivoDoBloqueio, textoEnviarCozinha } from '../src/lib/sacola.js';

describe('rodapé do catálogo', () => {
  test('"Enviar à cozinha (N itens)"', () => {
    assert.equal(textoEnviarCozinha(1), 'Enviar à cozinha (1 item)');
    assert.equal(textoEnviarCozinha(3), 'Enviar à cozinha (3 itens)');
  });

  test('campo que abre o teclado de texto', () => {
    const el = (tagName, extra = {}) => ({ tagName, ...extra });
    assert.equal(ehCampoDeTexto(el('INPUT', { type: 'search' })), true);
    assert.equal(ehCampoDeTexto(el('INPUT', { type: 'email' })), true);
    assert.equal(ehCampoDeTexto(el('INPUT', {})), true, 'sem type = texto');
    assert.equal(ehCampoDeTexto(el('TEXTAREA')), true);
    assert.equal(ehCampoDeTexto(el('DIV', { isContentEditable: true })), true);
    for (const type of ['checkbox', 'radio', 'button', 'submit', 'range']) assert.equal(ehCampoDeTexto(el('INPUT', { type })), false, type);
    assert.equal(ehCampoDeTexto(el('INPUT', { type: 'text', readOnly: true })), false);
    assert.equal(ehCampoDeTexto(el('INPUT', { type: 'text', disabled: true })), false);
    assert.equal(ehCampoDeTexto(el('BUTTON')), false);
    assert.equal(ehCampoDeTexto(null), false);
  });

  test('teclado aberto = data-teclado no <html> (os rodapés fixos somem); some quando o foco sai', async () => {
    const ouvintes = new Map();
    const attrs = new Map();
    const doc = {
      activeElement: { tagName: 'BODY' },
      documentElement: { setAttribute: (k, v) => attrs.set(k, v), removeAttribute: (k) => attrs.delete(k) },
      addEventListener: (n, f) => ouvintes.set(n, f),
      removeEventListener: (n) => ouvintes.delete(n),
    };
    const parar = seguirTeclado(doc);
    assert.equal(attrs.has('data-teclado'), false);
    doc.activeElement = { tagName: 'INPUT', type: 'search' };
    ouvintes.get('focusin')();
    assert.equal(attrs.get('data-teclado'), 'aberto');
    doc.activeElement = { tagName: 'BODY' };
    ouvintes.get('focusout')();
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(attrs.has('data-teclado'), false);
    parar();
    assert.equal(ouvintes.size, 0);
    assert.doesNotThrow(() => seguirTeclado({})());
  });
});

describe('bloqueio por insumo do dia no garçom', () => {
  const bloqueado = { id: 1, nome: 'X-Burguer', bloqueado: true, bloqueadoPorInsumo: [{ id: 7, nome: 'Pão de lanche' }, { id: 9, nome: 'Queijo' }] };
  const livre = { id: 2, nome: 'Coca', bloqueado: false, bloqueadoPorInsumo: [] };
  const cardapio = { categorias: [{ id: 1, produtos: [bloqueado, livre] }] };

  test('motivo do produto bloqueado; livre = null', () => {
    assert.equal(motivoDoBloqueio(bloqueado), 'Falta informar Pão de lanche e Queijo');
    assert.equal(motivoDoBloqueio(livre), null);
    assert.equal(motivoDoBloqueio(undefined), null);
  });

  test('linhas da sacola com produto bloqueado agora; voltam ao normal com o cardápio novo', () => {
    let sacola = adicionar([], { produtoId: 1, nome: 'X-Burguer', precoCentavos: 1000, quantidade: 2 });
    sacola = adicionar(sacola, { produtoId: 2, nome: 'Coca', precoCentavos: 500, quantidade: 1 });
    sacola = adicionar(sacola, { produtoId: 99, nome: 'De outro turno', precoCentavos: 500, quantidade: 1 });
    const r = bloqueiosDaSacola(sacola, cardapio);
    assert.deepEqual([...r], [[chaveDaLinha(sacola[0]), 'Bloqueado · falta informar Pão de lanche e Queijo']]);
    const liberado = { categorias: [{ id: 1, produtos: [{ ...bloqueado, bloqueado: false, bloqueadoPorInsumo: [] }, livre] }] };
    assert.equal(bloqueiosDaSacola(sacola, liberado).size, 0);
    assert.equal(bloqueiosDaSacola(sacola, null).size, 0);
  });
});
