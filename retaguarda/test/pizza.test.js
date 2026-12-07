import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formularioDoTamanho, fotoValida, lerTamanho, precoDaPizzaNaLista, resumoDoTamanho } from '../src/lib/pizza.js';

const grande = { id: 3, nome: 'Grande', precoCentavos: 6500, fatias: 8, maxSabores: 2, bordaPrecoCentavos: 1000, ativo: true };

test('resumo e faixa de preço da pizza na lista', () => {
  assert.equal(resumoDoTamanho(grande), '8 fatias · até 2 sabores');
  assert.equal(resumoDoTamanho({ fatias: 4, maxSabores: 1 }), '4 fatias · 1 sabor');
  const tamanhos = [{ ...grande, nome: 'Broto', precoCentavos: 3500 }, grande, { ...grande, precoCentavos: 10000, ativo: true }];
  assert.equal(precoDaPizzaNaLista(tamanhos), 'R$ 35,00 a R$ 100,00');
  assert.equal(precoDaPizzaNaLista([{ ...grande, ativo: false }]), 'Sem tamanho ativo');
});

test('formulário do tamanho: ida e volta e validação', () => {
  assert.deepEqual(formularioDoTamanho(grande), { nome: 'Grande', preco: '65,00', fatias: '8', maxSabores: '2', precoBorda: '10,00' });
  assert.deepEqual(lerTamanho(formularioDoTamanho(grande)).dados, {
    nome: 'Grande',
    precoCentavos: 6500,
    fatias: 8,
    maxSabores: 2,
    bordaPrecoCentavos: 1000,
  });
  const { erros } = lerTamanho({ nome: ' ', preco: '0', fatias: '0', maxSabores: '7', precoBorda: '' });
  assert.deepEqual(Object.keys(erros).sort(), ['bordaPrecoCentavos', 'fatias', 'maxSabores', 'nome', 'precoCentavos']);
  assert.equal(lerTamanho({ ...formularioDoTamanho(grande), precoBorda: '0,00' }).dados.bordaPrecoCentavos, 0, 'borda grátis vale');
});

test('foto do produto: https, a imagem guardada no banco ou vazio', () => {
  assert.ok(fotoValida(''));
  assert.ok(fotoValida('https://exemplo.com/a.jpg'));
  assert.ok(fotoValida('/api/publico/imagens/12'));
  assert.ok(!fotoValida('http://exemplo.com/a.jpg'));
  assert.ok(!fotoValida('/api/publico/imagens/abc'));
});
