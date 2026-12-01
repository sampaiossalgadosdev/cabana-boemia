/**
 * Formulário do insumo (retaguarda › Estoque). O "Estoque atual" é o campo principal: quando o
 * dono EDITA esse campo, o corpo leva `estoque` (informe SUBSTITUIR na API, vale como o informe
 * do dia) e `estoqueCarregado` (o número que o formulário mostrou ao abrir). Se o estoque do
 * banco mudou no meio (vendas, outro informe), a API recusa com 409 ESTOQUE_MUDOU e a tela
 * recarrega o número. Sem editar o campo, o corpo não leva `estoque` (renomear não é informe).
 * O mínimo é opcional: vazio = 0 = sem aviso.
 */

/** Só dígitos, até 6 (o campo da tela). */
export const soNumero = (texto) => String(texto ?? '').replace(/\D/g, '').slice(0, 6);

/**
 * Corpo do POST/PUT e os erros por campo.
 * @param {{ novo: boolean, carregado?: number | null, editado?: boolean, nome: string,
 *   estoque: string, minimo: string, informarTodoDia: boolean }} f
 *   `carregado` = estoque que o formulário mostrou ao abrir (ou ao recarregar depois do 409);
 *   `editado` = o dono mexeu no campo do estoque.
 * @returns {{ erros: Record<string, string>, dados: object | null, informou: boolean }}
 */
export function dadosDoInsumo({ novo, carregado = null, editado = false, nome, estoque, minimo, informarTodoDia }) {
  const erros = {};
  if (!String(nome ?? '').trim()) erros.nome = 'Informe o nome';
  if (!novo && editado && estoque === '') erros.estoque = 'Informe o estoque atual';
  if (Object.keys(erros).length) return { erros, dados: null, informou: false };

  const dados = {
    nome: nome.trim(),
    estoqueMinimo: minimo === '' ? 0 : Number(minimo),
    informarTodoDia: Boolean(informarTodoDia),
  };
  const informou = novo ? estoque !== '' : editado;
  if (informou) {
    dados.estoque = Number(estoque);
    if (!novo) dados.estoqueCarregado = carregado;
  }
  return { erros, dados, informou };
}

/** Aviso depois de salvar. */
export function mensagemDoInsumo({ novo, dados, informou }) {
  if (novo) return informou ? `${dados.nome} criado com estoque ${dados.estoque}.` : `${dados.nome} criado com estoque 0.`;
  return informou ? `${dados.nome}: estoque atualizado para ${dados.estoque}.` : `${dados.nome} salvo.`;
}

/**
 * 409 ESTOQUE_MUDOU: o estoque de agora (para recarregar o campo), ou null se o erro é outro.
 * @param {{ codigo?: string, detalhes?: { estoque?: number } }} erro
 */
export function estoqueMudouNoMeio(erro) {
  if (erro?.codigo !== 'ESTOQUE_MUDOU' || !Number.isInteger(erro.detalhes?.estoque)) return null;
  return erro.detalhes.estoque;
}
