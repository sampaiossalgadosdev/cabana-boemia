import { ErroHttp } from './erros.js';

/**
 * Cliente HTTP da Comtele (envio de SMS). ÚNICO lugar que chama a Comtele.
 *
 * Painel novo (portal.comtele.com.br), API GatewayV4. Conferido na documentação
 * (https://developers.comtele.com.br, "Send SMS Message", "Routes", "CoreResult" e
 * "ErrorResponse", 06/12/2026) e nas respostas reais da API a uma chave falsa:
 *   POST https://api.comtele.com.br/messages/sms/send
 *   cabeçalhos: x-api-key: <chave de API, formato UUID; painel › Configurações › Chaves de API>
 *               e content-type: application/json
 *   corpo: { receivers: ["5543999990000"] (55 + DDD + número; o exemplo da doc é 5516988887777),
 *            contactGroups: [], message, route (inteiro positivo: o id da rota contratada, da
 *            lista GET /routes), tag, custom, scheduleDate (null = agora) } (todos obrigatórios)
 *   resposta: CoreResult { hasError, message, totalRecords, errors, object };
 *     sucesso = 200 com hasError false e object { requestId, status: "queued" };
 *     erro = hasError true com a mensagem em `message` (ex.: 401 "A chave de API informada
 *     parece ser inválida.", 401 "A chave de API não foi informada.", 400 "O campo route é
 *     obrigatório e deve ser um número inteiro positivo.").
 * A resposta de saldo insuficiente NÃO consta da documentação: é reconhecida pelo status 402 ou
 * pelas palavras "saldo"/"crédito" na mensagem; de todo jeito a mensagem da Comtele vai ao log
 * (com os números longos mascarados).
 * (O painel antigo, sms.comtele.com.br/api/v2/send com auth-key, não é mais usado.)
 */
export const URL_ENVIO_COMTELE = 'https://api.comtele.com.br/messages/sms/send';
export const TEMPO_LIMITE_COMTELE_MS = 8000;
/** Identificadores do envio (voltam nos relatórios da Comtele). */
export const TAG_COMTELE = 'taaki-verificacao';
export const CUSTOM_COMTELE = 'codigo-de-verificacao';

/** Chave de API da Comtele: formato UUID (XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX). */
export const chaveComteleValida = (chave) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(chave ?? '').trim());

/** COMTELE_ROTA: o id da rota (inteiro positivo). Vazio ou inválido = null (sem padrão). */
export function lerRotaComtele(valor) {
  const t = String(valor ?? '').trim();
  return /^[1-9]\d{0,9}$/.test(t) ? Number(t) : null;
}

/** "43999990000" (como o banco guarda) → "5543999990000" (como a API nova pede). */
export const numeroParaComtele = (telefone11) => `55${telefone11}`;

export const smsIndisponivel = (mensagem = 'Não foi possível enviar o código agora. Tente de novo em alguns minutos ou entre com Google/Apple.') =>
  new ErroHttp(503, mensagem, { codigo: 'SMS_INDISPONIVEL' });

/** Mensagem da Comtele para o log: uma linha, até 160 caracteres, sem sequências longas de números. */
function mensagemParaLog(corpo) {
  const m = typeof corpo?.message === 'string' ? corpo.message : '';
  return m.replace(/\s+/g, ' ').replace(/\d{6,}/g, '***').trim().slice(0, 160);
}

/**
 * @param {{ apiKey: string, rota: number, fetch?: typeof fetch, tempoLimiteMs?: number }} opcoes
 * @returns {(telefone11: string, texto: string) => Promise<void>} lança ErroHttp 429/503 e grava
 *   no log só o motivo (nunca a chave, o número nem o texto, que leva o código).
 */
export function criarEnviadorComtele({ apiKey, rota, fetch: buscar = globalThis.fetch, tempoLimiteMs = TEMPO_LIMITE_COMTELE_MS }) {
  return async function enviarSms(telefone11, texto) {
    let resposta;
    try {
      resposta = await buscar(URL_ENVIO_COMTELE, {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          receivers: [numeroParaComtele(telefone11)],
          contactGroups: [],
          message: texto,
          route: rota,
          tag: TAG_COMTELE,
          custom: CUSTOM_COMTELE,
          scheduleDate: null,
        }),
        signal: AbortSignal.timeout(tempoLimiteMs),
      });
    } catch (erro) {
      const motivo = erro?.name === 'TimeoutError' || erro?.name === 'AbortError' ? 'tempo esgotado' : 'erro de rede';
      console.warn(`[sms] Comtele não respondeu (${motivo}); o código não foi enviado`);
      throw smsIndisponivel();
    }
    let corpo = null;
    try {
      corpo = await resposta.json();
    } catch {
      corpo = null;
    }
    if (resposta.ok && corpo?.hasError === false) return;

    const mensagem = mensagemParaLog(corpo);
    const daComtele = mensagem ? `: "${mensagem}"` : '';
    if (resposta.status === 429) {
      console.warn(`[sms] Comtele recusou: requisições demais (429)${daComtele}`);
      throw new ErroHttp(429, 'Muitos pedidos de código agora. Aguarde alguns minutos e tente de novo.', { codigo: 'MUITOS_ENVIOS' });
    }
    let motivo;
    if (resposta.status === 401 || resposta.status === 403) motivo = `chave de API inválida ou não informada (confira COMTELE_API_KEY; HTTP ${resposta.status})`;
    else if (resposta.status === 402 || /saldo|cr[ée]dito/i.test(mensagem)) motivo = `saldo insuficiente na conta da Comtele (HTTP ${resposta.status})`;
    else if (resposta.status === 400) motivo = 'pedido recusado (HTTP 400: confira COMTELE_ROTA)';
    else if (resposta.ok) motivo = `resposta sem sucesso (HTTP ${resposta.status})`;
    else motivo = `HTTP ${resposta.status}`;
    console.warn(`[sms] Comtele recusou o envio: ${motivo}${daComtele}`);
    throw smsIndisponivel();
  };
}
