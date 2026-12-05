/**
 * Correções da auditoria: capturas do PDV 0.3.19 no Electron de verdade, com pasta de dados
 * temporária (lançador que só troca o appData e carrega o main compilado), a API de
 * servidor-telas-correcoes.mjs (porta 3000) e impressão em .txt. Cada situação do pedido no painel e o
 * botão novo "Entregar com motoboy da loja" (com a confirmação). O Electron é encerrado pelo PID.
 * Rodar: node auditoria/capturas-pdv.mjs --dados <telas.json> --saida <pasta> --lancador <lancador.mjs>
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { conectar, esperar } from './cdp.mjs';

const { values } = parseArgs({ options: { dados: { type: 'string' }, saida: { type: 'string' }, lancador: { type: 'string' } } });
const dados = JSON.parse(readFileSync(values.dados, 'utf8'));
mkdirSync(values.saida, { recursive: true });
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORTA = 9336;
const appData = mkdtempSync(path.join(tmpdir(), 'pdv-correcoes-'));
const pasta = path.join(appData, 'PDV do Abatiá');
mkdirSync(pasta, { recursive: true });
writeFileSync(
  path.join(pasta, 'config.json'),
  JSON.stringify({ apiUrl: 'http://localhost:3000', impressao: { modo: 'arquivo', impressora: null, largura: 48, tabela: 'cp860', guilhotina: true, qrMapa: true } }),
);
const env = { ...process.env, PDV_APPDATA: appData, PDV_MAIN: path.join(RAIZ, 'pdv/out/main/index.js') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.ELECTRON_RENDERER_URL;
const electron = path.join(RAIZ, 'node_modules/electron/dist/electron.exe');
const proc = spawn(electron, [`--remote-debugging-port=${PORTA}`, values.lancador], { env, stdio: 'ignore', cwd: path.join(RAIZ, 'pdv') });
const rel = { electronPid: proc.pid, appData, passos: [] };

const c = await conectar(PORTA, { filtro: (t) => !t.url.startsWith('devtools') });
await c.cdp('Emulation.setDeviceMetricsOverride', { width: 1366, height: 728, deviceScaleFactor: 1, mobile: false });
const foto = (nome) => c.captura(path.join(values.saida, `${nome}.png`));
async function passo(nome, fn) {
  try {
    rel.passos.push({ nome, ok: true, visto: await fn() });
  } catch (err) {
    rel.passos.push({ nome, ok: false, erro: err.message });
    await foto(`erro_${nome.replace(/\W+/g, '_')}`).catch(() => {});
  }
}
const preencher = (seletor, valor) =>
  c.avaliar(`(() => { const el = document.querySelector(${JSON.stringify(seletor)}); if (!el) return false; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(valor)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
/** Abre o detalhe ("⋯") do pedido de número N na lista do painel. */
async function abrirPedido(numero) {
  await c.avaliar(`document.querySelector('dialog[open]')?.close()`);
  await esperar(300);
  const ok = await c.avaliar(`(() => {
    const b = document.querySelector('[aria-label="Opções do pedido ${numero}"]');
    if (!b) return false;
    b.scrollIntoView({ block: 'center' });
    b.click();
    return true;
  })()`);
  if (!ok) throw new Error(`pedido #${numero} não está na lista`);
  await c.ate("!!document.querySelector('dialog[open]')", { ms: 5000 });
  await esperar(300);
}

await passo('login do dono', async () => {
  await c.ate("!!document.querySelector('input[type=email], input[name=email]')", { ms: 30_000 });
  await preencher('input[type=email], input[name=email]', dados.dono.email);
  await preencher('input[type=password]', dados.dono.senha);
  await c.clicar('Entrar');
  await c.ate("/Delivery/.test(document.body.innerText) && !document.querySelector('input[type=password]')", { ms: 20_000 });
  // Caixa: a ambiente de teste já abriu; se pedir, abre com zero.
  if (await c.avaliar("/Abrir caixa/.test(document.body.innerText)")) {
    await preencher('input', '0');
    await c.clicar('Abrir caixa');
    await esperar(800);
  }
  return true;
});

await passo('painel de delivery com as situações', async () => {
  await c.clicar('Delivery');
  await c.ate("/Chamando entregador/.test(document.body.innerText)", { ms: 15_000 });
  await c.avaliar("(() => { const s = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.textContent.includes('Todos'))); if (!s) return false; const v = [...s.options].find((o) => o.textContent.trim() === 'Todos').value; s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
  await esperar(800);
  await foto('pdv_1_painel');
  const t = await c.texto();
  return {
    situacoes: ['Chamando entregador', 'reaberto', 'motoboy da loja', 'saiu para entrega', 'Cliente não atendeu', 'REFAÇÃO', 'Dinheiro pendente'].filter((x) => t.includes(x)),
  };
});

await passo('detalhe: chamado disponível com o botão "Entregar com motoboy da loja"', async () => {
  await abrirPedido(dados.numeros.disponivel);
  await foto('pdv_2_disponivel_com_botao');
  const tem = await c.avaliar("/Entregar com motoboy da loja/.test(document.querySelector('dialog[open]').innerText)");
  if (!tem) throw new Error('sem o botão');
  await c.clicar('Entregar com motoboy da loja', { dentro: "document.querySelector('dialog[open]')" });
  await c.ate("/Sim, motoboy da loja/.test(document.body.innerText)", { ms: 5000 });
  await foto('pdv_3_confirmacao');
  await c.clicar('Sim, motoboy da loja', { dentro: "document.querySelector('dialog[open]')" });
  await c.ate("/Entrega pelo motoboy da loja/.test(document.querySelector('dialog[open]')?.innerText || '')", { ms: 8000 });
  await foto('pdv_4_depois_motoboy_da_loja');
  return { botaoSumiu: !(await c.avaliar("/Entregar com motoboy da loja/.test(document.querySelector('dialog[open]').innerText)")) };
});

for (const [chave, nome] of [
  ['reaberto', 'reaberto (chamando, bônus)'],
  ['saiu', 'saiu para entrega (sem o botão)'],
  ['naoAtendeu', 'cliente não atendeu'],
  ['refacao', 'refação'],
  ['pendente', 'dinheiro pendente'],
  ['pelaLoja', 'entregue pela loja (Saiu para entrega no menu)'],
  ['emPreparo', 'em preparo (Pronto)'],
]) {
  await passo(`detalhe: ${nome}`, async () => {
    await abrirPedido(dados.numeros[chave]);
    await foto(`pdv_detalhe_${chave}`);
    const t = await c.avaliar("document.querySelector('dialog[open]').innerText");
    return { temBotaoMotoboy: t.includes('Entregar com motoboy da loja'), trecho: t.split('\n').filter((l) => /entregador|motoboy|REFAÇÃO|Dinheiro|Pronto|Finalizar|Recebi|Saiu|devolvido|reaberto/i.test(l)).slice(0, 8) };
  });
}

rel.errosNoConsole = c.erros;
writeFileSync(path.join(values.saida, 'capturas-pdv.json'), JSON.stringify(rel, null, 2));
c.fechar();
process.kill(proc.pid);
await esperar(1500);
try {
  rmSync(appData, { recursive: true, force: true });
} catch {
  // o Electron ainda soltando a pasta
}
console.log(JSON.stringify(rel.passos.map((p) => ({ nome: p.nome, ok: p.ok, erro: p.erro })), null, 1));
