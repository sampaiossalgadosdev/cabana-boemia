/**
 * Correções da auditoria: capturas do APP exportado para web (390 × 844), num Chrome sem cabeça
 * ISOLADO (perfil temporário, porta própria), encerrado pelo PID no fim. Usa a API de
 * servidor-telas-correcoes.mjs (porta 3000) atrás de um servidor que entrega o export do app e repassa
 * /api (mesma origem). Área do entregador (lista, pulsar, aceitar, recusar com o contador, Retirei,
 * Entregue, dinheiro pendente, bônus no card e no extrato) e checkout do cliente (cupom e verificação).
 * Rodar: node auditoria/capturas-app.mjs --dados <telas.json> --saida <pasta> --app http://127.0.0.1:8090
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { conectar, esperar } from './cdp.mjs';

const { values } = parseArgs({ options: { dados: { type: 'string' }, saida: { type: 'string' }, app: { type: 'string' } } });
const dados = JSON.parse(readFileSync(values.dados, 'utf8'));
const APP = values.app;
mkdirSync(values.saida, { recursive: true });
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORTA = 9335;
const perfil = mkdtempSync(path.join(tmpdir(), 'chrome-correcoes-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORTA}`, `--user-data-dir=${perfil}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });
const rel = { chromePid: chrome.pid, passos: [] };
const api = async (metodo, rota, { token, corpo } = {}) => {
  const r = await fetch(`${APP}/api${rota}`, {
    method: metodo,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(corpo !== undefined && { 'content-type': 'application/json' }) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const t = await r.text();
  return { status: r.status, corpo: t ? JSON.parse(t) : null };
};

const c = await conectar(PORTA);
await c.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
const foto = async (nome) => {
  const arq = path.join(values.saida, `${nome}.png`);
  await c.captura(arq);
  return arq;
};
async function passo(nome, fn) {
  const inicio = Date.now();
  try {
    const visto = await fn();
    rel.passos.push({ nome, ok: true, ms: Date.now() - inicio, visto });
  } catch (err) {
    rel.passos.push({ nome, ok: false, erro: err.message });
    await foto(`erro_${nome.replace(/\W+/g, '_')}`).catch(() => {});
  }
}
/** Abre o app com uma sessão no "cofre" (localStorage, só neste build de teste). */
async function abrirCom(chave, valor) {
  await c.cdp('Page.navigate', { url: `${APP}/` });
  await esperar(800);
  await c.avaliar(`(() => { localStorage.clear(); ${chave ? `localStorage.setItem(${JSON.stringify(chave)}, ${JSON.stringify(JSON.stringify(valor))});` : ''} return true; })()`);
  await c.cdp('Page.navigate', { url: `${APP}/` });
  await esperar(1500);
}
/** Rola o conteúdo rolável da tela (ScrollView do react-native-web) até o texto. */
const rolarAte = (texto) =>
  c.avaliar(`(() => { const el = [...document.querySelectorAll('div')].find((d) => d.children.length === 0 && (d.innerText||'').includes(${JSON.stringify(texto)})) ?? [...document.querySelectorAll('*')].find((d) => (d.innerText||'').trim() === ${JSON.stringify(texto)}); if (!el) return false; el.scrollIntoView({ block: 'center' }); return true; })()`);
const PARCEIRO = 'delivery-abatia.parceiro.v1';
const CLIENTE = 'delivery-abatia.cliente.v1';

// ───────── Entregador 1 ─────────
await passo('entregador: lista com bônus, contador de recusas e o mais antigo pulsando', async () => {
  await abrirCom(PARCEIRO, dados.entregadores.e1);
  await c.ate("document.body.innerText.includes('Pedidos disponíveis')", { ms: 20_000 });
  await c.ate("document.body.innerText.includes('Inclui bônus')", { ms: 10_000 });
  await foto('app_entregador_1_topo');
  await rolarAte('Pedidos disponíveis');
  await foto('app_entregador_2_disponiveis_a');
  await esperar(700); // borda do mais antigo no outro ponto da animação
  await foto('app_entregador_2_disponiveis_b');
  const t = await c.texto();
  return { contador: t.match(/Você ainda pode recusar[^\n]*/)?.[0], bonus: t.match(/Inclui bônus de[^\n]*/g) };
});

