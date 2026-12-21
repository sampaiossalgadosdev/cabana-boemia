/**
 * Frete da loja (tela "Frete por bairro/cidade", lote das cidades). A loja entrega em todos os
 * bairros da cidade dela e das cidades que ligar; a taxa é a da loja ou, sem ela, a do Taaki (o valor
 * acompanha o Taaki até o dono mudar). Sem nenhuma das duas, a loja não entrega lá até o dono definir.
 * Na loja com entregador do Taaki, só as taxas do Taaki (só leitura). Funções puras (test/freteLoja.test.js).
 */
import { formatarReais } from './dinheiro.js';

/** "R$ 5,00", "Grátis" ou "Sem valor" (null). */
export const textoDaTaxa = (centavos) => (centavos == null ? 'Sem valor' : centavos ? formatarReais(centavos) : 'Grátis');

/** De onde vem a taxa da linha: LOCAL (local da loja), SEM_VALOR, LOJA (o dono mudou) ou TAAKI. */
export function origemDaLinha(l) {
  if (l.local) return 'LOCAL';
  if (l.taxaCentavos == null) return 'SEM_VALOR';
  return l.propria ? 'LOJA' : 'TAAKI';
}

export const ETIQUETA_DA_ORIGEM = {
  LOCAL: 'local da loja',
  SEM_VALOR: 'defina o valor',
  LOJA: 'valor da loja',
  TAAKI: 'padrão do Taaki',
};

/** Os bairros agrupados por cidade, na ordem que vieram: `[{ cidadeId, cidade, bairros }]`. */
export function porCidade(bairros) {
  const grupos = [];
  for (const b of bairros ?? []) {
    let g = grupos.find((x) => x.cidadeId === b.cidadeId);
    if (!g) grupos.push((g = { cidadeId: b.cidadeId, cidade: b.cidade, bairros: [] }));
    g.bairros.push(b);
  }
  return grupos;
}

/** Bairros sem valor (a loja não entrega neles até o dono definir). Os locais desligados não contam. */
export const semValor = (bairros) => (bairros ?? []).filter((b) => !b.local && b.taxaCentavos == null);

/**
 * Loja híbrida chamando o entregador do Taaki: a taxa do Taaki menos a da loja (o cliente paga a da
 * loja; a loja deve a do Taaki). Positivo = a loja cobre a diferença; negativo = sobra para a loja.
 * null = falta uma das duas.
 */
export function diferencaNoHibrido(l) {
  if (l.taxaCentavos == null || l.taxaTaakiCentavos == null) return null;
  return l.taxaTaakiCentavos - l.taxaCentavos;
}

/** Texto da diferença na tabela do Taaki da loja híbrida. */
export function textoDaDiferenca(d) {
  if (d == null) return '—';
  if (d > 0) return `A loja cobre ${formatarReais(d)}`;
  if (d < 0) return `Sobra ${formatarReais(-d)} para a loja`;
  return 'Igual';
}

/** Ajuda do valor no formulário: "Padrão do Taaki: R$ 3,00" (ou que o Taaki não tem valor aqui). */
export const ajudaDoValor = (l) =>
  l.taxaTaakiCentavos == null
    ? 'O Taaki não tem valor para este bairro: defina o da sua loja.'
    : `Padrão do Taaki: ${textoDaTaxa(l.taxaTaakiCentavos)}. Vale para pedidos novos.`;
