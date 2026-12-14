/**
 * Auditoria de segurança (PHONE_REVISOR): o número do revisor das lojas de apps entra com um código
 * fixo, sem SMS. Mantido até a aprovação na App Store e na Play (decisão do dono), mas preso ao papel
 * de conta de demonstração:
 * - não entra numa conta de verdade (número de alguém que já pediu numa loja da vitrine);
 * - não pode ser ligado a outra conta pelo "Verificar" (não une nem toma contas);
 * - os pedidos da conta de demonstração só vão para lojas escondidas (a loja dos revisores);
 * - o limite de códigos errados por número (5 a cada 15 min, no banco) vale para ele.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const REVISOR = { telefone: '+5543999990009', codigo: '123456' };

describe('segurança: número do revisor só serve à conta de demonstração', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;

  const chamar = (metodo, caminho, { corpo, token, ip = '192.0.2.10' } = {}) =>
    fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(token && { authorization: `Bearer ${token}` }) },
      body: corpo && JSON.stringify(corpo),
    }).then(async (r) => ({ status: r.status, corpo: r.status === 204 ? null : await r.json() }));

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    const { comRevisor, criarVerificadorTeste } = await import('../src/lib/verificadorTelefone.js');
    const verificadorTelefone = comRevisor(criarVerificadorTeste(new Map([['+5543999990001', '654321']])), REVISOR);
    await new Promise((ok) => {
      servidor = criarApp({ log: false, verificadorTelefone }).listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    await prisma.loja.create({ data: { slug: 'loja-dos-revisores', nome: 'Loja dos revisores', oculta: true } });
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    await prisma.$disconnect();
  });

  const pedido = (lojaSlug) => ({
    itens: [{ produtoId: 1, quantidade: 1 }],
    enderecoId: 1,
    formaPagamento: 'DINHEIRO',
    totalEsperadoCentavos: 100,
    lojaSlug,
  });

  test('a conta de demonstração só pede em loja escondida', async () => {
    const login = await chamar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: REVISOR.telefone, codigo: REVISOR.codigo } });
    assert.equal(login.status, 200);
    const { token } = login.corpo;
    await chamar('PUT', '/cliente/me', { token, corpo: { nome: 'Revisor', telefone: '43999990009' } });

    const real = await chamar('POST', '/cliente/pedidos', { token, corpo: pedido('cabana-boemia') });
    assert.equal(real.status, 422);
    assert.equal(real.corpo.erro.codigo, 'CONTA_DEMONSTRACAO');

    const demo = await chamar('POST', '/cliente/pedidos', { token, corpo: pedido('loja-dos-revisores') });
    assert.notEqual(demo.corpo?.erro?.codigo, 'CONTA_DEMONSTRACAO', 'na loja escondida segue o fluxo normal');
  });

  test('o código fixo não entra numa conta de verdade (número que já pediu numa loja da vitrine)', async () => {
    const conta = await prisma.cliente.findFirst({ where: { telefone: '43999990009', telefoneVerificado: true } });
    const cabana = await prisma.loja.findUnique({ where: { slug: 'cabana-boemia' } });
    await prisma.pedido.create({
      data: {
        lojaId: cabana.id, clienteId: conta.id, canal: 'SITE', status: 'FINALIZADO', dataRef: new Date('2026-12-10'), numeroDia: 999,
        nomeCliente: 'Revisor', subtotalCentavos: 100, taxaEntregaCentavos: 0, totalCentavos: 100, formaPagamento: 'DINHEIRO',
      },
    });
    const r = await chamar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: REVISOR.telefone, codigo: REVISOR.codigo } });
    assert.equal(r.status, 403);
    assert.equal(r.corpo.erro.codigo, 'CONTA_DEMONSTRACAO_INVALIDA');
  });

  test('o número do revisor não pode ser ligado a outra conta pelo "Verificar"', async () => {
    const login = await chamar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: '+5543999990001', codigo: '654321' } });
    assert.equal(login.status, 200);
    const r = await chamar('POST', '/cliente/telefone/verificar', {
      token: login.corpo.token,
      corpo: { telefone: REVISOR.telefone, codigo: REVISOR.codigo },
    });
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'NUMERO_RESERVADO');
  });

  test('códigos errados para o número do revisor: no 6º em 15 min, 429', async () => {
    let ultimo;
    for (let i = 0; i < 6; i++) {
      ultimo = await chamar('POST', '/cliente/auth/telefone/entrar', {
        corpo: { telefone: REVISOR.telefone, codigo: String(100000 + i) },
        ip: `198.51.100.${i}`,
      });
    }
    assert.equal(ultimo.status, 429);
  });
});
