import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarApp } from '../src/app.js';
import { lerDestinosDoApp, lerHostsTaaki } from '../src/lib/dominios.js';
import { lerConfigLanding } from '../src/lib/landing.js';

function criarDist(prefixo, marca, { sw = false } = {}) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), prefixo));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), `<!doctype html><div id="${marca}"></div>`);
  fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
  if (sw) fs.writeFileSync(path.join(dist, 'sw.js'), 'self.addEventListener("fetch", () => {})');
  return dist;
}

function pedir(porta, caminho, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: porta, path: caminho, headers: { Host: host } }, (res) => {
      let corpo = '';
      res.on('data', (c) => {
        corpo += c;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corpo }));
    });
    req.on('error', reject);
    req.end();
  });
}

const diretiva = (csp, nome) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${nome} `)) ?? '';

describe('app do garçom em /garcom (todos os hosts, inclusive taakidelivery.com.br)', () => {
  const dists = [];
  let porta;
  let servidor;
  let semBuild;
  let portaSemBuild;

  before(async () => {
    const [site, admin, garcom] = [criarDist('site-', 'site'), criarDist('admin-', 'admin'), criarDist('garcom-', 'garcom', { sw: true })];
    dists.push(site, admin, garcom);
    const comum = { log: false, distSite: site, distRetaguarda: admin, hostsTaaki: lerHostsTaaki(''), destinosApp: lerDestinosDoApp({}), landingTaaki: lerConfigLanding({}) };
    servidor = http.createServer(criarApp({ ...comum, distGarcom: garcom }));
    semBuild = http.createServer(criarApp({ ...comum, distGarcom: path.join(os.tmpdir(), 'nao-existe-garcom') }));
    await new Promise((r) => servidor.listen(0, r));
    await new Promise((r) => semBuild.listen(0, r));
    porta = servidor.address().port;
    portaSemBuild = semBuild.address().port;
  });

  after(async () => {
    await new Promise((r) => servidor?.close(r));
    await new Promise((r) => semBuild?.close(r));
    for (const d of dists) fs.rmSync(d, { recursive: true, force: true });
  });

  test('index do app no domínio do Taaki e no da Cabana, com a CSP própria (só o próprio domínio)', async () => {
    for (const host of ['taakidelivery.com.br', 'api.taakidelivery.com.br', 'cabana.managerpix.com.br']) {
      const r = await pedir(porta, '/garcom/', host);
      assert.equal(r.status, 200, host);
      assert.match(r.corpo, /id="garcom"/, host);
      const csp = r.headers['content-security-policy'];
      assert.equal(diretiva(csp, 'connect-src'), "connect-src 'self'");
      assert.equal(diretiva(csp, 'script-src'), "script-src 'self'");
      assert.equal(diretiva(csp, 'worker-src'), "worker-src 'self'");
      assert.doesNotMatch(csp, /google/);
    }
    // Sem a barra: redireciona para /garcom/ (o escopo do PWA), como o /admin.
    const semBarra = await pedir(porta, '/garcom', 'taakidelivery.com.br');
    assert.equal(semBarra.status, 301);
    assert.equal(semBarra.headers.location, '/garcom/');
  });

  test('service worker com escopo /garcom/ e asset em cache longo', async () => {
    const sw = await pedir(porta, '/garcom/sw.js', 'taakidelivery.com.br');
    assert.equal(sw.status, 200);
    assert.equal(sw.headers['service-worker-allowed'], '/garcom/');
    assert.equal(sw.headers['cache-control'], 'no-cache');
    const js = await pedir(porta, '/garcom/assets/app-abc123.js', 'taakidelivery.com.br');
    assert.match(js.headers['cache-control'], /immutable/);
  });

  test('sem o build do app: /garcom nunca cai no site da Cabana nem na landing do Taaki', async () => {
    for (const host of ['cabana.managerpix.com.br', 'taakidelivery.com.br']) {
      const r = await pedir(portaSemBuild, '/garcom/', host);
      assert.equal(r.status, 404, host);
      assert.doesNotMatch(r.corpo, /id="site"/);
    }
  });
});
