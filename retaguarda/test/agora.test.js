import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erroDoMotivo, podeRemover, resumoDasDenuncias } from '../src/lib/agora.js';

test('motivo da remoção: obrigatório, de 3 a 200 caracteres', () => {
  assert.match(erroDoMotivo(''), /Informe o motivo/);
  assert.match(erroDoMotivo('  ab '), /Informe o motivo/);
  assert.equal(erroDoMotivo('Foto de outra loja'), null);
  assert.match(erroDoMotivo('x'.repeat(201)), /No máximo 200/);
});

test('resumo das denúncias e quem pode ser removida', () => {
  assert.equal(resumoDasDenuncias({ denuncias: 0 }), 'Sem denúncia');
  assert.equal(
    resumoDasDenuncias({ denuncias: 3, motivosDenuncia: [{ nome: 'Ofensivo' }, { nome: 'Conteúdo impróprio' }, { nome: 'Ofensivo' }] }),
    '3 denúncias: Ofensivo (2), Conteúdo impróprio',
  );
  assert.equal(resumoDasDenuncias({ denuncias: 1, motivosDenuncia: [{ nome: 'Outro motivo' }] }), '1 denúncia: Outro motivo');
  assert.equal(podeRemover({ situacao: 'NO_AR' }), true);
  assert.equal(podeRemover({ situacao: 'VENCIDO' }), true);
  assert.equal(podeRemover({ situacao: 'REMOVIDO' }), false);
});
