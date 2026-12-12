/**
 * Convite do próprio app antes da pergunta do sistema sobre notificações (a pergunta do sistema
 * só tem uma chance). Aparece depois do pedido enviado, em qualquer loja. "Permitir" = aí sim a
 * pergunta do sistema; "Agora não" = pergunta de novo só depois do próximo pedido, e no máximo
 * mais uma vez (duas recusas = não pergunta mais). Estado no aparelho (AsyncStorage). Puro.
 */
import { lerTexto, gravarTexto } from './armazenamento.js';

export const CHAVE_CONVITE = 'delivery-abatia:convite-notificacao:v1';
/** "Agora não" no máximo duas vezes (a primeira e "no máximo mais uma"). */
export const MAX_RECUSAS_CONVITE = 2;

export const ESTADO_INICIAL = Object.freeze({ recusas: 0, permitiu: false, ultimoPedidoId: null });

/** Estado salvo (inválido ou ausente = o inicial). */
export async function lerConvite(storage) {
  try {
    const d = JSON.parse((await lerTexto(CHAVE_CONVITE, storage)) ?? 'null');
    if (!d || typeof d !== 'object') return { ...ESTADO_INICIAL };
    return {
      recusas: Number.isInteger(d.recusas) && d.recusas >= 0 ? d.recusas : 0,
      permitiu: d.permitiu === true,
      ultimoPedidoId: Number.isInteger(d.ultimoPedidoId) ? d.ultimoPedidoId : null,
    };
  } catch {
    return { ...ESTADO_INICIAL };
  }
}

export const gravarConvite = (estado, storage) => gravarTexto(CHAVE_CONVITE, JSON.stringify(estado), storage);

/**
 * Mostrar o convite depois deste pedido? Não: já permitiu (no app ou no sistema), o sistema não
 * deixa perguntar de novo, já recusou duas vezes ou já perguntou por este mesmo pedido.
 * @param {{ recusas: number, permitiu: boolean, ultimoPedidoId: number|null }} estado
 * @param {{ status: 'granted'|'denied'|'undetermined', canAskAgain?: boolean } | null} permissao do sistema
 */
export function deveConvidar(estado, permissao, pedidoId) {
  if (!permissao || permissao.status === 'granted') return false;
  if (permissao.canAskAgain === false) return false;
  if (estado.permitiu || estado.recusas >= MAX_RECUSAS_CONVITE) return false;
  return estado.ultimoPedidoId !== pedidoId;
}

/** "Agora não": conta a recusa (a próxima chance é no próximo pedido). */
export const aposAgoraNao = (estado, pedidoId) => ({ ...estado, recusas: estado.recusas + 1, ultimoPedidoId: pedidoId });

/** "Permitir": não convida mais (a resposta do sistema decide daqui em diante). */
export const aposPermitir = (estado, pedidoId) => ({ ...estado, permitiu: true, ultimoPedidoId: pedidoId });

export const TEXTO_CONVITE = {
  titulo: 'Quer ser avisado quando a loja aceitar seu pedido?',
  texto: 'Avisamos no celular quando a loja aceitar ou recusar o pedido, mesmo com o app fechado.',
  permitir: 'Permitir',
  agoraNao: 'Agora não',
};
