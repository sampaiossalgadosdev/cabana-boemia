import { ErroHttp } from './erros.js';

/**
 * Cliente HTTP da Comtele (envio de SMS). ÚNICO lugar que chama a Comtele.
 *
 * Conferido na documentação da API REST v2 (https://docs.comtele.com.br/, "Enviar SMS",
 * dezembro/2026):
 *   POST https://sms.comtele.com.br/api/v2/send
 *   cabeçalhos: auth-key: <chave de API do painel> e content-type: application/json
 *   corpo: { Sender (opcional, identificador interno que volta nos relatórios; NÃO é o
 *            nome que aparece no celular), Receivers ("DDD + Número", ex. 43999990000),
 *            Content (até 160 caracteres = 1 SMS) }
 *   resposta: { Success, Object, Message }; 200 + Success = encaminhado para envio;
 *   400 = sem destinatário, conteúdo vazio ou créditos insuficientes; 401 = chave inválida
 *   ou usuário desativado; 429 = requisições demais; 500/503 = problema ou tempo esgotado lá.
 * (A Comtele também tem um gerador de código próprio, "tokenmanager"; não é usado: a API gera
 * o código, decisão do dono.)
 */
export const URL_ENVIO_COMTELE = 'https://sms.comtele.com.br/api/v2/send';
export const TEMPO_LIMITE_COMTELE_MS = 8000;
/** Identificador interno do envio (volta nos relatórios da Comtele). */
export const SENDER_COMTELE = 'taaki-verificacao';

/** Chave de API da Comtele: formato GUID (XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX). */
export const chaveComteleValida = (chave) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(chave ?? '').trim());

export const smsIndisponivel = (mensagem = 'Não foi possível enviar o código agora. Tente de novo em alguns minutos ou entre com Google/Apple.') =>
  new ErroHttp(503, mensagem, { codigo: 'SMS_INDISPONIVEL' });

/**
 * @param {{ apiKey: string, fetch?: typeof fetch, tempoLimiteMs?: number }} opcoes
 * @returns {(telefone11: string, texto: string) => Promise<void>} lança ErroHttp 429/503 e grava
 *   no log só o motivo (nunca o número nem o texto, que leva o código).
 */
export function criarEnviadorComtele({ apiKey, fetch: buscar = globalThis.fetch, tempoLimiteMs = TEMPO_LIMITE_COMTELE_MS }) {
  return async function enviarSms(telefone11, texto) {
    let resposta;
    try {
      resposta = await buscar(URL_ENVIO_COMTELE, {
        method: 'POST',
        headers: { 'auth-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ Sender: SENDER_COMTELE, Receivers: telefone11, Content: texto }),
        signal: AbortSignal.timeout(tempoLimiteMs),
      });
    } catch (erro) {
      const motivo = erro?.name === 'TimeoutError' || erro?.name === 'AbortError' ? 'tempo esgotado' : 'rede';
      console.warn(`[sms] Comtele não respondeu (${motivo})`);
      throw smsIndisponivel();
    }
    let corpo = null;
    try {
      corpo = await resposta.json();
    } catch {
      corpo = null;
    }
    if (resposta.ok && corpo?.Success === true) return;
    if (resposta.status === 429) {
      console.warn('[sms] Comtele recusou: requisições demais (429)');
      throw new ErroHttp(429, 'Muitos pedidos de código agora. Aguarde alguns minutos e tente de novo.', { codigo: 'MUITOS_ENVIOS' });
    }
    const motivo =
      resposta.status === 401
        ? 'chave de API inválida ou usuário desativado (401)'
        : resposta.status === 400
          ? 'pedido recusado (400: confira os créditos da conta)'
          : `HTTP ${resposta.status}${resposta.ok ? ' sem Success' : ''}`;
    console.warn(`[sms] Comtele recusou o envio: ${motivo}`);
    throw smsIndisponivel();
  };
}
