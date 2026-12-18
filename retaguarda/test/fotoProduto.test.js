import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FOTO_BYTES, prepararFoto, problemaDaFoto, tamanhoParaCaber } from '../src/lib/fotoProduto.js';

const arquivo = (size, type = 'image/jpeg') => ({ size, type });
const abrirCom = (largura, altura) => async () => ({ largura, altura, desenho: { fechado: false, close() { this.fechado = true; } } });

test('problemaDaFoto: só PNG, JPEG e WebP, até 25 MB', () => {
  assert.equal(problemaDaFoto(arquivo(1000, 'image/png')), null);
  assert.equal(problemaDaFoto(arquivo(1000, 'image/webp')), null);
  assert.match(problemaDaFoto(arquivo(1000, 'image/gif')), /PNG, JPEG ou WebP/);
  assert.match(problemaDaFoto(arquivo(1000, 'image/svg+xml')), /PNG, JPEG ou WebP/);
  assert.match(problemaDaFoto(arquivo(26 * 1024 * 1024)), /grande demais/);
});

test('tamanhoParaCaber: mantém a proporção e nunca amplia', () => {
  assert.deepEqual(tamanhoParaCaber(4000, 3000), { largura: 1600, altura: 1200 });
  assert.deepEqual(tamanhoParaCaber(941, 1412), { largura: 941, altura: 1412 });
  assert.deepEqual(tamanhoParaCaber(1000, 3000), { largura: 533, altura: 1600 });
});

test('prepararFoto: a que já cabe vai como está', async () => {
  const a = arquivo(200 * 1024);
  let codificou = false;
  const r = await prepararFoto(a, { abrir: abrirCom(1600, 1000), codificar: async () => { codificou = true; } });
  assert.equal(r, a);
  assert.equal(codificou, false);
});

test('prepararFoto: grande é reduzida a 1600 px e a qualidade cai até caber em 500 KB', async () => {
  const chamadas = [];
  const codificar = async (_d, largura, altura, q) => {
    chamadas.push({ largura, altura, q });
    return { size: q > 0.7 ? MAX_FOTO_BYTES + 1 : 300 * 1024 };
  };
  const r = await prepararFoto(arquivo(4 * 1024 * 1024), { abrir: abrirCom(4000, 3000), codificar });
  assert.equal(r.size, 300 * 1024);
  assert.deepEqual(chamadas.map((c) => c.q), [0.85, 0.75, 0.65]);
  assert.ok(chamadas.every((c) => c.largura === 1600 && c.altura === 1200));
});

test('prepararFoto: pequena em pixels mas pesada também é recomprimida; sem caber, encolhe', async () => {
  const tamanhos = [];
  const codificar = async (_d, largura) => {
    tamanhos.push(largura);
    return { size: largura > 1000 ? MAX_FOTO_BYTES + 1 : 100 };
  };
  const r = await prepararFoto(arquivo(MAX_FOTO_BYTES + 10, 'image/png'), { abrir: abrirCom(1500, 1500), codificar });
  assert.equal(r.size, 100);
  assert.ok(tamanhos.includes(1500) && tamanhos.includes(1200) && tamanhos.at(-1) === 960);
});

test('prepararFoto: nunca cabe = erro com texto; o desenho é fechado', async () => {
  const abrir = abrirCom(3000, 3000);
  let desenho;
  await assert.rejects(
    prepararFoto(arquivo(9e6), {
      abrir: async (a) => (desenho = await abrir(a)),
      codificar: async () => ({ size: MAX_FOTO_BYTES + 1 }),
    }),
    /reduzir a foto/,
  );
  assert.equal(desenho.desenho.fechado, true);
});
