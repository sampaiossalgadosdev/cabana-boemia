/**
 * Cupons da aba "Cupons" (carteira do cliente) no app: o que serve para a sacola, o desconto de
 * prévia (a mesma regra da API, do shared), os textos e as mensagens dos erros. Puro e testado.
 */
import { descontoDoCupom, motivoIndisponivel, nomeDoCupom, normalizarCodigo, textoDasRegras, textoDoValor, TEXTO_SITUACAO } from '@restaurante/shared/cupons';

export { normalizarCodigo, nomeDoCupom, textoDasRegras, textoDoValor, TEXTO_SITUACAO };

/** Erros da API que dizem que o cupom escolhido não vale mais (o app tira o cupom e recarrega a carteira). */
export const ERROS_DE_CUPOM = new Set(['CUPOM_INVALIDO', 'CUPOM_USADO', 'CUPOM_VENCIDO', 'CUPOM_ENCERRADO', 'CUPOM_AINDA_NAO', 'CUPOM_PEDIDO_MINIMO']);

/** Cupons que dá para tentar usar agora (os outros ficam só na aba). */
export const disponiveis = (carteira) => (carteira ?? []).filter((c) => c.situacao === 'DISPONIVEL');

/**
 * Para a escolha na sacola: cada cupom disponível com o desconto para este subtotal ou o motivo de
 * não servir (ex.: pedido mínimo). Os que servem primeiro, o maior desconto no topo.
 */
export function cuponsParaASacola(carteira, subtotalCentavos, agora = new Date()) {
  return disponiveis(carteira)
    .map((c) => {
      const motivo = motivoIndisponivel(c, { subtotalCentavos, agora });
      const descontoCentavos = motivo ? 0 : descontoDoCupom(subtotalCentavos, c);
      return { ...c, motivo: motivo?.mensagem ?? null, descontoCentavos };
    })
    .sort((a, b) => Number(Boolean(a.motivo)) - Number(Boolean(b.motivo)) || b.descontoCentavos - a.descontoCentavos);
}

/**
 * O cupom escolhido na sacola, já com o desconto de prévia (`{ nome, descontoCentavos, motivo }`),
 * ou null (sem escolha, ou ele saiu da carteira / não está mais disponível).
 */
export function cupomEscolhidoNaSacola(carteira, escolhidoId, subtotalCentavos, agora = new Date()) {
  if (escolhidoId == null) return null;
  const c = disponiveis(carteira).find((x) => x.id === escolhidoId);
  if (!c) return null;
  const motivo = motivoIndisponivel(c, { subtotalCentavos, agora });
  return {
    id: c.id,
    codigo: c.codigo,
    nome: nomeDoCupom(c),
    descontoCentavos: motivo ? 0 : descontoDoCupom(subtotalCentavos, c),
    motivo: motivo?.mensagem ?? null,
  };
}

/** "Adicionar cupom": a mensagem de cada erro do resgate. `acao: 'verificar'` = pedir o celular. */
export function interpretarErroDoResgate(erro) {
  if (erro?.codigo === 'TELEFONE_NAO_VERIFICADO') return { acao: 'verificar', mensagem: 'Confirme seu celular para pegar cupons.' };
  if (erro?.status === 429) return { acao: 'mensagem', mensagem: 'Muitos códigos errados. Aguarde alguns minutos e tente de novo.' };
  if (erro?.status && erro.message) return { acao: 'mensagem', mensagem: erro.message };
  return { acao: 'mensagem', mensagem: 'Não foi possível adicionar o cupom. Confira sua conexão e tente de novo.' };
}

/** "2 cupons disponíveis" / "1 cupom disponível". */
export function textoDisponiveis(n) {
  return n === 1 ? '1 cupom disponível' : `${n} cupons disponíveis`;
}

/** Aviso do checkout quando a API diz que o cupom não serve (o pedido segue sem ele). */
export function avisoCupomRecusado(recusado) {
  if (!recusado) return '';
  return `${recusado.mensagem} O pedido segue sem o cupom.`;
}
