import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ETIQUETA_ANUNCIO, acaoDoAnuncio, anuncioTocavel, anunciosParaMostrar, rotuloDoAnuncio } from '../src/logica/anuncios.js';
import { PLATAFORMA_PADRAO, dadosDaPlataforma, precisaAceitar } from '../src/logica/plataforma.js';

const BASE = 'https://api.taakidelivery.com.br/api';
const loja = { id: 1, anunciante: 'Lanchonete Teste', imagemUrl: '/api/publico/anuncios/imagens/7', destino: { tipo: 'LOJA', slug: 'lanchonete-teste', nome: 'Lanchonete Teste' } };
const link = { id: 2, anunciante: 'Mercado do Zé', imagemUrl: '/api/publico/anuncios/imagens/8', destino: { tipo: 'LINK', url: 'https://mercado.example.com/oferta' } };

test('destino do anúncio: loja do app ou link https; o resto é ignorado', () => {
  assert.deepEqual(acaoDoAnuncio(loja), { tipo: 'loja', caminho: '/loja/lanchonete-teste' });
  assert.deepEqual(acaoDoAnuncio(link), { tipo: 'link', url: 'https://mercado.example.com/oferta', whatsapp: false });
  assert.deepEqual(acaoDoAnuncio({ destino: { tipo: 'LINK', url: 'https://wa.me/5543999990000?text=oi', whatsapp: true } }), { tipo: 'link', url: 'https://wa.me/5543999990000?text=oi', whatsapp: true });
  assert.deepEqual(acaoDoAnuncio({ destino: { tipo: 'NENHUM' } }), { tipo: 'nenhum' });
  assert.equal(acaoDoAnuncio({ destino: { tipo: 'LINK', url: 'http://inseguro.example.com' } }), null);
  assert.equal(acaoDoAnuncio({ destino: { tipo: 'LINK', url: 'javascript:alert(1)' } }), null);
  assert.equal(acaoDoAnuncio({ destino: { tipo: 'LOJA', slug: '../admin' } }), null);
  assert.equal(acaoDoAnuncio(null), null);
});

test('anúncios para mostrar: imagem com a base da API, sem os inválidos; etiqueta e rótulo acessível', () => {
  const r = anunciosParaMostrar([loja, link, { id: 3, imagemUrl: null, destino: link.destino }, { ...link, id: 4, destino: { tipo: 'X' } }], BASE);
  assert.deepEqual(r.map((a) => a.id), [1, 2]);
  assert.equal(r[0].imagem, 'https://api.taakidelivery.com.br/api/publico/anuncios/imagens/7');
  assert.deepEqual(anunciosParaMostrar(undefined, BASE), []);
  assert.equal(ETIQUETA_ANUNCIO, 'Patrocinado');
  assert.equal(rotuloDoAnuncio(r[0]), 'Patrocinado: Lanchonete Teste. Abre a loja Lanchonete Teste.');
  assert.equal(rotuloDoAnuncio(r[1]), 'Patrocinado: Mercado do Zé. Abre o site do anunciante.');
});

test('anúncios: WhatsApp e "só imagem" entram na lista; rótulo e toque', () => {
  const zap = { id: 5, anunciante: 'Açaí', imagemUrl: '/api/publico/anuncios/imagens/9', destino: { tipo: 'LINK', url: 'https://wa.me/5543999990000?text=Vi', whatsapp: true } };
  const so = { id: 6, anunciante: 'Padaria', imagemUrl: '/api/publico/anuncios/imagens/10', destino: { tipo: 'NENHUM' } };
  const r = anunciosParaMostrar([zap, so], BASE);
  assert.deepEqual(r.map((a) => a.id), [5, 6]);
  assert.equal(rotuloDoAnuncio(r[0]), 'Patrocinado: Açaí. Abre o WhatsApp do anunciante.');
  assert.equal(rotuloDoAnuncio(r[1]), 'Patrocinado: Padaria.');
  assert.equal(anuncioTocavel(r[0]), true);
  assert.equal(anuncioTocavel(r[1]), false);
});

test('dados da plataforma: resposta da API conferida; sem resposta = padrão com os links legais', () => {
  assert.deepEqual(dadosDaPlataforma(null), PLATAFORMA_PADRAO);
  const d = dadosDaPlataforma({
    plataforma: { nome: 'Taaki Delivery', responsavel: 'Fulano', documento: null, cidade: 'Abatiá-PR', identificacao: 'Fulano, Abatiá-PR' },
    contato: { email: 'contato@exemplo.com', formulario: '/excluir-conta' },
    documentos: { versao: '2026-11-20', vigencia: '20 de novembro de 2026', privacidade: '/privacidade-app', termos: 'javascript:x', excluirConta: '/excluir-conta' },
  });
  assert.equal(d.plataforma.responsavel, 'Fulano');
  assert.equal(d.contato.email, 'contato@exemplo.com');
  assert.equal(d.documentos.versao, '2026-11-20');
  assert.equal(d.documentos.termos, '/termos-app', 'caminho estranho volta ao padrão');
  assert.equal(dadosDaPlataforma({ contato: { email: 'sem-arroba' } }).contato.email, null);
});

test('precisaAceitar: só logado e com o aceite pendente', () => {
  assert.equal(precisaAceitar('logado', { precisaAceite: true }), true);
  assert.equal(precisaAceitar('logado', { precisaAceite: false }), false);
  assert.equal(precisaAceitar('anonimo', null), false);
  assert.equal(precisaAceitar('erro', { precisaAceite: true }), false);
});

test('toque no carrossel: abre e conta o clique só no anúncio com destino; o "só imagem" não abre nem conta', async () => {
  const { tocarNoAnuncio } = await import('../src/logica/anuncios.js');
  const zap = { id: 5, anunciante: 'Açaí', imagemUrl: '/i/9', destino: { tipo: 'LINK', url: 'https://wa.me/5543999990000?text=Vi', whatsapp: true } };
  const so = { id: 6, anunciante: 'Padaria', imagemUrl: '/i/10', destino: { tipo: 'NENHUM' } };
  const [comDestino, soImagem] = anunciosParaMostrar([zap, so], BASE);
  const feito = [];
  const acoes = { contarClique: (a) => feito.push(['clique', a.id]), abrir: (a) => feito.push(['abrir', a.id]) };
  assert.equal(tocarNoAnuncio(soImagem, acoes), false);
  assert.deepEqual(feito, []);
  assert.equal(tocarNoAnuncio(comDestino, acoes), true);
  assert.deepEqual(feito, [['clique', 5], ['abrir', 5]]);
});
