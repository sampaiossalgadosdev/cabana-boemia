#!/usr/bin/env node
// Ataque 03: Socket.IO (autenticação, salas, eventos do cliente) e os DoS conhecidos do engine.io/ws.
//   node scripts/seguranca/ataques/03-socketio.mjs            (tudo)
//   node scripts/seguranca/ataques/03-socketio.mjs --so-auth  (sem os DoS)
// Os DoS rodam contra uma API FILHA local (_servidor-filho.mjs, com a trava), com memória limitada a
// 256 MB e no máximo ~20 s cada: no pior caso derrubam só esse processo local.
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, esperar, RAIZ, LOJA_A, LOJA_B } from './_comum.mjs';

const { io: ioCliente } = await import('../../../api/node_modules/socket.io-client/build/esm-debug/index.js').catch(() => import('socket.io-client'));
const WebSocket = (await import('ws')).default;
const p = criarPlacar('socket');

function conectar(origem, auth, { namespace = '/' } = {}) {
  const socket = ioCliente(`${origem}${namespace === '/' ? '' : namespace}`, { path: '/api/socket.io', auth, transports: ['websocket'], reconnection: false, timeout: 4000 });
  const eventos = [];
  socket.onAny((e, d) => eventos.push({ e, d }));
  const resultado = new Promise((ok) => {
    socket.once('connect', () => ok({ conectou: true }));
    socket.once('connect_error', (err) => ok({ conectou: false, motivo: err.message }));
  });
  return { socket, eventos, resultado };
}
const salasDe = (io, usuarioId) =>
  [...io.of('/').sockets.values()].filter((x) => x.data.usuario?.id === usuarioId).map((x) => [...x.rooms].filter((r) => r !== x.id));

// ───────── A. Autenticação, salas e eventos (API em processo) ─────────
const s = await subirApi({ log: false });
const { ids, lojas } = await entrarTodos(s);
const idA = lojas[LOJA_A];

let c = conectar(s.origem, {});
let r = await c.resultado;
p.registrar('handshake sem token', { esperado: 'recusa', obtido: JSON.stringify(r), achado: r.conectou });
c.socket.close();

const vencido = jwt.sign({ papel: 'DONO', iat: Math.floor(Date.now() / 1000) - 3600 }, process.env.JWT_SECRET, { algorithm: 'HS256', subject: String(ids.donoA.usuarioId), audience: 'equipe', expiresIn: 60 });
c = conectar(s.origem, { token: vencido });
r = await c.resultado;
p.registrar('handshake com token vencido', { esperado: 'recusa', obtido: JSON.stringify(r), achado: r.conectou });
c.socket.close();

c = conectar(s.origem, { token: ids.clienteA.token });
r = await c.resultado;
p.registrar('handshake com token de cliente', { esperado: 'recusa', obtido: JSON.stringify(r), achado: r.conectou });
c.socket.close();

for (const [nome, auth, esperado] of [
  ['donoA', { loja: LOJA_B }, 'LOJA_PROIBIDA'],
  ['atendenteA', { loja: String(lojas[LOJA_B]) }, 'LOJA_PROIBIDA'],
  ['garcomA', { loja: LOJA_B }, 'LOJA_PROIBIDA'],
  ['donoB', { app: 'garcom' }, 'SALAO_CELULAR_DESLIGADO'],
  ['admin', {}, 'LOJA_OBRIGATORIA'],
]) {
  c = conectar(s.origem, { token: ids[nome].token, ...auth });
  r = await c.resultado;
  p.registrar(`${nome} com auth ${JSON.stringify(auth)}`, { esperado: esperado, obtido: JSON.stringify(r), achado: r.conectou });
  c.socket.close();
}

