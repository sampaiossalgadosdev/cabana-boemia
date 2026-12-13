/**
 * Opções do produto no cadastro da retaguarda (puro, testado): a escolha obrigatória com preço por
 * opção (ex.: "Tamanho": Copo R$ 10,00 / Jarra R$ 20,00). Regras do cadastro em
 * `@restaurante/shared/opcoes` (as mesmas da API).
 */
import { errosDasOpcoes, precoMinimoDasOpcoes, textoDaFaixaDasOpcoes } from '@restaurante/shared/opcoes';

let sequencia = 0;

/** Linha nova do formulário (sem id: a API cria). */
export function linhaDeOpcao(dados = {}) {
  sequencia += 1;
  return { chave: `nova-${sequencia}`, id: null, nome: '', precoCentavos: null, ativo: true, ...dados };
}

/** Estado do formulário a partir do produto da API (ou de um produto novo, sem opções). */
export function opcoesDoProduto(produto) {
  const opcoes = produto?.opcoes ?? null;
  return {
    temOpcoes: Boolean(opcoes),
    tituloOpcoes: opcoes?.titulo ?? '',
    opcoes: (opcoes?.itens ?? []).map((o) => ({ chave: `opcao-${o.id}`, id: o.id, nome: o.nome, precoCentavos: o.precoCentavos, ativo: o.ativo !== false })),
  };
}

/** Liga a escolha obrigatória: começa com duas linhas em branco (o dono preenche). */
export function ligarOpcoes(estado) {
  return { ...estado, temOpcoes: true, opcoes: estado.opcoes.length ? estado.opcoes : [linhaDeOpcao(), linhaDeOpcao()] };
}

/** Corpo para a API: `{ titulo, itens }` na ordem da tela, ou null (sem opções). */
export function opcoesParaApi(estado) {
  if (!estado.temOpcoes) return null;
  return {
    titulo: estado.tituloOpcoes.trim(),
    itens: estado.opcoes.map((o) => ({ ...(o.id && { id: o.id }), nome: o.nome.trim(), precoCentavos: o.precoCentavos, ativo: o.ativo })),
  };
}

/** Primeiro problema do cadastro (mostrado embaixo da seção), ou null. */
export function erroDasOpcoes(estado) {
  if (!estado.temOpcoes) return null;
  return errosDasOpcoes(opcoesParaApi(estado))[0]?.mensagem ?? null;
}

/** Preço do produto que vai para a API: o menor das opções ativas (a API confere de novo). */
export function precoDoProdutoComOpcoes(estado) {
  return precoMinimoDasOpcoes(opcoesParaApi(estado)?.itens ?? []) ?? 0;
}

/** Preço na lista e no formulário: "R$ 10,00 a R$ 20,00" (só as ativas). */
export function faixaDoProduto(itens = []) {
  return textoDaFaixaDasOpcoes(itens.filter((o) => o.ativo !== false && Number.isInteger(o.precoCentavos))) ?? 'Sem opção ativa';
}

/** Sobe (-1) ou desce (+1) a opção na lista (a ordem da lista é a do app e do PDV). */
export function moverOpcao(lista, indice, delta) {
  const alvo = indice + delta;
  if (alvo < 0 || alvo >= lista.length) return lista;
  const nova = [...lista];
  [nova[indice], nova[alvo]] = [nova[alvo], nova[indice]];
  return nova;
}

/**
 * Tirar uma opção da lista: a que nunca foi salva some; a salva some também (a API apaga se nunca
 * vendida ou desativa se já vendida), mas avisamos que já vendida fica guardada como desativada.
 */
export function tirarOpcao(lista, chave) {
  return lista.filter((o) => o.chave !== chave);
}
