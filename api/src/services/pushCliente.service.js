/**
 * Push para o CLIENTE (aceite manual da loja): pedido aceito, recusado (com o motivo) ou cancelado
 * porque a loja não respondeu em 15 minutos. Aparelhos em `DispositivoPushCliente` (token do Expo
 * único: o mesmo aparelho em outra conta passa para ela). O envio usa o mesmo `lib/push.js` dos
 * entregadores, no canal Android "avisos" (som padrão, respeita o Não perturbe). Nunca lança.
 */
import { prisma } from '../lib/prisma.js';
import { enviadorPush, tokenExpoValido } from '../lib/push.js';
import { ErroHttp } from '../lib/erros.js';
import { textoDaRecusa } from '@restaurante/shared/aceite';

/** Canal Android criado pelo app (o mesmo dos avisos do entregador). */
export const CANAL_ANDROID_AVISOS = 'avisos';
/** `data.tipo` que o app reconhece (abre a aba Pedidos ao tocar). */
export const TIPO_PUSH_PEDIDO = 'pedido-cliente';

const PLATAFORMAS = ['android', 'ios'];

/** Grava (ou passa para este cliente) o aparelho. Token ou plataforma inválidos = 400. */
export async function registrarAparelho(clienteId, token, plataforma) {
  if (!tokenExpoValido(token)) throw new ErroHttp(400, 'Token de notificação inválido', { codigo: 'VALIDACAO' });
  if (!PLATAFORMAS.includes(plataforma)) throw new ErroHttp(400, 'Plataforma inválida', { codigo: 'VALIDACAO' });
  await prisma.dispositivoPushCliente.upsert({
    where: { token },
    create: { token, clienteId, plataforma },
    update: { clienteId, plataforma },
  });
}

/** Tira o aparelho deste cliente ("Sair" no app). Token de outro cliente não é tocado. */
export async function removerAparelho(clienteId, token) {
  if (typeof token !== 'string' || !token) return;
  await prisma.dispositivoPushCliente.deleteMany({ where: { token, clienteId } });
}

/** Tira todos os aparelhos do cliente ("Sair de todos os aparelhos"). */
export async function removerTodos(clienteId) {
  await prisma.dispositivoPushCliente.deleteMany({ where: { clienteId } });
}

/**
 * Título e texto da notificação do pedido. `evento`: ACEITO | RECUSADO | SEM_RESPOSTA. Pago online
 * recusado ou cancelado pelo prazo: lembra que o valor volta (o estorno é automático).
 */
export function mensagemDoPedido(pedido, evento) {
  const numero = pedido.numeroDia ?? pedido.id;
  const loja = pedido.loja?.nome ?? 'A loja';
  const volta = pedido.meioOnline ? ' O valor volta para você pelo Mercado Pago.' : '';
  if (evento === 'ACEITO') return { title: 'Pedido aceito', body: `${loja} aceitou seu pedido nº ${numero}.` };
  if (evento === 'SEM_RESPOSTA') {
    return { title: 'Pedido cancelado', body: `Pedido nº ${numero}: ${textoDaRecusa('SEM_RESPOSTA').toLowerCase()}.${volta}` };
  }
  return { title: 'Pedido recusado', body: `Pedido nº ${numero} (${loja}): ${textoDaRecusa(pedido.motivoRecusa) ?? 'recusado pela loja'}.${volta}` };
}

/** Avisa o cliente do pedido em todos os aparelhos dele. Sem cliente ou sem aparelho: nada. Nunca lança. */
export async function avisarClienteDoPedido(pedido, evento) {
  try {
    if (!pedido?.clienteId) return;
    const aparelhos = await prisma.dispositivoPushCliente.findMany({ where: { clienteId: pedido.clienteId } });
    if (!aparelhos.length) return;
    const { title, body } = mensagemDoPedido(pedido, evento);
    const mensagens = aparelhos.map((d) => ({
      to: d.token,
      title,
      body,
      data: { tipo: TIPO_PUSH_PEDIDO, pedidoId: pedido.id, evento },
      priority: 'normal',
      channelId: CANAL_ANDROID_AVISOS,
      ...(d.plataforma === 'ios' ? { sound: 'default' } : {}),
      ttl: 60 * 60,
    }));
    const { invalidos } = await enviadorPush().enviar(mensagens);
    if (invalidos.length) await prisma.dispositivoPushCliente.deleteMany({ where: { token: { in: invalidos } } });
  } catch (err) {
    console.warn(`[push-cliente] aviso do pedido falhou: ${err.message}`);
  }
}
