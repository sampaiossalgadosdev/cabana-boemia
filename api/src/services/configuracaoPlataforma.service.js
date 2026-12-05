/**
 * Configurações globais da plataforma (ADMIN), uma linha só (id = 1, criada pela migration):
 * tempos e limites dos entregadores, o percentual do entregador na taxa de entrega do Taaki e o
 * interruptor "Exigir telefone verificado para pedir" (app e site; nasce desligado) e os
 * segundos até o X do anúncio em tela cheia depois do pedido ficar clicável.
 */
import { prisma } from '../lib/prisma.js';

export const PADRAO = Object.freeze({
  esperaChamadoMin: 15,
  offlineSemAceiteMin: 15,
  recusasPorDiaMax: 5,
  bonusReaberturaCentavos: 50,
  bonusReaberturaTetoCentavos: 100,
  esperaClienteNaoAtendeuMin: 5,
  percentualEntregador: 100,
  exigirTelefoneVerificado: false,
  anuncioTelaCheiaSegundos: 3,
});

const CAMPOS = Object.keys(PADRAO);

const publica = (c) => Object.fromEntries(CAMPOS.map((k) => [k, c[k]]));

/** A configuração de agora (sem a linha, por segurança, cria com os padrões). */
export async function obter(db = prisma) {
  const c = await db.configuracaoPlataforma.findUnique({ where: { id: 1 } });
  if (c) return publica(c);
  return publica(await db.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }));
}

/** Parcial: campo ausente não muda. As faixas são conferidas no controller (e por CHECK). */
export async function atualizar(dados) {
  const data = Object.fromEntries(CAMPOS.filter((k) => dados[k] !== undefined).map((k) => [k, dados[k]]));
  return publica(await prisma.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data }));
}
