import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Lote das cidades (decisões do dono, 2026-12-20): a loja puxa todos os bairros da cidade dela com o
 * valor do Taaki, o dono muda o que quiser e o resto acompanha o Taaki; bairro novo do ADMIN aparece
 * sozinho; não se desliga bairro; outra cidade só ligada pelo dono.
 */
describe('cidades: valor da loja e do Taaki', { skip: semBancoDeTeste }, () => {
  let prisma;
  let bairros;
  let sede;
  let proprio;
  let hibrida;
  let taaki;

  const taxas = async (lojaId) => Object.fromEntries((await bairros.listarOndeEntrega(lojaId)).map((b) => [b.nome, b.taxaCentavos]));

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    bairros = await import('../src/services/bairro.service.js');
    sede = await prisma.cidade.findFirst({ where: { sede: true } });
    proprio = await prisma.loja.create({ data: { slug: 'loja-propria', nome: 'Própria', modoEntrega: 'PROPRIO' } });
    hibrida = await prisma.loja.create({ data: { slug: 'loja-hibrida', nome: 'Híbrida', modoEntrega: 'HIBRIDO' } });
    taaki = await prisma.loja.create({ data: { slug: 'loja-taaki', nome: 'Do Taaki', modoEntrega: 'PLATAFORMA' } });
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  test('o valor vem do Taaki, acompanha o Taaki até o dono mudar; bairro novo aparece sozinho; sem valor não entrega', async () => {
    const centro = await bairros.criarBairroAdmin({ nome: 'Centro', ativo: true });
    const vila = await bairros.criarBairroAdmin({ nome: 'Vila Rural', ativo: true });
    assert.equal(centro.cidadeId, sede.id, 'sem cidade: a sede');
    // Sem taxa do Taaki: ninguém entrega.
    assert.deepEqual(await taxas(proprio.id), {});
    await bairros.definirTaakiPadrao(null, 300);
    await bairros.definirTaaki(vila.id, { taxaCentavos: 500 });
    for (const loja of [proprio, hibrida, taaki]) assert.deepEqual(await taxas(loja.id), { Centro: 300, 'Vila Rural': 500 }, loja.slug);

    // O dono muda o Centro: fica o dele; a Vila Rural segue o Taaki.
    await bairros.atualizar(proprio.id, centro.id, { taxaCentavos: 0 });
    await bairros.definirTaaki(vila.id, { taxaCentavos: 600 });
    await bairros.definirTaakiPadrao(null, 350);
    assert.deepEqual(await taxas(proprio.id), { Centro: 0, 'Vila Rural': 600 });
    assert.deepEqual(await taxas(hibrida.id), { Centro: 350, 'Vila Rural': 600 });
    // A loja do Taaki não muda as taxas.
    await assert.rejects(bairros.atualizar(taaki.id, centro.id, { taxaCentavos: 100 }), (e) => e.codigo === 'TABELA_DO_TAAKI');
    // Não se desliga bairro do Taaki.
    await assert.rejects(bairros.atualizar(proprio.id, vila.id, { ativo: false }), (e) => e.codigo === 'BAIRRO_NAO_DESLIGA');

    // Bairro novo do ADMIN: aparece em todas as lojas da cidade, com o padrão do Taaki.
    await bairros.criarBairroAdmin({ nome: 'Jardim Novo', ativo: true });
    assert.equal((await taxas(proprio.id))['Jardim Novo'], 350);
    assert.equal((await taxas(taaki.id))['Jardim Novo'], 350);

    // Sem padrão na cidade: o bairro sem exceção fica sem valor; a loja com motoboy próprio define o dela.
    await bairros.definirTaakiPadrao(null, null);
    assert.equal((await taxas(hibrida.id))['Jardim Novo'], undefined);
    const tela = await bairros.listarParaDono(hibrida.id);
    assert.equal(tela.bairros.find((b) => b.nome === 'Jardim Novo').taxaCentavos, null, 'aparece sem valor na tela');
    await bairros.atualizar(hibrida.id, (await prisma.bairro.findFirst({ where: { nome: 'Jardim Novo' } })).id, { taxaCentavos: 450 });
    assert.equal((await taxas(hibrida.id))['Jardim Novo'], 450);
    await bairros.definirTaakiPadrao(null, 350);
  });

  test('outra cidade: só depois que o dono liga; o mesmo nome de bairro em cada cidade; pedido guarda o nome com a cidade', async () => {
    const pinhal = await bairros.criarCidade({ nome: 'Ribeirão do Pinhal', uf: 'PR' });
    const centroPinhal = await bairros.criarBairroAdmin({ nome: 'Centro', cidadeId: pinhal.id, ativo: true });
    assert.equal(centroPinhal.rotulo, 'Centro · Ribeirão do Pinhal');
    await bairros.definirTaakiPadrao(pinhal.id, 2000);
    assert.equal((await taxas(proprio.id))['Centro · Ribeirão do Pinhal'], undefined);
    await bairros.ligarCidade(proprio.id, pinhal.id, true);
    assert.equal((await taxas(proprio.id))['Centro · Ribeirão do Pinhal'], 2000);
    const t = await bairros.taxaDaLoja(proprio.id, centroPinhal.id, {});
    assert.equal(t.nome, 'Centro · Ribeirão do Pinhal');
    assert.equal(t.cidade, 'Ribeirão do Pinhal');
    assert.equal(t.outraCidade, true);
    await bairros.ligarCidade(proprio.id, pinhal.id, false);
    await assert.rejects(bairros.taxaDaLoja(proprio.id, centroPinhal.id, {}), (e) => e.codigo === 'BAIRRO_FORA_DA_AREA');
    // Cidade da loja = Ribeirão do Pinhal: lá o Centro é a cidade dela (não é outra cidade).
    await prisma.loja.update({ where: { id: hibrida.id }, data: { cidadeId: pinhal.id } });
    const daHibrida = await bairros.taxaDaLoja(hibrida.id, centroPinhal.id, {});
    assert.equal(daHibrida.outraCidade, false);
    await prisma.loja.update({ where: { id: hibrida.id }, data: { cidadeId: null } });
  });

  test('locais: só a loja com motoboy próprio; na híbrida não valem', async () => {
    const local = await bairros.criar(proprio.id, { nome: 'Sítio São João', taxaCentavos: 1500 });
    assert.equal(local.local, true);
    assert.equal((await taxas(proprio.id))['Sítio São João'], 1500);
    assert.equal((await taxas(hibrida.id))['Sítio São João'], undefined);
    await assert.rejects(bairros.criar(hibrida.id, { nome: 'Sítio da Híbrida', taxaCentavos: 100 }), (e) => e.codigo === 'LOCAL_SO_MOTOBOY_PROPRIO');
    // A loja virou híbrida: o local dela deixa de valer (fica guardado).
    await prisma.loja.update({ where: { id: proprio.id }, data: { modoEntrega: 'HIBRIDO' } });
    assert.equal((await taxas(proprio.id))['Sítio São João'], undefined);
    await prisma.loja.update({ where: { id: proprio.id }, data: { modoEntrega: 'PROPRIO' } });
  });

  test('relatório do frete de cada loja (só leitura): marca o que entrou com o padrão do Taaki e o que está sem valor', async () => {
    const { gerarRelatorio } = await import('../scripts/relatorio-bairros-lojas.js');
    const texto = await gerarRelatorio(prisma);
    assert.match(texto, /## Própria \(loja-propria\)/);
    assert.match(texto, /\| Centro \| Grátis \| valor da loja \|/);
    assert.match(texto, /\| Vila Rural \| R\$ 6,00 \| \*\*padrão do Taaki \(entrou agora; conferir\)\*\* \|/);
    assert.match(texto, /Sítio São João \| R\$ 15,00 \| local da loja/);
    assert.ok(!/@|43999/.test(texto), 'sem dados de clientes');
  });
});
