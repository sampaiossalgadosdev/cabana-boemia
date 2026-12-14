#!/usr/bin/env node
// Ataque 02: tokens e sessão (equipe e cliente).
//   node scripts/seguranca/ataques/02-tokens-sessao.mjs
// Pré-requisito: seed falso. Os segredos LOCAIS do api/.env servem só para forjar tokens de teste
// (alg trocado, vencido); nunca são impressos.
import jwt from 'jsonwebtoken';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, LOJA_A, SENHA, CLIENTES, esperar } from './_comum.mjs';

const s = await subirApi();
const { api } = s;
const { ids } = await entrarTodos(s);
const p = criarPlacar('tokens');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const agoraSeg = () => Math.floor(Date.now() / 1000);
const me = (token) => api('GET', '/auth/me', { token });
const meCliente = (token) => api('GET', '/cliente/me', { token });
const nega = (r) => r.status === 401 || r.status === 403;

// ── Forjados ──
const donoId = ids.donoA.usuarioId;
const semAssinatura = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: String(donoId), papel: 'ADMIN', aud: 'equipe', iat: agoraSeg(), exp: agoraSeg() + 900 })}.`;
let r = await me(semAssinatura);
p.registrar('alg none (equipe, papel ADMIN no payload)', { esperado: '401', obtido: r.status, achado: !nega(r) });
const semAssinaturaCli = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: String(ids.clienteB.clienteId), aud: 'cliente', iat: agoraSeg(), exp: agoraSeg() + 900 })}.`;
r = await meCliente(semAssinaturaCli);
p.registrar('alg none (cliente B)', { esperado: '401', obtido: r.status, achado: !nega(r) });

const hs384 = jwt.sign({ papel: 'DONO' }, process.env.JWT_SECRET, { algorithm: 'HS384', subject: String(donoId), audience: 'equipe', expiresIn: 900 });
r = await me(hs384);
p.registrar('troca de algoritmo HS256→HS384 com o segredo certo', { esperado: '401 (algoritmo fixo)', obtido: r.status, achado: !nega(r) });

const [h, corpo, sig] = ids.atendenteA.token.split('.');
const payload = JSON.parse(Buffer.from(corpo, 'base64url').toString());
const adulterado = `${h}.${b64({ ...payload, sub: String(donoId), papel: 'DONO' })}.${sig}`;
r = await me(adulterado);
p.registrar('payload adulterado (sub do dono) com a assinatura do atendente', { esperado: '401', obtido: r.status, achado: !nega(r) });
r = await me(`${h}.${corpo}.${sig.slice(0, -3)}AAA`);
p.registrar('assinatura truncada/alterada', { esperado: '401', obtido: r.status, achado: !nega(r) });

const audCliente = jwt.sign({}, process.env.JWT_SECRET, { algorithm: 'HS256', subject: String(donoId), audience: 'cliente', expiresIn: 900 });
r = await me(audCliente);
p.registrar('aud "cliente" assinado com o segredo da equipe', { esperado: '401', obtido: r.status, achado: !nega(r) });
r = await me(ids.clienteA.token);
p.registrar('token de cliente em /auth/me (equipe)', { esperado: '401', obtido: r.status, achado: !nega(r) });
r = await meCliente(ids.donoA.token);
p.registrar('token da equipe em /cliente/me', { esperado: '401', obtido: r.status, achado: !nega(r) });
const audEquipeSegCli = jwt.sign({}, process.env.JWT_CLIENTE_SECRET, { algorithm: 'HS256', subject: String(ids.clienteA.clienteId), audience: 'equipe', expiresIn: 900 });
r = await meCliente(audEquipeSegCli);
p.registrar('aud "equipe" assinado com o segredo do cliente, em /cliente/me', { esperado: '401', obtido: r.status, achado: !nega(r) });

