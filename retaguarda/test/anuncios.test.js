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

test('resultados: período padrão (30 dias), validação, taxa de cliques e total', async () => {
  const { periodoPadrao, problemaDoPeriodo, taxaDeCliques, formatarNumero, totalDosAnuncios } = await import('../src/lib/anuncios.js');
  assert.deepEqual(periodoPadrao('2026-12-10'), { de: '2026-11-11', ate: '2026-12-10' });
  assert.equal(problemaDoPeriodo({ de: '2026-12-01', ate: '2026-12-10' }), '');
  assert.match(problemaDoPeriodo({ de: '2026-12-10', ate: '2026-12-01' }), /antes do fim/);
  assert.match(problemaDoPeriodo({ de: '2025-01-01', ate: '2026-12-10' }), /366/);
  assert.match(problemaDoPeriodo({ de: '', ate: '2026-12-10' }), /início e o fim/);
  assert.equal(taxaDeCliques({ exibicoes: 200, cliques: 5 }), '2,5%');
  assert.equal(taxaDeCliques({ exibicoes: 0, cliques: 0 }), '—');
  assert.equal(formatarNumero(12345), '12.345');
  const a = { carrossel: { exibicoes: 10, cliques: 1 }, telaCheia: { exibicoes: 5, cliques: 2 }, total: { exibicoes: 15, cliques: 3 } };
  assert.deepEqual(totalDosAnuncios([a, a]).total, { exibicoes: 30, cliques: 6 });
});

test('imagem vertical: mandar só o que mudou; o que aparece no formulário e na lista', async () => {
  const { imagemVerticalParaApi, verticalNaTela, textoDaTelaCheia } = await import('../src/lib/anuncios.js');
  assert.equal(imagemVerticalParaApi(null), undefined, 'editar sem mexer');
  assert.equal(imagemVerticalParaApi({ imagemId: 9, imagemUrl: '/x/9' }), 9);
  assert.equal(imagemVerticalParaApi({ removida: true }), null);
  const anuncio = { imagemVerticalUrl: '/x/4' };
  assert.equal(verticalNaTela(null, anuncio), '/x/4');
  assert.equal(verticalNaTela({ imagemId: 9, imagemUrl: '/x/9' }, anuncio), '/x/9');
  assert.equal(verticalNaTela({ removida: true }, anuncio), null);
  assert.equal(verticalNaTela(null, null), null, 'anúncio novo');
  assert.equal(textoDaTelaCheia(anuncio), 'Tela cheia: imagem vertical');
  assert.equal(textoDaTelaCheia({ imagemVerticalUrl: null }), 'Tela cheia: faixa 2:1');
});

test('idDaImagemDeAnuncio: o id pelo link da imagem; outro link = null (auditoria de 14/12/2026)', async () => {
  const { idDaImagemDeAnuncio } = await import('../src/lib/anuncios.js');
  assert.equal(idDaImagemDeAnuncio('/api/publico/anuncios/imagens/12'), 12);
  assert.equal(idDaImagemDeAnuncio('https://api.taakidelivery.com.br/api/publico/anuncios/imagens/7'), 7);
  assert.equal(idDaImagemDeAnuncio('/api/publico/imagens/3'), null);
  assert.equal(idDaImagemDeAnuncio(null), null);
  assert.equal(idDaImagemDeAnuncio('/api/publico/anuncios/imagens/12/../1'), null);
});
