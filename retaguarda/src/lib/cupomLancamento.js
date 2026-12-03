/**
 * Tela "Cupom de lançamento" (ADMIN, Etapa 5 dos entregadores): formulário da configuração (as
 * mesmas faixas da API), situação de agora e textos do relatório. Puro e testado.
 */
import { centavosParaCampo, formatarReais, lerReais } from './dinheiro.js';
import { deCampoDataHora, formatarDataHora, paraCampoDataHora } from './formatar.js';
import { nomeDoCupom } from '@restaurante/shared/cupomLancamento';

export const PERCENTUAL_MIN = 1;
export const PERCENTUAL_MAX = 50;
export const TETO_MIN = 1;
export const TETO_MAX = 5000;

/** Configuração da API → campos de texto da tela (datas no horário de Brasília). */
export function formularioDoCupom(c) {
  return {
    ativo: Boolean(c.ativo),
    inicio: paraCampoDataHora(c.inicio),
    fim: paraCampoDataHora(c.fim),
    percentual: String(c.percentual ?? ''),
    teto: centavosParaCampo(c.tetoCentavos),
    exigirVerificado: Boolean(c.exigirVerificado),
    orcamento: c.orcamentoCentavos == null ? '' : centavosParaCampo(c.orcamentoCentavos),
  };
}

/** `{ corpo, erros }` para o PUT /plataforma/cupom-lancamento. */
export function cupomParaApi(f) {
  const erros = {};
  const corpo = { ativo: Boolean(f.ativo), exigirVerificado: Boolean(f.exigirVerificado) };

  const inicio = f.inicio ? deCampoDataHora(f.inicio) : null;
  const fim = f.fim ? deCampoDataHora(f.fim) : null;
  if (f.inicio && !inicio) erros.inicio = 'Data e hora inválidas';
  if (f.fim && !fim) erros.fim = 'Data e hora inválidas';
  if (inicio && fim && new Date(fim) <= new Date(inicio)) erros.fim = 'O fim precisa ser depois do início';
  if (corpo.ativo && !f.inicio) erros.inicio = 'Informe o início para ligar';
  if (corpo.ativo && !f.fim) erros.fim = 'Informe o fim para ligar';
  corpo.inicio = inicio;
  corpo.fim = fim;

  const texto = String(f.percentual ?? '').trim();
  const p = /^\d+$/.test(texto) ? Number(texto) : NaN;
  if (!Number.isInteger(p) || p < PERCENTUAL_MIN || p > PERCENTUAL_MAX) erros.percentual = `Número inteiro de ${PERCENTUAL_MIN} a ${PERCENTUAL_MAX}`;
  else corpo.percentual = p;

  const teto = lerReais(f.teto);
  if (teto == null || teto < TETO_MIN || teto > TETO_MAX) erros.teto = 'De R$ 0,01 a R$ 50,00';
  else corpo.tetoCentavos = teto;

  if (String(f.orcamento ?? '').trim() === '') corpo.orcamentoCentavos = null;
  else {
    const o = lerReais(f.orcamento);
    if (o == null || o <= 0) erros.orcamento = 'Valor maior que zero, ou vazio para sem teto';
    else corpo.orcamentoCentavos = o;
  }
  return { corpo, erros };
}

/** "Cupom de lançamento: 7% de desconto, até R$ 3" (o nome que o cliente vê no app, da mesma regra). */
export const textoDaRegra = (c) => nomeDoCupom({ percentual: c.percentual, tetoCentavos: c.tetoCentavos });

/** Situação de agora: `{ texto, classe }` para a etiqueta. Sem o segredo no servidor, não está no ar. */
export function situacaoDoCupom(c, agora = new Date(), { segredoOk = true } = {}) {
  if (!c.ativo) return { texto: 'Desligado', classe: 'etiqueta' };
  if (!segredoOk) return { texto: 'Fora do ar: falta o segredo no servidor', classe: 'etiqueta etiqueta--alerta' };
  const t = agora.getTime();
  if (c.inicio && t < new Date(c.inicio).getTime()) return { texto: `Ligado: começa em ${formatarDataHora(c.inicio)}`, classe: 'etiqueta etiqueta--aviso' };
  if (c.fim && t >= new Date(c.fim).getTime()) return { texto: 'Ligado, mas o período já acabou', classe: 'etiqueta' };
  return { texto: `No ar até ${formatarDataHora(c.fim)}`, classe: 'etiqueta etiqueta--ok' };
}

/** "R$ 120,00 de R$ 700,00" ou "R$ 120,00 (sem teto total)". */
export function textoDoGasto(gastoCentavos, orcamentoCentavos) {
  return orcamentoCentavos == null
    ? `${formatarReais(gastoCentavos)} (sem teto total)`
    : `${formatarReais(gastoCentavos)} de ${formatarReais(orcamentoCentavos)}`;
}

const NOME_FORMA = { DINHEIRO: 'Dinheiro', PIX: 'Pix', DEBITO: 'Débito', CREDITO: 'Crédito' };

/** "Pix pelo app", "Dinheiro na entrega", "Crédito pelo app"… */
export function textoDaForma(p) {
  const nome = NOME_FORMA[p.formaPagamento] ?? '—';
  return p.pagoOnline ? `${nome} pelo app` : `${nome} na entrega`;
}

/** Período do relatório: os campos (Brasília) → `{ de, ate }` ISO; vazio = sem limite. */
export function periodoParaApi({ de, ate }) {
  return { de: de ? deCampoDataHora(de) : undefined, ate: ate ? deCampoDataHora(ate) : undefined };
}
