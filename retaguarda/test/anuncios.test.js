import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DESTINOS_ANUNCIO, problemaDoWhatsapp, textoDoDestino, whatsappParaCampo } from '../src/lib/anuncios.js';

test('anúncios: WhatsApp é o primeiro destino (padrão do formulário) e há "só imagem"', () => {
  assert.equal(DESTINOS_ANUNCIO[0][0], 'WHATSAPP');
  assert.deepEqual(DESTINOS_ANUNCIO.map(([v]) => v), ['WHATSAPP', 'LOJA', 'LINK', 'NENHUM']);
});

test('anúncios: texto do destino na lista', () => {
  assert.equal(textoDoDestino({ destino: 'WHATSAPP', destinoWhatsapp: '5543999990000' }), 'WhatsApp: (43) 99999-0000');
  assert.equal(textoDoDestino({ destino: 'LOJA', destinoLoja: { nome: 'Cabana' } }), 'Loja: Cabana');
  assert.equal(textoDoDestino({ destino: 'LINK', destinoUrl: 'https://x.example.com' }), 'https://x.example.com');
  assert.equal(textoDoDestino({ destino: 'NENHUM' }), 'Só imagem (sem toque)');
});

test('anúncios: campo do WhatsApp aceita número ou link wa.me', () => {
  assert.equal(problemaDoWhatsapp('(43) 99999-0000'), '');
  assert.equal(problemaDoWhatsapp('https://wa.me/5543999990000'), '');
  assert.equal(problemaDoWhatsapp(''), 'Informe o WhatsApp do anunciante');
  assert.match(problemaDoWhatsapp('https://exemplo.com'), /DDD/);
  assert.equal(whatsappParaCampo('5543999990000'), '(43) 99999-0000');
  assert.equal(whatsappParaCampo(null), '');
});
