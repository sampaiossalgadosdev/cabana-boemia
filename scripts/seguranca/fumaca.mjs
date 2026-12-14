#!/usr/bin/env node
// Teste de fumaça do ambiente local (a API precisa estar rodando em TAAKI_SEG_BASE_URL).
//   node scripts/seguranca/fumaca.mjs
// Não imprime tokens: só status e contagens.
import './trava-local.mjs';

const BASE = `${process.env.TAAKI_SEG_BASE_URL.replace(/\/$/, '')}/api`;
async function chamar(metodo, rota, { token, corpo } = {}) {
  const r = await fetch(`${BASE}${rota}`, {
    method: metodo,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(corpo && { 'content-type': 'application/json' }) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  let dados = null;
  try { dados = await r.json(); } catch {}
  return { status: r.status, dados };
}
let falhas = 0;
const conferir = (rotulo, ok, extra = '') => { console.log(`${ok ? 'ok   ' : 'FALHA'} ${rotulo}${extra ? ` (${extra})` : ''}`); if (!ok) falhas++; };

const saude = await chamar('GET', '/health');
conferir('GET /health', saude.status === 200 && saude.dados?.status === 'ok');

const tel = '+5543990000001';
const env = await chamar('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: tel } });
conferir('cliente: enviar código (modo test, sem SMS)', env.status === 200, `HTTP ${env.status}`);
const errado = await chamar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: tel, codigo: '000000' } });
conferir('cliente: código errado recusado', errado.status === 401, `HTTP ${errado.status}`);
const entrar = await chamar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: tel, codigo: '111111', refresh: true } });
conferir('cliente: entrar com o código do modo test', entrar.status === 200 && !!entrar.dados?.token, `HTTP ${entrar.status}, conta ${entrar.dados?.cliente?.nome ?? '?'}`);
const meus = await chamar('GET', '/cliente/pedidos', { token: entrar.dados?.token });
conferir('cliente: lista os próprios pedidos', meus.status === 200, `${meus.dados?.pedidos?.length ?? 0} pedidos`);

const dono = await chamar('POST', '/auth/login', { corpo: { email: 'dono@seg-plataforma.invalid', senha: 'Dono-Falso-123' } });
conferir('parceiro: login do dono', dono.status === 200 && !!dono.dados?.accessToken, `papel ${dono.dados?.usuario?.papel ?? '?'}`);
const pedidos = await chamar('GET', '/equipe/pedidos?status=todos', { token: dono.dados?.accessToken });
conferir('parceiro: lista os pedidos da loja', pedidos.status === 200, `${pedidos.dados?.pedidos?.length ?? 0} pedidos`);
const admin = await chamar('POST', '/auth/login', { corpo: { email: 'admin@seguranca.invalid', senha: 'Admin-Falso-123' } });
conferir('parceiro: login do ADMIN', admin.status === 200 && admin.dados?.usuario?.papel === 'ADMIN');
const entregador = await chamar('POST', '/auth/login', { corpo: { email: 'entregador1@seguranca.invalid', senha: 'Entregador-Falso-123' } });
const chamados = await chamar('GET', '/entregador/chamados', { token: entregador.dados?.accessToken });
conferir('parceiro: entregador vê os chamados', chamados.status === 200, `${chamados.dados?.chamados?.length ?? 0} disponíveis`);

console.log(falhas ? `\n${falhas} falha(s).` : '\nTudo certo.');
process.exit(falhas ? 1 : 0);
