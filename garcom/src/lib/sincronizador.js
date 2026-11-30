/**
 * Envia a fila do celular para a API, um envio por vez e em ordem (regras em `fila.js`).
 *
 * Dispara quando: um envio entra na fila, a internet volta, o app volta para a frente, o socket
 * reconecta e no horário do backoff. Uma rodada por vez (`processar` chamado durante uma rodada só
 * marca que precisa de outra). Toda mudança na fila é gravada numa transação do armazém
 * (`atualizarFila`), relida na hora: a tela pode enfileirar enquanto um envio está no ar.
 */
import {
  ABRIR,
  aposFalhaTemporaria,
  aposRecusa,
  aposSucesso,
  classificarErro,
  corpoDoEnvio,
  ehDoUsuario,
  proximaParaEnviar,
  proximoHorario,
} from './fila.js';

/**
 * @param {{
 *   armazem: ReturnType<typeof import('./armazem.js').criarArmazemMemoria>,
 *   enviar: (metodo: string, rota: string, corpo: object) => Promise<any>,
 *   gerarId: () => string,
 *   agora?: () => number,
 *   aoMudar?: (fila: object[]) => void,
 *   aoEnviado?: (entrada: object, resposta: any) => void,
 *   aoSessaoPerdida?: (err: Error) => void,
 *   usuarioAtual?: () => number | null,
 *   agendar?: typeof setTimeout,
 *   cancelar?: typeof clearTimeout,
 * }} deps `enviar` lança erro com `status` (e `codigo`, `detalhes`) em resposta ≠ 2xx; sem
 *   `status` = sem resposta (rede).
 */
export function criarSincronizador({
  armazem,
  enviar,
  gerarId,
  agora = Date.now,
  aoMudar = () => {},
  aoEnviado = () => {},
  aoSessaoPerdida = () => {},
  // Só vão os envios de quem está logado (os de outro usuário ficam parados; ver fila.js).
  usuarioAtual = () => null,
  agendar = setTimeout,
  cancelar = clearTimeout,
}) {
  let rodando = null;
  let deNovo = false;
  let timer = null;
  let parado = false;

  function programar(fila) {
    if (timer) cancelar(timer);
    timer = null;
    const quando = proximoHorario(fila, usuarioAtual());
    if (quando == null || parado) return;
    timer = agendar(() => {
      timer = null;
      processar();
    }, Math.max(0, quando - agora()));
  }

  async function atualizar(fn) {
    const fila = await armazem.atualizarFila(fn);
    aoMudar(fila);
    return fila;
  }

  async function rodada() {
    for (;;) {
      const fila = await armazem.listarFila();
      const entrada = proximaParaEnviar(fila, agora(), usuarioAtual());
      if (!entrada) {
        programar(fila);
        return;
      }
      const rota = entrada.tipo === ABRIR ? '/garcom/comandas' : '/garcom/lancamentos';
      let resposta;
      try {
        resposta = await enviar('POST', rota, corpoDoEnvio(entrada));
      } catch (err) {
        const acao = classificarErro(err);
        if (acao === 'recusar') {
          await atualizar((f) => aposRecusa(f, entrada.id, err));
          continue;
        }
        // Rede, servidor ou sessão: o mesmo envio espera e vai de novo (nada passa à frente dele).
        const nova = await atualizar((f) => aposFalhaTemporaria(f, entrada.id, err, agora()));
        if (acao === 'sessao') aoSessaoPerdida(err);
        programar(nova);
        return;
      }
      if (entrada.tipo === ABRIR && resposta?.comanda?.id) {
        // Comanda aberta offline chegou: guarda o id do servidor e leva a sacola dela junto.
        const mapa = (await armazem.ler('comandasDoCelular')) ?? {};
        mapa[entrada.id] = resposta.comanda.id;
        await armazem.gravar('comandasDoCelular', mapa);
        const dono = entrada.autor?.id ?? usuarioAtual();
        await armazem.moverSacola(`${dono}|e:${entrada.id}`, `${dono}|c:${resposta.comanda.id}`);
      }
      await atualizar((f) => aposSucesso(f, entrada.id, resposta, { gerarId, agora: agora() }));
      aoEnviado(entrada, resposta);
    }
  }

  /** Começa uma rodada (ou marca outra para logo depois da atual). Resolve quando a fila parar. */
  function processar() {
    if (parado) return Promise.resolve();
    if (rodando) {
      deNovo = true;
      return rodando;
    }
    rodando = (async () => {
      try {
        do {
          deNovo = false;
          await rodada();
        } while (deNovo && !parado);
      } finally {
        rodando = null;
      }
    })();
    return rodando;
  }

  /** Internet de volta, app na frente, socket reconectado: tenta já, sem esperar o backoff. */
  async function agoraMesmo() {
    const eu = usuarioAtual();
    await atualizar((f) => f.map((e) => (e.situacao === 'PENDENTE' && ehDoUsuario(e, eu) ? { ...e, proximaTentativaEm: 0 } : e)));
    return processar();
  }

  return {
    processar,
    agoraMesmo,
    parar() {
      parado = true;
      if (timer) cancelar(timer);
      timer = null;
    },
    /** Depois de entrar de novo (outro usuário ou o mesmo): volta a enviar. */
    retomar() {
      parado = false;
      return processar();
    },
  };
}
