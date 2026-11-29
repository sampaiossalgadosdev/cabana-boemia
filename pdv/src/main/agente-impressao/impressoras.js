/**
 * Saídas do agente. Todas têm a mesma forma:
 *   status(): Promise<{ estado: 'ok' | 'sem-papel' | 'erro' | 'offline', mensagem: string }>
 *   imprimir({ bytes, texto, nomeDocumento }): Promise<void>  (lança ErroImpressora)
 * `imprimir` só resolve depois que a impressora aceitou o trabalho; é isso
 * que libera a confirmação na API.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export class ErroImpressora extends Error {
  /** @param {'sem-papel' | 'erro' | 'offline'} estado */
  constructor(estado, mensagem) {
    super(mensagem);
    this.name = 'ErroImpressora';
    this.estado = estado;
  }
}

// ───────── Status do Windows (winspool) ─────────

/** PRINTER_INFO_2.Status */
export const PRINTER_STATUS = Object.freeze({
  PAUSED: 0x1,
  ERROR: 0x2,
  PAPER_JAM: 0x8,
  PAPER_OUT: 0x10,
  PAPER_PROBLEM: 0x40,
  OFFLINE: 0x80,
  OUTPUT_BIN_FULL: 0x800,
  NOT_AVAILABLE: 0x1000,
  NO_TONER: 0x40000,
  USER_INTERVENTION: 0x100000,
  OUT_OF_MEMORY: 0x200000,
  DOOR_OPEN: 0x400000,
  SERVER_UNKNOWN: 0x800000,
});
/** PRINTER_INFO_2.Attributes: "Usar impressora offline" (o Windows liga quando o USB some). */
export const PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x400;

/** JOB_INFO_1.Status */
export const JOB_STATUS = Object.freeze({
  PAUSED: 0x1,
  ERROR: 0x2,
  DELETING: 0x4,
  OFFLINE: 0x20,
  PAPEROUT: 0x40,
  PRINTED: 0x80,
  DELETED: 0x100,
  BLOCKED_DEVQ: 0x200,
  USER_INTERVENTION: 0x400,
  COMPLETE: 0x1000,
});

/**
 * Status da impressora → estado do indicador. "Sem papel" só aparece se o
 * driver informar; senão cai em "erro" (combinado com o dono).
 */
export function interpretarStatusImpressora({ status = 0, atributos = 0 } = {}) {
  const S = PRINTER_STATUS;
  if (status & (S.PAPER_OUT | S.PAPER_PROBLEM)) return { estado: 'sem-papel', mensagem: 'Sem papel' };
  if (atributos & PRINTER_ATTRIBUTE_WORK_OFFLINE || status & (S.OFFLINE | S.NOT_AVAILABLE | S.SERVER_UNKNOWN)) {
    return { estado: 'offline', mensagem: 'Impressora desligada ou desconectada' };
  }
  if (status & S.PAPER_JAM) return { estado: 'erro', mensagem: 'Papel enroscado' };
  if (status & S.DOOR_OPEN) return { estado: 'erro', mensagem: 'Tampa aberta' };
  if (status & S.PAUSED) return { estado: 'erro', mensagem: 'Impressora pausada no Windows' };
  if (status & (S.ERROR | S.USER_INTERVENTION | S.OUTPUT_BIN_FULL | S.NO_TONER | S.OUT_OF_MEMORY)) {
    return { estado: 'erro', mensagem: 'Erro na impressora' };
  }
  return { estado: 'ok', mensagem: 'Impressora OK' };
}

/** Status do trabalho no spooler → null (ainda andando), 'impresso' ou ErroImpressora. */
export function interpretarStatusJob(status) {
  const J = JOB_STATUS;
  if (status & J.PAPEROUT) return new ErroImpressora('sem-papel', 'Sem papel');
  if (status & J.OFFLINE) return new ErroImpressora('offline', 'Impressora desligada ou desconectada');
  if (status & (J.ERROR | J.BLOCKED_DEVQ | J.USER_INTERVENTION | J.DELETING | J.DELETED)) {
    return new ErroImpressora('erro', 'Erro na impressora');
  }
  if (status & (J.PRINTED | J.COMPLETE)) return 'impresso';
  return null;
}

// ───────── Impressora do Windows (RAW pelo spooler) ─────────

