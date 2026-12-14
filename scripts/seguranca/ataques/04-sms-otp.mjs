#!/usr/bin/env node
// Ataque 04: SMS/OTP do login com celular e da verificação do telefone.
//   node scripts/seguranca/ataques/04-sms-otp.mjs
// Usa o verificador REAL da Comtele (código aleatório, hash no banco, 5 tentativas, cota global no banco)
// com o fetch trocado pela Comtele FALSA: nenhum SMS sai da máquina. Muda o banco local (contadores de SMS,
// contas de teste) e por isso deve rodar com o seed recém-criado.
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, CLIENTES } from './_comum.mjs';

const { criarVerificadorTelefone } = await import('../../../api/src/lib/verificadorTelefone.js');
const { criarComteleFalsa } = await import('../../../api/auditoria/apoio.js');
const { gerarTokenCliente } = await import('../../../api/src/lib/tokens.js');
const p = criarPlacar('sms');
const REVISOR = { telefone: '+5543999990009', codigo: '424242' };
const comtele = criarComteleFalsa();
const env = {
  ...process.env,
  PHONE_VERIFIER: 'comtele',
  COMTELE_API_KEY: randomUUID(),
  COMTELE_ROTA: '1',
  SMS_LIMITE_HORA: '60',
  SMS_LIMITE_DIA: '300',
  PHONE_REVISOR: `${REVISOR.telefone}:${REVISOR.codigo}`,
};
const verificador = () => criarVerificadorTelefone(env, { fetch: comtele.fetch });
// Limites do celular e cota de SMS ficam no banco (LimiteTaxa, UsoSms) desde a correção do M1: zerados
// antes de cada fase, para uma fase não herdar o bloqueio da anterior (antes, o servidor novo zerava a memória).
const zerarLimites = async () => { await prisma.usoSms.deleteMany({}); await prisma.limiteTaxa.deleteMany({}); };
await zerarLimites();

// Celulares válidos inventados (DDD 43, começa com 9). n distinto por caso.
const cel = (n) => `+55439${String(70000000 + n).padStart(8, '0')}`;
const ip = (n) => ({ 'x-forwarded-for': `198.51.100.${n % 250}` });
const codigoEnviado = (tel) => [...comtele.envios].reverse().find((e) => e.corpo.receivers?.[0]?.endsWith(tel.slice(-11)))?.corpo.message.match(/\d{6}/)?.[0];

// ── 1. Força bruta do código, respeitando os 5 por número; tentativas em paralelo ──
await zerarLimites();
let s = await subirApi({ log: false, verificadorTelefone: verificador() });
let tel = cel(1);
let r = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: tel } });
p.registrar('enviar código (Comtele falsa)', { esperado: '200', obtido: r.status });
const certo = codigoEnviado(tel);
const tentativas = await Promise.all(
  Array.from({ length: 40 }, (_, i) => s.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: tel, codigo: String(100000 + i) === certo ? '999999' : String(100000 + i) }, headers: ip(i) })),
);
const avaliadas = tentativas.filter((x) => x.status === 401).length;
p.registrar('40 códigos errados em paralelo (IPs forjados), limite por número na memória', {
  esperado: '≤ 5 avaliados, resto 429', obtido: `401=${avaliadas}, 429=${tentativas.filter((x) => x.status === 429).length}`, achado: avaliadas > 5,
});
r = await s.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: tel, codigo: certo }, headers: ip(99) });
p.registrar('código certo depois de 5 errados (limite em memória da rota)', { esperado: '429', obtido: r.status, achado: r.status === 200 });
await s.fechar();

// Sem o limite em memória (simula o reinício/deploy que zera os contadores): o banco segura as 5?
await zerarLimites();
s = await subirApi({ log: false, verificadorTelefone: verificador(), limitesTelefone: { errosPorNumero: 10_000, enviosPorIp: 10_000 }, limiteAuthCliente: 10_000 });
tel = cel(2);
await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: tel } });
const certo2 = codigoEnviado(tel);
const t2 = await Promise.all(
  Array.from({ length: 40 }, (_, i) => s.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: tel, codigo: String(200000 + i) === certo2 ? '999998' : String(200000 + i) } })),
);
r = await s.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: tel, codigo: certo2 } });
const linha = await prisma.codigoTelefone.findMany({});
p.registrar('40 errados em paralelo SEM limite de memória: o código morre no banco', {
  esperado: 'código certo recusado depois', obtido: `respostas ${[...new Set(t2.map((x) => x.status))].join('/')}; código certo depois: HTTP ${r.status}; linhas de código no banco: ${linha.length}`,
  achado: r.status === 200,
});

