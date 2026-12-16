import { prisma } from '../lib/prisma.js';

/** Loja com a configuração (nome, WhatsApp, tempo estimado, virada do dia, frete grátis). */
export function buscarPorId(id, db = prisma) {
  return db.loja.findUnique({ where: { id } });
}

/** Situação da conexão da loja com o Mercado Pago (sem os tokens), ou null. */
export function buscarConexaoMp(lojaId, db = prisma) {
  return db.conexaoMercadoPago.findUnique({ where: { lojaId }, select: { status: true } });
}

export function buscarPorSlug(slug, db = prisma) {
  return db.loja.findUnique({ where: { slug } });
}

/** Grava o tempo manual do dia (ou limpa, com nulls). */
export function definirTempoManual(id, { tempoEstimadoManualMin, tempoManualDefinidoEm }, db = prisma) {
  return db.loja.update({ where: { id }, data: { tempoEstimadoManualMin, tempoManualDefinidoEm } });
}

/** Dados gerais editados pelo dono na retaguarda (Configurações). */
export function atualizarGerais(
  id,
  {
    nomeRestaurante,
    whatsappNumero,
    whatsappDono,
    tempoEstimadoPadraoMin,
    horaViradaDia,
    freteGratisAtivo,
    freteGratisMinimoCentavos,
    freteGratisWhatsapp,
  },
  db = prisma,
) {
  return db.loja.update({
    where: { id },
    data: {
      nome: nomeRestaurante,
      whatsapp: whatsappNumero,
      whatsappDono,
      tempoEstimadoPadraoMin,
      horaViradaDia,
      freteGratisAtivo,
      freteGratisMinimoCentavos,
      freteGratisWhatsapp,
    },
  });
}

/** Lojas ativas na ordem da vitrine (ordem, nome). */
export function listarAtivas({ comEscondidas = false } = {}, db = prisma) {
  // Vitrine: ativas e não escondidas (a loja dos revisores fica fora). `comEscondidas`: só para a
  // conta de demonstração do revisor das lojas de apps.
  const where = comEscondidas ? { ativa: true } : { ativa: true, oculta: false };
  return db.loja.findMany({ where, orderBy: [{ ordem: 'asc' }, { nome: 'asc' }] });
}

/** Todas as lojas (ADMIN), com quantos usuários e pedidos têm. */
export function listarTodas(db = prisma) {
  return db.loja.findMany({
    orderBy: [{ ordem: 'asc' }, { nome: 'asc' }],
    include: {
      _count: { select: { usuarios: true, pedidos: true } },
      conexaoMercadoPago: { select: { status: true, mpUserId: true } },
    },
  });
}

export function criar(dados, db = prisma) {
  return db.loja.create({ data: dados });
}

export function atualizar(id, dados, db = prisma) {
  return db.loja.update({ where: { id }, data: dados });
}

/** "Salão pelo celular" (app Taaki Garçom) ligado na loja? */
export async function salaoCelularAtivo(id, db = prisma) {
  const l = await db.loja.findUnique({ where: { id }, select: { salaoCelularAtivo: true } });
  return Boolean(l?.salaoCelularAtivo);
}

export function definirSalaoCelular(id, ativo, db = prisma) {
  return db.loja.update({ where: { id }, data: { salaoCelularAtivo: ativo }, select: { salaoCelularAtivo: true } });
}

/** Modo de entrega e o termo do modo híbrido (com quem aceitou). */
export function buscarTermoHibrido(id, db = prisma) {
  return db.loja.findUnique({
    where: { id },
    select: { modoEntrega: true, termoHibridoVersao: true, termoHibridoAceitoEm: true, termoHibridoAceitoPor: { select: { nome: true } } },
  });
}

/** Ids das lojas de um modo de entrega (ex.: as com entregador do Taaki, para avisar o PDV). */
export async function idsPorModoEntrega(modoEntrega, db = prisma) {
  return (await db.loja.findMany({ where: { modoEntrega }, select: { id: true } })).map((l) => l.id);
}
