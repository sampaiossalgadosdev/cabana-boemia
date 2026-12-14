#!/usr/bin/env node
// Provas do fp-check (verificação de falso positivo) dos achados principais:
// - C1: confiabilidade do crash (5 de 5) e PROVA NEGATIVA (a mesma requisição sem o RST, e o upgrade no
//   caminho do Socket.IO com RST, não derrubam o processo: o gatilho é exatamente upgrade fora do caminho + RST).
// - M1: PROVA NEGATIVA (com 5 IPs, 50 SMS, a cota de 60/h não fecha e o cliente legítimo recebe o código).
// - M2: PROVA NEGATIVA (o mesmo IP e o mesmo e-mail param no 11º erro: o limite existe, só a chave é estreita).
// - M3: PROVA NEGATIVA (o estoque volta quando o Pix expira: a retenção é temporária e o ataque precisa repetir).
//   node scripts/seguranca/ataques/15-fp-check-provas.mjs
import net from 'node:net';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, esperar, RAIZ, LOJA_B } from './_comum.mjs';

const p = criarPlacar('fp-check');

async function iniciarFilho() {
  const proc = spawn(process.execPath, ['--max-old-space-size=256', path.join(RAIZ, 'scripts', 'seguranca', 'ataques', '_servidor-filho.mjs')], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'] });
  let porta = null;
  proc.stdout.on('data', (b) => {
    const m = String(b).match(/PORTA (\d+)/);
    if (m) porta = Number(m[1]);
  });
  proc.stderr.on('data', () => {});
  const morreu = new Promise((ok) => proc.on('exit', (code) => ok({ code })));
  for (let i = 0; i < 200 && !porta; i++) await esperar(100);
  return { proc, porta, morreu, vivo: () => proc.exitCode === null && proc.signalCode === null };
}
async function upgrade(porta, caminho, { rst }) {
  const sock = net.connect(porta, '127.0.0.1', () => {
    sock.write(`GET ${caminho} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
    if (rst) setTimeout(() => sock.resetAndDestroy(), 10);
    else setTimeout(() => sock.end(), 1500);
  });
  sock.on('error', () => {});
}

// ── C1: 5 de 5 ──
let mortes = 0;
for (let i = 0; i < 5; i++) {
  const f = await iniciarFilho();
  await upgrade(f.porta, '/', { rst: true });
  const fim = await Promise.race([f.morreu, esperar(3000).then(() => null)]);
  if (fim) mortes++;
  if (f.vivo()) f.proc.kill();
}
p.registrar('C1: confiabilidade (upgrade em "/" + RST, 5 processos novos)', { esperado: 'crash em todos', obtido: `${mortes} de 5 caíram` });
// Negativas.
let f = await iniciarFilho();
await upgrade(f.porta, '/', { rst: false });
await esperar(3000);
p.registrar('C1 negativo: o mesmo upgrade SEM o RST', { esperado: 'processo vivo', obtido: `vivo=${f.vivo()}`, achado: !f.vivo() });
await upgrade(f.porta, '/api/socket.io/?EIO=4&transport=websocket', { rst: true });
await esperar(3000);
p.registrar('C1 negativo: upgrade no caminho do Socket.IO COM RST', { esperado: 'processo vivo', obtido: `vivo=${f.vivo()}`, achado: !f.vivo() });
if (f.vivo()) f.proc.kill();

// ── M1 negativo: 5 IPs × 10 = 50 SMS < 60 ──
const { criarVerificadorTelefone } = await import('../../../api/src/lib/verificadorTelefone.js');
const { criarComteleFalsa } = await import('../../../api/auditoria/apoio.js');
const comtele = criarComteleFalsa();
const env = { ...process.env, PHONE_VERIFIER: 'comtele', COMTELE_API_KEY: randomUUID(), COMTELE_ROTA: '1', SMS_LIMITE_HORA: '60', SMS_LIMITE_DIA: '300', PHONE_REVISOR: '' };
await prisma.usoSms.deleteMany({});
let s = await subirApi({ log: false, verificadorTelefone: criarVerificadorTelefone(env, { fetch: comtele.fetch }) });
const cel = (n) => `+55439${String(80000000 + n).padStart(8, '0')}`;
let enviados = 0;
for (let i = 0; i < 60; i++) {
  const r = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: cel(i) }, headers: { 'x-forwarded-for': `198.51.100.${10 + Math.floor(i / 10)}` } });
  if (r.status === 200) enviados++;
  if (Math.floor(i / 10) >= 4 && i % 10 === 9) break; // 5 IPs
}
let r = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: cel(999) }, headers: { 'x-forwarded-for': '198.51.100.200' } });
p.registrar('M1 negativo: 5 IPs (50 SMS) não fecham a cota de 60/h', { esperado: 'cliente legítimo recebe 200', obtido: `${enviados} enviados; legítimo ${r.status}`, achado: r.status !== 200 });
await s.fechar();
await prisma.usoSms.deleteMany({});

// ── M2 negativo e M3 negativo (API com o verificador de teste) ──
s = await subirApi({ log: false });
const { ids, lojas } = await entrarTodos(s);
let bloqueado = 0;
for (let i = 0; i < 11; i++) if ((await s.api('POST', '/auth/login', { corpo: { email: 'admin@seguranca.invalid', senha: `neg-${i}` }, headers: { 'x-forwarded-for': '198.51.100.77' } })).status === 429) bloqueado++;
p.registrar('M2 negativo: mesmo IP e mesmo e-mail, 11 senhas erradas', { esperado: 'o 11º é 429', obtido: `${bloqueado} bloqueado(s)`, achado: bloqueado === 0 });

const idB = lojas[LOJA_B];
const xB = (await prisma.produto.findFirst({ where: { lojaId: idB, nome: 'X-Falso' } })).id;
const cli = await prisma.cliente.create({ data: { nome: 'FP Pix', email: `fp-${randomUUID().slice(0, 8)}@seguranca.invalid`, googleId: `g-${randomUUID()}`, telefone: '43987770000', telefoneVerificado: true, telefoneVerificadoEm: new Date() } });
const bairro = await prisma.bairro.findFirst({ where: { nome: 'Centro' } });
const end = await prisma.endereco.create({ data: { clienteId: cli.id, rua: 'Rua FP', numero: '1', bairroId: bairro.id, principal: true, complemento: 'Casa', referencia: 'Ref' } });
const { gerarTokenCliente } = await import('../../../api/src/lib/tokens.js');
const tok = gerarTokenCliente(cli);
await prisma.insumo.updateMany({ where: { lojaId: idB }, data: { estoque: 500 } });
const pao = await prisma.insumo.findFirst({ where: { lojaId: idB } });
const corpo = { itens: Array.from({ length: 5 }, () => ({ produtoId: xB, quantidade: 20 })), enderecoId: end.id, lojaSlug: LOJA_B, origem: 'APP' };
const pv = await s.api('POST', '/cliente/pedidos/previa', { token: tok, corpo });
const ped = await s.api('POST', '/cliente/pedidos', { token: tok, corpo: { ...corpo, pagamentoOnline: 'PIX', totalEsperadoCentavos: pv.corpo.previa.totalCentavos, chaveIdempotencia: randomUUID() } });
const preso = (await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque;
// Simula a passagem dos 15 min: o pagamento vence e a rotina expira o pedido.
await prisma.pagamento.updateMany({ where: { pedidoId: ped.corpo.pedido.id }, data: { expiraEm: new Date(Date.now() - 60_000) } });
await s.pagamentos.rodarRotina?.(new Date());
const devolvido = (await prisma.insumo.findUnique({ where: { id: pao.id } })).estoque;
const status = (await prisma.pedido.findUnique({ where: { id: ped.corpo.pedido.id } })).status;
p.registrar('M3 negativo: o estoque volta quando o Pix expira', { esperado: 'estoque devolvido', obtido: `500 → ${preso} (preso) → ${devolvido} depois da expiração; pedido ${status}`, achado: devolvido !== 500 });

salvar('15-fp-check.json', p.resumo());
console.log(`\n${p.resumo().achados} inconsistência(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
process.exit(0);
