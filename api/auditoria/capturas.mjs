/**
 * AUDITORIA I: capturas de tela num Chrome sem cabeça ISOLADO (perfil temporário, porta própria),
 * encerrado pelo PID no fim. Retaguarda (1280 e 390 px) e site (390 px), com a API de
 * servidor-telas.mjs na porta 3000 e o Vite da retaguarda (5174) e do site (5173).
 * Rodar: node auditoria/capturas.mjs --dados <telas.json> --saida <pasta>
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { dados: { type: 'string' }, saida: { type: 'string' } } });
const dados = JSON.parse(readFileSync(values.dados, 'utf8'));
mkdirSync(values.saida, { recursive: true });
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORTA = 9333;
const perfil = mkdtempSync(path.join(tmpdir(), 'chrome-auditoria-'));
const chrome = spawn(CHROME, [`--headless=new`, `--remote-debugging-port=${PORTA}`, `--user-data-dir=${perfil}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const relatorio = { chromePid: chrome.pid, capturas: [] };
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

async function alvo() {
  for (let i = 0; i < 50; i++) {
    try {
      const lista = await (await fetch(`http://127.0.0.1:${PORTA}/json/list`)).json();
      const p = lista.find((t) => t.type === 'page');
      if (p) return p.webSocketDebuggerUrl;
    } catch {}
    await esperar(200);
  }
  throw new Error('Chrome não abriu');
}

const ws = new WebSocket(await alvo());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pendentes = new Map();
const erros = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pendentes.has(m.id)) {
    pendentes.get(m.id)(m);
    pendentes.delete(m.id);
  }
  if (m.method === 'Runtime.exceptionThrown') erros.push(m.params.exceptionDetails?.exception?.description?.slice(0, 200) ?? 'exceção');
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') erros.push(`${m.params.entry.text?.slice(0, 160)} ${m.params.entry.url ?? ''}`);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') erros.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
});
const cdp = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++seq;
    pendentes.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
const avaliar = async (expressao) => (await cdp('Runtime.evaluate', { expression: expressao, awaitPromise: true, returnByValue: true })).result?.result?.value;
await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Log.enable');

async function tamanho(largura, altura, celular) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: altura, deviceScaleFactor: 1, mobile: celular });
}
async function ir(url, espera = 2500) {
  await cdp('Page.navigate', { url });
  await esperar(espera);
}
async function capturar(nome, nota = '') {
  const larguraRolagem = await avaliar('[document.documentElement.scrollWidth, window.innerWidth]');
  const altura = await avaliar('Math.min(document.documentElement.scrollHeight, 6000)');
  const { result } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: larguraRolagem[1], height: altura, scale: 1 } });
  const arquivo = path.join(values.saida, `${nome}.png`);
  writeFileSync(arquivo, Buffer.from(result.data, 'base64'));
  const texto = (await avaliar('document.body.innerText')) ?? '';
  const errosAgora = erros.splice(0);
  relatorio.capturas.push({ nome, arquivo, rolagemLateral: larguraRolagem[0] > larguraRolagem[1], larguras: larguraRolagem, errosNoConsole: errosAgora, nota, trecho: texto.replace(/\s+/g, ' ').slice(0, 400) });
}
const clicarTexto = (re) =>
  avaliar(`(() => { const re = ${re}; const el = [...document.querySelectorAll('button, a, [role=button]')].find((b) => re.test(b.innerText || b.textContent || '')); if (el) { el.click(); return el.innerText; } return null; })()`);

try {
  // ───────── Retaguarda (ADMIN) ─────────
  const RET = 'http://localhost:5174/admin/';
  await tamanho(1280, 900, false);
  await ir(RET, 1500);
  // Refresh novo a cada rodada (o refresh gira a cada uso: o de uma rodada anterior não vale mais).
  const login = await (await fetch('http://localhost:3000/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: dados.emailAdmin, senha: 'senha-do-admin' }) })).json();
  await avaliar(`localStorage.setItem('cabana-boemia:retaguarda:refresh:v1', ${JSON.stringify(login.refreshToken)}); true`);
  const telas = ['entregadores', 'config-plataforma', 'bairros-cidade', 'entregas', 'pagamento-entregadores', 'cupom-lancamento', 'clientes'];
  for (const [largura, altura, cel] of [[1280, 900, false], [390, 844, true]]) {
    await tamanho(largura, altura, cel);
    for (const t of telas) {
      await ir(`${RET}${t}`, 3000);
      if (t === 'pagamento-entregadores') {
        // O dia dos entregadores com as entregas (o de ontem, ainda em andamento antes das 03:00).
        await avaliar(`(() => { const i = document.querySelector('input[type=date]'); if (!i) return false; const d = new Date(Date.now() - 3 * 3600e3 - 3 * 3600e3); const v = d.toISOString().slice(0, 10); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return v; })()`);
        await esperar(2000);
      }
      if (t === 'clientes') {
        await avaliar(`(() => { const i = document.querySelector('input'); if (!i) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '4399'); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await clicarTexto('/Buscar/');
        await esperar(1500);
      }
      await capturar(`retaguarda_${t}_${largura}`);
    }
  }

  // ───────── Site (390 px) ─────────
  const SITE = 'http://localhost:5173/';
  await tamanho(390, 844, true);
  await ir(SITE, 1500);
  const linha = { id: `${dados.produto.id}:`, produtoId: dados.produto.id, nome: dados.produto.nome, precoCentavos: dados.produto.precoCentavos, quantidade: 1, observacao: '' };
  await avaliar(`localStorage.setItem('cabana-boemia:cliente:v1', ${JSON.stringify(dados.clienteNaoVerificado.token)}); localStorage.setItem('cabana-boemia:carrinho:v1', ${JSON.stringify(JSON.stringify([linha]))}); localStorage.setItem('cbSplash', String(Date.now())); true`);
  await ir(SITE, 3000);
  await capturar('site_inicio_390');
  await clicarTexto('/Ver sacola/');
  await esperar(1500);
  await capturar('site_sacola_390');
  await clicarTexto('/Continuar/');
  await esperar(2500);
  await capturar('site_checkout_390', 'cliente sem telefone verificado; o interruptor "exigir" é ligado pela API antes (ver relatório)');
  await avaliar(`window.__fase = 'sem-entregadores'; true`);
} finally {
  writeFileSync(path.join(values.saida, 'capturas.json'), JSON.stringify(relatorio, null, 2));
  ws.close();
  try {
    process.kill(chrome.pid);
  } catch {}
  await esperar(800);
  try {
    rmSync(perfil, { recursive: true, force: true });
  } catch {}
  console.log(`capturas: ${relatorio.capturas.length}; Chrome ${chrome.pid} encerrado`);
}
