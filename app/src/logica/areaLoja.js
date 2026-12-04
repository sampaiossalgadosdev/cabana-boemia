/**
 * Área do dono da loja no app (login de parceiro): regras puras, sem React Native (testadas).
 */
import { paraBusca } from './lojas.js';

/** Abas da área da loja (ícones do Ionicons; a ativa usa o nome cheio, as outras o "-outline"). */
export const ABAS_DA_LOJA = [
  { id: 'inicio', titulo: 'Início', icone: 'home' },
  { id: 'pedidos', titulo: 'Pedidos', icone: 'receipt' },
  { id: 'perfil', titulo: 'Perfil', icone: 'person' },
];

/** "Em qual loja?" do ADMIN: busca sem acento no nome e no slug; ativas primeiro, depois por nome. */
export function lojasParaEscolher(lojas, busca = '') {
  const termo = paraBusca(busca);
  return (lojas ?? [])
    .filter((l) => !termo || paraBusca(`${l.nome} ${l.slug}`).includes(termo))
    .sort((a, b) => Number(b.ativa) - Number(a.ativa) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
}

/** Rótulo de situação da loja no "Em qual loja?". */
export function situacaoParaAdmin(loja) {
  const partes = [];
  if (!loja.ativa) partes.push('inativa');
  if (loja.oculta) partes.push('escondida da vitrine');
  return partes.join(' · ');
}
