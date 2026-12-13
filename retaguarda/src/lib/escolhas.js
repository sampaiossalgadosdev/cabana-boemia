/**
 * Outras escolhas do produto no cadastro da retaguarda (puro, testado): grupos com mínimo e máximo
 * de opções marcadas e um acréscimo por opção (zero = sem custo). Ex.: "Açúcar" (escolha 1): Com /
 * Sem / Adoçante + R$ 0,50. Regras do cadastro em `@restaurante/shared/escolhas` (as mesmas da API).
 */
import { errosDasEscolhas, GRUPOS_MAX, OPCOES_POR_GRUPO_MAX, textoDaRegra } from '@restaurante/shared/escolhas';

export { GRUPOS_MAX, OPCOES_POR_GRUPO_MAX, textoDaRegra };

let sequencia = 0;
const chaveNova = (prefixo) => {
  sequencia += 1;
  return `${prefixo}-nova-${sequencia}`;
};

/** Opção nova (sem id: a API cria), acréscimo zero. */
export function opcaoNova(dados = {}) {
  return { chave: chaveNova('opcao'), id: null, nome: '', precoCentavos: 0, ativo: true, ...dados };
}

/** Grupo novo: escolha 1 (obrigatória), com duas opções em branco. */
export function grupoNovo() {
  return { chave: chaveNova('grupo'), id: null, titulo: '', minimo: 1, maximo: 1, ativo: true, itens: [opcaoNova(), opcaoNova()] };
}

/** Estado do formulário a partir do produto da API (todas, inclusive as desativadas). */
export function escolhasDoProduto(produto) {
  return (produto?.escolhas ?? []).map((g) => ({
    chave: `grupo-${g.id}`,
    id: g.id,
    titulo: g.titulo,
    minimo: g.minimo,
    maximo: g.maximo,
    ativo: g.ativo !== false,
    itens: g.itens.map((o) => ({ chave: `opcao-${o.id}`, id: o.id, nome: o.nome, precoCentavos: o.precoCentavos, ativo: o.ativo !== false })),
  }));
}

/** Corpo para a API, na ordem da tela ([] = nenhuma). */
export function escolhasParaApi(grupos) {
  return grupos.map((g) => ({
    ...(g.id && { id: g.id }),
    titulo: g.titulo.trim(),
    minimo: Number(g.minimo),
    maximo: Number(g.maximo),
    ativo: g.ativo,
    itens: g.itens.map((o) => ({ ...(o.id && { id: o.id }), nome: o.nome.trim(), precoCentavos: o.precoCentavos ?? -1, ativo: o.ativo })),
  }));
}

/** Primeiro problema do cadastro (mostrado embaixo da seção), ou null. */
export function erroDasEscolhas(grupos) {
  if (!grupos.length) return null;
  return errosDasEscolhas(escolhasParaApi(grupos))[0]?.mensagem ?? null;
}

/** Troca um campo de um grupo (pela chave). */
export function mudarGrupo(grupos, chave, campos) {
  return grupos.map((g) => (g.chave === chave ? { ...g, ...campos } : g));
}

/** Troca um campo de uma opção de um grupo. */
export function mudarOpcaoDoGrupo(grupos, chaveGrupo, chaveOpcao, campos) {
  return grupos.map((g) => (g.chave === chaveGrupo ? { ...g, itens: g.itens.map((o) => (o.chave === chaveOpcao ? { ...o, ...campos } : o)) } : g));
}

/** "Obrigatória · escolha 1" / "Opcional · escolha até 2" (resumo do grupo no formulário). */
export function resumoDaRegra(g) {
  const min = Number(g.minimo);
  const max = Number(g.maximo);
  if (!Number.isInteger(min) || !Number.isInteger(max) || max < 1 || min > max) return 'Regra inválida';
  return `${min > 0 ? 'Obrigatória' : 'Opcional'} · ${textoDaRegra({ minimo: min, maximo: max }).toLowerCase()}`;
}
