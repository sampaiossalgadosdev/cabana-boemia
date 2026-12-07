/**
 * Agente de impressão (processo main do PDV do balcão).
 *
 * Fluxo: ao receber "impressao:nova", ao (re)conectar o socket, quando o
 * heartbeat vê a API voltar e numa varredura de segurança a cada 30 s
 * (evento perdido), busca TODOS os pendentes e imprime em ordem de
 * id. Só confirma na API depois que a impressora aceitou.
 * Nunca imprime um id duas vezes na mesma sessão (fila.js guarda os ids
 * impressos, mesmo que a confirmação ainda não tenha chegado na API).
 *
 * Destinos (ilhas de impressão): a impressora PRINCIPAL (cupom completo) e a impressora
 * própria de cada ilha (documento só com os itens dela). Cada destino tem a sua fila, em
 * ordem de id, e a sua espera entre tentativas: uma ilha com erro não trava as outras.
 * A configuração vem do servidor (`GET /equipe/impressoras`); enquanto a loja não tiver a
 * principal salva lá, vale a impressora deste computador (config.json), como antes.
 * Documento de ilha cuja impressora sumiu, ou mandado pelo botão "Imprimir na principal",
 * sai na principal com o destaque "ILHA: <nome>".
 *
 * Módulos: fila.js (fila local), conexao.js (heartbeat/backoff),
 * formatacao.js (ESC/POS e texto), impressoras.js (Windows, rede e .txt).
 */
import { montarCupom } from '@restaurante/shared/cupom';
import { DESTINO_PRINCIPAL, chaveDaIlha, destinoDoTrabalho } from '@restaurante/shared/ilhas';
import { cupomParaEscPos, cupomParaTexto } from './formatacao.js';
import { criarFilaLocal } from './fila.js';
import { criarHeartbeat, esperaBackoff } from './conexao.js';
import { ErroImpressora } from './impressoras.js';

export const TEMPOS_AGENTE = Object.freeze({
  /** Consulta do status da impressora (indicador), com o agente parado. */
  statusMs: 5_000,
  /** Varredura de segurança: busca pendentes mesmo sem aviso (evento perdido). */
  varreduraMs: 30_000,
  /** Nova tentativa depois de erro na impressora: 5 s, 10 s ... até 60 s. */
  retentativaInicialMs: 5_000,
  retentativaMaxMs: 60_000,
});

/** Topo do cupom até a API dizer o nome da loja (ex.: "Imprimir teste" antes da primeira busca). */
const RESTAURANTE_PADRAO = 'Taaki PDV';
const NOME_PRINCIPAL = 'Impressora principal';
/** Pior estado primeiro (o indicador da barra mostra o pior destino). */
const GRAVIDADE = ['offline', 'sem-papel', 'erro', 'verificando', 'ok', 'desligado'];

/** Cupom de teste (botão "Imprimir teste"): mostra acentos, negrito, grande, o QR do mapa e o corte. */
export function trabalhoDeTeste(agora = new Date(), { ilha = null } = {}) {
  return {
    id: 0,
    tipo: 'PEDIDO',
    criadoEm: agora.toISOString(),
    // Teste da impressora de uma ilha: sai com "ILHA: <nome>" (confere que é a impressora certa).
    ...(ilha && { ilha: { id: 0, nome: ilha } }),
    pedido: {
      id: 0,
      numeroDia: 0,
      canal: 'WHATSAPP',
      nomeCliente: 'TESTE DE IMPRESSÃO',
      telefone: '43999990000',
      enderecoTexto: 'Acentuação: ç ã õ á é í ó ú â ê ô à ü Ç Ã É',
      bairroNome: 'Centro',
      // QR do mapa (centro de Abatiá): confere se a impressora imprime QR code.
      linkMapa: 'https://www.google.com/maps/search/?api=1&query=-23.3049,-50.3133',
      distanciaMetros: 1200,
      distanciaEstimada: false,
      subtotalCentavos: 2500,
      taxaEntregaCentavos: 500,
      totalCentavos: 3000,
      formaPagamento: 'DINHEIRO',
      trocoParaCentavos: 5000,
      tempoEstimadoMin: 40,
      criadoEm: agora.toISOString(),
      itens: [
        {
          id: 0,
          nome: 'Item de teste',
          quantidade: 1,
          pesoGramas: null,
          precoUnitarioCentavos: 2500,
          totalCentavos: 2500,
          // Minúsculas acentuadas aqui: o nome e o endereço saem em maiúsculas.
          observacao: 'negrito: ç ã õ á é í ó ú â ê ô à ü',
        },
      ],
    },
  };
}