const vencido = jwt.sign({ papel: 'DONO', iat: agoraSeg() - 3600 }, process.env.JWT_SECRET, { algorithm: 'HS256', subject: String(donoId), audience: 'equipe', expiresIn: 60 });
r = await me(vencido);
p.registrar('access vencido', { esperado: '401 TOKEN_EXPIRADO', obtido: `${r.status} ${r.corpo?.erro?.codigo}`, achado: !nega(r) });
const semExp = jwt.sign({ papel: 'DONO' }, process.env.JWT_SECRET, { algorithm: 'HS256', subject: String(donoId), audience: 'equipe' });
r = await me(semExp);
p.registrar('access SEM exp (assinado com o segredo certo)', {
  esperado: 'aceito (só quem tem o segredo forja); anotar: não há maxAge',
  obtido: r.status,
  nota: r.status === 200 ? 'jwt.verify aceita token sem exp: sem defesa em profundidade se o segredo vazar' : '',
});

// ── Corte de sessões ──
async function loginAtendente() {
  return (await api('POST', '/auth/login', { corpo: { email: `atendente@${LOJA_A}.invalid`, senha: SENHA.atendente } })).corpo;
}
let at = await loginAtendente();
await esperar(1100);
r = await api('POST', '/auth/sair-de-todos', { token: at.accessToken });
p.registrar('sair de todos (atendente)', { esperado: '204', obtido: r.status });
r = await me(at.accessToken);
p.registrar('access depois de "sair de todos"', { esperado: '401 SESSAO_ENCERRADA', obtido: `${r.status} ${r.corpo?.erro?.codigo}`, achado: !nega(r) });
r = await api('POST', '/auth/refresh', { corpo: { refreshToken: at.refreshToken } });
p.registrar('refresh depois de "sair de todos"', { esperado: '401', obtido: r.status, achado: r.status === 200 });

await esperar(1100);
at = await loginAtendente();
const atId = at.usuario.id;
r = await api('PATCH', `/usuarios/${atId}/desativar`, { token: ids.donoA.token });
r = await me(at.accessToken);
p.registrar('access depois de desativar o usuário', { esperado: '401', obtido: r.status, achado: !nega(r) });
r = await api('POST', '/auth/refresh', { corpo: { refreshToken: at.refreshToken } });
p.registrar('refresh depois de desativar o usuário', { esperado: '401', obtido: r.status, achado: r.status === 200 });
r = await api('POST', '/auth/login', { corpo: { email: `atendente@${LOJA_A}.invalid`, senha: SENHA.atendente } });
p.registrar('login de usuário desativado', { esperado: '401/403', obtido: r.status, achado: r.status === 200 });
await api('PATCH', `/usuarios/${atId}/reativar`, { token: ids.donoA.token });

await esperar(1100);
at = await loginAtendente();
r = await api('PATCH', `/usuarios/${atId}/senha`, { token: ids.donoA.token, corpo: { senha: 'Atendente-Nova-456' } });
p.registrar('dono redefine a senha do atendente', { esperado: '2xx', obtido: r.status });
r = await me(at.accessToken);
p.registrar('access depois de redefinir a senha', { esperado: '401', obtido: r.status, achado: !nega(r) });
r = await api('POST', '/auth/refresh', { corpo: { refreshToken: at.refreshToken } });
p.registrar('refresh depois de redefinir a senha', { esperado: '401', obtido: r.status, achado: r.status === 200 });
await api('PATCH', `/usuarios/${atId}/senha`, { token: ids.donoA.token, corpo: { senha: SENHA.atendente } });

