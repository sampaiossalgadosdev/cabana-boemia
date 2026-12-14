/**
 * Auditoria de segurança: reforços pequenos do Bloco B que entraram antes do lançamento (cada um com
 * menos de ~15 linhas e sem mudança para as lojas ou os clientes).
 * - B1: texto com \u0000 ou meio par de surrogates no JSON = 400 (antes, 500 no meio da transação).
 * - B6: custo do bcrypt nunca abaixo de 12 em produção.
 * - ehProducao: "Production" ou " production " também são produção (as travas não desligam).
 * - B10: loja pelo X-Loja só para o ADMIN (usuário sem loja que não é ADMIN = 403).
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

test('B6: custo do bcrypt em produção nunca abaixo de 12; fora dela os testes baixam', async () => {
  const { custoDoBcrypt } = await import('../src/lib/senha.js');
  assert.equal(custoDoBcrypt({ NODE_ENV: 'production', BCRYPT_CUSTO: '4' }), 12);
  assert.equal(custoDoBcrypt({ RAILWAY_ENVIRONMENT_NAME: 'production', BCRYPT_CUSTO: '8' }), 12);
  assert.equal(custoDoBcrypt({ NODE_ENV: 'production', BCRYPT_CUSTO: '13' }), 13);
  assert.equal(custoDoBcrypt({ NODE_ENV: 'test', BCRYPT_CUSTO: '4' }), 4);
  assert.equal(custoDoBcrypt({}), 12);
});

test('ehProducao: maiúsculas e espaços não desligam as travas', async () => {
  const { ehProducao } = await import('../src/lib/verificadorTelefone.js');
  assert.equal(ehProducao({ NODE_ENV: 'Production' }), true);
  assert.equal(ehProducao({ NODE_ENV: ' production ' }), true);
  assert.equal(ehProducao({ RAILWAY_ENVIRONMENT_NAME: 'PRODUCTION' }), true);
  assert.equal(ehProducao({ NODE_ENV: 'development' }), false);
  assert.equal(ehProducao({}), false);
});

test('B1: o reviver recusa \\u0000 e meio par de surrogates; emoji e acento passam', async () => {
  const { recusarTextoInvalido } = await import('../src/app.js');
  const ler = (t) => JSON.parse(t, recusarTextoInvalido);
  assert.throws(() => ler('{"nome":"a\\u0000b"}'), SyntaxError);
  assert.throws(() => ler('{"nome":"\\ud83d"}'), SyntaxError);
  assert.throws(() => ler('{"nome":"x\\udc00"}'), SyntaxError);
  assert.throws(() => ler('{"a\\u0000":1}'), SyntaxError);
  assert.deepEqual(ler('{"nome":"Conceição 😀"}'), { nome: 'Conceição 😀' });
});

describe('segurança: reforços pequenos com a API', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    await new Promise((ok) => {
      servidor = criarApp({ log: false }).listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    await prisma.$disconnect();
  });

  test('B1: \\u0000 no corpo = 400 JSON_INVALIDO (não 500)', async () => {
    const r = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"email":"a\\u0000@b.com","senha":"12345678"}',
    });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).erro.codigo, 'JSON_INVALIDO');
  });

  test('B10: usuário sem loja que não é ADMIN não escolhe loja pelo X-Loja', async () => {
    const { lojaDoUsuario } = await import('../src/services/loja.service.js');
    await assert.rejects(lojaDoUsuario({ papel: 'ENTREGADOR', lojaId: null }, 'cabana-boemia'), { status: 403, codigo: 'LOJA_PROIBIDA' });
    assert.equal(await lojaDoUsuario({ papel: 'ADMIN', lojaId: null }, 'cabana-boemia'), 1);
    assert.equal(await lojaDoUsuario({ papel: 'DONO', lojaId: 1 }, null), 1);
  });
});
