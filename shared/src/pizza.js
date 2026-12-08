/**
 * Pizza por tamanho, meio a meio e borda: regras puras usadas por API, app e PDV.
 *
 * - O preço é o do TAMANHO (salgada e doce têm o mesmo preço); a borda custa o preço da borda
 *   NAQUELE tamanho. Valor da unidade = tamanho + borda; da linha = unidade × quantidade.
 *   Fica isolado em `precoDaPizza`: a regra "cobra o sabor mais caro" entraria só aqui.
 * - Sabores: de 1 até o máximo do tamanho, sem repetir, todos do mesmo tipo (doce ou salgada).
 *   Frações iguais (1/N).
 * - Produto do sabor (`pizza` SALGADA ou DOCE): a pizza é só dele. Mais de um sabor = o produto
 *   "Monte sua pizza" (`pizza` MONTAR).
 *
 * A pizza de um item pode vir no formato do corpo do pedido (`{ tamanhoId, sabores: [id], bordaId }`)
 * ou no da API (`{ tamanhoId, sabores: [{ produtoId, nome }], bordaId, … }`): as funções aceitam os dois.
 */

/** Tipos de sabor (o MONTAR é o produto do meio a meio, não um sabor). */
export const TIPOS_SABOR = ['SALGADA', 'DOCE'];
export const NOME_DO_TIPO = { SALGADA: 'Salgada', DOCE: 'Doce' };
/** Máximo de sabores que um tamanho pode ter (CHECK no banco). */
export const MAX_SABORES = 6;

export const ehPizza = (produto) => produto?.pizza === 'SALGADA' || produto?.pizza === 'DOCE' || produto?.pizza === 'MONTAR';
export const ehSabor = (produto) => produto?.pizza === 'SALGADA' || produto?.pizza === 'DOCE';
export const ehMontar = (produto) => produto?.pizza === 'MONTAR';

const ativo = (x) => x != null && x.ativo !== false;

/** Ids dos sabores de uma pizza (aceita `[id]` ou `[{ produtoId }]`/`[{ id }]`). */
export function idsDosSabores(pizza) {
  return (pizza?.sabores ?? []).map((s) => (typeof s === 'number' ? s : (s?.produtoId ?? s?.id)));
}

/** Menor e maior preço entre os tamanhos ativos (`{ minCentavos, maxCentavos }`), ou null sem nenhum. */
export function faixaDePreco(tamanhos = []) {
  const precos = tamanhos.filter(ativo).map((t) => t.precoCentavos);
  if (!precos.length) return null;
  return { minCentavos: Math.min(...precos), maxCentavos: Math.max(...precos) };
}

function reais(centavos) {
  const [inteiro, decimal] = (centavos / 100).toFixed(2).split('.');
  return `R$ ${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${decimal}`;
}

/** "R$ 35,00 a R$ 100,00" (um preço só quando todos os tamanhos custam igual); null sem tamanho. */
export function textoDaFaixa(faixa) {
  if (!faixa) return null;
  if (faixa.minCentavos === faixa.maxCentavos) return reais(faixa.minCentavos);
  return `${reais(faixa.minCentavos)} a ${reais(faixa.maxCentavos)}`;
}

/** Preço de UMA pizza: o do tamanho + o da borda naquele tamanho (sem borda: só o tamanho). */
export function precoDaPizza(tamanho, borda = null) {
  return tamanho.precoCentavos + (borda ? tamanho.bordaPrecoCentavos : 0);
}

/** Valor da linha: preço da pizza × quantidade. */
export function valorDaPizza(tamanho, borda, quantidade) {
  return precoDaPizza(tamanho, borda) * quantidade;
}

/** "1/2", "1/3"…; null com um sabor só (pizza inteira). */
export function fracao(quantidadeDeSabores) {
  return quantidadeDeSabores > 1 ? `1/${quantidadeDeSabores}` : null;
}

/** "Pizza Grande (8 fatias)" — nome do item do pedido. */
export function tituloDaPizza(tamanhoNome, fatias) {
  return `Pizza ${tamanhoNome} (${fatias} ${fatias === 1 ? 'fatia' : 'fatias'})`;
}

/** "Até 2 sabores" / "1 sabor". */
export function textoDosSabores(maxSabores) {
  return maxSabores === 1 ? '1 sabor' : `Até ${maxSabores} sabores`;
}

/**
 * Linhas da pizza embaixo do título (comanda, cupom, sacola):
 * ["1/2 06 · Calabresa", "1/2 17 · Portuguesa", "Borda: Catupiry"]. Um sabor: sem fração.
 * @param {{ sabores: Array<{ nome: string }>, borda?: string | null }} pizza
 */
