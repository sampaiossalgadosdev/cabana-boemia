import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Cadastro das lojas novas no deploy (scripts/semear-lojas-novas.js) com os JSONs de verdade da
 * Top Pizza (pizzaria) e da Farmácia Teste (catálogo comum): cria tudo uma vez, rodar de novo não
 * duplica nem desfaz o que o dono editou, e um erro não grava nada nem derruba o processo.
 */
describe('lojas novas no deploy (Top Pizza e Farmácia Teste)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let semearLojasNovas;
  const logs = [];
  const quieto = { log: (m) => logs.push(m), avisar: (m) => logs.push(m) };

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    ({ semearLojasNovas } = await import('../scripts/semear-lojas-novas.js'));
    // Bairros da cidade para a área de entrega da farmácia (o desativado fica de fora).
    await prisma.bairro.createMany({ data: [{ nome: 'Centro' }, { nome: 'Vila Nova' }, { nome: 'Bairro Velho', ativo: false }] });
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  test('cria a loja inativa com 68 sabores, o Monte sua pizza, 5 tamanhos, 8 bordas, logo e foto', async () => {
    const r = await semearLojasNovas({ prisma, ...quieto });
    assert.deepEqual(r, [
      { slug: 'farmacia-teste', resultado: 'CRIADA', produtos: 240 },
      { slug: 'top-pizza', resultado: 'CRIADA', produtos: 69 },
    ]);
    const loja = await prisma.loja.findUnique({ where: { slug: 'top-pizza' } });
    assert.equal(loja.nome, 'Top Pizza');
    assert.equal(loja.ativa, false, 'nasce inativa');
    assert.equal(loja.oculta, false);
    assert.equal(loja.corPrimaria, '#BD8B00');
    assert.equal(loja.corPrimariaPadrao, '#BD8B00');
    assert.match(loja.logoUrl, /^\/api\/publico\/imagens\/\d+$/);
    assert.equal(loja.logoUrlPadrao, loja.logoUrl);

    const produtos = await prisma.produto.findMany({ where: { lojaId: loja.id }, include: { categoria: true, turnos: true } });
    assert.equal(produtos.filter((p) => p.pizza === 'SALGADA').length, 54);
    assert.equal(produtos.filter((p) => p.pizza === 'DOCE').length, 14);
    assert.equal(produtos.filter((p) => p.pizza === 'MONTAR').length, 1);
    assert.ok(produtos.every((p) => p.turnos.length === 1 && p.precoCentavos === 0 && p.ativo && p.disponivelHoje));
    const foto = produtos[0].imagemUrl;
    assert.match(foto, /^\/api\/publico\/imagens\/\d+$/);
    assert.notEqual(foto, loja.logoUrl);
    assert.ok(produtos.every((p) => p.imagemUrl === foto), 'todos com a foto da tampa');
    const nomes = produtos.map((p) => p.nome);
    assert.ok(nomes.includes('01 · Americana') && nomes.includes('54 · Bolonhesa c/ Cheddar'));
    assert.ok(nomes.includes('51 · 4 estações') && nomes.includes('51 · Amor Perfeito'), 'o número repete entre salgadas e doces');
    assert.equal(produtos.find((p) => p.nome === '62 · Brigadeiro').categoria.nome, 'Pizzas Doces');

    const tamanhos = await prisma.tamanhoPizza.findMany({ where: { lojaId: loja.id }, orderBy: { ordem: 'asc' } });
    assert.deepEqual(
      tamanhos.map((t) => [t.nome, t.precoCentavos, t.fatias, t.maxSabores, t.bordaPrecoCentavos]),
      [
        ['Broto', 3500, 4, 1, 600],
        ['Média', 4500, 6, 2, 800],
        ['Grande', 6500, 8, 2, 1000],
        ['Gigante', 8000, 12, 3, 1200],
        ['Big', 10000, 16, 4, 1600],
      ],
    );
    assert.equal(await prisma.bordaPizza.count({ where: { lojaId: loja.id } }), 8);
    assert.deepEqual((await prisma.categoria.findMany({ where: { lojaId: loja.id }, orderBy: { ordem: 'asc' } })).map((c) => c.nome), [
      'Monte sua pizza',
      'Pizzas Salgadas',
      'Pizzas Doces',
    ]);
    assert.deepEqual((await prisma.turno.findMany({ where: { lojaId: loja.id }, include: { horarios: true } })).map((t) => [t.nome, t.horarios.length]), [
      ['Pizzaria', 0],
    ]);
    assert.equal(await prisma.imagemLoja.count({ where: { lojaId: loja.id } }), 2);
    assert.equal(await prisma.ilhaImpressao.count({ where: { lojaId: loja.id, padrao: true } }), 1);
  });

  test('rodar de novo não duplica nada nem desfaz o que o dono editou', async () => {
    const loja = await prisma.loja.findUnique({ where: { slug: 'top-pizza' } });
    await prisma.tamanhoPizza.updateMany({ where: { lojaId: loja.id, nome: 'Broto' }, data: { fatias: 6, precoCentavos: 3900 } });
    await prisma.produto.updateMany({ where: { lojaId: loja.id, nome: '06 · Calabresa' }, data: { ativo: false } });
    const contar = async () => ({
      produtos: await prisma.produto.count({ where: { lojaId: loja.id } }),
      tamanhos: await prisma.tamanhoPizza.count({ where: { lojaId: loja.id } }),
      bordas: await prisma.bordaPizza.count({ where: { lojaId: loja.id } }),
      imagens: await prisma.imagemLoja.count({ where: { lojaId: loja.id } }),
      lojas: await prisma.loja.count({ where: { slug: 'top-pizza' } }),
    });
    const antes = await contar();
    assert.deepEqual(await semearLojasNovas({ prisma, ...quieto }), [
      { slug: 'farmacia-teste', resultado: 'JA_EXISTE' },
      { slug: 'top-pizza', resultado: 'JA_EXISTE' },
    ]);
    assert.deepEqual(await semearLojasNovas({ prisma, ...quieto }), [
      { slug: 'farmacia-teste', resultado: 'JA_EXISTE' },
      { slug: 'top-pizza', resultado: 'JA_EXISTE' },
    ]);
    assert.deepEqual(await contar(), antes);
    const broto = await prisma.tamanhoPizza.findFirst({ where: { lojaId: loja.id, nome: 'Broto' } });
    assert.equal(broto.fatias, 6);
    assert.equal(broto.precoCentavos, 3900);
    assert.equal((await prisma.produto.findFirst({ where: { lojaId: loja.id, nome: '06 · Calabresa' } })).ativo, false);
    assert.ok(logs.some((m) => m.includes('top-pizza já existe: nada a fazer')));
  });

  test('farmácia: loja inativa com logo, 8 categorias de 30 produtos com preço e foto, aberta o dia todo e entregando nos bairros ativos', async () => {
    const loja = await prisma.loja.findUnique({ where: { slug: 'farmacia-teste' } });
    assert.equal(loja.nome, 'Farmácia Teste');
    assert.equal(loja.ativa, false, 'nasce inativa');
    assert.equal(loja.corPrimaria, '#00796B');
    assert.match(loja.descricao, /teste/i);
    assert.match(loja.logoUrl, /^\/api\/publico\/imagens\/\d+$/);
    assert.equal(await prisma.imagemLoja.count({ where: { lojaId: loja.id } }), 1, 'só a logo: as fotos são links');

    const categorias = await prisma.categoria.findMany({ where: { lojaId: loja.id }, orderBy: { ordem: 'asc' }, include: { _count: { select: { produtos: true } } } });
    assert.deepEqual(categorias.map((c) => c.nome), [
      'Medicamentos sem receita',
      'Vitaminas e suplementos',
      'Higiene pessoal',
      'Saúde bucal',
      'Cabelos',
      'Dermocosméticos e proteção solar',
      'Mamãe e bebê',
      'Primeiros socorros e saúde',
    ]);
    assert.ok(categorias.every((c) => c._count.produtos === 30));

    const produtos = await prisma.produto.findMany({ where: { lojaId: loja.id }, include: { turnos: true } });
    assert.ok(produtos.every((p) => p.tipoPreco === 'UNIDADE' && p.precoCentavos > 0 && p.ativo && p.disponivelHoje && p.pizza === null));
    assert.ok(produtos.every((p) => /^https:\/\//.test(p.imagemUrl) && p.descricao.length > 0 && p.nome.length <= 80));
    assert.ok(produtos.every((p) => p.turnos.length === 1));
    const dorflex = produtos.find((p) => p.nome === 'Dorflex 36 Comprimidos');
    assert.match(dorflex.descricao, /Se persistirem os sintomas, o médico deverá ser consultado\.$/);

    const turnos = await prisma.turno.findMany({ where: { lojaId: loja.id }, include: { horarios: true } });
    assert.deepEqual(turnos.map((t) => [t.nome, t.horarios.length]), [['Dia todo', 7]]);
    const area = await prisma.areaEntrega.findMany({ where: { lojaId: loja.id }, include: { bairro: true } });
    assert.deepEqual(area.map((a) => [a.bairro.nome, a.taxaCentavos]).sort(), [['Centro', 500], ['Vila Nova', 500]]);

    // O pedido usa o preço do banco.
    const { carregarParaValores, calcularValores } = await import('../src/services/pedido.service.js');
    const itens = [{ produtoId: dorflex.id, quantidade: 2 }];
    const { produtosPorId, pizzaria } = await carregarParaValores(prisma, loja.id, itens);
    assert.equal(calcularValores(itens, produtosPorId, 0, pizzaria).subtotalCentavos, dorflex.precoCentavos * 2);
  });

  test('JSON de catálogo inválido não grava nada', async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'lojas-novas-'));
    try {
      const base = { loja: { slug: 'catalogo-ruim', nome: 'Catálogo ruim' }, catalogo: [{ categoria: 'A', produtos: [{ nome: 'X', precoCentavos: 100 }] }] };
      const casos = [
        { ...base, catalogo: [{ categoria: 'A', produtos: [{ nome: 'X', precoCentavos: 0 }] }] },
        { ...base, catalogo: [{ categoria: 'A', produtos: [{ nome: 'X', precoCentavos: 100, imagemUrl: 'http://inseguro.com/a.jpg' }] }] },
        { ...base, catalogo: [{ categoria: 'A', produtos: [{ nome: 'X', precoCentavos: 100 }, { nome: 'X', precoCentavos: 200 }] }] },
        { ...base, turno: { nome: 'T', horarios: [{ diaSemana: 7, inicio: '08:00', fim: '18:00' }] } },
        { ...base, catalogo: [] },
        { ...base, loja: { ...base.loja, whatsapp: '1234' } },
        { ...base, adicionais: [{ nome: 'Bacon', precoCentavos: 300, categorias: ['Não existe'] }] },
        { ...base, adicionais: [{ nome: 'Bacon', precoCentavos: 300, categorias: ['A'], exceto: ['Y'] }] },
        { ...base, adicionais: [{ nome: 'Bacon', precoCentavos: 300, categorias: ['A'], exceto: ['X'] }] },
        { ...base, adicionais: [{ nome: 'Bacon', precoCentavos: -1, categorias: ['A'] }] },
        { ...base, adicionais: [{ nome: 'Bacon', precoCentavos: 300, categorias: [] }] },
        { ...base, adicionais: [{ nome: 'Bacon', precoCentavos: 300, categorias: ['A'] }, { nome: 'Bacon', precoCentavos: 200, categorias: ['A'] }] },
      ];
      for (const dados of casos) {
        fs.writeFileSync(path.join(pasta, 'ruim.json'), JSON.stringify(dados));
        const r = await semearLojasNovas({ prisma, pasta, log: () => {}, avisar: () => {} });
        assert.equal(r[0].resultado, 'ERRO', JSON.stringify(dados));
      }
      assert.equal(await prisma.loja.count({ where: { slug: 'catalogo-ruim' } }), 0);
    } finally {
      fs.rmSync(pasta, { recursive: true, force: true });
    }
  });

  test('erro no meio: nada gravado e o log com destaque; o processo sai com 0', async () => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'lojas-novas-'));
    try {
      const dados = JSON.parse(fs.readFileSync(path.join(API, 'prisma/lojas-novas/top-pizza.json'), 'utf8'));
      dados.loja.slug = 'pizza-com-erro';
      dados.loja.logo = 'nao-existe.jpg';
      fs.writeFileSync(path.join(pasta, 'erro.json'), JSON.stringify(dados));
      const avisos = [];
      const r = await semearLojasNovas({ prisma, pasta, log: () => {}, avisar: (m) => avisos.push(m) });
      assert.equal(r[0].resultado, 'ERRO');
      assert.match(avisos[0], /\*\*\* \[lojas-novas\] ERRO NO CADASTRO DA LOJA NOVA pizza-com-erro/);
      assert.equal(await prisma.loja.count({ where: { slug: 'pizza-com-erro' } }), 0);

      // Falha DENTRO da transação (a loja e as imagens já tinham sido inseridas): uma borda com o
      // nome em branco esbarra no CHECK do banco e tudo é desfeito.
      dados.loja.logo = 'top-pizza-logo.jpg';
      fs.copyFileSync(path.join(API, 'prisma/lojas-novas/top-pizza-logo.jpg'), path.join(pasta, 'top-pizza-logo.jpg'));
      fs.copyFileSync(path.join(API, 'prisma/lojas-novas/top-pizza-tampa.jpg'), path.join(pasta, 'top-pizza-tampa.jpg'));
      dados.bordas = ['Catupiry', ' '];
      fs.writeFileSync(path.join(pasta, 'erro.json'), JSON.stringify(dados));
      const r2 = await semearLojasNovas({ prisma, pasta, log: () => {}, avisar: () => {} });
      assert.equal(r2[0].resultado, 'ERRO');
      assert.equal(await prisma.loja.count({ where: { slug: 'pizza-com-erro' } }), 0, 'a transação desfez a loja');
      assert.equal(await prisma.imagemLoja.count({ where: { loja: { slug: 'pizza-com-erro' } } }), 0);

      // O script de verdade, como no deploy, com o banco fora do ar: registra o erro e sai com
      // código 0 (execFileSync lança se o código for outro), para a API subir assim mesmo.
      const saida = execFileSync(process.execPath, ['scripts/semear-lojas-novas.js'], {
        cwd: API,
        env: { ...process.env, DATABASE_URL: 'postgresql://ninguem:nada@127.0.0.1:1/nada?connect_timeout=2' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      assert.equal(typeof saida, 'string');
    } finally {
      fs.rmSync(pasta, { recursive: true, force: true });
    }
  });

  test('a loja criada funciona no pedido: a Grande meio a meio com borda custa R$ 75,00', async () => {
    const loja = await prisma.loja.findUnique({ where: { slug: 'top-pizza' } });
    const { carregarParaValores, calcularValores } = await import('../src/services/pedido.service.js');
    const p = Object.fromEntries((await prisma.produto.findMany({ where: { lojaId: loja.id } })).map((x) => [x.nome, x.id]));
    const grande = await prisma.tamanhoPizza.findFirst({ where: { lojaId: loja.id, nome: 'Grande' } });
    const catupiry = await prisma.bordaPizza.findFirst({ where: { lojaId: loja.id, nome: 'Catupiry' } });
    const itens = [{ produtoId: p['Monte sua pizza'], quantidade: 1, pizza: { tamanhoId: grande.id, sabores: [p['17 · Portuguesa'], p['01 · Americana']], bordaId: catupiry.id } }];
    const { produtosPorId, pizzaria } = await carregarParaValores(prisma, loja.id, itens);
    assert.equal(calcularValores(itens, produtosPorId, 0, pizzaria).subtotalCentavos, 7500);
  });
});
