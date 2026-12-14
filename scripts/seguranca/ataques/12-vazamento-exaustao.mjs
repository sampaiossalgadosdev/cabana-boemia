#!/usr/bin/env node
// Ataque 12: vazamento de informação (corpo de erro, cabeçalhos, CORS) e exaustão de recursos
// (listagens sem limite, busca pesada com muitos clientes, escrita anônima repetida).
//   node scripts/seguranca/ataques/12-vazamento-exaustao.mjs
// Insere 20 mil clientes FALSOS no banco local para medir a busca (apaga no fim).
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, LOJA_A } from './_comum.mjs';

const p = criarPlacar('vazamento');
const s = await subirApi({ log: false });
const { api } = s;
const { ids } = await entrarTodos(s);

// ── Cabeçalhos ──
const h = await api('GET', '/health');
const cab = Object.fromEntries(h.headers.entries());
p.registrar('cabeçalhos da API', {
  esperado: 'sem X-Powered-By/Server', obtido: `x-powered-by=${cab['x-powered-by'] ?? '-'}; server=${cab.server ?? '-'}; hsts=${cab['strict-transport-security'] ?? '-'}`,
  achado: !!cab['x-powered-by'],
});
// ── CORS ──
for (const [rot, origem] of [['origem de fora', 'https://evil.example'], ['null', 'null'], ['localhost:5174 (permitida no .env local)', 'http://localhost:5174'], ['sufixo parecido', 'https://taakidelivery.com.br.evil.example']]) {
  const r = await api('GET', '/auth/me', { token: ids.donoA.token, headers: { origin: origem } });
  const acao = r.headers.get('access-control-allow-origin');
  p.registrar(`CORS com Origin ${rot}`, { esperado: rot.includes('permitida') ? 'refletida' : 'sem ACAO', obtido: `ACAO=${acao ?? '-'} credenciais=${r.headers.get('access-control-allow-credentials') ?? '-'}`, achado: !rot.includes('permitida') && !!acao });
}
const pre = await api('OPTIONS', '/auth/me', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } });
p.registrar('preflight de origem de fora', { esperado: 'sem ACAO', obtido: `${pre.status} ACAO=${pre.headers.get('access-control-allow-origin') ?? '-'}`, achado: !!pre.headers.get('access-control-allow-origin') });
const semOrigem = await api('GET', '/auth/me', { token: ids.donoA.token });
p.registrar('sem Origin (PDV, curl)', { esperado: 'passa (por desenho, autenticação por Bearer)', obtido: semOrigem.status });

// ── Corpo dos erros ──
const erros = [
  await api('GET', '/equipe/pedidos/abc', { token: ids.donoA.token }),
  await api('PATCH', '/equipe/pedidos/99999999999999999999/finalizar', { token: ids.donoA.token, corpo: {} }),
  await api('POST', '/auth/login', { corpo: '{"email":', tipo: 'application/json' }),
  await api('PUT', '/cliente/me', { token: ids.clienteA.token, corpo: { nome: 'a\u0000b', telefone: '43990000001' } }),
  await api('GET', '/rota-que-nao-existe'),
  await api('POST', '/plataforma/lojas', { token: ids.admin.token, corpo: { slug: LOJA_A, nome: 'Duplicada' } }),
];
const vazou = erros.filter((r) => /prisma|stack|at \w+ \(|postgres|\bSQL\b|node_modules|C:\\|\/src\//i.test(r.texto));
p.registrar('corpos de erro (id inválido, enorme, JSON quebrado, byte nulo, 404, duplicado)', {
  esperado: 'mensagem genérica, sem stack/SQL/caminho', obtido: erros.map((r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`).join(', '), achado: vazou.length > 0,
});

// ── Exaustão: busca com muitos clientes ──
const N = 20_000;
const lote = Array.from({ length: N }, (_, i) => ({ nome: `Ataque Massa ${i} ${randomUUID().slice(0, 6)}`, nomeBusca: `ataque massa ${i}`, telefone: `4398${String(1_000_000 + i).slice(-7)}` }));
for (let i = 0; i < N; i += 5000) await prisma.cliente.createMany({ data: lote.slice(i, i + 5000) });
const medir = async (rota, token, n = 5) => {
  const t = [];
  let r;
  for (let i = 0; i < n; i++) {
    r = await api('GET', rota, { token });
    t.push(r.ms);
  }
  t.sort((a, b) => a - b);
  return { ms: t[Math.floor(n / 2)], r };
};
let m = await medir('/equipe/clientes?busca=aa', ids.donoA.token);
p.registrar(`busca de clientes com 2 letras e ${N} clientes`, { esperado: '< 300 ms, até 10', obtido: `${m.ms.toFixed(0)} ms, ${m.r.corpo?.clientes?.length} resultados`, achado: m.ms > 300 });
m = await medir('/equipe/clientes?busca=439', ids.donoA.token);
p.registrar('busca por 3 dígitos de telefone', { esperado: '< 300 ms', obtido: `${m.ms.toFixed(0)} ms, ${m.r.corpo?.clientes?.length} resultados`, achado: m.ms > 300 });
const paralelas = await Promise.all(Array.from({ length: 40 }, () => api('GET', '/equipe/clientes?busca=ss', { token: ids.atendenteA.token })));
const pior = Math.max(...paralelas.map((r) => r.ms));
p.registrar('40 buscas de 2 letras ao mesmo tempo (um atendente, sem limite)', { esperado: 'limite por usuário', obtido: `pior ${pior.toFixed(0)} ms, ${paralelas.filter((r) => r.status === 200).length} 200`, nota: 'sem rate limit nas rotas da equipe' });
m = await medir('/plataforma/clientes?busca=ataque', ids.admin.token, 3);
p.registrar('busca do ADMIN por e-mail/trecho', { esperado: '< 500 ms', obtido: `${m.ms.toFixed(0)} ms ${m.r.status}` });
await prisma.cliente.deleteMany({ where: { nome: { startsWith: 'Ataque Massa ' } } });

// Listagens sem paginação (tamanho da resposta).
for (const [rota, quem] of [['/equipe/pedidos?status=todos', 'donoA'], ['/plataforma/anuncios', 'admin'], ['/plataforma/lojas', 'admin'], ['/retaguarda/produtos', 'donoA'], ['/plataforma/entregadores', 'admin'], ['/plataforma/alertas', 'admin'], ['/publico/lojas', 'anonimo']]) {
  const r = await api('GET', rota, { token: ids[quem].token });
  p.registrar(`listagem ${rota}`, { esperado: 'documentar', obtido: `${r.status} ${(r.texto.length / 1024).toFixed(1)} KB em ${r.ms.toFixed(0)} ms` });
}

// Escrita anônima repetida com X-Forwarded-For (o que o limite por IP segura).
let solic = 0;
for (let i = 0; i < 30; i++) {
  const r = await api('POST', `${s.origem}/excluir-conta`, { bruto: new URLSearchParams({ nome: 'Spam', email: `spam${i}@seguranca.invalid`, mensagem: 'x'.repeat(500) }).toString(), tipo: 'application/x-www-form-urlencoded', headers: { 'x-forwarded-for': `203.0.113.${i}` } });
  if (r.status === 303) solic++;
}
p.registrar('30 solicitações de exclusão anônimas, um XFF por envio', { esperado: 'limite', obtido: `${solic} gravadas`, achado: solic > 5, nota: 'o limite de 5/h é por IP: com XFF (se o proxy repassar) ou muitos IPs, a tabela cresce sem fim' });
await prisma.solicitacaoExclusao.deleteMany({ where: { email: { startsWith: 'spam' } } });

salvar('12-vazamento.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