await passo('entregador: recusar o chamado novo (confirmação) e o contador baixa', async () => {
  await rolarAte('Pedidos disponíveis');
  const antes = (await c.texto()).match(/Você ainda pode recusar[^\n]*/)?.[0];
  // O "Recusar" do card SEM o bônus (o chamado novo), não o do reaberto.
  const ok = await c.avaliar(`(() => {
    const bs = [...document.querySelectorAll('[role="button"]')].filter((b) => (b.innerText||'').trim() === 'Recusar');
    const card = (x) => { let n = x; while (n && !(n.innerText||'').includes('Entregar em:')) n = n.parentElement; return n; };
    const b = bs.find((x) => { const n = card(x); return n && !(n.innerText||'').includes('Inclui bônus'); });
    if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true;
  })()`);
  if (!ok) throw new Error('sem botão Recusar');
  await c.ate("/Você ainda pode recusar 1 pedido hoje/.test(document.body.innerText)", { ms: 10_000 });
  await rolarAte('Pedidos disponíveis');
  await foto('app_entregador_3_depois_de_recusar');
  return { antes, depois: (await c.texto()).match(/Você ainda pode recusar[^\n]*/)?.[0], dialogos: c.dialogos.slice(-1) };
});

await passo('entregador: no limite do dia o botão Recusar some', async () => {
  // O ADMIN baixa o limite para 4 (o Entregador 1 já usou 4): restam 0.
  const admin = (await api('POST', '/auth/login', { corpo: { email: 'admin@auditoria.test', senha: 'senha-do-admin' } })).corpo.accessToken;
  await api('PUT', '/plataforma/configuracoes', { token: admin, corpo: { recusasPorDiaMax: 4 } });
  let botoes;
  try {
    await c.cdp('Page.reload');
    await c.ate("document.body.innerText.includes('recusas de hoje')", { ms: 15_000 });
    await rolarAte('Pedidos disponíveis');
    await foto('app_entregador_4_limite_de_recusas');
    botoes = await c.avaliar(`[...document.querySelectorAll('[role="button"]')].filter((b) => (b.innerText||'').trim() === 'Recusar').length`);
  } finally {
    await api('PUT', '/plataforma/configuracoes', { token: admin, corpo: { recusasPorDiaMax: 5 } });
  }
  return { aviso: (await c.texto()).match(/Você já usou[^\n]*/)?.[0], botoesRecusar: botoes };
});

await passo('entregador: aceitar o chamado reaberto (bônus de R$ 1,00 no pedido aceito)', async () => {
  await c.cdp('Page.reload');
  await c.ate("document.body.innerText.includes('Pedidos disponíveis')", { ms: 15_000 });
  await rolarAte('Pedidos disponíveis');
  const ok = await c.avaliar(`(() => { const bs = [...document.querySelectorAll('[role="button"]')].filter((b) => (b.innerText||'').trim() === 'Aceitar' && b.getAttribute('aria-disabled') !== 'true'); const b = bs[0]; if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; })()`);
  if (!ok) throw new Error('sem Aceitar habilitado');
  await c.ate("/inclui bônus de R\\$\\s?1,00/.test(document.body.innerText)", { ms: 10_000 });
  await rolarAte('Seus pedidos');
  await foto('app_entregador_5_aceito_com_bonus');
  return { textos: (await c.texto()).match(/Você recebe[^\n]*/g) };
});

