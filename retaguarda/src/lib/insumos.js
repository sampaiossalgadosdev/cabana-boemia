/**
 * Formulário do insumo (retaguarda › Estoque). O "Estoque atual" é o campo principal: salvar
 * um número NOVO grava um informe SUBSTITUIR na API (vale como o informe do dia dos insumos
 * do dia). Sem mudança no número, o corpo não leva `estoque` (renomear não conta como informe).
 * O mínimo é opcional: vazio = 0 = sem aviso.
 */

/** Só dígitos, até 6 (o campo da tela). */
export const soNumero = (texto) => String(texto ?? '').replace(/\D/g, '').slice(0, 6);

/**
 * Corpo do POST/PUT e os erros por campo.
 * @param {{ novo: boolean, original?: { estoque: number } | null, nome: string, estoque: string,
 *   minimo: string, informarTodoDia: boolean }} f
 * @returns {{ erros: Record<string, string>, dados: object | null, informou: boolean }}
 */
export function dadosDoInsumo({ novo, original = null, nome, estoque, minimo, informarTodoDia }) {
  const erros = {};
  if (!String(nome ?? '').trim()) erros.nome = 'Informe o nome';
  if (!novo && estoque === '') erros.estoque = 'Informe o estoque atual';
  if (Object.keys(erros).length) return { erros, dados: null, informou: false };

  const dados = {
    nome: nome.trim(),
    estoqueMinimo: minimo === '' ? 0 : Number(minimo),
    informarTodoDia: Boolean(informarTodoDia),
  };
  const numero = estoque === '' ? null : Number(estoque);
  const informou = numero != null && (novo || numero !== original?.estoque);
  if (informou) dados.estoque = numero;
  return { erros, dados, informou };
}

/** Aviso depois de salvar. */
export function mensagemDoInsumo({ novo, dados, informou }) {
  if (novo) return informou ? `${dados.nome} criado com estoque ${dados.estoque}.` : `${dados.nome} criado com estoque 0.`;
  return informou ? `${dados.nome}: estoque atualizado para ${dados.estoque}.` : `${dados.nome} salvo.`;
}
