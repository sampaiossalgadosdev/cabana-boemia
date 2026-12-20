import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

/**
 * Fotos da Milk tad's (scripts/fotos-milk-tads.js): açaí e milkshakes ganham a foto do grupo, só onde
 * não há foto; a simulação não grava; rodar de novo não cria outra imagem nem muda nada.
 */
describe('fotos da Milk tad\'s', { skip: semBancoDeTeste }, () => {
  let prisma;
  let fotosMilkTads;
  let lojaId;
  const ids = {};

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    ({ fotosMilkTads } = await import('../scripts/fotos-milk-tads.js'));
    lojaId = (await prisma.loja.create({ data: { slug: 'milk-tads', nome: "Milk tad's" } })).id;
    const cat = async (nome) => (await prisma.categoria.create({ data: { lojaId, nome } })).id;
    const acai = await cat('Açaí');
    const milk = await cat('Milkshake');
    const especial = await cat('Milkshake Especial');
    const sundae = await cat('Big Sundae');
    const prod = async (nome, categoriaId, imagemUrl = null) =>
      (ids[nome] = (await prisma.produto.create({ data: { lojaId, nome, categoriaId, precoCentavos: 1000, imagemUrl } })).id);
    await prod('Açaí Pequeno (200 ml)', acai);
    await prod('Açaí Grande (400 ml)', acai);
    await prod('Milkshake de Morango', milk);
    await prod('Milkshake de Uva', milk, 'https://exemplo.test/foto-do-dono.jpg');
    await prod('Milkshake de Nutella', especial);
    await prod('Big Sundae', sundae);
  });

  after(async () => {
    await prisma?.$disconnect();
  });

  const foto = async (nome) => (await prisma.produto.findUnique({ where: { id: ids[nome] } })).imagemUrl;

  test('a simulação lista e não grava', async () => {
    const r = await fotosMilkTads(prisma);
    assert.equal(r.aplicado, false);
    assert.equal(r.mudancas.length, 2 + 2 + 2); // 2 imagens + 2 açaís + 2 milkshakes sem foto
    assert.equal(await foto('Açaí Pequeno (200 ml)'), null);
    assert.equal(await prisma.imagemLoja.count({ where: { lojaId } }), 0);
  });

  test('aplica a foto do grupo só onde não há foto', async () => {
    const r = await fotosMilkTads(prisma, { aplicar: true });
    assert.equal(r.aplicado, true);
    const imagens = await prisma.imagemLoja.findMany({ where: { lojaId }, orderBy: { id: 'asc' } });
    assert.deepEqual(imagens.map((i) => i.mime), ['image/webp', 'image/jpeg']);
    for (const i of imagens) assert.ok(i.dados.length > 0 && i.dados.length <= 500 * 1024);
    const [urlAcai, urlMilk] = imagens.map((i) => `/api/publico/imagens/${i.id}`);
    assert.equal(await foto('Açaí Pequeno (200 ml)'), urlAcai);
    assert.equal(await foto('Açaí Grande (400 ml)'), urlAcai);
    assert.equal(await foto('Milkshake de Morango'), urlMilk);
    assert.equal(await foto('Milkshake de Nutella'), urlMilk);
    assert.equal(await foto('Milkshake de Uva'), 'https://exemplo.test/foto-do-dono.jpg');
    assert.equal(await foto('Big Sundae'), null);
  });

  test('rodar de novo não muda nada e um sabor novo reaproveita a mesma imagem', async () => {
    assert.deepEqual(await fotosMilkTads(prisma, { aplicar: true }), { aplicado: true, mudancas: [] });
    const categoriaId = (await prisma.categoria.findFirst({ where: { lojaId, nome: 'Milkshake' } })).id;
    ids.novo = (await prisma.produto.create({ data: { lojaId, nome: 'Milkshake de Kiwi', categoriaId, precoCentavos: 1000 } })).id;
    const r = await fotosMilkTads(prisma, { aplicar: true });
    assert.deepEqual(r.mudancas, ['Milkshake de Kiwi: foto milk-tads-milkshake.jpg']);
    assert.equal(await prisma.imagemLoja.count({ where: { lojaId } }), 2);
    assert.equal(await foto('novo'), await foto('Milkshake de Morango'));
  });

  test('loja que não existe = erro, nada gravado', async () => {
    await assert.rejects(() => fotosMilkTads(prisma, { aplicar: true, slug: 'nao-existe' }), /não existe/);
  });
});
