#!/usr/bin/env node
// Executor da bateria de ataques (ambiente LOCAL): recria o seed falso quando o ataque precisa de um
// banco limpo, roda cada script com o log HTTP ligado, guarda a saída em scripts/seguranca/.logs/
// (fora do git) e no fim varre os logs atrás de tokens e dados pessoais.
//   node scripts/seguranca/ataques/rodar-todos.mjs              (tudo, ~20 min)
//   node scripts/seguranca/ataques/rodar-todos.mjs 03 06        (só os escolhidos)
//   node scripts/seguranca/ataques/rodar-todos.mjs --sem-dos    (o 03 sem os DoS)
import '../trava-local.mjs';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.join(AQUI, '..', '..', '..');
const LOGS = path.join(AQUI, '..', '.logs');
const RESULTADOS = path.join(RAIZ, 'docs', 'seguranca', 'resultados');
mkdirSync(LOGS, { recursive: true });

// [arquivo, recria o seed antes?]
const BATERIA = [
  ['01-matriz-autorizacao.mjs', true],
  ['02-tokens-sessao.mjs', false],
  ['03-socketio.mjs', false],
  ['04-sms-otp.mjs', true],
  ['05-login-parceiro.mjs', false],
  ['05b-tempo-login.mjs', false],
  ['06-dinheiro-pedido.mjs', true],
  ['07-estados-corridas.mjs', true],
  ['08-mercado-pago.mjs', false],
  ['09-entrada-maliciosa.mjs', true],
  ['10-xss-escpos.mjs', true],
  ['11-uploads.mjs', false],
  ['12-vazamento-exaustao.mjs', false],
  ['13-ids-no-corpo.mjs', true],
  ['14-push-aparelho.mjs', false],
];
const filtro = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const escolhidos = filtro.length ? BATERIA.filter(([f]) => filtro.some((x) => f.startsWith(x))) : BATERIA;

const resumo = [];
for (const [arquivo, reseed] of escolhidos) {
  if (reseed) {
    const r = spawnSync(process.execPath, [path.join(AQUI, '..', 'seed-falso.mjs'), '--resetar'], { cwd: RAIZ, encoding: 'utf8', env: { ...process.env } });
    if (r.status !== 0) throw new Error(`seed falhou antes de ${arquivo}: ${r.stderr?.slice(-500)}`);
  }
  const args = [path.join(AQUI, arquivo), ...(arquivo.startsWith('03') && process.argv.includes('--sem-dos') ? ['--so-auth'] : [])];
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: RAIZ, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 15 * 60_000, env: { ...process.env, SEG_LOG_HTTP: '1' } });
  writeFileSync(path.join(LOGS, `${arquivo.replace('.mjs', '')}.log`), `${r.stdout ?? ''}\n${r.stderr ?? ''}`);
  const linha = (r.stdout ?? '').split('\n').reverse().find((l) => /achado\(s\)|Contagem:/.test(l)) ?? `saída ${r.status}`;
  resumo.push(`${arquivo}: ${linha.trim()} (${Math.round((Date.now() - t0) / 1000)} s, código ${r.status})`);
  console.log(resumo.at(-1));
}

// ── Varredura dos logs: tokens e dados pessoais ──
const PADROES = [
  ['JWT (access/cliente)', /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  ['hash bcrypt', /\$2[aby]\$\d\d\$[./A-Za-z0-9]{20,}/g],
  ['senha do seed', /Falso-123|Nova-456/g],
  ['telefone (11 dígitos ou +55)', /(?<![\d.])(?:\+?55)?43 ?9\d{4}-?\d{4}(?!\d)/g],
  ['e-mail', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(?:invalid|com|br)\b/g],
  ['CPF do anunciante', /11144477735|111\.444\.777-35/g],
  ['nome de cliente do seed', /Cliente Falso (Um|Dois|Três)|Cliente Falso do Balcão/g],
  ['endereço do seed', /Rua Inventada|Rua do Ataque|Casa falsa|Perto de lugar nenhum/g],
  ['chave Pix do entregador', /pix-falso-\d@/g],
  ['código de 6 dígitos em mensagem', /c[óo]digo (?:[ée] )?\d{6}/gi],
  ['refresh opaco no corpo', /"refreshToken":"[A-Za-z0-9_-]{30,}"/g],
];
const achados = [];
for (const arq of readdirSync(LOGS).filter((f) => f.endsWith('.log'))) {
  const texto = readFileSync(path.join(LOGS, arq), 'utf8');
  // Linhas que o PRÓPRIO script de ataque imprime (placar) não contam: só o que a API escreveu.
  const daApi = texto.split('\n').filter((l) => !/^(ok |ACHADO|\[(?:pix|matriz)\])/.test(l) && !/^\s*\d+ achado/.test(l));
  for (const [nome, re] of PADROES) {
    const linhas = daApi.filter((l) => re.test(l) && (re.lastIndex = 0, true));
    for (const l of linhas) re.lastIndex = 0;
    if (linhas.length) achados.push({ log: arq, padrao: nome, linhas: linhas.length, exemplo: linhas[0].replace(re, '«***»').slice(0, 220) });
  }
}
writeFileSync(path.join(RESULTADOS, '99-varredura-logs.json'), JSON.stringify({ geradoEm: new Date().toISOString(), resumo, achados }, null, 2));
console.log('\nVarredura dos logs (o que a API escreveu):');
for (const a of achados) console.log(`  ${a.log} | ${a.padrao} | ${a.linhas} linha(s) | ex.: ${a.exemplo}`);
if (!achados.length) console.log('  nada encontrado');
