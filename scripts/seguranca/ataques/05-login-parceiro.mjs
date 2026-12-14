#!/usr/bin/env node
// Ataque 05: login de parceiro (POST /api/auth/login).
//   node scripts/seguranca/ataques/05-login-parceiro.mjs
// Força bruta com vários e-mails e IPs (X-Forwarded-For), diferença de tempo entre e-mail existente e
// inexistente e o piso do BCRYPT_CUSTO. Só contas do seed falso.
import { subirApi, criarPlacar, salvar, prisma, LOJA_A } from './_comum.mjs';

const p = criarPlacar('login');
const s = await subirApi({ log: false });
const login = (email, senha, headers = {}) => s.api('POST', '/auth/login', { corpo: { email, senha }, headers });
const alvo = 'admin@seguranca.invalid';

// 1. Mesmo IP, mesmo e-mail: limite de 10 falhas.
let bloqueado = 0;
for (let i = 0; i < 12; i++) if ((await login(alvo, `errada-${i}-xx`)).status === 429) bloqueado++;
p.registrar('12 senhas erradas no ADMIN, mesmo IP', { esperado: '429 a partir da 11ª', obtido: `${bloqueado} bloqueadas`, achado: bloqueado === 0 });

// 2. Mesmo e-mail, IP trocado a cada tentativa (X-Forwarded-For).
let passaram = 0;
for (let i = 0; i < 30; i++) if ((await login(alvo, `errada-xff-${i}`, { 'x-forwarded-for': `203.0.113.${i}` })).status === 401) passaram++;
p.registrar('30 senhas erradas no ADMIN, um X-Forwarded-For por tentativa', {
  esperado: 'bloqueio por conta', obtido: `${passaram} de 30 avaliadas (sem 429)`, achado: passaram > 10,
  nota: 'o limite é por IP+e-mail e não há bloqueio por conta: com IPs variados (botnet, ou XFF se o proxy repassar) a senha do ADMIN pode ser testada sem trava',
});

// 3. Mesmo IP, e-mails diferentes (password spraying).
let spray = 0;
const emails = ['dono@seg-propria.invalid', 'dono@seg-plataforma.invalid', 'dono@seg-manual.invalid', 'atendente@seg-propria.invalid', 'entregador1@seguranca.invalid'];
for (let i = 0; i < 40; i++) if ((await login(emails[i % emails.length], `Senha${i}!`, { 'x-forwarded-for': '203.0.113.200' })).status === 401) spray++;
p.registrar('password spraying: 40 tentativas em 5 contas do mesmo IP', { esperado: 'limite por IP', obtido: `${spray} de 40 avaliadas`, achado: spray > 20, nota: 'cada conta tem o seu limite de 10; o IP não tem limite global' });

// 4. Tempo: ver 05b-tempo-login.mjs (medição intercalada; a sequencial dava ruído da máquina).
const inativo = await prisma.usuario.findFirst({ where: { email: `garcom@${LOJA_A}.invalid` } });
await prisma.usuario.update({ where: { id: inativo.id }, data: { ativo: false } });
const rInativo = await login(`garcom@${LOJA_A}.invalid`, 'Garcom-Falso-123', { 'x-forwarded-for': '192.0.2.250' });
const rInativoErrada = await login(`garcom@${LOJA_A}.invalid`, 'senha-errada-x', { 'x-forwarded-for': '192.0.2.251' });
await prisma.usuario.update({ where: { id: inativo.id }, data: { ativo: true } });
p.registrar('usuário desativado: senha certa x errada', {
  esperado: 'documentar', obtido: `certa ${rInativo.status} ${rInativo.corpo?.erro?.codigo}, errada ${rInativoErrada.status}`,
  nota: 'a senha certa de um usuário desativado responde 403 (confirma a senha); exige a senha',
});

// 5. Piso do BCRYPT_CUSTO.
const { execFileSync } = await import('node:child_process');
const saida = execFileSync(process.execPath, ['-e', "import('bcryptjs').then(async (b)=>{process.env.BCRYPT_CUSTO='4';const m=await import('./src/lib/senha.js');const h=await m.gerarHashSenha('x');console.log(b.default.getRounds(h))})"], {
  cwd: new URL('../../../api/', import.meta.url),
  env: { ...process.env, BCRYPT_CUSTO: '4', NODE_ENV: 'production' },
}).toString().trim();
p.registrar('BCRYPT_CUSTO=4 com NODE_ENV=production', { esperado: 'recusa ou piso 10+', obtido: `custo usado: ${saida}`, achado: Number(saida) < 10 });
const custos = await prisma.$queryRaw`SELECT substring("senhaHash" from 5 for 2) AS custo, count(*)::int AS n FROM "Usuario" GROUP BY 1`;
p.registrar('custo dos hashes no banco local', { esperado: '12', obtido: JSON.stringify(custos) });

salvar('05-login.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
