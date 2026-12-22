import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const raizApi = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const cliPrisma = createRequire(import.meta.url).resolve('prisma/build/index.js');

/** Motivo para pular testes de banco, ou false se o banco de teste está configurado. */
export const semBancoDeTeste = process.env.DATABASE_URL_TEST
  ? false
  : 'DATABASE_URL_TEST não definida em api/.env';

/** Apaga e recria o banco de teste aplicando todas as migrations. */
export function resetarBancoDeTeste() {
  const url = process.env.DATABASE_URL_TEST;
  // Travas: o reset apaga o banco inteiro.
  assert.ok(url, 'DATABASE_URL_TEST ausente');
  assert.notEqual(url, process.env.DATABASE_URL_DEV, 'DATABASE_URL_TEST não pode ser o banco de dev');
  assert.match(new URL(url).pathname, /test/, 'o nome do banco de teste deve conter "test"');

  const r = spawnSync(process.execPath, [cliPrisma, 'migrate', 'reset', '--force', '--skip-seed'], {
    cwd: raizApi,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: url },
  });
  assert.equal(r.status, 0, `migrate reset falhou:\n${r.stdout}\n${r.stderr}`);
}

/**
 * Bairro da sede (Abatiá) + a taxa própria da loja (padrão: a Cabana, loja 1), no formato que os
 * testes usavam antes dos bairros da cidade: `{ id, nome, taxaCentavos, ativo }`. Desde o lote das
 * cidades a loja entrega em todo bairro da cidade com a taxa dela ou a do Taaki: `ativo: false` = sem
 * taxa da loja (sem a do Taaki, a loja não entrega lá); `ativoNaCidade: false` desativa o bairro.
 */
export async function criarBairro(prisma, { nome, taxaCentavos, ativo = true, lojaId = 1, ativoNaCidade = true }) {
  const sede = await prisma.cidade.findFirst({ where: { sede: true }, select: { id: true } });
  const bairro =
    (await prisma.bairro.findFirst({ where: { nome, lojaId: null, cidadeId: sede.id } })) ??
    (await prisma.bairro.create({ data: { nome, ativo: ativoNaCidade, cidadeId: sede.id } }));
  if (ativo) await prisma.areaEntrega.create({ data: { lojaId, bairroId: bairro.id, taxaCentavos, ativo } });
  return { id: bairro.id, nome, taxaCentavos, ativo };
}

/**
 * Loja com entregador do Taaki: a taxa vem da tabela de bairros do Taaki (não da área da loja).
 * Põe o bairro na tabela e o percentual do entregador da configuração da plataforma.
 */
export async function usarTabelaTaaki(prisma, { bairroId, taxaCentavos, ativo = true, percentualEntregador = 100 }) {
  await prisma.taxaBairroTaaki.upsert({ where: { bairroId }, create: { bairroId, taxaCentavos, ativo }, update: { taxaCentavos, ativo } });
  await prisma.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1, percentualEntregador }, update: { percentualEntregador } });
}

/**
 * Um entregador do Taaki online (Etapa 2): sem ele, o pedido com entrega do app/site em loja
 * PLATAFORMA dá 422 SEM_ENTREGADORES. Para os testes que não são do chamado.
 */
export async function entregadorOnline(prisma, { email = 'entregador-online@teste.test' } = {}) {
  const usuario = await prisma.usuario.upsert({
    where: { email },
    create: { nome: 'Entregador Online', email, senhaHash: 'x', papel: 'ENTREGADOR' },
    update: {},
  });
  await prisma.entregador.upsert({
    where: { usuarioId: usuario.id },
    create: {
      usuarioId: usuario.id,
      telefone: '43999990000',
      chavePix: 'pix@teste.test',
      dataNascimento: new Date('1990-01-01'),
      cnhCategoria: 'A',
      cnhPrimeiraHabilitacao: new Date('2010-01-01'),
      online: true,
    },
    update: { online: true, motivoOffline: null },
  });
  return usuario;
}
