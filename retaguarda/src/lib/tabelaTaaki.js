/**
 * Tabela de bairros do Taaki (tela do ADMIN, por cidade): a taxa PADRÃO de cada cidade vale em todo
 * bairro dela, menos onde há EXCEÇÃO (ex.: Vila Rural R$ 5; exceção desligada = o Taaki não entrega
 * lá). É também o valor padrão de toda loja (até o dono mudar). A taxa que vale vem pronta da API
 * (`taxaVigenteCentavos`).
 */
import { formatarReais } from './dinheiro.js';

const reais = (centavos) => (centavos ? formatarReais(centavos) : 'Grátis');

/** Texto da taxa padrão no topo do cartão. */
export function textoDoPadrao(padraoCentavos) {
  return padraoCentavos == null ? 'Sem taxa padrão: só os bairros com exceção' : reais(padraoCentavos);
}

/**
 * Como a linha aparece: `{ taxa, origem: 'EXCECAO' | 'PADRAO' | null, entrega }`.
 * @param {{ naTabela: boolean, ativo: boolean, taxaCentavos: number | null, taxaVigenteCentavos: number | null }} b
 */
export function linhaDaTabela(b) {
  if (b.taxaVigenteCentavos == null) return { taxa: 'Não entrega', origem: b.naTabela ? 'EXCECAO' : null, entrega: false };
  return { taxa: reais(b.taxaVigenteCentavos), origem: b.naTabela ? 'EXCECAO' : 'PADRAO', entrega: true };
}

/**
 * O que o interruptor "Entrega" manda à API (`PUT /plataforma/bairros-taaki/:id`), ou null quando
 * não dá para ligar sem uma taxa (sem exceção e sem padrão, ou outra cidade sem exceção).
 * Desligar um bairro que usa o padrão cria uma exceção desligada (com a taxa padrão guardada).
 */
export function corpoDoInterruptor(b, ligar, padraoCentavos) {
  if (b.naTabela) return { ativo: ligar };
  if (ligar) return null;
  return { taxaCentavos: padraoCentavos ?? 0, ativo: false };
}

/** O interruptor pode ser usado? Com exceção, sempre; sem ela, só para desligar o padrão. */
export function interruptorHabilitado(b) {
  return b.naTabela || b.taxaVigenteCentavos != null;
}