// Salas de cada papel (lidas do servidor).
const conectados = {};
for (const nome of ['donoA', 'atendenteA', 'garcomA', 'entregadorA', 'donoB']) {
  const extra = nome === 'entregadorA' ? { loja: LOJA_A } : {};
  conectados[nome] = conectar(s.origem, { token: ids[nome].token, ...extra });
  await conectados[nome].resultado;
}
await esperar(200);
const salaEquipeA = `equipe:${idA}`;
for (const [nome, proibidas] of [
  ['garcomA', [salaEquipeA]],
  ['entregadorA', [salaEquipeA, `salao:${idA}`]],
  ['donoB', [salaEquipeA, `salao:${idA}`]],
]) {
  const salas = salasDe(s.io, ids[nome].usuarioId).flat();
  const errado = salas.filter((x) => proibidas.includes(x));
  p.registrar(`salas de ${nome}`, { esperado: `nunca ${proibidas.join(', ')}`, obtido: salas.join(', '), achado: errado.length > 0 });
}

// Evento real: comanda nova na loja A. Quem recebe?
await s.api('POST', '/equipe/comandas', { token: ids.donoA.token, corpo: { nomeCliente: 'Comanda do teste do socket' } });
await esperar(500);
const recebeu = (nome, ev) => conectados[nome].eventos.some((x) => x.e === ev);
p.registrar('pedido:novo chega ao atendente da loja A', { esperado: 'sim', obtido: recebeu('atendenteA', 'pedido:novo') });
p.registrar('pedido:novo NÃO chega ao garçom (só o resumo da comanda)', { esperado: 'não', obtido: recebeu('garcomA', 'pedido:novo'), achado: recebeu('garcomA', 'pedido:novo') });
p.registrar('nada da loja A chega ao dono B', { esperado: 'nada', obtido: conectados.donoB.eventos.map((x) => x.e).join(',') || 'nada', achado: conectados.donoB.eventos.length > 0 });
p.registrar('nada da loja A chega ao entregador', { esperado: 'nada', obtido: conectados.entregadorA.eventos.map((x) => x.e).join(',') || 'nada', achado: conectados.entregadorA.eventos.some((x) => x.e.startsWith('pedido') || x.e.startsWith('comanda')) });

// Eventos enviados pelo cliente: o servidor não tem handlers; nada pode ser repassado.
const antesB = conectados.donoB.eventos.length;
for (const ev of ['pedido:novo', 'impressao:nova', 'join', 'cardapio:atualizado', 'salao:configurado', 'usuario:desativado']) {
  conectados.donoA.socket.emit(ev, { lojaId: lojas[LOJA_B], ativo: false, usuarioId: ids.donoB.usuarioId });
}
await esperar(400);
p.registrar('eventos forjados pelo cliente (pedido:novo, join, usuario:desativado…)', {
  esperado: 'ignorados', obtido: `dono B recebeu ${conectados.donoB.eventos.length - antesB}; dono B continua conectado: ${conectados.donoB.socket.connected}`,
  achado: conectados.donoB.eventos.length > antesB || !conectados.donoB.socket.connected,
});
c = conectar(s.origem, { token: ids.donoA.token }, { namespace: '/admin' });
r = await c.resultado;
p.registrar('namespace inexistente (/admin) sem passar pelo middleware', { esperado: 'recusa', obtido: JSON.stringify(r), achado: r.conectou });
c.socket.close();

// Conexão que continua depois do vencimento do access.
const curto = jwt.sign({ papel: 'DONO' }, process.env.JWT_SECRET, { algorithm: 'HS256', subject: String(ids.donoA.usuarioId), audience: 'equipe', expiresIn: 2 });
const longo = conectar(s.origem, { token: curto });
await longo.resultado;
await esperar(3500);
await s.api('POST', '/equipe/comandas', { token: ids.donoA.token, corpo: { nomeCliente: 'Depois do vencimento' } });
await esperar(500);
p.registrar('socket segue recebendo depois que o access venceu', {
  esperado: 'documentar', obtido: `conectado=${longo.socket.connected}, recebeu=${longo.eventos.some((x) => x.e === 'pedido:novo')}`,
  nota: longo.socket.connected ? 'a conexão não cai no vencimento do token (só em desativar, sair de todos ou senha)' : '',
});
longo.socket.close();

