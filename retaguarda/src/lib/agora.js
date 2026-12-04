/**
 * Agora (stories das lojas) na moderação do ADMIN: regras puras da tela (testadas).
 */
export const FILTROS_AGORA = [
  { id: 'denunciados', titulo: 'Denunciadas' },
  { id: 'ativos', titulo: 'No ar' },
  { id: 'removidos', titulo: 'Removidas' },
];

export const SITUACAO_AGORA = {
  NO_AR: ['No ar', 'etiqueta--ok'],
  VENCIDO: ['Vencida (guardada)', ''],
  REMOVIDO: ['Removida', 'etiqueta--alerta'],
};

export const MOTIVO_MIN = 3;
export const MOTIVO_MAX = 200;

/** Erro do motivo da remoção (null = ok). */
export function erroDoMotivo(motivo) {
  const t = String(motivo ?? '').trim();
  if (t.length < MOTIVO_MIN) return 'Informe o motivo (aparece no registro da moderação)';
  if (t.length > MOTIVO_MAX) return `No máximo ${MOTIVO_MAX} caracteres`;
  return null;
}

/** "2 denúncias: Conteúdo impróprio (2), Ofensivo" a partir da lista de motivos da API. */
export function resumoDasDenuncias(item) {
  if (!item.denuncias) return 'Sem denúncia';
  const contagem = new Map();
  for (const m of item.motivosDenuncia ?? []) contagem.set(m.nome, (contagem.get(m.nome) ?? 0) + 1);
  const partes = [...contagem].map(([nome, n]) => (n > 1 ? `${nome} (${n})` : nome));
  return `${item.denuncias} denúncia${item.denuncias > 1 ? 's' : ''}: ${partes.join(', ')}`;
}

/** Pode remover? (já removida não). */
export const podeRemover = (item) => item.situacao !== 'REMOVIDO';
