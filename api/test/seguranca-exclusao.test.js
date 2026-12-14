/**
 * Auditoria de segurança (exclusão de conta): a anonimização tirava nome, telefone, endereço e pino
 * dos pedidos, mas deixava as observações (do pedido e dos itens), texto livre que pode ter dado
 * pessoal ("portão do 302, falar com a Maria"). Decisão do dono: viram "[removido]"; o registro do
 * pedido (valores e itens) fica.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

describe('segurança: exclusão de conta apaga as observações', { skip: semBancoDeTeste }, () => {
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

  test('pedido e itens ficam, com "[removido]" no lugar das observações; sem observação continua sem', async () => {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const cat = await prisma.categoria.create({ data: { lojaId: 1, nome: 'Lanches B' } });
    const prod = await prisma.produto.create({ data: { lojaId: 1, categoriaId: cat.id, nome: 'X-Exclusão', precoCentavos: 1000 } });
    const c = await prisma.cliente.create({ data: { nome: 'Maria', googleId: 'g-exclusao', telefone: '43991119999' } });
    const base_ = { lojaId: 1, clienteId: c.id, canal: 'SITE', status: 'FINALIZADO', nomeCliente: 'Maria', subtotalCentavos: 1000, taxaEntregaCentavos: 0, totalCentavos: 1000, formaPagamento: 'PIX' };
    const com = await prisma.pedido.create({
      data: {
        ...base_, dataRef: new Date('2026-11-10'), numeroDia: 1, observacao: 'Portão do 302, falar com a Maria',
        itens: { create: [
          { produtoId: prod.id, nomeSnapshot: 'X-Exclusão', precoUnitarioCentavos: 1000, totalCentavos: 1000, observacao: 'sem cebola, alergia' },
          { produtoId: prod.id, nomeSnapshot: 'X-Exclusão', precoUnitarioCentavos: 1000, totalCentavos: 1000 },
        ] },
      },
    });
    const sem = await prisma.pedido.create({ data: { ...base_, dataRef: new Date('2026-11-11'), numeroDia: 1 } });

    const r = await fetch(`${base}/cliente/me`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${gerarTokenCliente(c)}` },
      body: '{}',
    });
    assert.equal(r.status, 200, await r.text());
    const p = await prisma.pedido.findUnique({ where: { id: com.id }, include: { itens: { orderBy: { id: 'asc' } } } });
    assert.equal(p.nomeCliente, 'Cliente excluído');
    assert.equal(p.observacao, '[removido]');
    assert.deepEqual(p.itens.map((i) => i.observacao), ['[removido]', null]);
    assert.equal(p.totalCentavos, 1000, 'o registro do pedido fica');
    assert.equal((await prisma.pedido.findUnique({ where: { id: sem.id } })).observacao, null);
  });
});
