#!/usr/bin/env node
// Provas executáveis (unitárias, sem rede e sem HTTP) para os achados que só tinham leitura do código no fp-check:
// - #17 (B9, PDV): validarApiUrl aceita http:// de host público; as regex do openExternal recusam esquemas perigosos.
// - #18 (B10, armadilhas): lojaDoUsuario aceita X-Loja livre para um papel sem loja que não é ADMIN;
//   lerState com segredo vazio aceita um state forjado com HMAC de chave vazia; limit NaN no express-rate-limit.
// - #14 (B6): o custo do bcrypt cai para 4 com NODE_ENV=production (já em 05; repetido aqui como unidade).
//   node scripts/seguranca/ataques/16-provas-unitarias.mjs
import { createHmac } from 'node:crypto';
import express from 'express';
import { criarPlacar, salvar, prisma, LOJA_A, LOJA_B } from './_comum.mjs';

const p = criarPlacar('unitarias');

// ── #17: PDV ──
const { validarApiUrl } = await import('../../../pdv/src/main/config.js');
const { linkMapaValido, linkContatoValido } = await import('../../../pdv/src/main/ipc.js');
const aceita = (fn, v) => {
  try {
    fn(v);
    return true;
  } catch {
    return false;
  }
};
p.registrar('#17 positivo: validarApiUrl aceita http:// de host público', { esperado: 'aceita (armadilha)', obtido: aceita(validarApiUrl, 'http://api.taakidelivery.com.br.exemplo.invalid') });
p.registrar('#17 negativo: validarApiUrl recusa outros esquemas', { esperado: 'recusa', obtido: `file:${aceita(validarApiUrl, 'file:///c:/x')} javascript:${aceita(validarApiUrl, 'javascript:alert(1)')}`, achado: aceita(validarApiUrl, 'file:///c:/x') || aceita(validarApiUrl, 'javascript:alert(1)') });
const maus = ['javascript:alert(1)', 'https://www.google.com/maps/search/?api=1&query=1,1&x=https://evil', 'https://evil.example/https://www.google.com/maps/search/?api=1&query=1,1', 'file:///c:/windows/system32/calc.exe', 'tel:1234567890;calc', 'https://wa.me/5543999990000?text=<script>'];
const passaram = maus.filter((u) => aceita(linkMapaValido, u) || aceita(linkContatoValido, u));
p.registrar('#17 negativo: openExternal só com as regex ancoradas', { esperado: 'nenhum link malicioso aceito', obtido: passaram.join(' | ') || 'nenhum', achado: passaram.length > 0 });

// ── #18: armadilhas ──
const { lojaDoUsuario } = await import('../../../api/src/services/loja.service.js');
const lojaA = await prisma.loja.findUnique({ where: { slug: LOJA_A } });
const lojaB = await prisma.loja.findUnique({ where: { slug: LOJA_B } });
let r;
try {
  r = await lojaDoUsuario({ lojaId: null, papel: 'ENTREGADOR' }, LOJA_B);
} catch (e) {
  r = e.codigo;
}
p.registrar('#18 positivo: lojaDoUsuario com papel ENTREGADOR (sem loja) e X-Loja da loja B', { esperado: 'aceita (armadilha: falha aberta)', obtido: r === lojaB.id ? `devolveu a loja B (${r})` : r });
try {
  r = await lojaDoUsuario({ lojaId: lojaA.id, papel: 'DONO' }, LOJA_B);
} catch (e) {
  r = e.codigo;
}
p.registrar('#18 negativo: DONO da loja A com X-Loja da loja B', { esperado: 'LOJA_PROIBIDA', obtido: r, achado: r !== 'LOJA_PROIBIDA' });
const { lerState } = await import('../../../api/src/lib/estadoOauth.js');
const payload = Buffer.from(JSON.stringify({ l: lojaB.id, u: 1, o: null, e: Date.now() + 60_000, n: 'x' })).toString('base64url');
const forjado = `${payload}.${createHmac('sha256', '').update(payload).digest('base64url')}`;
const lido = lerState(forjado, '');
const lidoCerto = lerState(forjado, process.env.MP_STATE_SECRET);
p.registrar('#18 positivo: lerState com segredo vazio aceita state forjado', { esperado: 'aceita (armadilha)', obtido: `ok=${lido.ok}` });
p.registrar('#18 negativo: o mesmo state com o segredo real', { esperado: 'recusa', obtido: `ok=${lidoCerto.ok} ${lidoCerto.motivo ?? ''}`, achado: lidoCerto.ok });
const { rateLimit } = await import('express-rate-limit');
const app = express();
app.use(rateLimit({ windowMs: 60_000, limit: Number('não-é-número'), keyGenerator: () => 'x' }));
app.get('/', (req, res) => res.send('ok'));
const srv = app.listen(0, '127.0.0.1');
await new Promise((ok) => srv.once('listening', ok));
let bloqueios = 0;
for (let i = 0; i < 30; i++) if ((await fetch(`http://127.0.0.1:${srv.address().port}/`)).status === 429) bloqueios++;
srv.close();
p.registrar('#18 positivo: express-rate-limit com limit NaN (30 requisições)', { esperado: 'nunca bloqueia (armadilha)', obtido: `${bloqueios} bloqueadas` });

// ── #14: bcrypt ──
process.env.NODE_ENV = 'production';
process.env.BCRYPT_CUSTO = '4';
const senha = await import(`../../../api/src/lib/senha.js?prova=${Date.now()}`);
const bcrypt = (await import('bcryptjs')).default;
p.registrar('#14 positivo: BCRYPT_CUSTO=4 com NODE_ENV=production', { esperado: 'custo 4 (armadilha)', obtido: `custo ${bcrypt.getRounds(await senha.gerarHashSenha('x'))}` });

salvar('16-provas-unitarias.json', p.resumo());
console.log(`\n${p.resumo().achados} inconsistência(s) em ${p.resumo().total} casos.`);
await prisma.$disconnect();
