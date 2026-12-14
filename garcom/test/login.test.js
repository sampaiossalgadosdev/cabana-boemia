import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mensagemDoLogin, tempoDeEspera } from '../src/lib/login.js';

const erro = (status, campos) => Object.assign(new Error(campos?.mensagem ?? `Erro ${status}`), { status, ...campos });

test('segurança (M2): conta bloqueada mostra quanto falta para tentar de novo', () => {
  assert.equal(
    mensagemDoLogin(erro(429, { codigo: 'CONTA_BLOQUEADA', detalhes: { segundos: 900 } })),
    'Muitas senhas erradas nesta conta. Tente de novo em 15 minutos.',
  );
  assert.equal(
    mensagemDoLogin(erro(429, { codigo: 'CONTA_BLOQUEADA', detalhes: { segundos: 7200 } })),
    'Muitas senhas erradas nesta conta. Tente de novo em 2 horas.',
  );
  assert.equal(
    mensagemDoLogin(erro(429, { codigo: 'CONTA_BLOQUEADA' })),
    'Muitas senhas erradas nesta conta. Aguarde alguns minutos e tente de novo.',
  );
});

test('os outros erros do login como antes', () => {
  assert.equal(mensagemDoLogin(erro(401, {})), 'Email ou senha inválidos.');
  assert.equal(mensagemDoLogin(new Error('Sem conexão com o servidor.')), 'Sem conexão com o servidor.');
  assert.equal(mensagemDoLogin(erro(429, { codigo: 'MUITAS_TENTATIVAS', mensagem: 'Muitas tentativas de login. Aguarde alguns minutos.' })), 'Muitas tentativas de login. Aguarde alguns minutos.');
});

test('tempoDeEspera', () => {
  assert.equal(tempoDeEspera(59), '59 segundos');
  assert.equal(tempoDeEspera(1800), '30 minutos');
  assert.equal(tempoDeEspera(5400), '1 hora e 30 minutos');
});
