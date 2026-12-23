import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Cardápio do Empório Carlito's (scripts/produtos-emporio-carlitos.js): a simulação não grava; aplicar
 * cria as 4 categorias (a alcoólica +18) e os produtos com as fotos do banco de imagens; o turno sem
 * horário abre o dia todo; rodar de novo não muda nada.
 */
describe("produtos do Empório Carlito's", { skip: semBancoDeTeste }, () => {
  let prisma;
  let produtosEmporio;
  let CATALOGO;
  let lojaId;
  let turnoId;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    ({ produtosEmporio, CATALOGO } = await import('../scripts/produtos-emporio-carlitos.js'));
    const { semearCatalogoImagens } = await import('../scripts/semear-catalogo-imagens.js');
    await semearCatalogoImagens({ prisma, log: () => {}, avisar: () => {} });
    lojaId = (await prisma.loja.create({ data: { slug: 'emporio-carlitos', nome: "Empório Carlito's", oculta: true } })).id;
    turnoId = (await prisma.turno.create({ data: { lojaId, nome: 'Horário' } })).id;
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  const total = () => CATALOGO.reduce((s, c) => s + c.produtos.length, 0);

  test('a simulação lista e não grava', async () => {
    const r = await produtosEmporio(prisma);
    assert.equal(r.aplicado, false);
    assert.equal(r.mudancas.length, 1 + CATALOGO.length + total());
    assert.equal(await prisma.produto.count({ where: { lojaId } }), 0);
    assert.equal(await prisma.horarioTurno.count({ where: { turnoId } }), 0);
  });

  test('aplica categorias, produtos, fotos e o horário', async () => {
    const r = await produtosEmporio(prisma, { aplicar: true });
    assert.equal(r.aplicado, true);
    const categorias = await prisma.categoria.findMany({ where: { lojaId }, orderBy: { ordem: 'asc' } });
    assert.deepEqual(categorias.map((c) => c.nome), ['Águas', 'Refrigerantes', 'Sucos', 'Bebidas alcoólicas']);
    assert.deepEqual(categorias.map((c) => c.alcoolica), [false, false, false, true]);
    const produtos = await prisma.produto.findMany({ where: { lojaId }, include: { turnos: true } });
    assert.equal(produtos.length, total());
    for (const p of produtos) {
      assert.ok(p.ativo && p.disponivelHoje && p.precoCentavos > 0);
      assert.deepEqual(p.turnos.map((t) => t.turnoId), [turnoId]);
    }
    const coca = produtos.find((p) => p.nome === 'Coca-Cola 2L');
    assert.match(coca.imagemUrl, /^\/api\/publico\/catalogo\/imagens\/\d+$/);
    const comFoto = CATALOGO.flatMap((c) => c.produtos).filter((p) => p.foto).length;
    assert.equal(produtos.filter((p) => p.imagemUrl).length, comFoto);
    assert.equal(await prisma.horarioTurno.count({ where: { turnoId } }), 7);
  });

  test('rodar de novo não muda nada e não mexe no que o dono alterou', async () => {
    await prisma.produto.updateMany({ where: { lojaId, nome: 'Skol Lata' }, data: { precoCentavos: 499 } });
    const r = await produtosEmporio(prisma, { aplicar: true });
    assert.deepEqual(r.mudancas, []);
    assert.equal(await prisma.produto.count({ where: { lojaId } }), total());
    assert.equal((await prisma.produto.findFirst({ where: { lojaId, nome: 'Skol Lata' } })).precoCentavos, 499);
    assert.equal(await prisma.horarioTurno.count({ where: { turnoId } }), 7);
  });

  test('turno que já tem horário não é tocado', async () => {
    const outra = (await prisma.loja.create({ data: { slug: 'emporio-teste-2', nome: 'Outro' } })).id;
    const t = (await prisma.turno.create({ data: { lojaId: outra, nome: 'Noite', horarios: { create: { diaSemana: 5, inicio: '18:00', fim: '23:00' } } } })).id;
    await produtosEmporio(prisma, { aplicar: true, slug: 'emporio-teste-2' });
    const horarios = await prisma.horarioTurno.findMany({ where: { turnoId: t } });
    assert.equal(horarios.length, 1);
    assert.equal(horarios[0].inicio, '18:00');
  });
});
