/**
 * Cupons da plataforma (o ADMIN cria; o cliente resgata pelo código na aba "Cupons" do app e usa
 * num pedido de qualquer loja). Puro e testado: a API (valor oficial), o app (carteira e prévia da
 * sacola) e a retaguarda (formulário) usam as mesmas regras.
 *
 * - Valor fixo (R$) ou porcentagem (com teto opcional em R$), sempre sobre os PRODUTOS (subtotal
 *   dos itens com os adicionais), nunca a taxa de entrega. Nunca passa do subtotal.
 * - Pedido mínimo opcional (em produtos). Período [início, fim): resgatar e usar só dentro dele.
 * - Quantidade = quantas pessoas podem resgatar (os primeiros que digitarem o código levam).
 * - Um cupom por pedido. Quem paga é o Taaki (fora do sistema, na mensalidade da loja).
 */

export const CODIGO_MIN = 3;
export const CODIGO_MAX = 20;
export const VALOR_MAX_CENTAVOS = 100000; // R$ 1.000,00
export const PERCENTUAL_MIN = 1;
export const PERCENTUAL_MAX = 100;
export const MINIMO_MAX_CENTAVOS = 1000000; // R$ 10.000,00
export const QUANTIDADE_MAX = 100000;
export const DESCRICAO_MAX = 80;
export const TIPOS_CUPOM = Object.freeze(['VALOR', 'PERCENTUAL']);

const inteiro = (v) => Number.isInteger(v);
const entre = (v, min, max) => inteiro(v) && v >= min && v <= max;

