/**
 * 400 JSON_INVALIDO: um texto do corpo tem byte nulo ou meio emoji (auditoria de segurança de
 * 14/12/2026). A API responde só "JSON inválido"; a tela mostra o que fazer.
 */
export const MENSAGEM_JSON_INVALIDO =
  'Algum texto tem um caractere que não dá para enviar (por exemplo, um emoji cortado). Apague esse trecho e tente de novo.';

/** Mensagem do erro da API para a tela (`erro` = `{ mensagem, codigo }` da resposta). */
export function mensagemDaApi(status, erro) {
  if (erro?.codigo === 'JSON_INVALIDO') return MENSAGEM_JSON_INVALIDO;
  return erro?.mensagem || (status === 0 ? 'Sem conexão com o servidor.' : `Erro ${status}`);
}
