/**
 * Auditoria de segurança (M2): login da equipe sem bloqueio por conta. Antes, o limite era só por
 * IP + e-mail e na memória: com um IP por tentativa (ou um deploy no meio), a senha do ADMIN podia ser
 * testada sem trava. Ataque em scripts/seguranca/ataques/05-login-parceiro.mjs.
 *
 * Agora: 10 senhas erradas na conta (de qualquer IP) = 15 min de bloqueio, depois 30, 60 e no máximo
 * 2 h; nunca permanente; login certo zera; e-mail inexistente recebe a mesma resposta; os contadores
 * de login ficam no banco e valem entre instâncias (e depois de um reinício).
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

describe('segurança: bloqueio do login da equipe por conta', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidores = [];
  const ADMIN = { nome: 'Admin Bloqueio', email: 'admin-bloqueio@teste.com', senha: 'senha-certa-do-admin' };

  async function subir() {
    const { criarApp } = await import('../src/app.js');
    const s = await new Promise((ok) => {
      const srv = criarApp({ log: false }).listen(0, '127.0.0.1', () => ok(srv));
    });
    servidores.push(s);
    return `http://127.0.0.1:${s.address().port}/api`;
  }
  const login = (base, email, senha, ip) =>
    fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(ip && { 'x-forwarded-for': ip }) },
      body: JSON.stringify({ email, senha }),
    }).then(async (r) => ({ status: r.status, corpo: await r.json() }));

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarDono, promoverAAdmin } = await import('../src/services/usuario.service.js');
    await criarDono(ADMIN);
    await promoverAAdmin(ADMIN.email);
  });
  beforeEach(async () => {
    await prisma.tentativaLogin.deleteMany({});
    await prisma.limiteTaxa.deleteMany({});
  });
  after(async () => {
    for (const s of servidores) await new Promise((ok) => s.close(ok));
    await prisma.$disconnect();
  });

  test('10 senhas erradas de 10 IPs diferentes bloqueiam a conta (a senha certa também espera)', async () => {
    const base = await subir();
    for (let i = 0; i < 10; i++) {
      const r = await login(base, ADMIN.email, `errada-${i}`, `203.0.113.${i}`);
      assert.equal(r.status, 401, `tentativa ${i + 1}`);
    }
    const bloqueada = await login(base, ADMIN.email, 'errada-11', '203.0.113.50');
    assert.equal(bloqueada.status, 429);
    assert.equal(bloqueada.corpo.erro.codigo, 'CONTA_BLOQUEADA');
    assert.ok(bloqueada.corpo.erro.detalhes.segundos > 14 * 60 && bloqueada.corpo.erro.detalhes.segundos <= 15 * 60);
    const certa = await login(base, ADMIN.email, ADMIN.senha, '203.0.113.51');
    assert.equal(certa.status, 429, 'a senha certa não entra enquanto a conta está bloqueada');
  });

  test('o bloqueio é temporário: passado o prazo, a senha certa entra e zera as falhas', async () => {
    const base = await subir();
    for (let i = 0; i < 10; i++) await login(base, ADMIN.email, `errada-${i}`, `198.51.100.${i}`);
    await prisma.tentativaLogin.update({ where: { email: ADMIN.email }, data: { bloqueadoAte: new Date(Date.now() - 1000) } });
    const certa = await login(base, ADMIN.email, ADMIN.senha, '198.51.100.99');
    assert.equal(certa.status, 200);
    assert.equal(await prisma.tentativaLogin.count({ where: { email: ADMIN.email } }), 0);
  });

  test('progressivo e com teto: 15 min, 30, 60 e no máximo 2 h (nunca permanente)', async () => {
    const { registrarFalha, duracaoDoBloqueio, BLOQUEIO_MAX_MS } = await import('../src/services/bloqueioLogin.service.js');
    const agora = new Date();
    const duracoes = [];
    for (let rodada = 0; rodada < 6; rodada++) {
      let r;
      for (let i = 0; i < 10; i++) r = await registrarFalha(ADMIN.email, agora);
      duracoes.push(Math.round((r.bloqueadoAte.getTime() - agora.getTime()) / 60000));
    }
    assert.deepEqual(duracoes, [15, 30, 60, 120, 120, 120]);
    assert.equal(duracaoDoBloqueio(50), BLOQUEIO_MAX_MS);
  });

  test('e-mail que não existe recebe a mesma resposta (não revela quais contas existem)', async () => {
    const base = await subir();
    for (let i = 0; i < 10; i++) await login(base, 'ninguem@teste.com', `x-${i}`, `192.0.2.${i}`);
    const r = await login(base, 'ninguem@teste.com', 'x', '192.0.2.200');
    assert.equal(r.status, 429);
    assert.equal(r.corpo.erro.codigo, 'CONTA_BLOQUEADA');
  });

  test('os contadores de login ficam no banco: outra instância (ou um reinício) continua de onde parou', async () => {
    globalThis.__limitesEmMemoriaNosTestes = false;
    try {
      const a = await subir();
      const b = await subir();
      for (let i = 0; i < 5; i++) await login(a, 'outro@teste.com', `x-${i}`, '192.0.2.77');
      for (let i = 0; i < 5; i++) await login(b, 'outro@teste.com', `y-${i}`, '192.0.2.77');
      const r = await login(b, 'outro@teste.com', 'z', '192.0.2.77');
      assert.equal(r.status, 429, 'IP + e-mail: a 11ª falha é recusada mesmo trocando de instância');
      // Na memória, a instância B só teria visto 5: quem recusaria seria o bloqueio da conta.
      assert.equal(r.corpo.erro.codigo, 'MUITAS_TENTATIVAS');
      assert.ok((await prisma.limiteTaxa.count()) > 0);
    } finally {
      globalThis.__limitesEmMemoriaNosTestes = true;
    }
  });
});