/** " taaki-10 " → "TAAKI10" (sem acento, espaço nem pontuação; maiúsculas). */
export function normalizarCodigo(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Código já normalizado com 3 a 20 letras ou números. */
export function codigoValido(codigo) {
  return typeof codigo === 'string' && new RegExp(`^[A-Z0-9]{${CODIGO_MIN},${CODIGO_MAX}}$`).test(codigo);
}

/** "R$ 30,00". */
export function reais(centavos) {
  const sinal = centavos < 0 ? '-' : '';
  const v = Math.abs(centavos);
  const inteiros = String(Math.floor(v / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sinal}R$ ${inteiros},${String(v % 100).padStart(2, '0')}`;
}

/** "R$ 5" ou "R$ 5,50" (sem os centavos zerados). */
export function reaisCurto(centavos) {
  return centavos % 100 === 0 ? reais(centavos).replace(/,00$/, '') : reais(centavos);
}

/** O que o cupom dá, curto: "R$ 5" ou "10%". */
export function textoDoValor(cupom) {
  return cupom.tipo === 'PERCENTUAL' ? `${cupom.percentual}%` : reaisCurto(cupom.valorCentavos);
}

/** Nome do cupom no pedido, no PDV e no papel: "Cupom TAAKI10". */
export function nomeDoCupom(cupom) {
  return `Cupom ${cupom.codigo}`;
}

const FORMATO_DATA = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** "31/12 às 23:59" (horário de Brasília). */
export function dataCurta(instante) {
  const partes = Object.fromEntries(FORMATO_DATA.formatToParts(new Date(instante)).map((p) => [p.type, p.value]));
  return `${partes.day}/${partes.month} às ${partes.hour}:${partes.minute}`;
}

/** As regras em frases curtas, para o cartão do cupom: ["Pedido mínimo R$ 30,00", …]. */
export function textoDasRegras(cupom) {
  const linhas = [];
  if (cupom.tipo === 'PERCENTUAL' && cupom.tetoCentavos) linhas.push(`Até ${reais(cupom.tetoCentavos)} de desconto`);
  linhas.push(cupom.minimoCentavos > 0 ? `Pedido mínimo ${reais(cupom.minimoCentavos)} em produtos` : 'Sem pedido mínimo');
  linhas.push(`Válido até ${dataCurta(cupom.fim)}`);
  return linhas;
}

/**
 * Desconto em centavos para um subtotal de produtos (0 abaixo do pedido mínimo). Porcentagem com
 * meio para cima e aritmética inteira; depois o teto e o próprio subtotal.
 */
export function descontoDoCupom(subtotalCentavos, cupom) {
  if (!inteiro(subtotalCentavos) || subtotalCentavos < 0) throw new RangeError('subtotal inválido');
  if (subtotalCentavos < (cupom.minimoCentavos ?? 0)) return 0;
  let desconto;
  if (cupom.tipo === 'PERCENTUAL') {
    desconto = Math.floor((subtotalCentavos * cupom.percentual + 50) / 100);
    if (cupom.tetoCentavos) desconto = Math.min(desconto, cupom.tetoCentavos);
  } else {
    desconto = cupom.valorCentavos;
  }
  return Math.max(0, Math.min(desconto, subtotalCentavos));
}

/**
 * Situação de um cupom na carteira do cliente: DISPONIVEL, USADO (num pedido que não foi cancelado),
 * VENCIDO, AINDA_NAO (antes do início) ou DESATIVADO (o ADMIN desligou).
 */
export function situacaoDoCupom(cupom, agora = new Date()) {
  if (cupom.pedidoId) return 'USADO';
  if (!cupom.ativo) return 'DESATIVADO';
  const t = new Date(agora).getTime();
  if (t >= new Date(cupom.fim).getTime()) return 'VENCIDO';
  if (t < new Date(cupom.inicio).getTime()) return 'AINDA_NAO';
  return 'DISPONIVEL';
}

export const TEXTO_SITUACAO = Object.freeze({
  DISPONIVEL: 'Disponível',
  USADO: 'Usado',
  VENCIDO: 'Vencido',
  AINDA_NAO: 'Ainda não começou',
  DESATIVADO: 'Encerrado',
});

/**
 * Por que o cupom não serve para este pedido (null = serve). `{ codigo, mensagem }`.
 */
export function motivoIndisponivel(cupom, { subtotalCentavos, agora = new Date() } = {}) {
  const situacao = situacaoDoCupom(cupom, agora);
  if (situacao === 'USADO') return { codigo: 'CUPOM_USADO', mensagem: `O cupom ${cupom.codigo} já foi usado.` };
  if (situacao === 'DESATIVADO') return { codigo: 'CUPOM_ENCERRADO', mensagem: `O cupom ${cupom.codigo} foi encerrado.` };
  if (situacao === 'VENCIDO') return { codigo: 'CUPOM_VENCIDO', mensagem: `O cupom ${cupom.codigo} venceu.` };
  if (situacao === 'AINDA_NAO') {
    return { codigo: 'CUPOM_AINDA_NAO', mensagem: `O cupom ${cupom.codigo} vale a partir de ${dataCurta(cupom.inicio)}.` };
  }
  if (subtotalCentavos != null && subtotalCentavos < (cupom.minimoCentavos ?? 0)) {
    const falta = cupom.minimoCentavos - subtotalCentavos;
    return {
      codigo: 'CUPOM_PEDIDO_MINIMO',
      mensagem: `Pedido mínimo de ${reais(cupom.minimoCentavos)} em produtos para o cupom ${cupom.codigo} (faltam ${reais(falta)}).`,
    };
  }
  return null;
}

/**
 * Erros do formulário do ADMIN: `{ campo: mensagem }` (vazio = válido). `dados` já com os números
 * em centavos/inteiros e as datas (Date ou ISO).
 */
export function errosDoCupom(dados) {
  const erros = {};
  if (!codigoValido(dados.codigo)) erros.codigo = `Código com ${CODIGO_MIN} a ${CODIGO_MAX} letras ou números, sem espaço.`;
  if (dados.descricao != null && String(dados.descricao).length > DESCRICAO_MAX) {
    erros.descricao = `Descrição com até ${DESCRICAO_MAX} caracteres.`;
  }
  if (!TIPOS_CUPOM.includes(dados.tipo)) erros.tipo = 'Escolha valor fixo ou porcentagem.';
  if (dados.tipo === 'VALOR' && !entre(dados.valorCentavos, 1, VALOR_MAX_CENTAVOS)) {
    erros.valorCentavos = `Valor de R$ 0,01 a ${reais(VALOR_MAX_CENTAVOS)}.`;
  }
  if (dados.tipo === 'PERCENTUAL') {
    if (!entre(dados.percentual, PERCENTUAL_MIN, PERCENTUAL_MAX)) erros.percentual = `Porcentagem de ${PERCENTUAL_MIN} a ${PERCENTUAL_MAX}.`;
    if (dados.tetoCentavos != null && !entre(dados.tetoCentavos, 1, VALOR_MAX_CENTAVOS)) {
      erros.tetoCentavos = `Teto de R$ 0,01 a ${reais(VALOR_MAX_CENTAVOS)} (ou vazio para sem teto).`;
    }
  }
  if (!entre(dados.minimoCentavos ?? 0, 0, MINIMO_MAX_CENTAVOS)) erros.minimoCentavos = `Pedido mínimo de R$ 0,00 a ${reais(MINIMO_MAX_CENTAVOS)}.`;
  if (!entre(dados.quantidade, 1, QUANTIDADE_MAX)) erros.quantidade = `Quantidade de 1 a ${QUANTIDADE_MAX}.`;
  const inicio = dados.inicio ? new Date(dados.inicio) : null;
  const fim = dados.fim ? new Date(dados.fim) : null;
  if (!inicio || Number.isNaN(inicio.getTime())) erros.inicio = 'Informe quando o cupom começa.';
  if (!fim || Number.isNaN(fim.getTime())) erros.fim = 'Informe quando o cupom termina.';
  else if (inicio && !Number.isNaN(inicio.getTime()) && fim <= inicio) erros.fim = 'O fim precisa ser depois do início.';
  return erros;
}
