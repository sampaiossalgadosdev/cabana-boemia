/**
 * Controle de atualizações do app (ADMIN): uma linha por plataforma (`VersaoApp`, criadas pela
 * migration em SILENCIOSA). O app lê a da plataforma dele (rota pública) e decide sozinho pela
 * regra do shared, comparando o próprio número de build com o mínimo e o mais recente.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { errosDaVersaoApp, linkDaLoja } from '@restaurante/shared/atualizacao';

const DO_BANCO = { android: 'ANDROID', ios: 'IOS' };
const PLATAFORMAS = ['android', 'ios'];

const vazia = (plataforma) => ({
  plataforma: DO_BANCO[plataforma],
  modo: 'SILENCIOSA',
  buildMinimo: null,
  buildRecente: null,
  mensagem: null,
  appStoreId: null,
  atualizadoEm: null,
  atualizadoPor: null,
});

/** A linha da plataforma (sem ela, por segurança, SILENCIOSA). */
async function ler(plataforma, db = prisma) {
  const v = await db.versaoApp.findUnique({
    where: { plataforma: DO_BANCO[plataforma] },
    include: { atualizadoPor: { select: { nome: true } } },
  });
  return v ?? vazia(plataforma);
}

/** O que o app recebe (sem quem alterou nem quando). */
export async function paraApp(plataforma) {
  const v = await ler(plataforma);
  return {
    plataforma,
    modo: v.modo,
    buildMinimo: v.buildMinimo,
    buildRecente: v.buildRecente,
    mensagem: v.mensagem,
    linkLoja: linkDaLoja(plataforma, v.appStoreId),
  };
}

function paraAdmin(plataforma, v) {
  return {
    plataforma,
    modo: v.modo,
    buildMinimo: v.buildMinimo,
    buildRecente: v.buildRecente,
    mensagem: v.mensagem,
    appStoreId: v.appStoreId,
    linkLoja: linkDaLoja(plataforma, v.appStoreId),
    atualizadoEm: v.atualizadoEm,
    atualizadoPor: v.atualizadoPor ? { nome: v.atualizadoPor.nome } : null,
  };
}

/** As duas plataformas, para o painel do ADMIN. */
export async function listar() {
  const versoes = [];
  for (const p of PLATAFORMAS) versoes.push(paraAdmin(p, await ler(p)));
  return versoes;
}

/**
 * Grava a configuração inteira de uma plataforma (o painel manda o cartão todo). Mensagem e ID
 * vazios viram null. Regras do shared (as mesmas da tela) e, por baixo, os CHECKs do banco.
 * @param {'android'|'ios'} plataforma
 * @param {{ modo: string, buildMinimo: number|null, buildRecente: number|null, mensagem?: string|null, appStoreId?: string|null }} dados
 */
export async function salvar(plataforma, dados, usuarioId) {
  const limpo = (t) => {
    const s = String(t ?? '').trim();
    return s ? s : null;
  };
  const data = {
    modo: dados.modo,
    buildMinimo: dados.buildMinimo ?? null,
    buildRecente: dados.buildRecente ?? null,
    mensagem: limpo(dados.mensagem),
    appStoreId: limpo(dados.appStoreId),
  };
  const erros = errosDaVersaoApp({ plataforma, ...data });
  if (Object.keys(erros).length) {
    throw new ErroHttp(400, Object.values(erros)[0], {
      codigo: 'VALIDACAO',
      detalhes: Object.entries(erros).map(([campo, mensagem]) => ({ campo, mensagem })),
    });
  }
  await prisma.versaoApp.upsert({
    where: { plataforma: DO_BANCO[plataforma] },
    create: { plataforma: DO_BANCO[plataforma], ...data, atualizadoPorId: usuarioId },
    update: { ...data, atualizadoPorId: usuarioId },
  });
  return paraAdmin(plataforma, await ler(plataforma));
}
