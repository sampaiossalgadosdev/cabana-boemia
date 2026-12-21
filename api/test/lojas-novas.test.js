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
 * Top Pizza (pizzaria), da Farmácia Teste e da Parada Obrigatória (catálogo comum, a Parada com
 * adicionais): cria tudo uma vez, rodar de novo não duplica nem desfaz o que o dono editou, e um
 * erro não grava nada nem derruba o processo.
 */
describe('lojas novas no deploy (Top Pizza, Farmácia Teste e Parada Obrigatória)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let semearLojasNovas;
  const logs = [];
  const quieto = { log: (m) => logs.push(m), avisar: (m) => logs.push(m) };

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    ({ semearLojasNovas } = await import('../scripts/semear-lojas-novas.js'));
    // Como no deploy: o banco de imagens antes das lojas novas (a Parada usa as fotos de lá).
    const { semearCatalogoImagens } = await import('../scripts/semear-catalogo-imagens.js');
    await semearCatalogoImagens({ prisma, log: () => {}, avisar: () => {} });
    // Bairros da cidade para a área de entrega da farmácia (o desativado fica de fora).
    const sede = await prisma.cidade.findFirst({ where: { sede: true } });
    await prisma.bairro.createMany({
      data: [{ nome: 'Centro' }, { nome: 'Vila Nova' }, { nome: 'Bairro Velho', ativo: false }].map((b) => ({ ...b, cidadeId: sede.id })),
    });
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  test('cria a loja inativa com 68 sabores, o Monte sua pizza, 5 tamanhos, 8 bordas, logo e foto', async () => {
    const r = await semearLojasNovas({ prisma, ...quieto });
    assert.deepEqual(r, [
      { slug: 'farmacia-teste', resultado: 'CRIADA', produtos: 240 },
      { slug: 'parada-obrigatoria', resultado: 'CRIADA', produtos: 83 },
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
      { slug: 'parada-obrigatoria', resultado: 'JA_EXISTE' },
      { slug: 'top-pizza', resultado: 'JA_EXISTE' },
    ]);
    assert.deepEqual(await semearLojasNovas({ prisma, ...quieto }), [
      { slug: 'farmacia-teste', resultado: 'JA_EXISTE' },
      { slug: 'parada-obrigatoria', resultado: 'JA_EXISTE' },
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
    assert.ok(categorias.every((c) => c.aceitaObservacao === false), 'farmácia: sem campo de observação no app');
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
        // Produto com opções: sem precoCentavos e com as opções válidas.
        { ...base, catalogo: [{ categoria: 'A', produtos: [{ nome: 'X', precoCentavos: 100, opcoes: { titulo: 'Tamanho', itens: [{ nome: 'Copo', precoCentavos: 100 }] } }] }] },
        { ...base, catalogo: [{ categoria: 'A', produtos: [{ nome: 'X', opcoes: { titulo: 'Tamanho', itens: [{ nome: 'Copo', precoCentavos: 0 }] } }] }] },
        { ...base, catalogo: [{ categoria: 'A', produtos: [{ nome: 'X', opcoes: { titulo: '', itens: [{ nome: 'Copo', precoCentavos: 100 }] } }] }] },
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

  test('parada obrigatória: loja inativa, vermelho-escura, com WhatsApp e logo, sem razão social nem endereço, turno sem horários', async () => {
    const loja = await prisma.loja.findUnique({ where: { slug: 'parada-obrigatoria' } });
    assert.equal(loja.nome, 'Parada Obrigatória');
    assert.equal(loja.ativa, false, 'nasce inativa');
    assert.equal(loja.oculta, false);
    assert.equal(loja.corPrimaria, '#9E0A14');
    assert.equal(loja.corPrimariaPadrao, '#9E0A14');
    assert.equal(loja.whatsapp, '5543996199210');
    assert.equal(loja.razaoSocial, null);
    assert.equal(loja.documento, null);
    assert.equal(loja.endereco, null);
    assert.equal(loja.modoEntrega, 'PROPRIO');
    assert.equal(loja.aceitePedidos, 'AUTOMATICO');
    assert.match(loja.logoUrl, /^\/api\/publico\/imagens\/\d+$/);
    assert.equal(loja.logoUrlPadrao, loja.logoUrl);
    const imagens = await prisma.imagemLoja.findMany({ where: { lojaId: loja.id } });
    assert.equal(imagens.length, 1, 'só a logo');
    assert.equal(imagens[0].mime, 'image/png');
    assert.ok(imagens[0].dados.length <= 500 * 1024);
    const turnos = await prisma.turno.findMany({ where: { lojaId: loja.id }, include: { horarios: true, _count: { select: { produtos: true } } } });
    assert.deepEqual(turnos.map((t) => [t.nome, t.horarios.length, t._count.produtos]), [['Lanchonete', 0, 83]]);
    assert.equal(await prisma.areaEntrega.count({ where: { lojaId: loja.id } }), 0);
    assert.equal(await prisma.ilhaImpressao.count({ where: { lojaId: loja.id, padrao: true } }), 1);
  });

  test('parada obrigatória: cada categoria, nome, ordem e preço como no cardápio', async () => {
    // Digitado de novo a partir do pedido do dono (não lido do JSON): "nome|preço em reais".
    const esperado = {
      Lanches: `Misto Quente|10
        X Burguer|12
        X Salada|14
        X Bacon|18
        X Calabresa|18
        X Frango|18
        X Egg|16
        X Tudo|22
        X Preferido|26
        X Corneta|16
        X Costela|17
        X Alcatra|20
        X Cala-Bacon|17
        Cachorro Quente|14
        Cachorro Quente Especial|17
        Dog Frango|18
        X Trevo|16
        Dog Egg|16
        Dog Parada|16
        Dog Parada Especial|20
        X Strogonoff de Carne|18
        X Strogonoff de Frango|18`,
      Porções: `Batata Frita|20
        Batata Frita com Calabresa|24
        Batata, Queijo e Bacon|27
        Batata, Queijo, Bacon, Calabresa e Cheddar|32
        Frango à Passarinho|30
        Calabresa Acebolada|28
        Calabresa e Polenta Frita|30
        Presunto e Queijo|25
        Salame|20
        Panceta e Mandioca|30
        Anéis de Cebola|25
        Sambiquira|30
        Lambari|38
        Queixinho da Tilápia|25
        Tilápia em Posta|25
        Filé de Tilápia|38
        Pacu|30
        Polenta|20
        Salada (Tomate, Alface e Cebola)|10
        Arroz|10
        Mandioca Frita|15
        Mandioca Frita e Bacon|20
        Costela Acebolada com Mandioca|45
        Alcatra Acebolada e Pão Torrado|48
        Alcatra, Batata, Calabresa e Mandioca|55
        Filé de Tilápia, Panceta, Polenta e Anéis de Cebola|60`,
      // Um por sabor com a escolha Copo (R$ 10) / Jarra (R$ 20): o preço do produto é o menor.
      Sucos: ['Abacaxi', 'Abacaxi com Hortelã', 'Acerola', 'Coco', 'Morango', 'Maracujá', 'Tangerina', 'Frutas Vermelhas', 'Uva']
        .map((s) => `Suco de ${s}|10`)
        .join('\n'),
      Batidinhas: `Batidinha de Abacaxi|10
        Batidinha de Morango|10
        Batidinha de Maracujá|12
        Batidinha de Vinho|12
        Caipirinha|12`,
      Refrigerantes: `Conquista 2L|8
        Tropí Cola 2L|9
        Fanta 2L|12
        Fanta 600ml|7
        Fanta Lata|5
        Coca-Cola 2L|15
        Coca-Cola 1L|8
        Coca-Cola Lata|5
        Refri Mini 200ml|3`,
      Cervejas: `Conti Lata|4
        Conti Litrinho Azul|3
        Brahma Lata|5
        Brahma Litrinho|4
        Brahma Garrafa|9
        Skol Lata|5
        Skol Litrinho|4
        Skol Garrafa|10
        Original Garrafa|12
        Original Lata|6
        Antarctica Garrafa|10
        Antarctica Lata|5`,
    };
    const loja = await prisma.loja.findUnique({ where: { slug: 'parada-obrigatoria' } });
    const categorias = await prisma.categoria.findMany({
      where: { lojaId: loja.id },
      orderBy: { ordem: 'asc' },
      include: { produtos: { orderBy: { ordem: 'asc' } } },
    });
    assert.deepEqual(categorias.map((c) => c.nome), ['Lanches', 'Porções', 'Sucos', 'Batidinhas', 'Refrigerantes', 'Cervejas']);
    // Dica do campo de observação no app (lanches e porções ficam com a padrão do app).
    assert.deepEqual(categorias.map((c) => c.dicaObservacao), [
      null,
      null,
      'Ex.: sem açúcar, com gelo',
      'Digite aqui a sua preferência',
      'Ex.: quente ou gelado',
      'Ex.: quente ou gelado',
    ]);
    // Bebida alcoólica (+18): Batidinhas e Cervejas.
    assert.deepEqual(categorias.map((c) => c.alcoolica), [false, false, false, true, false, true]);
    assert.deepEqual(categorias.map((c) => c.produtos.length), [22, 26, 9, 5, 9, 12]);
    for (const c of categorias) {
      const linhas = esperado[c.nome].split('\n').map((l) => l.trim().split('|'));
      assert.deepEqual(
        c.produtos.map((p) => [p.nome, p.precoCentavos]),
        linhas.map(([nome, reais]) => [nome, Number(reais) * 100]),
        c.nome,
      );
    }
    const todos = categorias.flatMap((c) => c.produtos);
    assert.ok(todos.every((p) => p.tipoPreco === 'UNIDADE' && p.ativo && p.disponivelHoje && p.pizza === null && !p.controlaEstoque));
    const lanches = categorias[0].produtos;
    assert.ok(lanches.every((p) => p.descricao.startsWith('Pão') && p.descricao.endsWith('.')), 'todo lanche com a descrição');
    assert.equal(lanches.find((p) => p.nome === 'X Strogonoff de Carne').descricao, 'Pão, mussarela, tomate, milho, alface, batata palha e strogonoff de carne.');
    assert.equal(lanches.find((p) => p.nome === 'X Strogonoff de Frango').descricao, 'Pão, mussarela, tomate, milho, alface, batata palha e strogonoff de frango.');
    assert.equal(lanches.find((p) => p.nome === 'X Burguer').descricao, 'Pão, hambúrguer, presunto, mussarela e batata palha.');
    assert.ok(categorias.slice(1, 4).every((c) => c.produtos.every((p) => p.descricao === '' && p.imagemUrl === null)), 'porções, sucos e batidinhas sem descrição nem foto');

    // Sucos: escolha obrigatória "Tamanho" Copo R$ 10 / Jarra R$ 20.
    const opcoesDe = async (id) => (await prisma.opcaoProduto.findMany({ where: { produtoId: id }, orderBy: { ordem: 'asc' } })).map((o) => [o.nome, o.precoCentavos]);
    for (const suco of categorias[2].produtos) {
      assert.equal(suco.tituloOpcoes, 'Tamanho', suco.nome);
      assert.deepEqual(await opcoesDe(suco.id), [['Copo', 1000], ['Jarra', 2000]], suco.nome);
    }
    // Fanta: escolha "Sabor" Laranja / Uva pelo mesmo preço.
    for (const [nome, preco] of [['Fanta 2L', 1200], ['Fanta 600ml', 700], ['Fanta Lata', 500]]) {
      const f = categorias[4].produtos.find((p) => p.nome === nome);
      assert.equal(f.tituloOpcoes, 'Sabor');
      assert.deepEqual(await opcoesDe(f.id), [['Laranja', preco], ['Uva', preco]], nome);
    }
    // Fotos do banco de imagens: 13 bebidas com foto; as outras 8 sem. Bebida nenhuma com descrição.
    const foto = async (chave) => `/api/publico/catalogo/imagens/${(await prisma.imagemCatalogo.findUnique({ where: { chave } })).id}`;
    const bebidas = [...categorias[4].produtos, ...categorias[5].produtos];
    const comFoto = {
      'Conquista 2L': 'guarana-conquista-2l',
      'Fanta 2L': 'fanta-laranja-2l',
      'Fanta 600ml': 'fanta-laranja-600ml',
      'Fanta Lata': 'fanta-laranja-lata-350ml',
      'Coca-Cola 2L': 'coca-cola-2l',
      'Coca-Cola 1L': 'coca-cola-1l',
      'Coca-Cola Lata': 'coca-cola-lata-350ml',
      'Refri Mini 200ml': 'guarana-conquista-200ml',
      'Brahma Lata': 'brahma-chopp-lata-350ml',
      'Skol Lata': 'skol-lata-350ml',
      'Original Garrafa': 'original-600ml',
      'Original Lata': 'original-lata-350ml',
      'Antarctica Lata': 'antarctica-pilsen-lata-350ml',
    };
    for (const b of bebidas) {
      if (comFoto[b.nome]) assert.equal(b.imagemUrl, await foto(comFoto[b.nome]), b.nome);
      else assert.equal(b.imagemUrl, null, `${b.nome} sem foto no banco`);
    }
    assert.equal(bebidas.filter((b) => b.imagemUrl).length, 13);
    assert.ok(bebidas.every((b) => b.descricao === ''), 'bebidas sem descrição');
  });

  test('parada obrigatória: 10 adicionais em todos os lanches e o cheddar de R$ 5 nas porções (menos salada e arroz)', async () => {
    const loja = await prisma.loja.findUnique({ where: { slug: 'parada-obrigatoria' } });
    const adicionais = await prisma.adicional.findMany({ where: { lojaId: loja.id }, orderBy: { ordem: 'asc' } });
    const dosLanches = [
      ['Bacon', 300],
      ['Calabresa', 300],
      ['Frango', 300],
      ['Hambúrguer', 200],
      ['Catupiry', 200],
      ['Cheddar', 200],
      ['Salsicha', 200],
      ['Ovo', 200],
      ['Mussarela', 200],
      ['Presunto', 200],
    ];
    assert.deepEqual(adicionais.map((a) => [a.nome, a.precoCentavos]), [...dosLanches, ['Cheddar (porção)', 500]]);
    assert.ok(adicionais.every((a) => a.ativo));

    const produtos = await prisma.produto.findMany({
      where: { lojaId: loja.id },
      include: { categoria: true, adicionais: { include: { adicional: true } } },
    });
    const nomesDe = (p) => p.adicionais.map((x) => x.adicional.nome).sort();
    const lanches = produtos.filter((p) => p.categoria.nome === 'Lanches');
    assert.equal(lanches.length, 22);
    for (const p of lanches) assert.deepEqual(nomesDe(p), dosLanches.map(([n]) => n).sort(), p.nome);

    const porcoes = produtos.filter((p) => p.categoria.nome === 'Porções');
    const semAdicional = ['Salada (Tomate, Alface e Cebola)', 'Arroz'];
    for (const p of porcoes) assert.deepEqual(nomesDe(p), semAdicional.includes(p.nome) ? [] : ['Cheddar (porção)'], p.nome);
    assert.equal(porcoes.filter((p) => p.adicionais.length).length, 24);

    const bebidas = produtos.filter((p) => !['Lanches', 'Porções'].includes(p.categoria.nome));
    assert.equal(bebidas.length, 35);
    assert.ok(bebidas.every((p) => p.adicionais.length === 0), 'nenhuma bebida com adicional');

    // No pedido: X Bacon com 2x Bacon extra = 18 + 2 × 3 = R$ 24,00; Batata Frita com o cheddar = R$ 25,00.
    const { carregarParaValores, calcularValores } = await import('../src/services/pedido.service.js');
    const id = (nome) => produtos.find((p) => p.nome === nome).id;
    const ad = (nome) => adicionais.find((a) => a.nome === nome).id;
    const itens = [
      { produtoId: id('X Bacon'), quantidade: 1, adicionais: [{ adicionalId: ad('Bacon'), quantidade: 2 }] },
      { produtoId: id('Batata Frita'), quantidade: 1, adicionais: [{ adicionalId: ad('Cheddar (porção)'), quantidade: 1 }] },
    ];
    const { produtosPorId, pizzaria } = await carregarParaValores(prisma, loja.id, itens);
    assert.equal(calcularValores(itens, produtosPorId, 0, pizzaria).subtotalCentavos, 2400 + 2500);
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
