/**
 * Correções da auditoria: cliente mínimo do Chrome DevTools Protocol (Chrome sem cabeça isolado ou o
 * Electron do PDV com --remote-debugging-port). Sem dependências: WebSocket do Node.
 */
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Conecta na primeira página (`type === 'page'`) do alvo em `porta`. */
export async function conectar(porta, { filtro = () => true } = {}) {
  let url = null;
  for (let i = 0; i < 100 && !url; i++) {
    try {
      const lista = await (await fetch(`http://127.0.0.1:${porta}/json/list`)).json();
      url = lista.find((t) => t.type === 'page' && filtro(t))?.webSocketDebuggerUrl ?? null;
    } catch {
      // ainda abrindo
    }
    if (!url) await esperar(200);
  }
  if (!url) throw new Error(`nada para conectar na porta ${porta}`);
  const ws = new WebSocket(url);
  await new Promise((r, j) => {
    ws.addEventListener('open', r, { once: true });
    ws.addEventListener('error', j, { once: true });
  });
  let seq = 0;
  const pendentes = new Map();
  const erros = [];
  const dialogos = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pendentes.has(m.id)) {
      pendentes.get(m.id)(m);
      pendentes.delete(m.id);
    }
    if (m.method === 'Runtime.exceptionThrown') erros.push(m.params.exceptionDetails?.exception?.description?.slice(0, 240) ?? 'exceção');
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') erros.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 240));
    if (m.method === 'Page.javascriptDialogOpening') {
      dialogos.push(m.params.message);
      cdp('Page.handleJavaScriptDialog', { accept: true });
    }
  });
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pendentes.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  const avaliar = async (expressao) => {
    const r = await cdp('Runtime.evaluate', { expression: expressao, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  return {
    cdp,
    avaliar,
    erros,
    dialogos,
    /** Espera até `expressao` ser verdadeira (ou estoura). */
    async ate(expressao, { ms = 15_000, rotulo = expressao } = {}) {
      const fim = Date.now() + ms;
      while (Date.now() < fim) {
        try {
          if (await avaliar(expressao)) return true;
        } catch {
          // a página pode estar navegando
        }
        await esperar(150);
      }
      throw new Error(`não apareceu: ${rotulo}`);
    },
    /** Clica no primeiro elemento clicável cujo texto contém `texto` (ou bate com a regex). */
    async clicar(texto, { dentro = 'document' } = {}) {
      const ok = await avaliar(`(() => {
        const alvo = ${JSON.stringify(texto)};
        const nos = [...${dentro}.querySelectorAll('button, [role="button"], a, [tabindex]')];
        const el = nos.find((n) => n.offsetParent !== null && (n.innerText || n.textContent || '').trim().includes(alvo));
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
      })()`);
      if (!ok) throw new Error(`não achei para clicar: ${texto}`);
    },
    async texto() {
      return avaliar('document.body.innerText');
    },
    async captura(arquivo, { largura, altura } = {}) {
      if (largura) await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: altura, deviceScaleFactor: 1, mobile: largura < 600 });
      await esperar(250);
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      const { writeFileSync } = await import('node:fs');
      writeFileSync(arquivo, Buffer.from(data, 'base64'));
      return arquivo;
    },
    fechar: () => ws.close(),
  };
}

export { esperar };
