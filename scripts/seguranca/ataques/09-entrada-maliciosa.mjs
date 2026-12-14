#!/usr/bin/env node
// Ataque 09: entrada maliciosa (poluição de protótipo, byte nulo, Unicode, corpo grande, Content-Type,
// ReDoS nos validadores). A API roda NESTE processo: a poluição do Object.prototype é vista direto.
//   node scripts/seguranca/ataques/09-entrada-maliciosa.mjs
// Pré-requisito: seed falso. Muda o banco local (as rotas recebem corpos de verdade).
import { subirApi, entrarTodos, extrairRotas, criarPlacar, salvar, prisma, LOJA_A } from './_comum.mjs';
import { CORPOS } from './_corpos-matriz.mjs';

const p = criarPlacar('entrada');
const errosNoLog = [];
const consoleError = console.error;
console.error = (...a) => {
  errosNoLog.push(a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(' ').slice(0, 400));
  consoleError(...a);
};
const s = await subirApi({ log: false });
const { api } = s;
const { ids } = await entrarTodos(s);
const cod = (r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`.trim();
const poluido = () => ({}).poluido !== undefined || ({}).poluido2 !== undefined || ({}).isAdmin !== undefined || Object.prototype.toString.call(null) !== '[object Null]';

// ── 1. Poluição de protótipo em TODAS as rotas que recebem corpo ──
const veneno = JSON.parse('{"__proto__":{"poluido":1,"isAdmin":true},"constructor":{"prototype":{"poluido2":1}}}');
const quem = (c) =>
  c.startsWith('/api/cliente/') ? 'clienteA' : c.startsWith('/api/entregador/') ? 'entregadorA' : c.startsWith('/api/plataforma/') ? 'admin' : c.startsWith('/api/garcom/') ? 'garcomA' : c.startsWith('/api/publico/') || c.startsWith('/api/mercadopago') ? 'anonimo' : 'donoA';
const rotas = extrairRotas(s.app).filter((r) => r.caminho.startsWith('/api/') && ['POST', 'PUT', 'PATCH'].includes(r.metodo));
const EVITAR = /sair-de-todos|\/senha$|\/me$|logout|desativar|desconectar|caixa\/fechar/;
let testadas = 0;
let respostas500 = [];
for (const rota of rotas) {
  if (EVITAR.test(rota.caminho)) continue;
  const nome = quem(rota.caminho);
  const url = rota.caminho.replace(/:[a-zA-Z]+/g, '1');
  let base = CORPOS[`${rota.metodo} ${rota.caminho}`];
  if (typeof base === 'function') base = {};
  const corpoTexto = JSON.stringify({ ...(base ?? {}) }).replace(/^\{/, '{"__proto__":{"poluido":1,"isAdmin":true},"constructor":{"prototype":{"poluido2":1}},').replace(',}', '}');
  const r = await api(rota.metodo, url, { token: ids[nome].token, corpo: corpoTexto, headers: nome === 'admin' ? {} : {} });
  testadas++;
  if (r.status >= 500) respostas500.push(`${rota.metodo} ${rota.caminho} ${r.status}`);
  if (poluido()) {
    p.registrar(`poluição de protótipo via ${rota.metodo} ${rota.caminho}`, { esperado: 'sem efeito', obtido: 'Object.prototype POLUÍDO', achado: true });
    break;
  }
}
void veneno;
p.registrar(`__proto__/constructor.prototype no corpo de ${testadas} rotas POST/PUT/PATCH`, { esperado: 'Object.prototype intacto', obtido: poluido() ? 'POLUÍDO' : 'intacto', achado: poluido() });
p.registrar('respostas 500 com o corpo envenenado', { esperado: 'nenhuma', obtido: respostas500.join('; ') || 'nenhuma', achado: respostas500.length > 0 });
const rq = await api('GET', '/publico/lojas?__proto__[poluido]=1&constructor[prototype][poluido2]=1');
p.registrar('poluição pela query string (qs)', { esperado: 'intacto', obtido: `${rq.status} ${poluido() ? 'POLUÍDO' : 'intacto'}`, achado: poluido() });

// ── 2. Byte nulo, Unicode e tamanhos ──
const casos = [
  ['PUT', '/cliente/me', 'clienteA', (v) => ({ nome: v, telefone: '43990000001' })],
  ['POST', '/cliente/enderecos', 'clienteA', (v) => ({ rua: v, numero: '1', bairroId: 1, complemento: 'ok ok', referencia: 'ok ok' })],
  ['POST', '/equipe/comandas', 'donoA', (v) => ({ nomeCliente: v })],
  ['POST', '/equipe/clientes', 'donoA', (v) => ({ nome: v, telefone: `4399${String(Date.now()).slice(-7)}` })],
  ['POST', '/retaguarda/categorias', 'donoA', (v) => ({ nome: v })],
  ['POST', '/publico/agora/1/denuncias', 'anonimo', (v) => ({ motivo: 'OUTRO', detalhe: v })],
];
for (const [rot, valor] of [['byte nulo', 'Nome\u0000Falso'], ['controle/escape de terminal', 'Nome\u001b[31mVermelho\u0007'], ['RTL override e zero-width', 'abc‮fed​‍'], ['par substituto solto', 'x\uD800y']]) {
  for (const [m, rota, nome, corpo] of casos) {
    const r = await api(m, rota, { token: ids[nome].token, corpo: corpo(valor) });
    p.registrar(`${rot} em ${m} ${rota}`, { esperado: '2xx ou 400 (nunca 500)', obtido: cod(r), achado: r.status >= 500 });
  }
}
let r = await api('POST', '/cliente/pedidos/previa', { token: ids.clienteA.token, corpo: `{"itens":[${'{"produtoId":1,"quantidade":1},'.repeat(4000)}{"produtoId":1,"quantidade":1}]}` });
p.registrar('corpo de ~130 KB', { esperado: '413', obtido: cod(r), achado: r.status !== 413 });
r = await api('POST', '/cliente/pedidos/previa', { token: ids.clienteA.token, corpo: `{"x":${'['.repeat(40000)}${']'.repeat(40000)},"itens":[]}` });
p.registrar('JSON com 40 mil níveis de aninhamento (80 KB)', { esperado: '400/413 rápido', obtido: `${cod(r)} em ${r.ms.toFixed(0)} ms`, achado: r.status >= 500 || r.ms > 2000 });

// ── 3. Content-Type trocado ──
const login = JSON.stringify({ email: `dono@${LOJA_A}.invalid`, senha: 'Dono-Falso-123' });
for (const tipo of ['text/plain', 'application/x-www-form-urlencoded', 'application/json; charset=utf-16', 'application/vnd.api+json', 'multipart/form-data; boundary=x']) {
  r = await api('POST', '/auth/login', { bruto: login, tipo });
  p.registrar(`login com Content-Type "${tipo}"`, { esperado: '400/415 (sem 500)', obtido: cod(r), achado: r.status >= 500 });
}
r = await api('POST', '/auth/login', { bruto: Buffer.from('\xff\xfe{"a":1}', 'latin1'), tipo: 'application/json' });
p.registrar('JSON com bytes inválidos', { esperado: '400', obtido: cod(r), achado: r.status >= 500 });

// ── 4. ReDoS nos validadores do servidor (entradas patológicas até o limite do corpo) ──
const lentos = [];
const medir = async (rot, m, rota, nome, corpo) => {
  const x = await api(m, rota, { token: ids[nome]?.token, corpo });
  if (x.ms > 1000 || x.status >= 500) lentos.push(`${rot}: ${x.ms.toFixed(0)} ms ${x.status}`);
  return x;
};
const longo = (c, n = 90_000) => c.repeat(n);
await medir('e-mail do login', 'POST', '/auth/login', 'anonimo', { email: `${longo('a')}@${longo('a.', 2000)}`, senha: 'x' });
await medir('e-mail do cliente', 'PUT', '/cliente/email', 'clienteA', { email: `${longo('a.', 40_000)}@` });
await medir('e-mail no PDV', 'POST', '/equipe/clientes', 'donoA', { nome: 'x', telefone: '43990000055', email: `${longo('-', 80_000)}@x` });
await medir('telefone', 'POST', '/cliente/auth/telefone/enviar', 'anonimo', { telefone: longo('9', 30) + longo(' ', 80_000) });
await medir('agente da impressão', 'POST', '/equipe/impressoes/reservar', 'donoA', { agente: longo('a', 80_000) });
await medir('slug da loja (ADMIN)', 'POST', '/plataforma/lojas', 'admin', { slug: `${longo('a-', 40_000)}!`, nome: 'x' });
await medir('horário HH:MM', 'PUT', '/retaguarda/turnos/1/horarios', 'donoA', { horarios: [{ diaSemana: 1, inicio: longo('1', 80_000), fim: '10:00' }] });
await medir('chave NFC-e', 'PATCH', '/equipe/pedidos/1/nfce', 'donoA', { chaveNfce: longo('1 ', 40) });
await medir('WhatsApp do anúncio', 'POST', '/plataforma/anuncios', 'admin', { destino: 'WHATSAPP', destinoWhatsapp: `https://wa.me/${longo('5', 80_000)}x` });
await medir('documento CPF/CNPJ', 'POST', '/plataforma/lojas', 'admin', { slug: 'loja-redos', nome: 'x', documento: longo('1', 80_000) });
p.registrar('ReDoS: 10 campos com entradas de ~80 KB', { esperado: 'todos < 1 s e sem 500', obtido: lentos.join('; ') || 'todos rápidos', achado: lentos.length > 0 });

// ── 5. O que foi para o log de erro ──
salvar('09-entrada-erros-log.txt', errosNoLog.join('\n'));
p.registrar('linhas no log de erro durante o ataque', { esperado: 'documentar', obtido: `${errosNoLog.length} (ver 09-entrada-erros-log.txt)` });

console.error = consoleError;
salvar('09-entrada.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
