/**
 * Notificação push pelo serviço do Expo (https://exp.host/--/api/v2/push/send), sem SDK: um
 * `fetch` por lote de até 100 mensagens. `EXPO_ACCESS_TOKEN` (opcional) = o servidor se
 * identifica (com "Enhanced Security for Push Notifications" ligado no expo.dev, sem ele o
 * envio é recusado). Token que o Expo diz não existir mais (`DeviceNotRegistered`) volta em
 * `invalidos` para quem chamou apagar. Nunca lança: falha vira aviso no log, só com contagens.
 */

export const URL_EXPO_PUSH = 'https://exp.host/--/api/v2/push/send';
export const LOTE_PUSH = 100;

/** Token de push do Expo (`ExponentPushToken[...]` ou `ExpoPushToken[...]`). */
export const tokenExpoValido = (t) => typeof t === 'string' && t.length <= 200 && /^Expo(nent)?PushToken\[[^\]\s]+\]$/.test(t);

/**
 * @param {{ fetch?: typeof fetch, token?: string, log?: (m: string) => void }} [opcoes]
 * @returns {{ enviar: (mensagens: object[]) => Promise<{ enviados: number, invalidos: string[] }> }}
 */
export function criarEnviadorPush({ fetch: f = globalThis.fetch, token = process.env.EXPO_ACCESS_TOKEN, log = (m) => console.warn(m) } = {}) {
  async function enviarLote(lote) {
    const res = await f(URL_EXPO_PUSH, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(lote),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const corpo = await res.json();
    const tickets = Array.isArray(corpo?.data) ? corpo.data : [];
    const invalidos = [];
    tickets.forEach((t, i) => {
      if (t?.status === 'error' && t?.details?.error === 'DeviceNotRegistered') invalidos.push(lote[i].to);
    });
    const erros = tickets.filter((t) => t?.status === 'error').length;
    if (erros) log(`[push] ${erros} de ${lote.length} recusados pelo Expo`);
    return { enviados: tickets.length - erros, invalidos };
  }

  return {
    async enviar(mensagens) {
      const validas = mensagens.filter((m) => tokenExpoValido(m.to));
      let enviados = 0;
      const invalidos = [];
      for (let i = 0; i < validas.length; i += LOTE_PUSH) {
        try {
          const r = await enviarLote(validas.slice(i, i + LOTE_PUSH));
          enviados += r.enviados;
          invalidos.push(...r.invalidos);
        } catch (err) {
          log(`[push] falha ao enviar ${Math.min(LOTE_PUSH, validas.length - i)} mensagens: ${err.message}`);
        }
      }
      return { enviados, invalidos };
    },
  };
}

let padrao = null;
/** Enviador da API (trocado nos testes por `usarEnviadorPush`). */
export const enviadorPush = () => (padrao ??= criarEnviadorPush());
/** Testes: troca o enviador (null volta ao padrão). */
export function usarEnviadorPush(e) {
  padrao = e;
}
