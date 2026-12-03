/**
 * Rodada embaralhada dos anúncios: todos os anúncios no ar aparecem uma vez
 * antes de algum repetir, e o primeiro de uma rodada nunca é o último da
 * anterior (com 2 ou mais). Cada local (carrossel e tela cheia) tem a sua
 * rodada, guardada no aparelho: na próxima abertura do app ela continua de
 * onde parou, para todos os anunciantes terem a mesma exposição.
 *
 * Estado: `{ fila, vistos, ultimo }`
 * - fila: ids que ainda vão aparecer nesta rodada, na ordem;
 * - vistos: ids que já apareceram nesta rodada;
 * - ultimo: o último id que apareceu (para não repetir na virada da rodada).
 *
 * Sem React Native: testado no Node. `aleatorio` = () => número em [0, 1).
 */
import { gravarTexto, lerTexto } from './armazenamento.js';

export const LOCAIS_DA_RODADA = ['CARROSSEL', 'TELA_CHEIA'];
const chaveDoLocal = (local) => `delivery-abatia:anuncios:rodada:${local.toLowerCase()}:v1`;

export const RODADA_VAZIA = Object.freeze({ fila: [], vistos: [], ultimo: null });

const idsValidos = (lista) => (Array.isArray(lista) ? [...new Set(lista.filter((x) => Number.isInteger(x) && x > 0))] : []);

/** Embaralha (Fisher-Yates) sem mexer na lista recebida. */
export function embaralhar(ids, aleatorio = Math.random) {
  const r = [...ids];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(aleatorio() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

/** Rodada nova: todos embaralhados; com 2 ou mais, o primeiro não é o `ultimo`. */
export function novaRodada(ids, ultimo, aleatorio = Math.random) {
  const r = embaralhar(ids, aleatorio);
  if (r.length > 1 && r[0] === ultimo) {
    const j = 1 + Math.floor(aleatorio() * (r.length - 1));
    [r[0], r[j]] = [r[j], r[0]];
  }
  return r;
}

/**
 * Ajusta o estado guardado aos anúncios no ar agora: tira os que saíram do ar,
 * põe os novos (que ainda não apareceram nesta rodada) em posições sorteadas da
 * fila e, com a fila vazia, começa uma rodada nova.
 */
export function ajustarRodada(estado, noAr, aleatorio = Math.random) {
  const ids = idsValidos(noAr);
  const noArSet = new Set(ids);
  const fila = idsValidos(estado?.fila).filter((id) => noArSet.has(id));
  const vistos = idsValidos(estado?.vistos).filter((id) => noArSet.has(id) && !fila.includes(id));
  const ultimo = Number.isInteger(estado?.ultimo) ? estado.ultimo : null;
  for (const id of ids) {
    if (fila.includes(id) || vistos.includes(id)) continue;
    fila.splice(Math.floor(aleatorio() * (fila.length + 1)), 0, id);
  }
  if (!fila.length) return { fila: novaRodada(ids, ultimo, aleatorio), vistos: [], ultimo };
  // Nunca o mesmo seguido, mesmo depois de um anúncio novo entrar na frente.
  if (fila.length > 1 && fila[0] === ultimo) [fila[0], fila[1]] = [fila[1], fila[0]];
  return { fila, vistos, ultimo };
}

/**
 * O anúncio `id` apareceu: sai da fila e entra nos vistos. Acabou a rodada:
 * a próxima já é sorteada (assim o carrossel sabe o que vem depois). Id fora da
 * fila (o cliente voltou a um anúncio já visto) não muda nada.
 */
export function consumir(estado, id, noAr, aleatorio = Math.random) {
  const i = estado.fila.indexOf(id);
  if (i < 0) return estado;
  const fila = estado.fila.filter((_, k) => k !== i);
  if (fila.length) return { fila, vistos: [...estado.vistos, id], ultimo: id };
  return { fila: novaRodada(idsValidos(noAr), id, aleatorio), vistos: [], ultimo: id };
}

/** Tela cheia: escolhe o próximo da rodada e já o consome. Nenhum no ar = null. */
export function proximoDaRodada(estado, noAr, aleatorio = Math.random) {
  const ajustado = ajustarRodada(estado, noAr, aleatorio);
  const id = ajustado.fila[0];
  if (id == null) return { id: null, estado: ajustado };
  return { id, estado: consumir(ajustado, id, noAr, aleatorio) };
}

export async function lerRodada(local) {
  try {
    const salvo = JSON.parse((await lerTexto(chaveDoLocal(local))) ?? 'null');
    return salvo && typeof salvo === 'object' ? salvo : RODADA_VAZIA;
  } catch {
    return RODADA_VAZIA;
  }
}

export function gravarRodada(local, estado) {
  return gravarTexto(chaveDoLocal(local), JSON.stringify(estado));
}
