/**
 * Auditoria de segurança (B2): PUT /cliente/me responde 409 TELEFONE_EM_USO quando o número já está
 * verificado em outra conta. Sem limite, uma conta testava números em lote para descobrir quem tem
 * conta no Taaki. Ataque em scripts/seguranca/ataques/04-*.mjs.
 *
 * Agora: até 5 números diferentes por conta por hora; mudar só o nome (o mesmo telefone) não conta.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

describe('segurança: troca de telefone no perfil com limite', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let token;

  const put = (corpo) =>
    fetch(`${base}/cliente/me`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(corpo),
    }).then(async (r) => ({ status: r.status, corpo: await r.json() }));

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const c = await prisma.cliente.create({ data: { nome: 'Testador', googleId: 'g-b2', telefone: '43991110000' } });
    token = gerarTokenCliente(c);
    await new Promise((ok) => {
      servidor = criarApp({ log: false }).listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    await prisma.$disconnect();
  });

  test('mudar só o nome não conta; o 6º número diferente na hora = 429', async () => {
    for (let i = 0; i < 8; i++) assert.equal((await put({ nome: `Nome ${i}`, telefone: '43991110000' })).status, 200);
    for (let i = 1; i <= 5; i++) {
      assert.equal((await put({ nome: 'Testador', telefone: `4399111000${i}` })).status, 200, `troca ${i}`);
    }
    const r = await put({ nome: 'Testador', telefone: '43991110009' });
    assert.equal(r.status, 429);
    assert.equal(r.corpo.erro.codigo, 'MUITAS_TENTATIVAS');
    assert.equal((await prisma.cliente.findFirst({ where: { googleId: 'g-b2' } })).telefone, '43991110005');
  });
});
