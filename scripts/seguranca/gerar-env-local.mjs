#!/usr/bin/env node
// Gera o .env.seguranca (raiz) e o api/.env da auditoria de segurança, só com valores LOCAIS.
//
// Uso (na raiz do repositório):
//   node scripts/seguranca/gerar-env-local.mjs [--porta 5433] [--forcar]
//
// - Segredos novos e aleatórios a cada geração (nunca copiados de outro lugar). Nada é impresso.
// - A senha do banco vem do .env.seguranca, se já existir (o volume do Docker guarda a senha da
//   primeira subida); senão é gerada e gravada lá.
// - Um api/.env existente nunca é sobrescrito: sem --forcar o script para; com --forcar ele é
//   renomeado para api/.env.backup-<data> (ignorado pelo git pela regra .env.*).
// - Banco: localhost:<porta>/taaki_seguranca (Docker na 5433 por padrão; o Postgres nativo, 5432,
//   serve enquanto o Docker não estiver instalado).
// - Telefone: PHONE_VERIFIER=test, só números inventados com código fixo. Nenhum SMS real.
// - Mercado Pago: credenciais falsas e um MP_WEBHOOK_SECRET local, para assinar webhooks forjados.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARQ_SEG = join(RAIZ, '.env.seguranca');
const ARQ_API = join(RAIZ, 'api', '.env');

const args = process.argv.slice(2);
const forcar = args.includes('--forcar');
const iPorta = args.indexOf('--porta');
const porta = iPorta >= 0 ? Number(args[iPorta + 1]) : 5433;
if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
  console.error('Porta inválida.');
  process.exit(1);
}

const segredo = (bytes = 48) => randomBytes(bytes).toString('base64url');
const hex = (bytes) => randomBytes(bytes).toString('hex');

function lerEnv(arquivo) {
  const vars = {};
  if (!existsSync(arquivo)) return vars;
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) vars[m[1]] = m[2];
  }
  return vars;
}

// 1) .env.seguranca (senha do banco local)
const seg = lerEnv(ARQ_SEG);
const senhaDb = seg.TAAKI_SEG_DB_SENHA || hex(24);
writeFileSync(
  ARQ_SEG,
  [
    '# Banco local da auditoria de segurança. Só local; ignorado pelo git (.env.*).',
    `TAAKI_SEG_DB_SENHA="${senhaDb}"`,
    `TAAKI_SEG_DB_PORTA="${porta}"`,
    '',
  ].join('\n'),
);

// 2) api/.env
if (existsSync(ARQ_API)) {
  if (!forcar) {
    console.error('api/.env já existe. Rode com --forcar para guardá-lo como api/.env.backup-<data> e gerar outro.');
    process.exit(1);
  }
  renameSync(ARQ_API, join(RAIZ, 'api', `.env.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`));
}

const usuarioDb = 'taaki_seguranca';
const url = (banco) => `postgresql://${usuarioDb}:${senhaDb}@localhost:${porta}/${banco}?schema=public`;

const linhas = [
  '# AMBIENTE LOCAL DA AUDITORIA DE SEGURANÇA. Gerado por scripts/seguranca/gerar-env-local.mjs.',
  '# Nada aqui aponta para produção. Não copie valores de produção para cá.',
  '',
  `DATABASE_URL="${url('taaki_seguranca')}"`,
  `DATABASE_URL_TEST="${url('taaki_seguranca_test')}"`,
  '',
  `JWT_SECRET="${segredo()}"`,
  `JWT_REFRESH_SECRET="${segredo()}"`,
  `JWT_CLIENTE_SECRET="${segredo()}"`,
  'BCRYPT_CUSTO="12"',
  'NODE_ENV="development"',
  'RAILWAY_ENVIRONMENT_NAME=""',
  'PORT="3000"',
  '',
  '# Login Google/Apple desligados (sem audience = 503). Nada de chave real.',
  'GOOGLE_CLIENT_ID=""',
  'GOOGLE_CLIENT_IDS=""',
  'APPLE_BUNDLE_IDS=""',
  'APPLE_TEAM_ID=""',
  'APPLE_KEY_ID=""',
  'APPLE_PRIVATE_KEY=""',
  'CONTATO_TITULAR_EMAIL="titular@exemplo.invalid"',
  '',
  '# Telefone: modo test (nenhum SMS). Números inventados com código fixo, usados pelo seed falso.',
  'PHONE_VERIFIER="test"',
  'PHONE_TEST_EM_PRODUCAO=""',
  'PHONE_TEST_NUMBERS="+5543990000001:111111,+5543990000002:222222,+5543990000003:333333"',
  'PHONE_REVISOR=""',
  '# Comtele NÃO configurada (vazias): nenhum SMS real pode sair.',
  'COMTELE_API_KEY=""',
  'COMTELE_ROTA=""',
  `SMS_CODIGO_SECRET="${segredo()}"`,
  'SMS_LIMITE_HORA="60"',
  'SMS_LIMITE_DIA="300"',
  '',
  '# Hosts e CORS só locais.',
  'TAAKI_HOSTS="localhost,127.0.0.1"',
  'CORS_ORIGINS="http://localhost:5173,http://localhost:5174,http://localhost:5175"',
  'TAAKI_APP_URL=""',
  'TAAKI_APP_URL_IOS=""',
  'TAAKI_APP_LANCADO=""',
  'TAAKI_FAQ_IPHONE=""',
  'TAAKI_INSTAGRAM_URL=""',
  '',
  '# Mapas e push desligados (sem chave = modo manual, distância estimada, push não enviado).',
  'GOOGLE_MAPS_SERVER_KEY=""',
  'GOOGLE_MAPS_WEB_KEY=""',
  'MAPAS_LIMITE_GEOCODING_DIA=""',
  'MAPAS_LIMITE_ROTAS_DIA=""',
  'MAPAS_CENTRO=""',
  'TAXA_KM_BASE_CENTAVOS=""',
  'TAXA_KM_POR_KM_CENTAVOS=""',
  'EXPO_ACCESS_TOKEN=""',
  '',
  '# Mercado Pago FALSO: credenciais inventadas, segredo de webhook local (para forjar webhooks).',
  '# Qualquer chamada real ao Mercado Pago falharia (e a trava de rede local a bloqueia antes).',
  'PAGAMENTO_ONLINE_ATIVO="sim"',
  `TOKEN_ENCRYPTION_KEY="${hex(32)}"`,
  'MP_CLIENT_ID="FALSO-cliente-local"',
  'MP_CLIENT_SECRET="FALSO-segredo-local"',
  'MP_REDIRECT_URI="http://localhost:3000/api/mercadopago/oauth/retorno"',
  `MP_STATE_SECRET="${segredo()}"`,
  `MP_WEBHOOK_SECRET="${segredo()}"`,
  `CAMPANHA_TELEFONE_SECRET="${segredo()}"`,
  'CAMPANHA_FRETE_GRATIS_ATIVA=""',
  'CAMPANHA_ORCAMENTO_CENTAVOS=""',
  'FRETE_GRATIS_MINIMO_PLATAFORMA_CENTAVOS=""',
  'FECHAMENTO_ATRASO_DIAS=""',
  '',
];
writeFileSync(ARQ_API, linhas.join('\n'));
console.log(`Gerados .env.seguranca e api/.env (banco localhost:${porta}). Nenhum valor foi impresso.`);