export const TEMPOS_SPOOLER = Object.freeze({ esperaMaxMs: 30_000, intervaloMs: 250 });

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @typedef {{
 *   estado(nome: string): { status: number, atributos: number },
 *   enviar(nome: string, documento: string, bytes: Uint8Array): number,
 *   job(nome: string, id: number): { status: number } | null,
 *   apagarJob(nome: string, id: number): void,
 * }} Spooler
 * @param {{ nome: string, spooler: Spooler, tempos?: Partial<typeof TEMPOS_SPOOLER> }} opcoes
 *   `spooler` = winspool.js (koffi) em produção; falso nos testes.
 */
export function criarImpressoraWindows({ nome, spooler, tempos = {} }) {
  const t = { ...TEMPOS_SPOOLER, ...tempos };

  async function status() {
    try {
      return interpretarStatusImpressora(spooler.estado(nome));
    } catch (err) {
      return { estado: 'erro', mensagem: err.message };
    }
  }

  function apagar(jobId) {
    try {
      spooler.apagarJob(nome, jobId);
    } catch {
      // já saiu da fila
    }
  }

  return {
    descricao: nome,
    status,

    /**
     * Envia RAW e espera o trabalho sair da fila do Windows sem erro. Em
     * erro ou demora, APAGA o trabalho da fila: senão ele sairia sozinho
     * quando a impressora voltasse, e o agente imprimiria de novo.
     */
    async imprimir({ bytes, nomeDocumento }) {
      const antes = await status();
      if (antes.estado !== 'ok') throw new ErroImpressora(antes.estado, antes.mensagem);

      let jobId;
      try {
        jobId = spooler.enviar(nome, nomeDocumento, bytes);
      } catch (err) {
        throw new ErroImpressora('erro', `Não foi possível enviar: ${err.message}`);
      }

      const limite = Date.now() + t.esperaMaxMs;
      for (;;) {
        let job;
        try {
          job = spooler.job(nome, jobId);
        } catch (err) {
          apagar(jobId);
          throw new ErroImpressora('erro', err.message);
        }
        if (!job) return; // saiu da fila do Windows: entregue à impressora
        const r = interpretarStatusJob(job.status);
        if (r === 'impresso') return;
        if (r instanceof ErroImpressora) {
          apagar(jobId);
          throw r;
        }
        if (Date.now() >= limite) {
          apagar(jobId);
          const agora = await status();
          throw agora.estado !== 'ok'
            ? new ErroImpressora(agora.estado, agora.mensagem)
            : new ErroImpressora('erro', 'A impressora não respondeu (trabalho parado na fila do Windows)');
        }
        await esperar(t.intervaloMs);
      }
    },
  };
}

// ───────── Impressora de rede (ESC/POS cru por TCP, porta 9100) ─────────

export const TEMPOS_REDE = Object.freeze({
  /** Desiste de conectar (impressora desligada, cabo fora, IP errado). */
  conectarMs: 4_000,
  /** Espera a resposta do DLE EOT; muitas impressoras não respondem: segue sem saber. */
  respostaMs: 800,
  /** Desiste de mandar o cupom (a impressora parou de receber no meio). */
  envioMs: 15_000,
  /** Depois de mandar tudo, espera a impressora fechar a conexão; sem isso, fecha o PDV. */
  fecharMs: 2_000,
});

const DLE_EOT = (n) => Uint8Array.of(0x10, 0x04, n);

/**
 * Resposta do DLE EOT (status em tempo real do ESC/POS) → problema ou null.
 * n = 2 (causa do offline): bit 2 tampa aberta, bit 5 parou por falta de papel, bit 6 erro.
 * n = 4 (sensor do rolo): bits 5 e 6 = papel acabou.
 */
export function interpretarStatusRede(offline, papel) {
  if (papel != null && papel & 0x60) return new ErroImpressora('sem-papel', 'Sem papel');
  if (offline != null && offline & 0x20) return new ErroImpressora('sem-papel', 'Sem papel');
  if (offline != null && offline & 0x04) return new ErroImpressora('erro', 'Tampa aberta');
  if (offline != null && offline & 0x40) return new ErroImpressora('erro', 'Erro na impressora');
  return null;
}

/**
 * Impressora Ethernet: abre a conexão, pergunta o estado (DLE EOT; se ela não responde,
 * imprime assim mesmo), manda os bytes e fecha. "Aceitou" = tudo entregue pela rede sem
 * erro (limite aceito pelo dono: papel acabando no meio de um cupom já entregue não é
 * detectado). Desligada/sem rede = 'offline'; o documento fica pendente e sai quando ela voltar.
 * @param {{ ip: string, porta?: number, tempos?: Partial<typeof TEMPOS_REDE>, rede?: { createConnection: typeof net.createConnection } }} opcoes
 */
