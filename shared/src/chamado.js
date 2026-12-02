/**
 * Chamado do entregador do Taaki (Etapa 2): regras puras usadas pela API (que decide), pelo app
 * do entregador (a tela) e pelo app do cliente/PDV (a etapa do pedido).
 */

/** Pedido esperando há mais que isto tem prioridade: o entregador só aceita ele (o mais antigo). */
export const ESPERA_PRIORIDADE_MIN = 10;
export const ESPERA_PRIORIDADE_MS = ESPERA_PRIORIDADE_MIN * 60_000;

const ms = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

/**
 * Avalia os chamados disponíveis para um entregador (já sem os que ele recusou), do mais antigo
 * para o mais novo.
 * - Agrupamento: com algum pedido aceito e ainda não retirado (`bairrosEmAndamento` não vazio),
 *   só aceita pedidos desses bairros (`mesmoBairro`); os outros saem desabilitados.
 * - Regra dos 10 minutos: entre os que ele PODE aceitar agora, se algum espera há mais de 10
 *   minutos, só o mais antigo deles pode ser aceito; os outros saem desabilitados com o motivo.
 *
 * @param {Array<{ pedidoId: number, bairroNome: string, disponivelDesde: Date|string }>} chamados
 * @param {{ agora: Date|string|number, bairrosEmAndamento?: string[] }} opcoes
 * @returns {Array<object>} cada chamado com `esperaMs`, `mesmoBairro`, `podeAceitar`, `motivo`,
 *   `bloqueio` ('BAIRRO' | 'PRIORIDADE' | null),
 *   `prioritario` e `maisAntigo` (o primeiro da lista)
 */
export function avaliarChamados(chamados, { agora, bairrosEmAndamento = [] }) {
  const t = ms(agora);
  const bairros = new Set(bairrosEmAndamento);
  const agrupando = bairros.size > 0;
  const ordenados = [...chamados].sort((a, b) => ms(a.disponivelDesde) - ms(b.disponivelDesde) || a.pedidoId - b.pedidoId);
  const comBairro = ordenados.map((c) => ({
    ...c,
    esperaMs: Math.max(0, t - ms(c.disponivelDesde)),
    mesmoBairro: agrupando && bairros.has(c.bairroNome),
  }));
  const aceitaveis = comBairro.filter((c) => !agrupando || c.mesmoBairro);
  const prioritario = aceitaveis.find((c) => c.esperaMs > ESPERA_PRIORIDADE_MS) ?? null;
  return comBairro.map((c, i) => {
    let motivo = null;
    let bloqueio = null;
    if (agrupando && !c.mesmoBairro) {
      bloqueio = 'BAIRRO';
      motivo = `Enquanto leva pedidos para ${[...bairros].join(', ')}, só aceita pedidos do mesmo bairro.`;
    } else if (prioritario && c.pedidoId !== prioritario.pedidoId) {
      bloqueio = 'PRIORIDADE';
      motivo = `Aceite antes o pedido que espera há mais de ${ESPERA_PRIORIDADE_MIN} minutos.`;
    }
    return { ...c, podeAceitar: motivo === null, motivo, bloqueio, prioritario: prioritario?.pedidoId === c.pedidoId, maisAntigo: i === 0 };
  });
}

/** Etapas do pedido para o cliente (app). */
export const ETAPAS_CLIENTE = [
  'AGUARDANDO_LOJA',
  'EM_PREPARO',
  'CHAMANDO_ENTREGADOR',
  'ENTREGADOR_A_CAMINHO',
  'SAIU_PARA_ENTREGA',
  'ENTREGUE',
];

export const TEXTO_ETAPA_CLIENTE = {
  AGUARDANDO_LOJA: 'Aguardando a loja',
  EM_PREPARO: 'Em preparo',
  CHAMANDO_ENTREGADOR: 'Pronto, chamando entregador',
  ENTREGADOR_A_CAMINHO: 'Entregador a caminho da loja',
  SAIU_PARA_ENTREGA: 'Saiu para entrega',
  ENTREGUE: 'Entregue',
  PRONTO_PARA_RETIRAR: 'Pronto para retirar',
  RETIRADO: 'Retirado',
  CANCELADO: 'Cancelado',
};

/**
 * Etapa do pedido para o cliente. Com entregador do Taaki: Aguardando a loja → Em preparo →
 * Pronto, chamando entregador (chamado disponível) → Entregador a caminho da loja (aceito) →
 * Saiu para entrega → Entregue. Com motoboy próprio: Aguardando → Em preparo → Saiu → Entregue.
 * Retirada: Aguardando → Em preparo → Retirado. Pago online já aceito pela loja conta como em
 * preparo. Aguardando pagamento e expirado = null (o app mostra o Pix/cartão).
 *
 * @param {{ status: string, retirarNoBalcao?: boolean, meioOnline?: string|null, aceitoEm?: unknown,
 *   chamado?: { status: string, retiradoEm?: unknown } | null }} p
 */
export function etapaDoCliente(p) {
  const { status, chamado } = p;
  if (status === 'AGUARDANDO_PAGAMENTO' || status === 'EXPIRADO') return null;
  if (status === 'CANCELADO') return 'CANCELADO';
  if (status === 'FINALIZADO') return p.retirarNoBalcao ? 'RETIRADO' : 'ENTREGUE';
  if (status === 'SAIU_ENTREGA') return 'SAIU_PARA_ENTREGA';
  if (chamado?.status === 'ACEITO') return chamado.retiradoEm ? 'SAIU_PARA_ENTREGA' : 'ENTREGADOR_A_CAMINHO';
  if (chamado?.status === 'DISPONIVEL') return 'CHAMANDO_ENTREGADOR';
  if (status === 'EM_PREPARO') return 'EM_PREPARO';
  if (p.meioOnline && p.aceitoEm) return 'EM_PREPARO';
  return 'AGUARDANDO_LOJA';
}

/** Só dígitos, com o 55 na frente (celular ou fixo brasileiro de 10/11 dígitos). */
function numeroWhatsapp(telefone) {
  const d = String(telefone ?? '').replace(/\D/g, '');
  if (d.length === 12 || d.length === 13) return d.startsWith('55') ? d : null;
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return null;
}

/** Link `tel:` (null sem número). */
export function linkLigar(telefone) {
  const d = String(telefone ?? '').replace(/\D/g, '');
  return d.length >= 10 ? `tel:${d}` : null;
}

/** Link do WhatsApp (wa.me), com texto opcional (null sem número válido). */
export function linkWhatsapp(telefone, texto) {
  const n = numeroWhatsapp(telefone);
  if (!n) return null;
  return `https://wa.me/${n}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
}