// ── 2. Limites por número e por IP; X-Forwarded-For forjado ──
tel = cel(3);
r = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: tel } });
const r2 = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: tel } });
p.registrar('reenvio antes de 60 s para o mesmo número', { esperado: '429 AGUARDE_REENVIO', obtido: `${r.status}/${r2.status} ${r2.corpo?.erro?.codigo ?? ''}`, achado: r2.status === 200 });
await s.fechar();

await zerarLimites();
s = await subirApi({ log: false, verificadorTelefone: verificador() });
let passouSemXff = 0;
for (let i = 0; i < 12; i++) {
  const x = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: cel(100 + i) } });
  if (x.status === 200) passouSemXff++;
}
let passouComXff = 0;
for (let i = 0; i < 12; i++) {
  const x = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: cel(200 + i) }, headers: ip(i) });
  if (x.status === 200) passouComXff++;
}
p.registrar('limite de 10 códigos por IP por hora, mesmo IP', { esperado: '10 de 12', obtido: `${passouSemXff} de 12`, achado: passouSemXff > 10 });
p.registrar('limite por IP com X-Forwarded-For forjado (trust proxy = 1)', {
  esperado: 'o IP vem do proxy, não do cliente', obtido: `${passouComXff} de 12 passaram (cada um com um XFF diferente)`, achado: passouComXff > 10,
  nota: 'localmente não há proxy: o Express usa o último valor do X-Forwarded-For, que o cliente escreve. Em produção depende de como o proxy do Railway (e o Cloudflare) monta o cabeçalho: não confirmado.',
});

// ── 3. Esgotar a cota global (60/h) e medir quantos IPs bastam ──
await zerarLimites();
let enviados = 0;
let ipsUsados = 0;
for (let i = 0; enviados < 60 && i < 200; i++) {
  if (i % 10 === 0) ipsUsados++;
  const x = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: cel(1000 + i) }, headers: ip(50 + ipsUsados) });
  if (x.status === 200) enviados++;
}
r = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: cel(9999) }, headers: ip(240) });
const alerta = await prisma.alertaPlataforma.count({ where: { tipo: 'SMS_LIMITE' } });
// Desde a correção do M1, números sem conta verificada só usam 2/3 da cota: quem já tem conta continua entrando.
const comConta = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: CLIENTES.A.telefone }, headers: ip(241) });
p.registrar('cota dos números novos esgotada: cliente com conta verificada ainda recebe o código', {
  esperado: '200', obtido: comConta.status, achado: comConta.status !== 200,
});
p.registrar('cota global por hora esgotada por um atacante', {
  esperado: 'documentar', obtido: `${enviados} SMS com ${ipsUsados} IPs; número novo depois: HTTP ${r.status} ${r.corpo?.erro?.codigo ?? ''}; alertas SMS_LIMITE: ${alerta}`,
  // Achado só se o atacante gasta a cota inteira (a de quem já tem conta inclusive).
  achado: enviados >= 60,
  nota: 'com 10 por IP/hora: 6 IPs travam a hora; a cota do dia (300) cai com 2 IPs em 15 h (ou 6 IPs em 5 h). Ninguém mais entra nem verifica o telefone até virar o período.',
});
await s.fechar();

