import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errosDaApiNaTroca, errosDaTrocaDeSenha } from '../src/lib/conta.js';

test('troca de senha: atual obrigatória, nova com 8 a 72 e diferente da atual, confirmação igual', () => {
  assert.deepEqual(errosDaTrocaDeSenha({}), { atual: 'Informe a senha atual', nova: 'A senha nova precisa ter pelo menos 8 caracteres' });
  assert.deepEqual(errosDaTrocaDeSenha({ atual: 'abc12345', nova: 'abc12345', confirmar: 'abc12345' }), { nova: 'A senha nova precisa ser diferente da atual' });
  assert.deepEqual(errosDaTrocaDeSenha({ atual: 'a', nova: 'x'.repeat(73), confirmar: '' }), { nova: 'A senha pode ter no máximo 72 caracteres' });
  assert.deepEqual(errosDaTrocaDeSenha({ atual: 'a', nova: 'nova-senha', confirmar: 'outra' }), { confirmar: 'As senhas não conferem' });
  assert.deepEqual(errosDaTrocaDeSenha({ atual: 'a', nova: 'nova-senha', confirmar: 'nova-senha' }), {});
});

test('erros da API na troca vão para o campo certo', () => {
  assert.deepEqual(errosDaApiNaTroca({ codigo: 'SENHA_ATUAL_INCORRETA' }), { atual: 'A senha atual não confere' });
  assert.match(errosDaApiNaTroca({ codigo: 'MUITAS_TENTATIVAS' }).geral, /Muitas tentativas/);
  assert.deepEqual(errosDaApiNaTroca({ codigo: 'VALIDACAO', detalhes: [{ campo: 'senhaNova', mensagem: 'curta' }] }), { nova: 'curta' });
  assert.deepEqual(errosDaApiNaTroca({ message: 'Sem conexão com o servidor.' }), { geral: 'Sem conexão com o servidor.' });
});
