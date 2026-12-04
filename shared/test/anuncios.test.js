import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MENSAGEM_WHATSAPP_ANUNCIO,
  formatarWhatsappDoAnuncio,
  linkWhatsappDoAnuncio,
  numeroWhatsappDoAnuncio,
} from '../src/anuncios.js';

test('número: aceita formatação, com ou sem 55, celular e fixo', () => {
  assert.equal(numeroWhatsappDoAnuncio('(43) 99999-0000'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('+55 43 99999 0000'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('043999990000'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('4333330000'), '554333330000');
  assert.equal(numeroWhatsappDoAnuncio(' 5543999990000 '), '5543999990000');
});

test('número: recusa tamanho errado, DDD inexistente e vazio', () => {
  assert.equal(numeroWhatsappDoAnuncio(''), null);
  assert.equal(numeroWhatsappDoAnuncio(null), null);
  assert.equal(numeroWhatsappDoAnuncio('99999-0000'), null);
  assert.equal(numeroWhatsappDoAnuncio('(20) 99999-0000'), null);
  assert.equal(numeroWhatsappDoAnuncio('+44 20 7183 8750'), null);
});

test('link pronto: wa.me, api.whatsapp.com e web.whatsapp.com viram o número', () => {
  assert.equal(numeroWhatsappDoAnuncio('https://wa.me/5543999990000'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('wa.me/5543999990000?text=oi'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('http://wa.me/43999990000'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('https://api.whatsapp.com/send?phone=5543999990000&text=oi'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('https://web.whatsapp.com/send?phone=5543999990000'), '5543999990000');
  assert.equal(numeroWhatsappDoAnuncio('https://www.whatsapp.com/send?phone=5543999990000'), '5543999990000');
});

test('link pronto: outro site, link sem número ou número inválido = null', () => {
  assert.equal(numeroWhatsappDoAnuncio('https://exemplo.com.br/5543999990000'), null);
  assert.equal(numeroWhatsappDoAnuncio('https://wa.me/'), null);
  assert.equal(numeroWhatsappDoAnuncio('https://api.whatsapp.com/send'), null);
  assert.equal(numeroWhatsappDoAnuncio('https://wa.me/442071838750'), null);
  assert.equal(numeroWhatsappDoAnuncio('https://wa.me.golpe.com/5543999990000'), null);
  assert.equal(numeroWhatsappDoAnuncio('abc'), null);
});

test('link do app: wa.me com a mensagem fixa', () => {
  const link = linkWhatsappDoAnuncio('5543999990000');
  assert.equal(link, `https://wa.me/5543999990000?text=${encodeURIComponent(MENSAGEM_WHATSAPP_ANUNCIO)}`);
  assert.equal(MENSAGEM_WHATSAPP_ANUNCIO, 'Vi seu anúncio no Taaki Delivery');
  assert.match(link, /^https:\/\/\S+$/); // o app da Play (versionCode 4) só abre link https sem espaço
});

test('formatação para a retaguarda', () => {
  assert.equal(formatarWhatsappDoAnuncio('5543999990000'), '(43) 99999-0000');
  assert.equal(formatarWhatsappDoAnuncio('554333330000'), '(43) 3333-0000');
});