// ── 4. PHONE_REVISOR ──
await zerarLimites();
s = await subirApi({ log: false, verificadorTelefone: verificador() });
const antesEnvios = comtele.envios.length;
r = await s.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: REVISOR.telefone } });
p.registrar('revisor: pedir código não manda SMS nem gasta cota', { esperado: '200 sem SMS', obtido: `${r.status}, SMS novos: ${comtele.envios.length - antesEnvios}` });
r = await s.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: REVISOR.telefone, codigo: REVISOR.codigo } });
const revisorToken = r.corpo?.token;
p.registrar('revisor: entra com o código fixo, sem validade', { esperado: '200 (por desenho)', obtido: r.status });
// Uma conta Google qualquer "verifica" o número do revisor e une as contas.
const google = await prisma.cliente.create({ data: { nome: 'Atacante Google', googleId: `google-ataque-${Date.now()}`, email: 'atacante@seguranca.invalid' } });
r = await s.api('POST', '/cliente/telefone/verificar', { token: gerarTokenCliente(google), corpo: { telefone: REVISOR.telefone, codigo: REVISOR.codigo } });
p.registrar('revisor: qualquer conta Google que saiba o código fica DONA da conta do revisor (fusão)', {
  esperado: 'documentar', obtido: `${r.status} unificada=${r.corpo?.unificada ?? false}`,
  nota: r.corpo?.unificada ? 'a conta do revisor passa a ter o Google do atacante; o revisor continua entrando pelo celular (conta compartilhada)' : '',
});
const pedidosRevisor = await s.api('GET', '/cliente/me', { token: revisorToken });
p.registrar('revisor: conta normal de cliente (pode fazer pedido real)', { esperado: 'documentar', obtido: `me=${pedidosRevisor.status}` });

// ── 5. Enumeração de telefones (verificador do modo test, para entrar com os clientes do seed) ──
await s.fechar();
await zerarLimites();
s = await subirApi({ log: false });
const { ids } = await entrarTodos(s);
const meC = await s.api('GET', '/cliente/me', { token: ids.clienteA.token });
const telOriginal = meC.corpo.cliente?.telefone ?? meC.corpo.telefone;
const tokenC = (await s.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: CLIENTES.C.telefone, codigo: CLIENTES.C.codigo } })).corpo?.token;
const nomeC = 'Cliente Falso Três';
const sondar = async (t) => (await s.api('PUT', '/cliente/me', { token: tokenC, corpo: { nome: nomeC, telefone: t } })).status;
const sTem = await sondar(CLIENTES.B.telefone.slice(3));
const sNao = await sondar('43988887777');
await sondar(CLIENTES.C.telefone.slice(3));
let sondas = 0;
const t0 = Date.now();
for (let i = 0; i < 100; i++) if ((await sondar(`439877${String(i).padStart(5, '0')}`)) !== 429) sondas++;
await sondar(CLIENTES.C.telefone.slice(3));
p.registrar('PUT /cliente/me revela se um celular tem conta (409 x 200)', {
  esperado: 'resposta igual / limitada (B2: 5 números por hora)', obtido: `com conta: ${sTem}; sem conta: ${sNao}; de 100 sondagens, sem 429 em ${Date.now() - t0} ms: ${sondas}`,
  achado: sTem !== sNao && sondas > 5,
});
void telOriginal;
// O cliente A nunca pediu na loja A (seg-propria): para ela, só o nome (regra do A1).
r = await s.api('POST', '/equipe/clientes', { token: ids.donoA.token, corpo: { nome: 'Qualquer', telefone: CLIENTES.A.telefone.slice(3) } });
const dup = r.corpo?.erro?.detalhes?.cliente;
p.registrar('POST /equipe/clientes com telefone de cliente que não é da loja devolve o cadastro', {
  esperado: '409 só com o nome, sem e-mail nem endereços, mensagem sem dados', obtido: `${r.status} ${r.corpo?.erro?.mensagem} ${JSON.stringify(dup ?? r.corpo).slice(0, 160)}`,
  achado: r.status === 409 && (Boolean(dup?.email) || (dup?.enderecos?.length ?? 0) > 0 || /Falso/.test(r.corpo?.erro?.mensagem ?? '')),
});
r = await s.api('GET', `/equipe/clientes?busca=${encodeURIComponent('Falso')}`, { token: ids.donoB.token });
p.registrar('GET /equipe/clientes busca na base INTEIRA da plataforma', {
  esperado: 'só clientes da loja', obtido: `${r.status}, ${(r.corpo?.clientes ?? []).length} clientes, com endereço: ${(r.corpo?.clientes ?? []).filter((c) => c.enderecos?.length).length}`,
  achado: (r.corpo?.clientes ?? []).some((c) => c.nome?.includes('Balcão')),
});

salvar('04-sms.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
