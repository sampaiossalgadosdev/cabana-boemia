import { test } from 'node:test';
import assert from 'node:assert/strict';
import { confirmacaoDaVersao, formularioDaVersao, resumoDaVersao, versaoParaApi } from '../src/lib/atualizacaoApp.js';

/** Tela "Atualizações do app" (ADMIN): formulário, validação (a regra do shared) e a confirmação. */

const form = (campos) => ({ ...formularioDaVersao(null), ...campos });

test('formulário a partir da API e de volta', () => {
  assert.deepEqual(formularioDaVersao({ modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8, mensagem: 'Pix', appStoreId: null }), {
    modo: 'OBRIGATORIA',
    buildMinimo: '6',
    buildRecente: '8',
    mensagem: 'Pix',
    appStoreId: '',
  });
  assert.deepEqual(versaoParaApi('android', form({ modo: 'OBRIGATORIA', buildMinimo: ' 6 ', buildRecente: '8', mensagem: '  ' })), {
    corpo: { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8, mensagem: null },
    erros: {},
  });
  // iOS leva o ID; Android não manda o campo.
  const ios = versaoParaApi('ios', form({ modo: 'OPCIONAL', buildRecente: '7', appStoreId: '6739012345' }));
  assert.deepEqual(ios.erros, {});
  assert.equal(ios.corpo.appStoreId, '6739012345');
});

test('validação: obrigatória sem mínimo, número inválido, recente menor, iOS sem o ID', () => {
  assert.ok(versaoParaApi('android', form({ modo: 'OBRIGATORIA' })).erros.buildMinimo);
  assert.ok(versaoParaApi('android', form({ modo: 'OPCIONAL' })).erros.buildRecente);
  assert.ok(versaoParaApi('android', form({ modo: 'SILENCIOSA', buildMinimo: '6a' })).erros.buildMinimo);
  assert.ok(versaoParaApi('android', form({ modo: 'SILENCIOSA', buildMinimo: '0' })).erros.buildMinimo);
  assert.ok(versaoParaApi('android', form({ modo: 'OBRIGATORIA', buildMinimo: '8', buildRecente: '7' })).erros.buildRecente);
  assert.ok(versaoParaApi('ios', form({ modo: 'OBRIGATORIA', buildMinimo: '6' })).erros.appStoreId);
  assert.deepEqual(versaoParaApi('ios', form({ modo: 'SILENCIOSA' })).erros, {});
});

test('confirmação: obrigatória lembra de conferir a loja; iOS avisa do link; silenciosa sem pergunta', () => {
  const obrig = confirmacaoDaVersao('android', { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8 });
  assert.match(obrig.titulo, /Android abaixo do build 6/);
  assert.match(obrig.texto, /Play Console que o build 6/);
  assert.match(obrig.texto, /Do build 6 ao 7, aparece o aviso opcional/);
  assert.doesNotMatch(obrig.texto, /App Store/);
  const ios = confirmacaoDaVersao('ios', { modo: 'OPCIONAL', buildMinimo: null, buildRecente: 7 });
  assert.match(ios.texto, /App Store Connect/);
  assert.match(ios.texto, /link da App Store só funciona depois que o app estiver publicado/);
  assert.match(confirmacaoDaVersao('ios', { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: null }).texto, /só funciona depois/);
  assert.equal(confirmacaoDaVersao('android', { modo: 'SILENCIOSA', buildMinimo: null, buildRecente: null }), null);
});

test('resumo do que vale agora', () => {
  assert.equal(resumoDaVersao('android', { modo: 'SILENCIOSA' }), 'Silenciosa: o app não mostra nada.');
  assert.equal(resumoDaVersao('android', { modo: 'OPCIONAL', buildRecente: 7 }), 'Opcional: aviso abaixo do build 7.');
  assert.equal(resumoDaVersao('android', { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 8 }), 'Obrigatória: bloqueia abaixo do build 6; aviso abaixo do 8.');
  assert.equal(resumoDaVersao('android', { modo: 'OBRIGATORIA', buildMinimo: 6, buildRecente: 6 }), 'Obrigatória: bloqueia abaixo do build 6.');
});
