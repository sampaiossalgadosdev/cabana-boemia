import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SABORES = ['Abacaxi', 'Abacaxi com Hortelã', 'Acerola', 'Coco', 'Morango', 'Maracujá', 'Tangerina', 'Frutas Vermelhas', 'Uva'];

/**
 * Ajuste de uma vez só da Parada que já existe em produção (scripts/ajustar-parada-obrigatoria.js):
 * a loja criada no formato antigo (18 sucos por copo/jarra, Fanta sem sabor, sem fotos) vira a do
 * JSON novo; a simulação não grava; rodar de novo não muda nada; suco antigo com movimento = nada feito.
 */
describe('ajuste da Parada Obrigatória que já existe', { skip: semBancoDeTeste }, () => {
  let prisma;
  let ajustarParada;
  let lojaId;
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'parada-antiga-'));

  /** O JSON como estava no primeiro deploy (antes das opções e do banco de imagens). */
  function jsonAntigo() {
    const d = JSON.parse(fs.readFileSync(path.join(API, 'prisma/lojas-novas/parada-obrigatoria.json'), 'utf8'));
    for (const c of d.catalogo) {
      delete c.dicaObservacao;
      delete c.alcoolica;
      if (c.categoria === 'Sucos') c.produtos = SABORES.flatMap((s) => [{ nome: `Suco de ${s} (Copo)`, precoCentavos: 1000 }, { nome: `Suco de ${s} (Jarra)`, precoCentavos: 2000 }]);
      c.produtos = c.produtos.map((p) => {
        if (p.opcoes && c.categoria !== 'Sucos') return { nome: p.nome, precoCentavos: p.opcoes.itens[0].precoCentavos };
        const { fotoDoBanco, ...resto } = p;
        return resto;
      });
    }
    return d;
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    ({ ajustarParada } = await import('../scripts/ajustar-parada-obrigatoria.js'));
    const { semearLojasNovas } = await import('../scripts/semear-lojas-novas.js');
    // A loja no formato antigo, ANTES do banco de imagens (sem fotos), como em produção.
    fs.writeFileSync(path.join(pasta, 'parada-obrigatoria.json'), JSON.stringify(jsonAntigo()));
    fs.copyFileSync(path.join(API, 'prisma/lojas-novas/parada-obrigatoria-logo.png'), path.join(pasta, 'parada-obrigatoria-logo.png'));
    const r = await semearLojasNovas({ prisma, pasta, log: () => {}, avisar: () => {} });
    assert.deepEqual(r, [{ slug: 'parada-obrigatoria', resultado: 'CRIADA', produtos: 92 }]);
    lojaId = (await prisma.loja.findUnique({ where: { slug: 'parada-obrigatoria' } })).id;
    // O deploy novo cadastra o banco de imagens.
    const { semearCatalogoImagens } = await import('../scripts/semear-catalogo-imagens.js');
    await semearCatalogoImagens({ prisma, log: () => {}, avisar: () => {} });
  });

  after(async () => {
    fs.rmSync(pasta, { recursive: true, force: true });
    await prisma?.$disconnect();
  });

  const retrato = async () => ({
    produtos: await prisma.produto.count({ where: { lojaId } }),
    opcoes: await prisma.opcaoProduto.count({ where: { produto: { lojaId } } }),
    comFoto: await prisma.produto.count({ where: { lojaId, imagemUrl: { not: null } } }),
  });

  test('suco antigo com movimentação de estoque: o ajuste se recusa e nada muda', async () => {
    const suco = await prisma.produto.findFirst({ where: { lojaId, nome: 'Suco de Coco (Copo)' } });
    const mov = await prisma.movimentacaoEstoque.create({ data: { tipo: 'ENTRADA', produtoId: suco.id, quantidade: 1 } });
    const antes = await retrato();
    await assert.rejects(ajustarParada(prisma, { aplicar: true }), /não dá para apagar/);
    assert.deepEqual(await retrato(), antes);
    await prisma.movimentacaoEstoque.delete({ where: { id: mov.id } });
  });

  test('simulação: lista o que faria e não grava nada', async () => {
    const antes = await retrato();
    const r = await ajustarParada(prisma, { aplicar: false });
    assert.equal(r.aplicado, false);
    assert.ok(r.mudancas.some((m) => m.startsWith('Sucos: 18 produtos')));
    assert.deepEqual(await retrato(), antes);
  });

  test('aplicar: 9 sucos com Copo/Jarra, Fanta com Laranja/Uva, 13 fotos do banco; rodar de novo não muda nada', async () => {
    const r = await ajustarParada(prisma, { aplicar: true });
    assert.equal(r.aplicado, true);
    const sucos = await prisma.produto.findMany({ where: { lojaId, categoria: { nome: 'Sucos' } }, orderBy: { ordem: 'asc' }, include: { opcoes: { orderBy: { ordem: 'asc' } }, turnos: true } });
    assert.deepEqual(sucos.map((s) => s.nome), SABORES.map((s) => `Suco de ${s}`));
    for (const s of sucos) {
      assert.equal(s.tituloOpcoes, 'Tamanho');
      assert.equal(s.precoCentavos, 1000);
      assert.deepEqual(s.opcoes.map((o) => [o.nome, o.precoCentavos]), [['Copo', 1000], ['Jarra', 2000]]);
      assert.equal(s.turnos.length, 1);
      assert.ok(s.ativo && s.disponivelHoje);
    }
    for (const [nome, preco] of [['Fanta 2L', 1200], ['Fanta 600ml', 700], ['Fanta Lata', 500]]) {
      const f = await prisma.produto.findFirst({ where: { lojaId, nome }, include: { opcoes: { orderBy: { ordem: 'asc' } } } });
      assert.equal(f.tituloOpcoes, 'Sabor');
      assert.deepEqual(f.opcoes.map((o) => [o.nome, o.precoCentavos]), [['Laranja', preco], ['Uva', preco]]);
    }
    const refri = await prisma.produto.findFirst({ where: { lojaId, nome: 'Refri Mini 200ml' } });
    const mini = await prisma.imagemCatalogo.findUnique({ where: { chave: 'guarana-conquista-200ml' } });
    assert.equal(refri.imagemUrl, `/api/publico/catalogo/imagens/${mini.id}`);
    assert.equal(refri.descricao, '');
    // Dica do campo de observação nas categorias do JSON.
    const dicas = Object.fromEntries((await prisma.categoria.findMany({ where: { lojaId } })).map((c) => [c.nome, c.dicaObservacao]));
    assert.deepEqual(dicas, {
      Lanches: null,
      Porções: null,
      Sucos: 'Ex.: sem açúcar, com gelo',
      Batidinhas: 'Digite aqui a sua preferência',
      Refrigerantes: 'Ex.: quente ou gelado',
      Cervejas: 'Ex.: quente ou gelado',
    });
    // Batidinhas e Cervejas: bebida alcoólica (+18).
    const alcool = (await prisma.categoria.findMany({ where: { lojaId, alcoolica: true }, orderBy: { ordem: 'asc' } })).map((c) => c.nome);
    assert.deepEqual(alcool, ['Batidinhas', 'Cervejas']);
    // Bebidas sem descrição (decisão do dono).
    assert.equal(await prisma.produto.count({ where: { lojaId, categoria: { nome: { in: ['Refrigerantes', 'Cervejas'] } }, NOT: { descricao: '' } } }), 0);
    const depois = await retrato();
    assert.deepEqual(depois, { produtos: 83, opcoes: 9 * 2 + 3 * 2, comFoto: 13 });
    // Os adicionais dos lanches e das porções não mudaram.
    assert.equal(await prisma.produtoAdicional.count({ where: { produto: { lojaId } } }), 244);

    const r2 = await ajustarParada(prisma, { aplicar: true });
    assert.deepEqual(r2.mudancas, []);
    assert.deepEqual(await retrato(), depois);
  });
});
