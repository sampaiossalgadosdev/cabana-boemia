/**
 * Revisão das lojas de apps: a conta de demonstração (PHONE_REVISOR) só pede em loja escondida, então
 * a vitrine mostra as lojas escondidas só para ela (com o token dela). Conta comum, visitante sem login
 * e token inválido veem a vitrine de sempre. A conta de demonstração continua sem pedir em loja visível.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const REVISOR = { telefone: '+5543999990009', codigo: '123456' };
const COMUM = { telefone: '+5543999990001', codigo: '654321' };
const SABADO_20H = new Date('2026-11-14T23:00:00Z'); // 20h em Brasília

describe('segurança: vitrine com a loja escondida só para a conta de demonstração', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  const tokens = {};

  const chamar = async (metodo, caminho, { corpo, token } = {}) => {
    const r = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: corpo && JSON.stringify(corpo),
    });
    const texto = await r.text();
    return { status: r.status, cache: r.headers.get('cache-control'), corpo: texto ? JSON.parse(texto) : null };
  };
  const slugs = async (token) => (await chamar('GET', '/publico/lojas', { token })).corpo.lojas.map((l) => l.slug).sort();

  async function entrar({ telefone, codigo }, nome) {
    const r = await chamar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone, codigo } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    await chamar('PUT', '/cliente/me', { token: r.corpo.token, corpo: { nome, telefone: telefone.slice(3) } });
    return r.corpo.token;
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarLojaTeste } = await import('../scripts/criar-loja-teste.js');
    await criarLojaTeste({ senha: 'senha-da-loja-teste', log: () => {} });
    // A loja de teste vira a loja escondida dos revisores (turno o dia todo, área no Centro).
    await prisma.loja.update({ where: { slug: 'lanchonete-teste' }, data: { oculta: true } });

    const { criarApp } = await import('../src/app.js');
    const { comRevisor, criarVerificadorTeste } = await import('../src/lib/verificadorTelefone.js');
    const verificadorTelefone = comRevisor(criarVerificadorTeste(new Map([[COMUM.telefone, COMUM.codigo]])), REVISOR);
    await new Promise((ok) => {
      servidor = criarApp({ log: false, verificadorTelefone, relogio: () => SABADO_20H }).listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tokens.revisor = await entrar(REVISOR, 'Revisor');
    tokens.comum = await entrar(COMUM, 'Cliente comum');
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    await prisma.$disconnect();
  });

  test('visitante, conta comum e token inválido não veem a loja escondida', async () => {
    const sem = await chamar('GET', '/publico/lojas');
    assert.equal(sem.status, 200);
    assert.equal(sem.cache, 'public, max-age=15', 'sem login o cache de sempre');
    assert.deepEqual(await slugs(), ['cabana-boemia']);
    assert.deepEqual(await slugs(tokens.comum), ['cabana-boemia']);
    const invalido = await chamar('GET', '/publico/lojas', { token: 'nao-e-um-token' });
    assert.equal(invalido.status, 200, 'token inválido = como sem login, nunca 401');
    assert.deepEqual(invalido.corpo.lojas.map((l) => l.slug), ['cabana-boemia']);
  });

  test('a conta de demonstração vê a loja escondida, sem cache compartilhado', async () => {
    const r = await chamar('GET', '/publico/lojas', { token: tokens.revisor });
    assert.equal(r.cache, 'private, no-store');
    assert.deepEqual(r.corpo.lojas.map((l) => l.slug).sort(), ['cabana-boemia', 'lanchonete-teste']);
  });

  test('a conta de demonstração pede na loja escondida e continua sem pedir em loja visível', async () => {
    const centro = await prisma.bairro.findFirst({ where: { lojaId: null, nome: 'Centro' } });
    const endereco = await chamar('POST', '/cliente/enderecos', {
      token: tokens.revisor,
      corpo: { rua: 'Rua da Revisão', numero: '10', bairroId: centro.id, complemento: 'casa azul', referencia: 'perto da praça' },
    });
    assert.equal(endereco.status, 201, JSON.stringify(endereco.corpo));
    const enderecoId = endereco.corpo.endereco.id;

    const cardapio = (await chamar('GET', '/publico/lojas/lanchonete-teste/cardapio')).corpo;
    const produto = cardapio.categorias.flatMap((c) => c.produtos).find((p) => p.maxSacola > 0);
    assert.ok(produto, 'a loja escondida tem produto com saldo');
    const taxa = (await chamar('GET', '/publico/lojas/lanchonete-teste/bairros')).corpo.bairros.find((b) => b.id === centro.id).taxaCentavos;

    const pedido = await chamar('POST', '/cliente/pedidos', {
      token: tokens.revisor,
      corpo: {
        lojaSlug: 'lanchonete-teste',
        itens: [{ produtoId: produto.id, quantidade: 1 }],
        enderecoId,
        formaPagamento: 'DINHEIRO',
        totalEsperadoCentavos: produto.precoCentavos + taxa,
        chaveIdempotencia: randomUUID(),
      },
    });
    assert.equal(pedido.status, 201, JSON.stringify(pedido.corpo));

    const visivel = await chamar('POST', '/cliente/pedidos', {
      token: tokens.revisor,
      corpo: { itens: [{ produtoId: 1, quantidade: 1 }], enderecoId, formaPagamento: 'DINHEIRO', totalEsperadoCentavos: 100, lojaSlug: 'cabana-boemia' },
    });
    assert.equal(visivel.status, 422);
    assert.equal(visivel.corpo.erro.codigo, 'CONTA_DEMONSTRACAO');
  });
});
