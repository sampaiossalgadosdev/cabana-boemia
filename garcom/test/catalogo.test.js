import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { alturaDoTeclado, seguirTeclado } from '../src/lib/teclado.js';
import { textoEnviarCozinha } from '../src/lib/sacola.js';

describe('rodapé do catálogo', () => {
  test('"Enviar à cozinha (N itens)"', () => {
    assert.equal(textoEnviarCozinha(1), 'Enviar à cozinha (1 item)');
    assert.equal(textoEnviarCozinha(3), 'Enviar à cozinha (3 itens)');
  });

  test('altura do teclado: o que a área visível perdeu (barra do navegador não conta)', () => {
    assert.equal(alturaDoTeclado({ alturaJanela: 844, alturaVisivel: 844 }), 0);
    assert.equal(alturaDoTeclado({ alturaJanela: 844, alturaVisivel: 508 }), 336, 'teclado do iPhone');
    assert.equal(alturaDoTeclado({ alturaJanela: 844, alturaVisivel: 500, topoVisivel: 8 }), 336, 'página rolada junto');
    assert.equal(alturaDoTeclado({ alturaJanela: 844, alturaVisivel: 800 }), 0, 'barra do navegador mudando');
    assert.equal(alturaDoTeclado({ alturaJanela: 0, alturaVisivel: 0 }), 0);
  });

  test('seguirTeclado mantém --teclado no <html> e para de ouvir', () => {
    const ouvintes = new Map();
    const props = {};
    const vv = {
      height: 844,
      offsetTop: 0,
      addEventListener: (n, f) => ouvintes.set(n, f),
      removeEventListener: (n) => ouvintes.delete(n),
    };
    const janela = { innerHeight: 844, visualViewport: vv, document: { documentElement: { style: { setProperty: (k, v) => (props[k] = v) } } } };
    const parar = seguirTeclado(janela);
    assert.equal(props['--teclado'], '0px');
    vv.height = 500;
    ouvintes.get('resize')();
    assert.equal(props['--teclado'], '344px');
    parar();
    assert.equal(ouvintes.size, 0);
    assert.doesNotThrow(() => seguirTeclado({})(), 'sem visualViewport: nada');
  });
});
