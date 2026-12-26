/**
 * Página do cupom do QR code (taakidelivery.com.br/cupom): só nos hosts do Taaki, o cupom de
 * TAAKI_CUPOM_QR (padrão TESTE10), /cupom/<CÓDIGO>, as situações sem os botões, o link do app
 * (intent do Android com a Play de reserva e o esquema do iPhone), a CSP com o script só do servidor
 * e o banco fora do ar mostrando só o código.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { criarRotasTaaki } from '../src/routes/taaki.routes.js';
import { CUPOM_QR_PADRAO, ESPERA_ABRIR_MS, ESPERA_LOJA_MS, LINK_APP_CUPONS, PACOTE_APP, lerCupomDoQr, linkAndroid } from '../src/lib/paginaCupom.js';

const PLAY = 'https://play.google.com/store/apps/details?id=br.com.taaki.app';
const CUPONS = {
  BAILE10: { codigo: 'BAILE10', valor: 'R$ 10', regras: ['Sem pedido mínimo', 'Válido até 27/12 às 23:59'], situacao: 'DISPONIVEL', inicio: new Date() },
  ACABOU: { codigo: 'ACABOU', valor: 'R$ 5', regras: [], situacao: 'ESGOTADO', inicio: new Date() },
  DEPOIS: { codigo: 'DEPOIS', valor: '10%', regras: [], situacao: 'AINDA_NAO', inicio: new Date('2026-12-26T23:00:00Z') },
  VELHO: { codigo: 'VELHO', valor: 'R$ 5', regras: [], situacao: 'VENCIDO', inicio: new Date() },
};

let servidor;
let porta;
let bancoFora = false;
const pedidos = [];

before(async () => {
  const app = express();
  app.use(
    criarRotasTaaki({
      hosts: ['taakidelivery.com.br'],
      destinosApp: { padrao: PLAY, ios: null },
      cupomQr: 'BAILE10',
      buscarCupom: async (codigo) => {
        pedidos.push(codigo);
        if (bancoFora) throw new Error('banco fora');
        return CUPONS[codigo] ?? null;
      },
    }),
  );
  app.use((req, res) => res.status(418).send('fora do Taaki'));
  servidor = http.createServer(app);
  await new Promise((r) => servidor.listen(0, r));
  porta = servidor.address().port;
});

after(() => new Promise((r) => servidor.close(r)));

function pedir(caminho, host = 'taakidelivery.com.br') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: porta, path: caminho, headers: { Host: host } }, (res) => {
      const partes = [];
      res.on('data', (p) => partes.push(p));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corpo: Buffer.concat(partes).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('TAAKI_CUPOM_QR: vazio ou inválido = TESTE10; normaliza como no app', () => {
  assert.equal(lerCupomDoQr({}), CUPOM_QR_PADRAO);
  assert.equal(CUPOM_QR_PADRAO, 'TESTE10');
  assert.equal(lerCupomDoQr({ TAAKI_CUPOM_QR: ' baile-10 ' }), 'BAILE10');
  assert.equal(lerCupomDoQr({ TAAKI_CUPOM_QR: 'a' }), 'TESTE10');
});

test('/cupom mostra o cupom do QR com "Abrir o app" e os passos', async () => {
  const r = await pedir('/cupom');
  assert.equal(r.status, 200);
  assert.equal(pedidos.at(-1), 'BAILE10');
  assert.match(r.headers['content-security-policy'], /script-src 'self'/);
  assert.doesNotMatch(r.headers['content-security-policy'], /unsafe-inline'[^;]*script|script-src[^;]*unsafe/);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['x-robots-tag'], 'noindex');
  assert.match(r.corpo, /<img class="logo" src="\/taaki\/logo\.png"/);
  assert.match(r.corpo, /<p class="codigo" id="codigo">BAILE10<\/p>/);
  assert.match(r.corpo, /<p class="valor">R\$ 10<\/p>/);
  assert.match(r.corpo, /Válido até 27\/12 às 23:59/);
  assert.doesNotMatch(r.corpo, /id="copiar"|Seu código|pelo app<\/p>/, 'sem o botão de copiar, o "Seu código" e o texto embaixo do valor (pedido do dono)');
  assert.match(r.corpo, /<span class="rotulo">Cupom de desconto<\/span>/);
  assert.match(r.corpo, /<p>Toque em <strong>Abrir o app<\/strong><\/p>/);
  assert.match(r.corpo, /Cole o código no campo do <strong>cupom<\/strong>/);
  assert.match(r.corpo, /id="abrir" href="deliveryabatia:\/\/cupons"/);
  assert.ok(r.corpo.includes(`data-android="${linkAndroid(PLAY)}"`));
  assert.match(r.corpo, /data-loja="\/app"/);
  assert.match(r.corpo, /<script src="\/taaki\/cupom\.js" defer><\/script>/);
  assert.doesNotMatch(r.corpo, /<script>(?!<\/script>)/, 'nenhum script inline');
  // Ordem pedida pelo dono: logo, cupom, abrir o app, os passos.
  const ordem = ['class="logo"', 'class="cupom"', 'id="abrir"', 'class="passos"'].map((t) => r.corpo.indexOf(t));
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem);
});

test('link do Android: a aba Cupons do pacote ou, sem o app, a Play pelo próprio Chrome (sem página de erro)', () => {
  const link = linkAndroid(PLAY);
  assert.equal(PACOTE_APP, 'br.com.taaki.app');
  assert.equal(LINK_APP_CUPONS, 'deliveryabatia://cupons');
  assert.match(link, /^intent:\/\/cupons#Intent;scheme=deliveryabatia;package=br\.com\.taaki\.app;/);
  assert.ok(link.includes(`S.browser_fallback_url=${encodeURIComponent(PLAY)}`));
  assert.ok(link.endsWith(';end'));
});

test('/cupom/<código>: normaliza; inexistente ou inválido = 404 do Taaki', async () => {
  const r = await pedir('/cupom/baile-10');
  assert.equal(r.status, 200);
  assert.match(r.corpo, /id="codigo">BAILE10</);
  assert.equal((await pedir('/cupom/NAOEXISTE')).status, 404);
  assert.equal((await pedir('/cupom/a')).status, 404);
});

test('esgotado, ainda não começou e vencido: aviso sem os botões nem o script', async () => {
  const esgotado = await pedir('/cupom/ACABOU');
  assert.match(esgotado.corpo, /Os cupons acabaram/);
  const depois = await pedir('/cupom/DEPOIS');
  assert.match(depois.corpo, /vale a partir de 26\/12 às 20:00/);
  assert.match((await pedir('/cupom/VELHO')).corpo, /Cupom encerrado/);
  for (const r of [esgotado, depois]) {
    assert.doesNotMatch(r.corpo, /id="abrir"|cupom\.js/);
    assert.match(r.corpo, /href="\/app"/, 'continua o link para baixar o app');
  }
});

test('banco fora do ar: mostra só o código, com os botões', async () => {
  bancoFora = true;
  try {
    const r = await pedir('/cupom/QUALQUER');
    assert.equal(r.status, 200);
    assert.match(r.corpo, /id="codigo">QUALQUER</);
    assert.doesNotMatch(r.corpo, /class="valor"/);
    assert.match(r.corpo, /id="abrir"/);
  } finally {
    bancoFora = false;
  }
});

test('o script da página sai do servidor; fora dos hosts do Taaki nada responde', async () => {
  const js = await pedir('/taaki/cupom.js');
  assert.equal(js.status, 200);
  assert.match(js.headers['content-type'], /javascript/);
  assert.match(js.corpo, /navigator\.clipboard/);
  assert.match(js.corpo, /data-android/);
  // 1 s para ver o "Código copiado!"; sem o app, no iPhone 1 s depois a loja (no Android, a Play pelo Chrome).
  assert.equal(ESPERA_ABRIR_MS, 1000);
  assert.equal(ESPERA_LOJA_MS, 1000);
  assert.match(js.corpo, /\}, 1000\);\s*\}, 1000\);/);
  assert.equal((await pedir('/cupom', 'cabana-boemia.localhost')).status, 418);
});
