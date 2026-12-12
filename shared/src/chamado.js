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

/** Etapas de exceção (Etapa 3): refação (pedido perdido pelo entregador) e não entregue. */
export const ETAPAS_EXCECAO_CLIENTE = ['ATRASADO', 'NAO_ENTREGUE'];

/** Aceite manual da loja: esperando o aceite, recusado (com o motivo) e cancelado pelo prazo. */
export const ETAPAS_ACEITE_CLIENTE = ['AGUARDANDO_ACEITE', 'RECUSADO', 'SEM_RESPOSTA'];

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
  ATRASADO: 'Atrasado: seu pedido está sendo refeito',
  NAO_ENTREGUE: 'Não entregue: cliente não atendeu',
  // Aceite manual: o app junta o horário do prazo e o motivo (shared/aceite.js).
  AGUARDANDO_ACEITE: 'Esperando a loja aceitar',
  RECUSADO: 'Recusado pela loja',
  SEM_RESPOSTA: 'Cancelado: a loja não respondeu a tempo',
};

/**
 * Etapa do pedido para o cliente. Com entregador do Taaki: Aguardando a loja → Em preparo →
 * Pronto, chamando entregador (chamado disponível) → Entregador a caminho da loja (aceito) →
 * Saiu para entrega → Entregue. Com motoboy próprio: Aguardando → Em preparo → Saiu → Entregue.
 * Retirada: Aguardando → Em preparo → Retirado. Pago online já aceito pela loja conta como em
 * preparo. Aguardando pagamento e expirado = null (o app mostra o Pix/cartão). Aceite manual:
 * Esperando a loja aceitar → (aceito) o fluxo normal, ou Recusado pela loja / Sem resposta (prazo).
 *
 * @param {{ status: string, retirarNoBalcao?: boolean, meioOnline?: string|null, aceitoEm?: unknown,
 *   chamado?: { status: string, retiradoEm?: unknown } | null }} p
 */
export function etapaDoCliente(p) {
  const { status, chamado } = p;
  if (status === 'AGUARDANDO_PAGAMENTO' || status === 'EXPIRADO') return null;
  // Aceite manual: esperando a loja; recusado pela loja ou cancelado pelo prazo (o motivo diz qual).
  if (status === 'AGUARDANDO_ACEITE') return 'AGUARDANDO_ACEITE';
  if (status === 'CANCELADO' && p.motivoRecusa) return p.motivoRecusa === 'SEM_RESPOSTA' ? 'SEM_RESPOSTA' : 'RECUSADO';
  // "Pedido devolvido: cliente não atendeu" (pago online = finalizado; na entrega = cancelado).
  if (p.naoEntregueEm) return 'NAO_ENTREGUE';
  if (status === 'CANCELADO') return 'CANCELADO';
  if (status === 'FINALIZADO') return p.retirarNoBalcao ? 'RETIRADO' : 'ENTREGUE';
  // Etapa 3: entregue em dinheiro (espera a baixa da loja, mas para o cliente já chegou) e refação.
  if (chamado?.status === 'ACEITO' && chamado.entregueEm) return 'ENTREGUE';
  if (chamado?.status === 'ACEITO' && chamado.refacaoDesde) return 'ATRASADO';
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
/**
 * Tag Android (e collapseId do iPhone) da notificação do chamado: a API manda e o app acha a
 * notificação na cortina por ele (com o app em segundo plano quem exibe é o sistema, sem os dados).
 */
export const tagDoChamado = (pedidoId) => `chamado-${pedidoId}`;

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

// ───────── Etapa 3: entrega e exceções ─────────

const ms3 = (d) => (d == null ? null : d instanceof Date ? d.getTime() : new Date(d).getTime());

/**
 * Dinheiro pendente com o entregador: entregou um pedido em dinheiro e a loja ainda não deu a
 * baixa ("Recebi o dinheiro do entregador") nem o ADMIN liberou. Enquanto houver, ele não aceita
 * pedido novo.
 */
export function dinheiroPendente(c) {
  return Boolean(c && c.entregueEm && c.dinheiroCentavos != null && !c.dinheiroRecebidoEm && !c.dinheiroLiberadoEm);
}

/**
 * Quanto falta (ms) para o "Cliente não atendeu" aparecer: `esperaMin` depois do "Cheguei".
 * 0 = já pode; null = ainda não chegou.
 */
export function esperaParaNaoAtendeu(chegouEm, esperaMin, agora = new Date()) {
  const t = ms3(chegouEm);
  if (t == null) return null;
  return Math.max(0, t + esperaMin * 60_000 - ms3(agora));
}

/**
 * Situação de um pedido aceito na tela do entregador (os botões que ele vê):
 * - IR_PARA_LOJA: aceito, ainda não retirou ("Retirei");
 * - REFAZENDO / REFACAO_PRONTA: perdeu o pedido; a loja refaz (e avisa quando está pronta);
 * - A_CAMINHO: retirou ("Cheguei", "Entregue", "Perdi/derrubei");
 * - NO_CLIENTE: chegou ("Entregue", "Cliente não atendeu" depois do tempo, "Perdi/derrubei");
 * - VOLTANDO: cliente não atendeu, levando de volta à loja;
 * - DINHEIRO_PENDENTE: entregou em dinheiro; levar o valor à loja;
 * - CONCLUIDO: entregue sem dinheiro a acertar (ou dinheiro já acertado).
 */
export function situacaoDaEntrega(c) {
  if (!c) return null;
  if (c.entregueEm) return dinheiroPendente(c) ? 'DINHEIRO_PENDENTE' : 'CONCLUIDO';
  if (c.naoAtendidoEm) return 'VOLTANDO';
  if (c.refacaoDesde) return c.refacaoProntaEm ? 'REFACAO_PRONTA' : 'REFAZENDO';
  if (!c.retiradoEm) return 'IR_PARA_LOJA';
  if (c.chegouEm) return 'NO_CLIENTE';
  return 'A_CAMINHO';
}

/**
 * Valor dos produtos de um pedido perdido (sem a taxa): subtotal − desconto da loja, nunca
 * negativo. O cupom de lançamento (dentro do desconto total) não entra: quem paga o cupom é o
 * Taaki e a loja perdeu os produtos inteiros (Etapa 5).
 */
export function valorDaPerda(p) {
  const descontoDaLoja = (p.descontoCentavos ?? 0) - (p.cupomLancamentoCentavos ?? 0);
  return Math.max(0, (p.subtotalCentavos ?? 0) - Math.max(0, descontoDaLoja));
}

/**
 * Separa complemento e referência do endereço gravado no pedido ("Rua, 12 - casa verde (Ref.:
 * perto da igreja)"; o pedido guarda só o texto). Sem o padrão, tudo fica em `endereco`.
 */
export function partesDoEndereco(texto) {
  let resto = String(texto ?? '').trim();
  let referencia = null;
  const ref = resto.match(/\s*\(Ref\.:\s*(.*)\)\s*$/);
  if (ref) {
    referencia = ref[1].trim() || null;
    resto = resto.slice(0, ref.index).trim();
  }
  let complemento = null;
  // O complemento vem depois do " - " que segue o número ("Rua, 12 - casa verde").
  const comp = resto.match(/^(.*?,\s*[^,]+?)\s+-\s+(.+)$/);
  if (comp) {
    resto = comp[1].trim();
    complemento = comp[2].trim() || null;
  }
  return { endereco: resto, complemento, referencia };
}