export function linhasDaPizza(pizza) {
  const sabores = pizza?.sabores ?? [];
  const f = fracao(sabores.length);
  const linhas = sabores.map((s) => (f ? `${f} ${s.nome}` : s.nome));
  if (pizza?.borda) linhas.push(`Borda: ${pizza.borda}`);
  return linhas;
}

/** Chave da pizza (tamanho, sabores na ordem, borda e o preço dela): pizzas diferentes não se juntam. */
export function chaveDaPizza(pizza) {
  if (!pizza) return '';
  return [pizza.tamanhoId, idsDosSabores(pizza).join('+'), pizza.bordaId ?? '', pizza.bordaPrecoCentavos ?? ''].join('|');
}

/** Tipo já escolhido na montagem (o do primeiro sabor) ou null sem nenhum. */
export function tipoTravado(sabores = []) {
  return sabores.find((s) => TIPOS_SABOR.includes(s?.pizza))?.pizza ?? null;
}

/**
 * Pode pôr este sabor na montagem? `{ ok, motivo }`: 'TIPO' (doce com salgado), 'LIMITE' (já
 * tem o máximo do tamanho), 'REPETIDO' ou null. Sem tamanho escolhido, sem limite.
 * @param {Array<{ id: number, pizza: string }>} escolhidos
 */
export function podeEscolherSabor(escolhidos, sabor, maxSabores = null) {
  if (escolhidos.some((s) => s.id === sabor.id)) return { ok: false, motivo: 'REPETIDO' };
  const tipo = tipoTravado(escolhidos);
  if (tipo && sabor.pizza !== tipo) return { ok: false, motivo: 'TIPO' };
  if (maxSabores != null && escolhidos.length >= maxSabores) return { ok: false, motivo: 'LIMITE' };
  return { ok: true, motivo: null };
}

const problema = (status, codigo, mensagem) => ({ status, codigo, mensagem });

/**
 * O que está errado numa pizza do pedido, ou null. A API responde com `status` e `codigo`
 * (409 = algo saiu do ar: o app recarrega o cardápio; 422 = combinação inválida).
 * A disponibilidade de cada sabor (ativo, turno, disponível hoje) a API confere à parte.
 * @param {{
 *   produto: object,                  // o produto do item (sabor ou MONTAR)
 *   pizza?: { tamanhoId?: number, sabores?: number[], bordaId?: number | null } | null,
 *   tamanho?: object | null,          // o tamanhoId resolvido (undefined = não existe na loja)
 *   sabores?: Array<object | undefined>, // os sabores resolvidos, na ordem de `pizza.sabores`
 *   borda?: object | null,            // o bordaId resolvido (undefined = não existe na loja)
 * }} dados
 * @returns {{ status: number, codigo: string, mensagem: string } | null}
 */
export function problemaNaPizza({ produto, pizza, tamanho, sabores = [], borda }) {
  if (!ehPizza(produto)) {
    return pizza ? problema(422, 'PIZZA_INVALIDA', `"${produto?.nome}" não é pizza`) : null;
  }
  if (!pizza?.tamanhoId) return problema(422, 'PIZZA_INCOMPLETA', `Escolha o tamanho da pizza (${produto.nome})`);
  if (!ativo(tamanho)) {
    return problema(409, 'TAMANHO_INDISPONIVEL', `O tamanho ${tamanho?.nome ?? 'escolhido'} não está disponível agora. Escolha outro.`);
  }
  const ids = idsDosSabores(pizza);
  if (!ids.length) return problema(422, 'PIZZA_INCOMPLETA', 'Escolha ao menos um sabor');
  if (new Set(ids).size !== ids.length) return problema(422, 'SABOR_REPETIDO', 'Não repita o mesmo sabor na pizza');
  if (ids.length > tamanho.maxSabores) {
    return problema(422, 'SABORES_DEMAIS', `A pizza ${tamanho.nome} tem ${textoDosSabores(tamanho.maxSabores).toLowerCase()}`);
  }
  if (sabores.length !== ids.length || sabores.some((s) => !ehSabor(s))) {
    return problema(422, 'SABOR_INVALIDO', 'Algum sabor escolhido não é sabor de pizza');
  }
  if (ehSabor(produto) && (ids.length !== 1 || ids[0] !== produto.id)) {
    return problema(422, 'SABOR_INVALIDO', 'Para mais de um sabor, use o "Monte sua pizza"');
  }
  if (new Set(sabores.map((s) => s.pizza)).size > 1) {
    return problema(422, 'PIZZA_MISTURADA', 'Não dá para misturar sabor doce com salgado na mesma pizza');
  }
  if (pizza.bordaId != null && !ativo(borda)) {
    return problema(409, 'BORDA_INDISPONIVEL', `A borda ${borda?.nome ?? 'escolhida'} não está disponível agora. Escolha outra.`);
  }
  return null;
}