export function criarImpressoraRede({ ip, porta = 9100, tempos = {}, rede = net }) {
  const t = { ...TEMPOS_REDE, ...tempos };
  const alvo = `${ip}:${porta}`;
  const semResposta = () => new ErroImpressora('offline', `Impressora de rede não responde (${alvo})`);

  function conectar() {
    return new Promise((resolve, reject) => {
      const s = rede.createConnection({ host: ip, port: porta });
      const fim = setTimeout(() => {
        s.destroy();
        reject(semResposta());
      }, t.conectarMs);
      s.once('connect', () => {
        clearTimeout(fim);
        s.removeAllListeners('error');
        resolve(s);
      });
      s.once('error', () => {
        clearTimeout(fim);
        s.destroy();
        reject(semResposta());
      });
    });
  }

  /** Bytes que a impressora mandou (respostas do DLE EOT), lidos um por pergunta. */
  function leitor(s) {
    const recebidos = [];
    let esperando = null;
    s.on('data', (buf) => {
      recebidos.push(...buf);
      esperando?.();
    });
    return async (n) => {
      s.write(DLE_EOT(n));
      if (!recebidos.length) {
        await new Promise((resolve) => {
          const fim = setTimeout(resolve, t.respostaMs);
          esperando = () => {
            clearTimeout(fim);
            resolve();
          };
        });
        esperando = null;
      }
      return recebidos.length ? recebidos.shift() : null;
    };
  }

  async function estadoNaConexao(s) {
    const perguntar = leitor(s);
    const offline = await perguntar(2);
    // Não respondeu à primeira: não pergunta de novo (não segura a fila).
    const papel = offline == null ? null : await perguntar(4);
    return interpretarStatusRede(offline, papel);
  }

  function fecharQuieto(s) {
    try {
      s.destroy();
    } catch {
      // já fechada
    }
  }

  return {
    descricao: alvo,

    async status() {
      let s;
      try {
        s = await conectar();
      } catch (err) {
        return { estado: err.estado, mensagem: err.message };
      }
      s.on('error', () => {});
      try {
        const problema = await estadoNaConexao(s);
        return problema ? { estado: problema.estado, mensagem: problema.message } : { estado: 'ok', mensagem: 'Impressora OK' };
      } finally {
        fecharQuieto(s);
      }
    },

    async imprimir({ bytes }) {
      const s = await conectar();
      let erroRede = null;
      s.on('error', (err) => {
        erroRede = err;
      });
      try {
        const problema = await estadoNaConexao(s);
        if (problema) throw problema;
        if (erroRede) throw semResposta();
        await new Promise((resolve, reject) => {
          const fim = setTimeout(() => reject(new ErroImpressora('offline', `A impressora de rede parou de receber (${alvo})`)), t.envioMs);
          s.once('error', () => {
            clearTimeout(fim);
            reject(new ErroImpressora('offline', `A conexão com a impressora caiu (${alvo})`));
          });
          // end() manda o resto e fecha o nosso lado; 'finish' = tudo entregue ao sistema.
          s.end(bytes, () => {
            clearTimeout(fim);
            resolve();
          });
        });
        // Dá tempo de a impressora receber e fechar a conexão (algumas não fecham: fecha o PDV).
        await new Promise((resolve) => {
          const fim = setTimeout(resolve, t.fecharMs);
          s.once('close', () => {
            clearTimeout(fim);
            resolve();
          });
        });
        // Erro DEPOIS de tudo entregue (ex.: a impressora derruba a conexão ao terminar) não
        // conta: tentar de novo poderia imprimir o cupom duas vezes.
      } finally {
        fecharQuieto(s);
      }
    },
  };
}

// ───────── Modo teste: arquivo .txt ─────────

const carimbo = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);

/** Grava cada cupom em `<pasta>/<data UTC>_<documento>.txt` (UTF-8). */
export function criarImpressoraArquivo({ pasta, agora = () => new Date() }) {
  return {
    descricao: pasta,
    status: async () => ({ estado: 'ok', mensagem: 'Modo teste: cupons em arquivo .txt' }),
    async imprimir({ texto, nomeDocumento }) {
      try {
        await fs.promises.mkdir(pasta, { recursive: true });
        const destino = path.join(pasta, `${carimbo(agora())}_${nomeDocumento.replace(/[^\w.-]+/g, '-')}.txt`);
        await fs.promises.writeFile(`${destino}.tmp`, texto, 'utf8');
        await fs.promises.rename(`${destino}.tmp`, destino);
      } catch (err) {
        throw new ErroImpressora('erro', `Não foi possível gravar o arquivo: ${err.message}`);
      }
    },
  };
}
