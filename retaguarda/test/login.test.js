import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mensagemDoLogin, tempoDeEspera } from '../src/lib/login.js';

const bloqueada = (segundos) =>
  Object.assign(new Error('Muitas senhas erradas nesta conta.'), { status: 429, codigo: 'CONTA_BLOQUEADA', detalhes: { segundos } });

test('segurança (M2): conta bloqueada mostra quanto falta para tentar de novo', () => {
  assert.equal(mensagemDoLogin(bloqueada(900)), 'Muitas senhas erradas nesta conta. Tente de novo em 15 minutos.');
  assert.equal(mensagemDoLogin(bloqueada(3600)), 'Muitas senhas erradas nesta conta. Tente de novo em 1 hora.');
  assert.equal(mensagemDoLogin(bloqueada(5400)), 'Muitas senhas erradas nesta conta. Tente de novo em 1 hora e 30 minutos.');
  assert.equal(
    mensagemDoLogin(Object.assign(new Error('x'), { codigo: 'CONTA_BLOQUEADA' })),
    'Muitas senhas erradas nesta conta. Aguarde alguns minutos e tente de novo.',
  );
});

test('os outros erros do login continuam com a mensagem da API', () => {
  assert.equal(mensagemDoLogin(Object.assign(new Error('Email ou senha inválidos'), { status: 401 })), 'Email ou senha inválidos');
  assert.equal(mensagemDoLogin(Object.assign(new Error('Muitas tentativas de login. Aguarde alguns minutos.'), { codigo: 'MUITAS_TENTATIVAS' })), 'Muitas tentativas de login. Aguarde alguns minutos.');
  assert.equal(mensagemDoLogin(null), 'Não foi possível entrar. Tente de novo.');
});

test('tempoDeEspera', () => {
  assert.equal(tempoDeEspera(30), '30 segundos');
  assert.equal(tempoDeEspera(61), '2 minutos');
  assert.equal(tempoDeEspera(7200), '2 horas');
});