await passo('entregador: Retirei e Entregue (com a confirmação)', async () => {
  await c.clicar('Retirei');
  await esperar(1200);
  await rolarAte('Seus pedidos');
  await foto('app_entregador_6_depois_do_retirei');
  await c.clicar('Cheguei');
  await esperar(1000);
  await c.clicar('Entregue');
  await esperar(1500);
  await foto('app_entregador_7_depois_do_entregue');
  return { dialogos: c.dialogos.slice(-2) };
});

await passo('entregador: extrato com o bônus', async () => {
  await c.cdp('Page.reload');
  await c.ate("document.body.innerText.includes('Meu extrato')", { ms: 15_000 });
  await c.clicar('Meu extrato');
  await c.ate("document.body.innerText.includes('inclui bônus')", { ms: 10_000 });
  await foto('app_entregador_8_extrato');
  return { linhas: (await c.texto()).match(/Pedido #[^\n]*/g) };
});

// ───────── Entregador 2: dinheiro pendente ─────────
await passo('entregador 2: dinheiro pendente (faixa vermelha, nada para aceitar)', async () => {
  await abrirCom(PARCEIRO, dados.entregadores.e2);
  await c.ate("/Leve|dinheiro/i.test(document.body.innerText) && document.body.innerText.includes('Pedidos disponíveis')", { ms: 20_000 });
  await foto('app_entregador2_dinheiro_pendente');
  const t = await c.texto();
  return { faixa: t.match(/[^\n]*(dinheiro|Leve)[^\n]*/i)?.[0] };
});

// ───────── Cliente: checkout com cupom e verificação ─────────
async function checkout(nome, cliente) {
  await abrirCom(CLIENTE, { token: cliente.token, provedor: 'google' });
  await c.ate("document.body.innerText.includes('Cabana Boemia')", { ms: 20_000 });
  await c.clicar('Cabana Boemia');
  await c.ate(`document.body.innerText.includes(${JSON.stringify(dados.produto.nome)})`, { ms: 15_000 });
  await c.clicar(dados.produto.nome);
  await c.ate("/Adicionar/.test(document.body.innerText)", { ms: 10_000 });
  await c.clicar('Adicionar');
  await esperar(800);
  await c.clicar('Ver sacola');
  await c.ate("/Continuar/.test(document.body.innerText)", { ms: 10_000 });
  await foto(`app_cliente_${nome}_1_sacola`);
  const naSacola = (await c.texto()).replace(/\s+/g, ' ');
  await c.clicar('Continuar');
  await c.ate("/Confirmar dados/.test(document.body.innerText)", { ms: 10_000 });
  await foto(`app_cliente_${nome}_2_confirme_os_dados`);
  await c.clicar('Confirmar dados');
  await esperar(2500);
  await foto(`app_cliente_${nome}_3_pagamento`);
  const t = (await c.texto()).replace(/\s+/g, ' ');
  const cupom = /Cupom de lançamento[^R]*R\$\s?[\d,]+/;
  return {
    cupomNaSacola: naSacola.match(cupom)?.[0] ?? null,
    cupomNoPagamento: t.match(cupom)?.[0] ?? null,
    faixaVerificar: `${naSacola} ${t}`.match(/Verifique seu telefone[^.]*/)?.[0] ?? null,
    total: t.match(/Total[^R]*R\$\s?[\d,]+/)?.[0] ?? null,
  };
}
await passo('cliente verificado: sacola e checkout com o cupom', () => checkout('verificado', dados.clienteVerificado));
await passo('cliente não verificado: faixa "verifique seu telefone"', () => checkout('nao_verificado', dados.clienteNaoVerificado));

rel.errosNoConsole = c.erros;
rel.dialogos = c.dialogos;
writeFileSync(path.join(values.saida, 'capturas-app.json'), JSON.stringify(rel, null, 2));
c.fechar();
process.kill(chrome.pid);
await esperar(500);
try {
  rmSync(perfil, { recursive: true, force: true });
} catch {
  // o Chrome ainda soltando a pasta
}
console.log(JSON.stringify(rel.passos.map((p) => ({ nome: p.nome, ok: p.ok, erro: p.erro })), null, 1));