/**
 * Impressora do servidor → configuração de saída (`criarSaida`). `modo` é o deste computador
 * (imprime de verdade ou grava .txt no modo teste).
 */
export function saidaDoServidor(impressora, modo) {
  return {
    modo,
    tipo: impressora.tipo,
    impressora: impressora.tipo === 'USB' ? impressora.nomeWindows : '',
    ip: impressora.ip ?? null,
    porta: impressora.porta ?? null,
    largura: impressora.largura,
    tabela: impressora.tabela,
    guilhotina: impressora.guilhotina,
    qrMapa: impressora.qrMapa !== false,
  };
}

/**
 * Destinos deste computador: `[{ chave, nome, ilhaId, cfg }]`. A principal é a do servidor
 * ou, sem ela, a deste computador (como antes); cada ilha com impressora própria no servidor
 * é um destino. Sem principal configurada, ela não entra (os cupons dela esperam).
 */
export function montarDestinos(local, servidor) {
  const destinos = [];
  if (servidor?.principal) {
    destinos.push({ chave: DESTINO_PRINCIPAL, nome: NOME_PRINCIPAL, ilhaId: null, cfg: saidaDoServidor(servidor.principal, local.modo) });
  } else if (local.modo === 'arquivo' || local.impressora) {
    destinos.push({ chave: DESTINO_PRINCIPAL, nome: NOME_PRINCIPAL, ilhaId: null, cfg: { ...local, tipo: 'USB' } });
  }
  for (const ilha of servidor?.ilhas ?? []) {
    if (!ilha.impressora) continue;
    destinos.push({ chave: chaveDaIlha(ilha.id), nome: ilha.nome, ilhaId: ilha.id, cfg: saidaDoServidor(ilha.impressora, local.modo) });
  }
  return destinos;
}

/**
 * @param {{
 *   api: { requisitar(metodo: string, rota: string, corpo?: unknown): Promise<any> },
 *   idAgente?: () => string,
 *   ping: () => Promise<void>,
 *   configuracao: () => import('./configuracao.js').PADRAO_IMPRESSAO,
 *   criarSaida: (cfg: object) => Promise<{ status(): Promise<{ estado: string, mensagem: string }>, imprimir(doc: object): Promise<void> }>,
 *   aoStatus?: (status: object) => void,
 *   tempos?: Partial<typeof TEMPOS_AGENTE & import('./conexao.js').TEMPOS_CONEXAO>,
 *   timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout },
 *   log?: Pick<Console, 'error' | 'warn'> & Partial<Pick<Console, 'info'>>,
 * }} opcoes
 */