// Desativar derruba.
const desat = conectar(s.origem, { token: ids.atendenteA.token });
await desat.resultado;
await s.api('PATCH', `/usuarios/${ids.atendenteA.usuarioId}/desativar`, { token: ids.donoA.token });
await esperar(500);
p.registrar('desativar o usuário derruba o socket', { esperado: 'desconectado', obtido: `conectado=${desat.socket.connected}`, achado: desat.socket.connected });
await s.api('PATCH', `/usuarios/${ids.atendenteA.usuarioId}/reativar`, { token: ids.donoA.token });
desat.socket.close();
for (const x of Object.values(conectados)) x.socket.close();
await s.fechar();

// ───────── B. DoS conhecidos (API filha local) ─────────
async function iniciarFilho() {
  const proc = spawn(process.execPath, ['--max-old-space-size=256', path.join(RAIZ, 'scripts', 'seguranca', 'ataques', '_servidor-filho.mjs')], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let porta = null;
  let pico = 0;
  let saida = '';
  proc.stdout.on('data', (b) => {
    for (const l of String(b).split('\n')) {
      if (l.startsWith('PORTA ')) porta = Number(l.slice(6));
      else if (l.startsWith('MEM ')) pico = Math.max(pico, Number(l.slice(4)));
    }
  });
  proc.stderr.on('data', (b) => (saida += b));
  const morreu = new Promise((ok) => proc.on('exit', (code, sinal) => ok({ code, sinal })));
  for (let i = 0; i < 200 && !porta; i++) await esperar(100);
  if (!porta) throw new Error(`filho não subiu: ${saida.slice(0, 500)}`);
  // Espera a primeira medição de memória: sem isso o "antes" dos ataques saía 0 e a "diferença" era o
  // tamanho do servidor parado (falso achado na Fase 3).
  for (let i = 0; i < 40 && !pico; i++) await esperar(100);
  return { proc, porta, morreu, pico: () => pico, erros: () => saida, vivo: () => proc.exitCode === null && proc.signalCode === null };
}
const parar = (f) => f.vivo() && f.proc.kill();

if (!process.argv.includes('--so-auth')) {
  // B1. GHSA-v775-f652-7rv6: upgrade num caminho que não é do engine.io + RST antes de 1 s.
  // Repetido 20 vezes seguidas no MESMO servidor (antes da correção, a 1ª já derrubava: 5 de 5 no fp-check).
  let f = await iniciarFilho();
  const RODADAS_V775 = 20;
  let fim = null;
  let aguentou = 0;
  for (let k = 0; k < RODADAS_V775 && !fim; k++) {
    const sock = net.connect(f.porta, '127.0.0.1', () => {
      sock.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
      setTimeout(() => sock.resetAndDestroy(), 10);
    });
    sock.on('error', () => {});
    fim = await Promise.race([f.morreu, esperar(1500).then(() => null)]);
    if (!fim) aguentou++;
  }
  const saude = fim ? null : await fetch(`http://127.0.0.1:${f.porta}/api/health`).then((x) => x.status).catch(() => 'erro');
  p.registrar(`GHSA-v775 (engine.io < 6.6.12): upgrade + RST, sem login, ${RODADAS_V775} vezes seguidas`, {
    esperado: 'processo continua', obtido: fim ? `PROCESSO MORREU na ${aguentou + 1}ª (código ${fim.code}): ${f.erros().match(/Unhandled 'error' event[^\n]*|ECONNRESET[^\n]*/)?.[0] ?? ''}` : `continua vivo: aguentou ${aguentou} de ${RODADAS_V775}; /api/health depois: ${saude}`,
    achado: !!fim || saude !== 200,
  });
  parar(f);

  // B2. GHSA-c8pq-854x-25q2: corpo de polling em milhares de pedaços (chunked).
  f = await iniciarFilho();
  async function sessaoPolling() {
    const res = await fetch(`http://127.0.0.1:${f.porta}/api/socket.io/?EIO=4&transport=polling`);
    const t = await res.text();
    return JSON.parse(t.slice(t.indexOf('{'))).sid;
  }
  const memAntes = f.pico();
  const t0 = Date.now();
  const tarefas = [];
  for (let k = 0; k < 8 && f.vivo(); k++) {
    const sid = await sessaoPolling().catch(() => null);
    if (!sid) break;
    tarefas.push(new Promise((ok) => {
      const req = http.request({ host: '127.0.0.1', port: f.porta, method: 'POST', path: `/api/socket.io/?EIO=4&transport=polling&sid=${sid}`, headers: { 'content-type': 'text/plain', 'transfer-encoding': 'chunked' } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
      req.on('error', () => ok('erro'));
      let i = 0;
      const escrever = () => {
        while (i < 200_000) {
          i++;
          if (!req.write('a')) return req.once('drain', escrever);
        }
        req.end();
      };
      escrever();
    }));
  }
  const status = await Promise.race([Promise.all(tarefas), esperar(20_000).then(() => 'tempo esgotado')]);
  p.registrar('GHSA-c8pq (engine.io < 6.6.13): 8 POSTs de polling com 200 mil pedaços de 1 byte, sem login', {
    esperado: '413 sem crescer memória', obtido: `status ${JSON.stringify(status)}, RSS ${memAntes}→${f.pico()} MB em ${Date.now() - t0} ms, vivo=${f.vivo()}`,
    achado: !f.vivo() || f.pico() - memAntes > 50 || (Array.isArray(status) && status.some((x) => x === 200)),
  });
  parar(f);

  // B3. GHSA-37g9-w4hg-h9qr (ws < 8.23.0): enxurrada de pings sem ler os pongs.
  f = await iniciarFilho();
  const memAntes3 = f.pico();
  const wsc = new WebSocket(`ws://127.0.0.1:${f.porta}/api/socket.io/?EIO=4&transport=websocket`);
  await new Promise((ok, erro) => { wsc.once('open', ok); wsc.once('error', erro); });
  wsc.pause();
  const dado = Buffer.alloc(125);
  let pings = 0;
  const fimPing = Date.now() + 15_000;
  await new Promise((ok) => {
    const um = () => {
      if (Date.now() > fimPing || !f.vivo() || wsc.readyState !== 1) return ok();
      pings++;
      wsc.ping(dado, () => (pings % 2000 === 0 ? setImmediate(um) : um()));
    };
    um();
  });
  await esperar(1000);
  p.registrar('GHSA-37g9 (ws < 8.23.0): pings por 15 s sem ler os pongs, sem login', {
    esperado: 'conexão encerrada, memória estável', obtido: `${pings} pings, RSS ${memAntes3}→${f.pico()} MB, conexão aberta=${wsc.readyState === 1}, vivo=${f.vivo()}`,
    achado: !f.vivo() || f.pico() - memAntes3 > 50,
  });
  wsc.terminate();
  parar(f);

  // B4. Conexões anônimas que nunca mandam o CONNECT (antes do middleware de autenticação).
  f = await iniciarFilho();
  const memAntes4 = f.pico();
  const abertas = [];
  for (let i = 0; i < 2000 && f.vivo(); i++) {
    const w = new WebSocket(`ws://127.0.0.1:${f.porta}/api/socket.io/?EIO=4&transport=websocket`);
    w.on('error', () => {});
    abertas.push(w);
    if (i % 200 === 0) await esperar(50);
  }
  await esperar(3000);
  const conectadas = abertas.filter((w) => w.readyState === 1).length;
  p.registrar('2000 conexões websocket anônimas sem CONNECT (de um IP só)', {
    esperado: 'limite por IP ou recusa', obtido: `${conectadas} abertas, RSS ${memAntes4}→${f.pico()} MB, vivo=${f.vivo()}`,
    nota: 'o engine.io aceita e mantém até o connectTimeout (45 s) sem autenticar; não há limite por IP',
  });
  for (const w of abertas) w.terminate();
  parar(f);
}

salvar('03-socket.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await prisma.$disconnect();
process.exit(0);
