/** Tela "Configurações da plataforma": campos, faixas (as mesmas da API) e o corpo. Puro. */

export const CAMPOS_CONFIG = Object.freeze([
  {
    nome: 'esperaChamadoMin',
    rotulo: 'Tempo máximo de espera do chamado (minutos)',
    ajuda: 'Quanto tempo um chamado espera um entregador aceitar.',
    min: 1,
    max: 120,
  },
  {
    nome: 'offlineSemAceiteMin',
    rotulo: 'Fica offline sem aceitar (minutos)',
    ajuda: 'Com chamado disponível e sem aceitar nenhum por este tempo, o entregador fica offline sozinho.',
    min: 1,
    max: 120,
  },
  {
    nome: 'recusasPorDiaMax',
    rotulo: 'Recusas por dia (máximo)',
    ajuda: 'Depois disso o botão Recusar some no app até virar o dia (o dia dos entregadores vira às 03:00). Recusar não deixa offline.',
    min: 1,
    max: 50,
  },
  {
    nome: 'bonusReaberturaCentavos',
    rotulo: 'Bônus por reabertura do chamado (centavos)',
    ajuda: 'Quando todos os entregadores recusam, o chamado reabre sozinho e o entregador ganha este bônus a mais, pago pelo Taaki. 50 = R$ 0,50.',
    min: 0,
    max: 1000,
  },
  {
    nome: 'bonusReaberturaTetoCentavos',
    rotulo: 'Teto do bônus por pedido (centavos)',
    ajuda: 'Depois do teto o chamado continua reabrindo, sem aumentar o bônus. 100 = R$ 1,00.',
    min: 0,
    max: 5000,
  },
  {
    nome: 'esperaClienteNaoAtendeuMin',
    rotulo: 'Espera mínima para "cliente não atendeu" (minutos)',
    ajuda: 'Antes disso o entregador não pode marcar que o cliente não atendeu.',
    min: 1,
    max: 60,
  },
  {
    nome: 'percentualEntregador',
    rotulo: 'Percentual do entregador na taxa de entrega (%)',
    ajuda: 'Parte da taxa de entrega do Taaki que é do entregador. Vale para pedidos novos.',
    min: 0,
    max: 100,
  },
  {
    nome: 'anuncioTelaCheiaSegundos',
    rotulo: 'Anúncio depois do pedido: segundos até liberar o X',
    ajuda: 'Depois de enviar o pedido, o cliente vê um anúncio em tela cheia; o botão de fechar fica clicável depois deste tempo.',
    min: 1,
    max: 15,
  },
]);

export function formularioDaConfig(c) {
  return Object.fromEntries(CAMPOS_CONFIG.map((k) => [k.nome, String(c[k.nome] ?? '')]));
}

/** `{ corpo, erros }`: inteiros dentro da faixa de cada campo. */
export function configParaApi(f) {
  const corpo = {};
  const erros = {};
  for (const c of CAMPOS_CONFIG) {
    const texto = String(f[c.nome] ?? '').trim();
    const n = /^\d+$/.test(texto) ? Number(texto) : NaN;
    if (!Number.isInteger(n) || n < c.min || n > c.max) erros[c.nome] = `Número inteiro de ${c.min} a ${c.max}`;
    else corpo[c.nome] = n;
  }
  return { corpo, erros };
}