export function criarAgente({
  api,
  // Identificador estável deste computador: a API reserva os cupons para ele
  // (dois PDVs da mesma loja nunca imprimem o mesmo cupom).
  idAgente = () => 'pdv',
  ping,
  configuracao,
  criarSaida,
  aoStatus = () => {},
  tempos = {},
  timers = globalThis,
  log = console,
}) {
  const t = { ...TEMPOS_AGENTE, ...tempos };
  const fila = criarFilaLocal();
  /** Cupom que não deu para montar: não trava a fila, fica pendente na API com o erro. */
  const invalidos = new Set();

  let sessao = false; // logado
  let ativo = false; // logado e com modo de impressão
  let cfg = configuracao();
  /** Impressoras da loja no servidor (`GET /equipe/impressoras`); null = ainda não leu (ou PDV sem a rota). */
  let doServidor = null;
  /** @type {Map<string, { chave: string, nome: string, ilhaId: number | null, cfg: object, saida: object | null, chaveSaida: string | null, falhas: number, proximaEm: number, timer: any, estado: string, mensagem: string }>} */
  const destinos = new Map();
  let restaurante = RESTAURANTE_PADRAO;
  let rodando = null;
  let deNovo = false;
  let timerStatus = null;
  let timerVarredura = null;

  let estado = { modo: cfg.modo, impressora: cfg.impressora, conexao: null, estado: 'desligado', mensagem: '', pendentes: 0, destinos: [] };

  const info = (...args) => log.info?.(...args);
  const agora = () => Date.now();
  const ilhasComImpressora = () => new Set([...destinos.values()].filter((d) => d.ilhaId != null).map((d) => d.ilhaId));
  const destinoDe = (trab) => destinoDoTrabalho(trab, ilhasComImpressora());

  // ───────── Destinos ─────────

  function aplicarDestinos() {
    const novos = montarDestinos(cfg, doServidor);
    const chaves = new Set(novos.map((d) => d.chave));
    for (const [chave, d] of destinos) {
      if (!chaves.has(chave)) {
        timers.clearTimeout(d.timer);
        destinos.delete(chave);
      }
    }
    for (const n of novos) {
      const atual = destinos.get(n.chave);
      if (atual) {
        // Configuração mudou: outra saída (e tenta de novo na hora).
        if (JSON.stringify(atual.cfg) !== JSON.stringify(n.cfg)) Object.assign(atual, { cfg: n.cfg, saida: null, chaveSaida: null, falhas: 0, proximaEm: 0 });
        atual.nome = n.nome;
      } else {
        destinos.set(n.chave, { ...n, saida: null, chaveSaida: null, falhas: 0, proximaEm: 0, timer: null, estado: 'verificando', mensagem: '' });
      }
    }
  }

  /** Lê as impressoras da loja no servidor. Falha (rede, PDV/API antigos) = mantém o que tinha. */
  async function carregarDoServidor() {
    try {
      doServidor = await api.requisitar('GET', '/equipe/impressoras');
    } catch (err) {
      if (err?.status === 404 || !err?.status) return false;
      if (err?.status !== 401) log.warn(`[impressão] impressoras da loja: ${err.message}`);
      return false;
    }
    aplicarDestinos();
    return true;
  }

  // ───────── Status ─────────

  function resumoDestinos() {
    const contagem = new Map();
    for (const trab of fila.todos()) {
      const { chave } = destinoDe(trab);
      contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
    }
    const lista = [...destinos.values()].map((d) => ({
      chave: d.chave,
      nome: d.nome,
      ilhaId: d.ilhaId,
      tipo: d.cfg.tipo,
      descricao: d.cfg.modo === 'arquivo' ? 'Modo teste (.txt)' : d.cfg.tipo === 'REDE' ? `${d.cfg.ip}:${d.cfg.porta}` : d.cfg.impressora,
      estado: d.estado,
      mensagem: d.mensagem,
      pendentes: contagem.get(d.chave) ?? 0,
    }));
    // Principal sem configuração com cupons esperando: aparece como erro.
    if (!destinos.has(DESTINO_PRINCIPAL) && contagem.get(DESTINO_PRINCIPAL)) {
      lista.unshift({
        chave: DESTINO_PRINCIPAL,
        nome: NOME_PRINCIPAL,
        ilhaId: null,
        tipo: null,
        descricao: '',
        estado: 'erro',
        mensagem: 'Impressora principal não configurada',
        pendentes: contagem.get(DESTINO_PRINCIPAL),
      });
    }
    return lista;
  }

  function publicar(mudancas = {}) {
    const antes = estado;
    const lista = ativo ? resumoDestinos() : [];
    let geral = {};
    if (ativo && lista.length && !('estado' in mudancas)) {
      // O pior destino vale para o indicador; o de uma ilha leva o nome dela na mensagem.
      const pior = [...lista].sort((a, b) => GRAVIDADE.indexOf(a.estado) - GRAVIDADE.indexOf(b.estado))[0];
      const problema = ['offline', 'sem-papel', 'erro'].includes(pior.estado) && pior.mensagem;
      geral = { estado: pior.estado, mensagem: pior.ilhaId != null && problema ? `Ilha ${pior.nome}: ${pior.mensagem}` : pior.mensagem };
    }
    estado = { ...estado, ...geral, ...mudancas, destinos: lista, pendentes: fila.tamanho() + fila.paraConfirmar().length };
    // Só as mudanças vão para o log (o status é publicado várias vezes por minuto).
    if (estado.conexao !== antes.conexao && estado.conexao) {
      (estado.conexao === 'offline' ? log.warn : info)(`[impressão] API ${estado.conexao}`);
    }
    if (estado.estado !== antes.estado || (estado.estado !== 'ok' && estado.mensagem !== antes.mensagem)) {
      const texto = `[impressão] impressora: ${estado.estado}${estado.mensagem ? ` (${estado.mensagem})` : ''}`;
      if (['erro', 'sem-papel', 'offline'].includes(estado.estado)) log.warn(texto);
      else info(texto);
    }
    aoStatus(estado);
  }

  function estadoDoDestino(d, estadoNovo, mensagem) {
    d.estado = estadoNovo;
    d.mensagem = mensagem;
    publicar();
  }

  const heartbeat = criarHeartbeat({
    ping,
    tempos,
    timers,
    aoOnline: () => {
      publicar({ conexao: 'online' });
      sincronizar();
    },
    aoOffline: () => publicar({ conexao: 'offline' }),
  });

  // ───────── Saída (impressora, rede ou arquivo) ─────────

  async function obterSaida(d) {
    const chave = JSON.stringify(d.cfg);
    if (d.saida && chave === d.chaveSaida) return d.saida;
    try {
      d.saida = await criarSaida(d.cfg);
      d.chaveSaida = chave;
      return d.saida;
    } catch (err) {
      d.saida = null;
      estadoDoDestino(d, 'erro', err.message);
      agendarRetentativa(d);
      return null;
    }
  }

  function documento(trabalho, saidaCfg, { naPrincipal = false } = {}) {
    const trab = naPrincipal ? { ...trabalho, naPrincipal: true } : trabalho;
    const linhas = montarCupom(trab, { colunas: saidaCfg.largura, restaurante, qrMapa: saidaCfg.qrMapa !== false });
    // FECHAMENTO não tem pedido: o documento leva o id do caixa; RELATORIO_DIA, o dia operacional.
    const origem = trabalho.pedido
      ? `pedido-${trabalho.pedido.numeroDia}`
      : trabalho.dataRelatorio
        ? `dia-${trabalho.dataRelatorio}`
        : `caixa-${trabalho.caixaId ?? trabalho.caixa?.id ?? 0}`;
    const ilha = trabalho.ilha ? `_ilha-${String(trabalho.ilha.nome ?? trabalho.ilha.id).normalize('NFD').replace(/[^\w]+/g, '').toLowerCase()}` : '';
    return {
      trabalhoId: trabalho.id,
      linhas,
      bytes: cupomParaEscPos(linhas, saidaCfg),
      texto: cupomParaTexto(linhas, saidaCfg.largura),
      nomeDocumento: `${origem}_${trabalho.tipo.toLowerCase()}${ilha}_trabalho-${trabalho.id}`,
    };
  }

  // ───────── API ─────────

  /** Erro de rede: o heartbeat confere na hora e assume (offline + backoff). */
  function erroApi(err) {
    if (!err?.status) heartbeat.verificarAgora();
    else if (err.status !== 401) log.warn(`[impressão] API: ${err.message}`);
  }

  async function confirmar(id) {
    try {
      await api.requisitar('POST', `/equipe/impressoes/${id}/confirmar`, { agente: idAgente() });
      fila.marcarConfirmado(id);
      info(`[impressão] trabalho ${id} confirmado na API`);
      return true;
    } catch (err) {
      if (err?.status === 404) {
        fila.marcarConfirmado(id); // apagado no servidor: nada a confirmar
        return true;
      }
      if (err?.codigo === 'TRABALHO_RESERVADO') {
        // A reserva venceu (ficou mais de 2 min sem confirmar) e outro PDV pegou: o papel já saiu aqui.
        log.warn(`[impressão] trabalho ${id} ficou com outro computador depois de impresso aqui`);
        fila.marcarConfirmado(id);
        return true;
      }
      erroApi(err);
      return false;
    }
  }

  async function confirmarAtrasados() {
    for (const id of fila.paraConfirmar()) if (!(await confirmar(id))) return false;
    return true;
  }

  async function reportarFalha(id, mensagem) {
    try {
      await api.requisitar('POST', `/equipe/impressoes/${id}/falha`, { erro: mensagem, agente: idAgente() });
    } catch (err) {
      if (err?.status !== 409) erroApi(err);
    }
  }

  // ───────── Impressão ─────────

  /** Erro numa impressora: só aquele destino espera (5 s, 10 s ... 60 s); os outros seguem. */
  function agendarRetentativa(d) {
    timers.clearTimeout(d.timer);
    const espera = esperaBackoff(d.falhas, { backoffInicialMs: t.retentativaInicialMs, backoffMaxMs: t.retentativaMaxMs });
    d.falhas += 1;
    d.proximaEm = agora() + espera;
    d.timer = timers.setTimeout(() => {
      d.timer = null;
      d.proximaEm = 0;
      sincronizar();
    }, espera);
  }

  function liberar(d) {
    d.falhas = 0;
    d.proximaEm = 0;
    timers.clearTimeout(d.timer);
    d.timer = null;
  }

  /**
   * Imprime a fila de um destino, em ordem de id, até acabar ou dar erro.
   * @returns {Promise<boolean>} false = parou (impressora com erro)
   */
  async function processarDestino(d, trabalhos) {
    if (d.proximaEm > agora()) return false; // esperando a próxima tentativa
    const s = await obterSaida(d);
    if (!s) return false;
    for (const trab of trabalhos) {
      if (!ativo) return true;
      // Segunda trava: id que a impressora já aceitou nesta sessão nunca sai de novo.
      if (fila.jaImpresso(trab.id) || invalidos.has(trab.id) || !fila.tem(trab.id)) {
        fila.remover(trab.id);
        continue;
      }
      // "Imprimir na principal" pode ter mudado o destino enquanto esta fila andava.
      const { chave, naPrincipal } = destinoDe(fila.obter(trab.id));
      if (chave !== d.chave) continue;

      let doc;
      try {
        doc = documento(fila.obter(trab.id), d.cfg, { naPrincipal });
      } catch (err) {
        invalidos.add(trab.id);
        fila.remover(trab.id);
        log.error(`[impressão] cupom ${trab.id} inválido:`, err);
        await reportarFalha(trab.id, `Cupom inválido: ${err.message}`);
        continue;
      }

      try {
        await s.imprimir(doc);
      } catch (err) {
        const e = err instanceof ErroImpressora ? err : new ErroImpressora('erro', err?.message ?? 'Erro na impressora');
        log.warn(`[impressão] ${doc.nomeDocumento} não saiu em "${d.nome}": ${e.estado} (${e.message}); tenta de novo depois`);
        d.estado = e.estado;
        d.mensagem = e.message;
        await reportarFalha(trab.id, d.ilhaId != null ? `Ilha ${d.nome}: ${e.message}` : e.message);
        agendarRetentativa(d);
        publicar();
        return false; // para este destino: a ordem dele é mantida e tenta de novo depois
      }

      fila.marcarImpresso(trab.id);
      info(`[impressão] ${doc.nomeDocumento} impresso em "${d.nome}"`);
      liberar(d);
      estadoDoDestino(d, 'ok', d.cfg.modo === 'arquivo' ? 'Modo teste (arquivo .txt)' : 'Impressora OK');
      // Sem rede, a confirmação fica para quando a API voltar; o papel já saiu.
      await confirmar(trab.id);
    }
    return true;
  }

  /** @returns {Promise<boolean>} false = algum destino parou com erro */
  async function processarFila() {
    const porDestino = new Map();
    for (const trab of fila.todos()) {
      const { chave } = destinoDe(trab);
      if (!porDestino.has(chave)) porDestino.set(chave, []);
      porDestino.get(chave).push(trab);
    }
    let tudoOk = true;
    for (const [chave, trabalhos] of porDestino) {
      if (!ativo) break;
      const d = destinos.get(chave);
      if (!d) {
        // Principal não configurada: os cupons dela esperam (o status avisa).
        tudoOk = false;
        continue;
      }
      if (!(await processarDestino(d, trabalhos))) tudoOk = false;
    }
    return tudoOk;
  }

  async function rodada() {
    if (!(await confirmarAtrasados())) return;
    // Ainda não leu as impressoras da loja (sem rede ao ligar): tenta agora.
    if (doServidor === null) await carregarDoServidor();
    for (;;) {
      let r;
      try {
        // Reserva os pendentes da loja para este computador (renova os que já eram dele).
        // `ilhas`: este agente sabe imprimir os documentos das ilhas. `documentos: 5`: entende a
        // pizza (sabores e borda, PDV 0.3.20) e, desde o 4, a comanda de refação (PDV 0.3.17).
        r = await api.requisitar('POST', '/equipe/impressoes/reservar', { agente: idAgente(), ilhas: true, documentos: 5 });
      } catch (err) {
        erroApi(err);
        return;
      }
      if (estado.conexao !== 'online') publicar({ conexao: 'online' });
      if (r?.restaurante?.nome) restaurante = r.restaurante.nome;
      const trabalhos = Array.isArray(r?.trabalhos) ? r.trabalhos : [];
      const novos = fila.adicionar(trabalhos);
      if (novos) info(`[impressão] ${novos} trabalho(s) novo(s) da API (${trabalhos.length} pendente(s))`);
      publicar();
      if (!(await processarFila())) return;
      // Veio cheio: pode haver mais depois do limite.
      if (!r.limite || trabalhos.length < r.limite) return;
    }
  }

  /** Um ciclo de cada vez; pedido durante um ciclo roda mais uma vez no fim. */
  function sincronizar() {
    if (!ativo) return Promise.resolve();
    if (rodando) {
      deNovo = true;
      return rodando;
    }
    rodando = (async () => {
      do {
        deNovo = false;
        try {
          await rodada();
        } catch (err) {
          log.error('[impressão] falha inesperada:', err);
        }
      } while (deNovo && ativo);
    })().finally(() => {
      rodando = null;
      publicar();
    });
    return rodando;
  }

  /** Roda `fn` sozinho: espera o ciclo atual e nenhum outro começa até acabar. */
  async function sozinho(fn) {
    while (rodando) await rodando;
    let resultado;
    rodando = (async () => {
      resultado = await fn();
    })().finally(() => {
      rodando = null;
    });
    await rodando;
    return resultado;
  }

  // ───────── Status da impressora (indicador) ─────────

  async function consultarStatus() {
    if (!ativo || rodando) return;
    let voltou = false;
    for (const d of [...destinos.values()]) {
      const s = await obterSaida(d);
      if (!s || !ativo || rodando) return;
      const r = await s.status();
      const antes = d.estado;
      d.estado = r.estado;
      d.mensagem = r.mensagem;
      // Papel trocado / impressora religada: imprime o que ficou parado.
      if (r.estado === 'ok' && antes !== 'ok' && (d.proximaEm || d.timer)) {
        liberar(d);
        voltou = true;
      }
    }
    publicar();
    if (voltou || (fila.tamanho() && [...destinos.values()].some((d) => d.estado === 'ok' && !d.proximaEm))) sincronizar();
  }

  function agendarStatus() {
    timers.clearTimeout(timerStatus);
    if (!ativo) return;
    timerStatus = timers.setTimeout(async () => {
      try {
        await consultarStatus();
      } catch (err) {
        log.warn(`[impressão] status: ${err.message}`);
      }
      agendarStatus();
    }, t.statusMs);
  }

  function agendarVarredura() {
    timers.clearTimeout(timerVarredura);
    if (!ativo) return;
    timerVarredura = timers.setTimeout(() => {
      if (heartbeat.online()) sincronizar();
      agendarVarredura();
    }, t.varreduraMs);
  }

  // ───────── Liga/desliga ─────────

  function iniciar() {
    cfg = configuracao();
    ativo = sessao && cfg.modo !== 'desligado';
    if (sessao) info(`[impressão] ${ativo ? 'ligado' : 'desligado'}: modo ${cfg.modo}${cfg.impressora ? `, "${cfg.impressora}"` : ''}, ${cfg.largura} colunas, ${cfg.tabela}`);
    if (!ativo) {
      publicar({ modo: cfg.modo, impressora: cfg.impressora, conexao: null, estado: 'desligado', mensagem: '' });
      return;
    }
    aplicarDestinos();
    publicar({ modo: cfg.modo, impressora: cfg.impressora, conexao: 'verificando', estado: 'verificando', mensagem: '' });
    // Impressoras da loja no servidor primeiro; depois o heartbeat (ao ver a API online, sincroniza).
    carregarDoServidor().finally(() => {
      if (!ativo) return;
      heartbeat.ligar();
      consultarStatus().catch(() => {});
      agendarStatus();
      agendarVarredura();
    });
  }

  function parar() {
    ativo = false;
    heartbeat.desligar();
    for (const d of destinos.values()) timers.clearTimeout(d.timer);
    destinos.clear();
    timers.clearTimeout(timerStatus);
    timers.clearTimeout(timerVarredura);
    fila.esvaziar();
  }

  /** Saída para o "Imprimir teste": a do formulário (ainda não salva) ou a principal de agora. */
  function saidaDeTeste(impressora) {
    if (impressora) return saidaDoServidor(impressora, cfg.modo === 'arquivo' ? 'arquivo' : 'impressora');
    return montarDestinos(cfg, doServidor).find((d) => d.chave === DESTINO_PRINCIPAL)?.cfg ?? null;
  }

  return {
    /** Depois do login. */
    ligar() {
      sessao = true;
      parar();
      iniciar();
    },
    /** Ao sair ou quando a sessão expira. */
    desligar() {
      sessao = false;
      parar();
      doServidor = null;
      // A próxima loja (ADMIN trocando de loja) diz o nome dela na primeira busca.
      restaurante = RESTAURANTE_PADRAO;
      publicar({ conexao: null, estado: 'desligado', mensagem: '' });
    },
    /** Configuração deste computador mudou. */
    reconfigurar() {
      parar();
      iniciar();
    },
    /** As impressoras da loja mudaram no servidor (`impressoras:atualizadas`). */
    async aoImpressorasAtualizadas() {
      if (!ativo) return;
      await carregarDoServidor();
      publicar();
      sincronizar();
    },
    aoImpressaoNova: () => sincronizar(),
    aoReconectar: () => {
      if (ativo) carregarDoServidor().finally(() => sincronizar());
      return sincronizar();
    },
    sincronizar,
    status: () => estado,
    /** Impressoras da loja como o agente as conhece agora (null = não leu do servidor). */
    impressorasDoServidor: () => doServidor,

    /**
     * Botão "Imprimir na principal" do aviso de ilha offline: os documentos pendentes da ilha
     * saem na principal com o destaque e deixam a fila da ilha (não saem de novo quando ela
     * voltar). Roda sozinho: nenhum ciclo imprime na ilha no meio da troca.
     */
    async imprimirIlhaNaPrincipal(ilhaId) {
      if (!ativo) throw new Error('Este computador não está imprimindo');
      const ids = await sozinho(async () => {
        const r = await api.requisitar('POST', `/equipe/impressoes/ilhas/${ilhaId}/na-principal`, { agente: idAgente() });
        const lista = Array.isArray(r?.ids) ? r.ids : [];
        fila.marcarNaPrincipal(lista);
        // Os que a fila ainda não tinha (outro ciclo os trará) já vêm marcados da API.
        info(`[impressão] ${lista.length} documento(s) da ilha ${ilhaId} mandados para a principal`);
        return lista;
      });
      publicar();
      sincronizar();
      return { quantidade: ids.length };
    },

    /**
     * Cupom de teste direto na saída (não passa pela API).
     * @param {object} [impressora] a do formulário (tipo, nomeWindows, ip, porta, largura…); sem ela, a principal
     * @param {{ ilha?: string }} [opcoes] nome da ilha (o teste sai com "ILHA: <nome>")
     */
    async testar(impressora = null, { ilha = null } = {}) {
      cfg = configuracao();
      if (!impressora && cfg.modo === 'desligado') throw new Error('Escolha a impressora (ou o modo teste) e salve antes de testar');
      const saidaCfg = saidaDeTeste(impressora);
      if (!saidaCfg) throw new Error('Impressora principal não configurada');
      await rodando; // não mistura com a fila
      let s;
      try {
        s = await criarSaida(saidaCfg);
      } catch (err) {
        throw new Error(err.message || 'Impressora indisponível');
      }
      try {
        await s.imprimir(documento(trabalhoDeTeste(new Date(), { ilha }), saidaCfg));
        const alvo = saidaCfg.tipo === 'REDE' ? `${saidaCfg.ip}:${saidaCfg.porta}` : saidaCfg.impressora;
        info(`[impressão] cupom de teste enviado (${saidaCfg.modo}${alvo ? `, "${alvo}"` : ''}${ilha ? `, ilha ${ilha}` : ''})`);
      } catch (err) {
        log.warn(`[impressão] cupom de teste falhou: ${err.message}`);
        if (err instanceof ErroImpressora && !impressora) {
          const d = destinos.get(DESTINO_PRINCIPAL);
          if (d) estadoDoDestino(d, err.estado, err.message);
        }
        throw err;
      }
      return { ok: true };
    },
  };
}
