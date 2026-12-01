import { paraBusca } from './formatar.js';

/**
 * Filtra pelo nome, sem acento e sem diferenciar maiúsculas ("pao" acha "Pão"), em qualquer
 * parte do nome. Busca vazia (ou só espaços) devolve a lista inteira, na mesma ordem.
 * @template T
 * @param {T[]} itens
 * @param {string} busca
 * @param {(item: T) => string} [nomeDe]
 * @returns {T[]}
 */
export function filtrarPorNome(itens, busca, nomeDe = (item) => item.nome) {
  const termo = paraBusca(busca).replace(/\s+/g, ' ');
  if (!termo) return itens;
  return itens.filter((item) => paraBusca(nomeDe(item)).replace(/\s+/g, ' ').includes(termo));
}
