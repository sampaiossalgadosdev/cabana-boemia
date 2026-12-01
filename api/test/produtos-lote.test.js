import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';
import { reajustarPreco } from '@restaurante/shared/reajuste';

/**
 * Alteração em lote dos produtos (retaguarda › "Alterar em lote"): tudo ou nada, só produtos da
 * loja, cada campo com as suas regras e o preço só como reajuste (conferido contra a tela).
 */
describe('produtos em lote', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tokenDono;
  let tokenAtendente;
  let eventos = [];
  let pararEventos;
  /** Três produtos por unidade da loja 1 (P1 < P2 < P3 em id) e o prato por kg (preço 0, inativo). */
  let P1;
  let P2;
  let P3;
  let porKg;
  const outra = {};

  async function api(metodo, rota, corpo, token = tokenDono) {
    const headers = { authorization: `Bearer ${token}` };
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const lote = (produtos, alteracao, token) => api('POST', '/retaguarda/produtos/lote', { produtoIds: produtos.map((p) => p.id), alteracao }, token);
  const ler = (p) => prisma.produto.findUnique({ where: { id: p.id }, include: { adicionais: true } });
  const precos = async (...ps) => Promise.all(ps.map(async (p) => (await ler(p)).precoCentavos));
  /** O que a tela manda: o preço novo de cada produto, com o mesmo cálculo do shared. */
  const reajuste = async (produtos, modo, direcao, valor) => ({
    campo: 'PRECO',
    modo,
    direcao,
    valor,
    precosNovos: await Promise.all(
      produtos.map(async (p) => ({ produtoId: p.id, precoCentavos: reajustarPreco((await ler(p)).precoCentavos, { modo, direcao, valor }) })),
    ),
  });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarDono, criarAtendente } = await import('../src/services/usuario.service.js');
    const { aoEmitirParaEquipe } = await import('../src/lib/eventos.js');
    pararEventos = aoEmitirParaEquipe((evento, dados) => eventos.push({ evento, dados }));

    [P1, P2, P3] = await prisma.produto.findMany({ where: { lojaId: 1, tipoPreco: 'UNIDADE' }, orderBy: { id: 'asc' }, take: 3 });
    porKg = await prisma.produto.findFirst({ where: { lojaId: 1, tipoPreco: 'POR_KG' } });
    assert.ok(P3 && porKg, 'o seed tem produtos por unidade e o prato por kg');
    await prisma.produto.update({ where: { id: porKg.id }, data: { ativo: false, precoCentavos: 0 } });

    outra.loja = await prisma.loja.create({ data: { slug: 'outra-lote', nome: 'Outra' } });
    outra.categoria = await prisma.categoria.create({ data: { lojaId: outra.loja.id, nome: 'Dela' } });
    outra.produto = await prisma.produto.create({
      data: { lojaId: outra.loja.id, nome: 'Produto dela', categoriaId: outra.categoria.id, precoCentavos: 500 },
    });
    outra.adicional = await prisma.adicional.create({ data: { lojaId: outra.loja.id, nome: 'Extra dela', precoCentavos: 100 } });
    outra.ilha = await prisma.ilhaImpressao.create({ data: { lojaId: outra.loja.id, nome: 'Fora', padrao: true } });

    await criarDono({ nome: 'Dono', email: 'dono-lote@teste.com', senha: 'senha-do-dono' });
    await criarAtendente({ lojaId: 1, nome: 'Atendente', email: 'atendente-lote@teste.com', senha: 'senha-da-atendente' });
    servidor = http.createServer(criarApp({ log: false }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) =>
      (
        await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, senha }) })).json()
      ).accessToken;
    tokenDono = await login('dono-lote@teste.com', 'senha-do-dono');
    tokenAtendente = await login('atendente-lote@teste.com', 'senha-da-atendente');
  });

  beforeEach(async () => {
    eventos = [];
    await prisma.produto.updateMany({ where: { id: { in: [P1.id, P2.id, P3.id] } }, data: { ativo: true, disponivelHoje: true } });
    await prisma.produto.update({ where: { id: P1.id }, data: { precoCentavos: 1000 } });
    await prisma.produto.update({ where: { id: P2.id }, data: { precoCentavos: 2550 } });
    await prisma.produto.update({ where: { id: P3.id }, data: { precoCentavos: 50 } });
  });

  after(async () => {
    pararEventos?.();
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('validação e acesso: sem produtos, campo desconhecido, "definir o mesmo preço" e atendente', async () => {
    assert.equal((await lote([], { campo: 'ATIVO', valor: false })).status, 400);
    assert.equal((await api('POST', '/retaguarda/produtos/lote', { produtoIds: [P1.id, P1.id], alteracao: { campo: 'ATIVO', valor: false } })).status, 400);
    assert.equal((await lote([P1], { campo: 'NOME', valor: 'x' })).status, 400);
    assert.equal((await lote([P1], { campo: 'PRECO', modo: 'DEFINIR', direcao: 'AUMENTAR', valor: 500, precosNovos: [] })).status, 400);
    assert.equal((await lote([P1], { campo: 'PRECO', modo: 'PERCENTUAL', direcao: 'AUMENTAR', valor: 0, precosNovos: [] })).status, 400);
    assert.equal((await lote([P1], { campo: 'ATIVO', valor: false }, tokenAtendente)).status, 403);
    assert.equal((await ler(P1)).ativo, true, 'nada mudou');
  });

  test('produto de outra loja (ou inexistente) recusa o lote inteiro', async () => {
    const cat = await prisma.categoria.findFirst({ where: { lojaId: 1, id: { not: P1.categoriaId } } });
    let r = await lote([P1, outra.produto], { campo: 'CATEGORIA', categoriaId: cat.id });
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'PRODUTO_INVALIDO');
    r = await lote([P1, { id: 999999 }], { campo: 'ATIVO', valor: false });
    assert.equal(r.corpo.erro.codigo, 'PRODUTO_INVALIDO');
    assert.equal((await ler(P1)).categoriaId, P1.categoriaId, 'P1 não mudou de categoria');
    assert.equal((await ler(P1)).ativo, true);
    assert.equal((await prisma.produto.findUnique({ where: { id: outra.produto.id } })).categoriaId, outra.categoria.id);
    assert.equal(eventos.length, 0);
  });

  test('categoria: move os produtos, conta só os que mudaram, categoria de outra loja recusada', async () => {
    const destino = await prisma.categoria.create({ data: { lojaId: 1, nome: 'Destino do lote', ativo: false } });
    let r = await lote([P1, P2], { campo: 'CATEGORIA', categoriaId: destino.id });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo, { alterados: 2, total: 2 });
    assert.equal((await ler(P2)).categoriaId, destino.id, 'categoria inativa é destino válido');
    assert.deepEqual(eventos.map((e) => [e.evento, e.dados.origem]), [['cardapio:atualizado', 'produtos']]);

    eventos = [];
    r = await lote([P1, P2], { campo: 'CATEGORIA', categoriaId: destino.id });
    assert.deepEqual(r.corpo, { alterados: 0, total: 2 });
    assert.equal(eventos.length, 0, 'nada mudou, nenhum aviso');

    r = await lote([P1], { campo: 'CATEGORIA', categoriaId: outra.categoria.id });
    assert.equal(r.corpo.erro.codigo, 'CATEGORIA_INVALIDA');
    await lote([P1, P2], { campo: 'CATEGORIA', categoriaId: P1.categoriaId });
    await prisma.produto.update({ where: { id: P2.id }, data: { categoriaId: P2.categoriaId } });
  });

  test('ativo e disponível hoje; ativar produto sem preço bloqueia tudo e diz qual', async () => {
    let r = await lote([P1, P2], { campo: 'ATIVO', valor: false });
    assert.deepEqual(r.corpo, { alterados: 2, total: 2 });
    r = await lote([P1, porKg], { campo: 'ATIVO', valor: true });
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'PRECO_OBRIGATORIO');
    assert.match(r.corpo.erro.mensagem, new RegExp(porKg.nome));
    assert.deepEqual(r.corpo.erro.detalhes.produtos, [{ id: porKg.id, nome: porKg.nome }]);
    assert.equal((await ler(P1)).ativo, false, 'P1 não foi ativado (tudo ou nada)');
    assert.equal((await lote([P1, P2], { campo: 'ATIVO', valor: true })).corpo.alterados, 2);

    eventos = [];
    r = await lote([P1, P3], { campo: 'DISPONIVEL_HOJE', valor: false });
    assert.deepEqual(r.corpo, { alterados: 2, total: 2 });
    assert.equal((await ler(P3)).disponivelHoje, false);
    assert.deepEqual(eventos.map((e) => e.dados.origem), ['cardapio-do-dia']);
  });

  test('ilha: manda para uma ilha (até inativa), volta a seguir a categoria; ilha de outra loja recusada', async () => {
    const ilha = await prisma.ilhaImpressao.create({ data: { lojaId: 1, nome: 'Pastel do lote', ativa: false } });
    let r = await lote([P1, P2], { campo: 'ILHA', ilhaId: ilha.id });
    assert.deepEqual(r.corpo, { alterados: 2, total: 2 });
    assert.equal((await ler(P2)).ilhaId, ilha.id);
    r = await lote([P1, P2, P3], { campo: 'ILHA', ilhaId: null });
    assert.deepEqual(r.corpo, { alterados: 2, total: 3 }, 'P3 já seguia a categoria');
    assert.equal((await ler(P1)).ilhaId, null);
    r = await lote([P1], { campo: 'ILHA', ilhaId: outra.ilha.id });
    assert.equal(r.corpo.erro.codigo, 'ILHA_INVALIDA');
    assert.equal((await ler(P1)).ilhaId, null);
  });

  test('adicionais: incluir e tirar (o que não tem não conta); por quilo bloqueia o incluir', async () => {
    const [bacon, queijo, ovo] = await Promise.all(
      ['Bacon lote', 'Queijo lote', 'Ovo lote'].map((nome) => prisma.adicional.create({ data: { lojaId: 1, nome, precoCentavos: 300 } })),
    );
    let r = await lote([P1, P2], { campo: 'ADICIONAIS', acao: 'INCLUIR', adicionalIds: [bacon.id, queijo.id] });
    assert.deepEqual(r.corpo, { alterados: 2, total: 2 });
    r = await lote([P1, P2, P3], { campo: 'ADICIONAIS', acao: 'INCLUIR', adicionalIds: [bacon.id] });
    assert.deepEqual(r.corpo, { alterados: 1, total: 3 }, 'só o P3 ganhou o bacon');
    r = await lote([P1, P3], { campo: 'ADICIONAIS', acao: 'TIRAR', adicionalIds: [queijo.id] });
    assert.deepEqual(r.corpo, { alterados: 1, total: 2 }, 'o P3 não tinha queijo');
    assert.deepEqual((await ler(P1)).adicionais.map((a) => a.adicionalId), [bacon.id]);
    assert.deepEqual((await ler(P2)).adicionais.map((a) => a.adicionalId).sort(), [bacon.id, queijo.id].sort());

    r = await lote([P1, porKg], { campo: 'ADICIONAIS', acao: 'INCLUIR', adicionalIds: [ovo.id] });
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'POR_KG_SEM_ADICIONAIS');
    assert.deepEqual(r.corpo.erro.detalhes.produtos, [{ id: porKg.id, nome: porKg.nome }]);
    assert.ok(!(await ler(P1)).adicionais.some((a) => a.adicionalId === ovo.id), 'P1 não ganhou o ovo (tudo ou nada)');
    assert.equal((await lote([porKg], { campo: 'ADICIONAIS', acao: 'TIRAR', adicionalIds: [ovo.id] })).corpo.alterados, 0, 'tirar de por quilo pode');

    r = await lote([P1], { campo: 'ADICIONAIS', acao: 'INCLUIR', adicionalIds: [outra.adicional.id] });
    assert.equal(r.corpo.erro.codigo, 'ADICIONAL_INVALIDO');
    await prisma.produtoAdicional.deleteMany({ where: { produtoId: { in: [P1.id, P2.id, P3.id] } } });
  });

  test('preço: reajuste percentual e fixo, arredondado no centavo', async () => {
    let r = await lote([P1, P2], await reajuste([P1, P2], 'PERCENTUAL', 'AUMENTAR', 1000));
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual(r.corpo, { alterados: 2, total: 2 });
    assert.deepEqual(await precos(P1, P2), [1100, 2805]);
    r = await lote([P2], await reajuste([P2], 'PERCENTUAL', 'DIMINUIR', 750)); // 28,05 − 7,5% = 25,94625
    assert.deepEqual(await precos(P2), [2595]);
    r = await lote([P1, P2], await reajuste([P1, P2], 'VALOR', 'DIMINUIR', 95));
    assert.deepEqual(await precos(P1, P2), [1005, 2500]);
    assert.deepEqual(eventos.map((e) => e.dados.origem), ['produtos', 'produtos', 'produtos']);
  });

  test('preço: algum ficaria ≤ 0 = bloqueia tudo e diz quais', async () => {
    const r = await lote([P1, P2, P3], await reajuste([P1, P2, P3], 'VALOR', 'DIMINUIR', 50));
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'PRECO_INVALIDO');
    assert.match(r.corpo.erro.mensagem, new RegExp(P3.nome));
    assert.deepEqual(r.corpo.erro.detalhes.produtos, [{ id: P3.id, nome: P3.nome, atual: 50, novo: 0 }]);
    assert.deepEqual(await precos(P1, P2, P3), [1000, 2550, 50], 'nenhum preço mudou');
    const tudo = await lote([P1], await reajuste([P1], 'PERCENTUAL', 'DIMINUIR', 10000));
    assert.equal(tudo.corpo.erro.codigo, 'PRECO_INVALIDO', '−100% zera');
    assert.equal(eventos.length, 0);
  });

  test('preço: o preço mudou depois da conferência = 409 e nada gravado', async () => {
    const corpo = await reajuste([P1, P2], 'PERCENTUAL', 'AUMENTAR', 1000);
    await prisma.produto.update({ where: { id: P2.id }, data: { precoCentavos: 3000 } }); // outra aba mudou
    const r = await lote([P1, P2], corpo);
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'PRECO_ALTERADO');
    assert.deepEqual(r.corpo.erro.detalhes.produtos, [{ id: P2.id, nome: P2.nome, atual: 3000, novo: 3300 }]);
    assert.deepEqual(await precos(P1, P2), [1000, 3000]);
    const semUm = await lote([P1, P2], { ...corpo, precosNovos: corpo.precosNovos.slice(0, 1) });
    assert.equal(semUm.corpo.erro.codigo, 'PRECO_ALTERADO', 'faltou o preço de um produto');
  });

  test('erro no meio da gravação desfaz o que já tinha sido gravado (transação)', async () => {
    // Trigger de teste: falha ao gravar o P2, depois que o P1 (id menor) já foi gravado.
    await prisma.$executeRawUnsafe(
      `CREATE OR REPLACE FUNCTION teste_lote_falha() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'falha de teste'; END $$ LANGUAGE plpgsql`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER teste_lote_falha BEFORE UPDATE ON "Produto" FOR EACH ROW WHEN (NEW.id = ${Number(P2.id)}) EXECUTE FUNCTION teste_lote_falha()`,
    );
    try {
      const r = await lote([P1, P2], await reajuste([P1, P2], 'VALOR', 'AUMENTAR', 100));
      assert.equal(r.status, 500);
      assert.deepEqual(await precos(P1, P2), [1000, 2550], 'o P1 voltou ao preço de antes');
      const cat = await prisma.categoria.findFirst({ where: { lojaId: 1, id: { not: P1.categoriaId } } });
      assert.equal((await lote([P1, P2], { campo: 'CATEGORIA', categoriaId: cat.id })).status, 500);
      assert.equal((await ler(P1)).categoriaId, P1.categoriaId);
      assert.equal(eventos.length, 0, 'sem aviso ao PDV');
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS teste_lote_falha ON "Produto"');
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS teste_lote_falha()');
    }
  });
});