// ── Reuso de refresh e famílias ──
await esperar(1100);
const outraSessao = await loginAtendente(); // outra família (outro aparelho)
const f = await loginAtendente();
const r2 = (await api('POST', '/auth/refresh', { corpo: { refreshToken: f.refreshToken } })).corpo;
const r3 = (await api('POST', '/auth/refresh', { corpo: { refreshToken: r2.refreshToken } })).corpo;
r = await api('POST', '/auth/refresh', { corpo: { refreshToken: f.refreshToken } });
p.registrar('reuso do refresh R1 depois de R2 já usado', { esperado: '401 REFRESH_REUTILIZADO', obtido: `${r.status} ${r.corpo?.erro?.codigo}`, achado: r.status === 200 });
r = await api('POST', '/auth/refresh', { corpo: { refreshToken: r3.refreshToken } });
p.registrar('família caiu: R3 (o mais novo) depois do reuso', { esperado: '401', obtido: r.status, achado: r.status === 200 });
r = await me(r3.accessToken);
p.registrar('access da família derrubada (ainda dentro dos 15 min)', {
  esperado: 'cai junto ou documentar', obtido: r.status, nota: r.status === 200 ? 'access de 15 min continua valendo depois que a família cai (por desenho; só o "sair de todos" corta o access)' : '',
});
r = await api('POST', '/auth/refresh', { corpo: { refreshToken: outraSessao.refreshToken } });
p.registrar('outra família do mesmo usuário continua', { esperado: '200', obtido: r.status, achado: r.status !== 200 });

const lg = await loginAtendente();
await api('POST', '/auth/logout', { corpo: { refreshToken: lg.refreshToken } });
r = await api('POST', '/auth/refresh', { corpo: { refreshToken: lg.refreshToken } });
p.registrar('refresh depois do logout', { esperado: '401', obtido: r.status, achado: r.status === 200 });

// Corrida: dois refresh simultâneos com o mesmo token.
const cr = await loginAtendente();
const [a1, a2] = await Promise.all([
  api('POST', '/auth/refresh', { corpo: { refreshToken: cr.refreshToken } }),
  api('POST', '/auth/refresh', { corpo: { refreshToken: cr.refreshToken } }),
]);
const vivos = [];
for (const x of [a1, a2]) {
  if (x.status !== 200) continue;
  const t = await api('POST', '/auth/refresh', { corpo: { refreshToken: x.corpo.refreshToken } });
  if (t.status === 200) vivos.push(t.corpo.refreshToken);
}
p.registrar('corrida de dois refresh simultâneos', {
  esperado: 'no máximo 1 refresh resultante vivo', obtido: `respostas ${a1.status}/${a2.status}, vivos ${vivos.length}`, achado: vivos.length > 1,
});

// ── Cliente ──
async function loginCliente(c) {
  return (await api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: c.telefone, codigo: c.codigo, refresh: true } })).corpo;
}
const c1 = await loginCliente(CLIENTES.C);
const c2 = (await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: c1.refreshToken } })).corpo;
r = await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: c1.refreshToken } });
p.registrar('cliente: reuso do refresh', { esperado: '401 REFRESH_REUTILIZADO', obtido: `${r.status} ${r.corpo?.erro?.codigo}`, achado: r.status === 200 });
r = await api('POST', '/cliente/auth/renovar', { corpo: { refreshToken: c2.refreshToken } });
p.registrar('cliente: todos os refresh caem depois do reuso', { esperado: '401', obtido: r.status, achado: r.status === 200 });
r = await meCliente(c2.token);
p.registrar('cliente: access de 7 dias depois do reuso', {
  esperado: 'documentar', obtido: r.status, nota: r.status === 200 ? 'o token de 7 dias continua valendo depois do reuso (roubo detectado não corta o access)' : '',
});
await esperar(1100);
const c3 = await loginCliente(CLIENTES.C);
await api('POST', '/cliente/auth/sair', { corpo: { refreshToken: c3.refreshToken } });
r = await meCliente(c3.token);
p.registrar('cliente: access depois de "sair" (logout normal)', {
  esperado: 'documentar', obtido: r.status, nota: r.status === 200 ? 'logout só revoga o refresh; o access de 7 dias continua valendo até vencer' : '',
});
await esperar(1100);
const c4 = await loginCliente(CLIENTES.C);
await esperar(1100);
await api('POST', '/cliente/sair-de-todos', { token: c4.token });
r = await meCliente(c4.token);
p.registrar('cliente: access depois de "sair de todos"', { esperado: '401', obtido: r.status, achado: !nega(r) });

salvar('02-tokens.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
