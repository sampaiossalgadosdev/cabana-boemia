/**
 * Tela "Cupons" (ADMIN): o formulário do cupom (as mesmas regras da API, do shared), os textos da
 * lista e o período do relatório. Puro e testado.
 */
import { centavosParaCampo, formatarReais, lerReais } from './dinheiro.js';
import { deCampoDataHora, paraCampoDataHora } from './formatar.js';
import { errosDoCupom, normalizarCodigo } from '@restaurante/shared/cupons';

export const TIPOS = [
  ['VALOR', 'Valor fixo (R$)'],
  ['PERCENTUAL', 'Porcentagem (%)'],
];

/** Cupom da API (ou null = novo) → campos de texto da tela (datas no horário de Brasília). */
export function formularioDoCupom(c, agora = new Date()) {
  if (!c) {
    return {
      codigo: '',
      descricao: '',
      tipo: 'VALOR',
      valor: '',
      percentual: '',
      teto: '',
      minimo: '',
      quantidade: '20',
      inicio: paraCampoDataHora(agora),
      fim: '',
      ativo: true,
      exigirCelularVerificado: true,
    };
  }
  return {
    codigo: c.codigo,
    descricao: c.descricao ?? '',
    tipo: c.tipo,
    valor: c.valorCentavos != null ? centavosParaCampo(c.valorCentavos) : '',
    percentual: c.percentual != null ? String(c.percentual) : '',
    teto: c.tetoCentavos != null ? centavosParaCampo(c.tetoCentavos) : '',
    minimo: c.minimoCentavos ? centavosParaCampo(c.minimoCentavos) : '',
    quantidade: String(c.quantidade),
    inicio: paraCampoDataHora(c.inicio),
    fim: paraCampoDataHora(c.fim),
    ativo: Boolean(c.ativo),
    exigirCelularVerificado: c.exigirCelularVerificado !== false,
  };
}

/** Nome do campo da API → campo da tela. */
const CAMPO_DA_TELA = { valorCentavos: 'valor', tetoCentavos: 'teto', minimoCentavos: 'minimo' };
export const campoDaTela = (campo) => CAMPO_DA_TELA[campo] ?? campo;

const inteiroDe = (texto) => (/^\d+$/.test(String(texto ?? '').trim()) ? Number(String(texto).trim()) : NaN);

/** `{ corpo, erros }` para o POST/PATCH /plataforma/cupons. */
export function cupomParaApi(f) {
  const erros = {};
  const corpo = {
    codigo: normalizarCodigo(f.codigo),
    descricao: String(f.descricao ?? '').trim() || null,
    tipo: f.tipo,
    ativo: Boolean(f.ativo),
    exigirCelularVerificado: f.exigirCelularVerificado !== false,
  };
  if (f.tipo === 'VALOR') {
    const v = lerReais(f.valor);
    corpo.valorCentavos = v ?? NaN;
    corpo.percentual = null;
    corpo.tetoCentavos = null;
  } else {
    corpo.valorCentavos = null;
    corpo.percentual = inteiroDe(f.percentual);
    if (String(f.teto ?? '').trim() === '') corpo.tetoCentavos = null;
    else corpo.tetoCentavos = lerReais(f.teto) ?? NaN;
  }
  corpo.minimoCentavos = String(f.minimo ?? '').trim() === '' ? 0 : (lerReais(f.minimo) ?? NaN);
  corpo.quantidade = inteiroDe(f.quantidade);
  corpo.inicio = deCampoDataHora(f.inicio);
  corpo.fim = deCampoDataHora(f.fim);
  if (f.inicio && !corpo.inicio) erros.inicio = 'Data e hora inválidas';
  if (f.fim && !corpo.fim) erros.fim = 'Data e hora inválidas';
  for (const [campo, mensagem] of Object.entries(errosDoCupom(corpo))) erros[campoDaTela(campo)] ??= mensagem;
  return { corpo, erros };
}

/** O desconto do cupom em texto: "R$ 10,00" ou "15% (até R$ 3,00)". */
export function textoDoDesconto(c) {
  if (c.tipo === 'VALOR') return formatarReais(c.valorCentavos);
  return c.tetoCentavos ? `${c.percentual}% (até ${formatarReais(c.tetoCentavos)})` : `${c.percentual}%`;
}

const SITUACOES = {
  NO_AR: ['No ar', 'etiqueta etiqueta--ok'],
  AGENDADO: ['Agendado', 'etiqueta etiqueta--aviso'],
  ESGOTADO: ['Esgotado', 'etiqueta etiqueta--alerta'],
  ENCERRADO: ['Encerrado', 'etiqueta'],
  DESATIVADO: ['Desativado', 'etiqueta'],
};

/** Etiqueta da situação: `{ texto, classe }`. */
export function etiquetaDaSituacao(situacao) {
  const [texto, classe] = SITUACOES[situacao] ?? [situacao, 'etiqueta'];
  return { texto, classe };
}

/** "12 de 20 pegaram" (ou "Ninguém pegou ainda (20 disponíveis)"). */
export function textoDosResgates(c) {
  if (c.resgatados === 0) return `Ninguém pegou ainda (${c.quantidade} ${c.quantidade === 1 ? 'disponível' : 'disponíveis'})`;
  return `${c.resgatados} de ${c.quantidade} ${c.resgatados === 1 ? 'pegou' : 'pegaram'}`;
}

const NOME_FORMA = { DINHEIRO: 'Dinheiro', PIX: 'Pix', DEBITO: 'Débito', CREDITO: 'Crédito' };

/** "Pix pelo app", "Dinheiro na entrega"… */
export function textoDaForma(p) {
  const nome = NOME_FORMA[p.formaPagamento] ?? '—';
  return p.pagoOnline ? `${nome} pelo app` : `${nome} na entrega`;
}

/** Período padrão do relatório: os últimos 30 dias até agora (campos em Brasília). */
export function periodoPadrao(agora = new Date()) {
  return { de: paraCampoDataHora(new Date(agora.getTime() - 30 * 24 * 60 * 60 * 1000)), ate: '' };
}

/** Período: os campos (Brasília) → `{ de, ate }` ISO; vazio = sem limite. */
export function periodoParaApi({ de, ate }) {
  return { de: de ? (deCampoDataHora(de) ?? undefined) : undefined, ate: ate ? (deCampoDataHora(ate) ?? undefined) : undefined };
}

/** Erros que a API devolve com o campo (validação, código repetido, quantidade) → campos da tela. */
export function errosDaApi(err) {
  if (!Array.isArray(err?.detalhes)) return {};
  const mapa = {};
  for (const d of err.detalhes) if (d?.campo) mapa[campoDaTela(String(d.campo).split('.')[0])] ??= d.mensagem;
  return mapa;
}
