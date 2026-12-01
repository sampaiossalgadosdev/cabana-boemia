import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ehCampoDeTexto, seguirTeclado } from '../src/lib/teclado.js';
import { textoEnviarCozinha } from '../src/lib/sacola.js';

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
