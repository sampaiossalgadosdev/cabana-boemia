/**
 * Onde o celular guarda o que não pode se perder (sobrevive a fechar o navegador ou a tela apagar):
 * - `fila`: os envios ainda não confirmados pela API e os recusados;
 * - `sacolas`: os itens escolhidos e ainda não enviados, por comanda;
 * - `kv`: o resto (cardápio e comandas da última vez, para abrir sem internet; comandas abertas
 *   offline que o servidor já aceitou).
 *
 * Duas implementações com a mesma interface: IndexedDB (o app) e memória (testes).
 * `atualizarFila(fn)` lê, aplica `fn` (pura, síncrona) e grava NUMA transação só: o sincronizador e
 * a tela nunca apagam o envio um do outro. `enfileirar` grava o envio e apaga a sacola juntos.
 */

const NOME_BANCO = 'taaki-garcom';
const VERSAO = 1;

/** @param {{ indexedDB?: IDBFactory, nome?: string }} [opcoes] */
export function criarArmazemIndexedDB({ indexedDB = globalThis.indexedDB, nome = NOME_BANCO } = {}) {
  let aberto = null;
  const banco = () => {
    aberto ??= new Promise((resolve, reject) => {
      const pedido = indexedDB.open(nome, VERSAO);
      pedido.onupgradeneeded = () => {
        const db = pedido.result;
        if (!db.objectStoreNames.contains('fila')) db.createObjectStore('fila', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('sacolas')) db.createObjectStore('sacolas', { keyPath: 'chave' });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'chave' });
      };
      pedido.onsuccess = () => resolve(pedido.result);
      pedido.onerror = () => reject(pedido.error);
    });
    return aberto;
  };

  /** Roda `fn(lojas)` numa transação e resolve com o que ela devolveu, depois do commit. */
  async function transacao(nomes, modo, fn) {
    const db = await banco();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(nomes, modo);
      const lojas = Object.fromEntries(nomes.map((n) => [n, tx.objectStore(n)]));
      let resultado;
      Promise.resolve(fn(lojas, tx))
        .then((r) => {
          resultado = r;
        })
        .catch((err) => {
          try {
            tx.abort();
          } catch {
            // já terminou
          }
          reject(err);
        });
      tx.oncomplete = () => resolve(resultado);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Transação cancelada'));
    });
  }

  const pedir = (req) =>
    new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

  return {
    listarFila: () => transacao(['fila'], 'readonly', ({ fila }) => pedir(fila.getAll())),

    atualizarFila: (fn) =>
      transacao(['fila'], 'readwrite', async ({ fila }) => {
        const antes = await pedir(fila.getAll());
        const depois = fn(antes);
        const ficam = new Set(depois.map((e) => e.id));
        for (const e of antes) if (!ficam.has(e.id)) fila.delete(e.id);
        for (const e of depois) fila.put(e);
        return depois;
      }),

    enfileirar: (entrada, { chaveSacola = null } = {}) =>
      transacao(['fila', 'sacolas'], 'readwrite', ({ fila, sacolas }) => {
        fila.put(entrada);
        if (chaveSacola) sacolas.delete(chaveSacola);
      }),

    lerSacola: async (chave) =>
      (await transacao(['sacolas'], 'readonly', ({ sacolas }) => pedir(sacolas.get(chave))))?.itens ?? [],

    gravarSacola: (chave, itens) =>
      transacao(['sacolas'], 'readwrite', ({ sacolas }) => {
        if (itens.length) sacolas.put({ chave, itens });
        else sacolas.delete(chave);
      }),

    /** Apaga as sacolas cuja chave começa com `prefixo` (as de um usuário: "<id>|"). */
    apagarSacolas: (prefixo) =>
      transacao(['sacolas'], 'readwrite', async ({ sacolas }) => {
        const chaves = await pedir(sacolas.getAllKeys());
        for (const k of chaves) if (String(k).startsWith(prefixo)) sacolas.delete(k);
      }),

    /** Apaga só estas chaves do kv (ex.: cardápio e comandas de outra loja). */
    esquecer: (chaves) =>
      transacao(['kv'], 'readwrite', ({ kv }) => {
        for (const k of chaves) kv.delete(k);
      }),

    /** A comanda aberta offline chegou ao servidor: a sacola dela passa para a chave nova. */
    moverSacola: (de, para) =>
      transacao(['sacolas'], 'readwrite', async ({ sacolas }) => {
        const velha = await pedir(sacolas.get(de));
        if (!velha) return;
        const nova = await pedir(sacolas.get(para));
        sacolas.put({ chave: para, itens: [...(nova?.itens ?? []), ...velha.itens] });
        sacolas.delete(de);
      }),

    ler: async (chave) => (await transacao(['kv'], 'readonly', ({ kv }) => pedir(kv.get(chave))))?.valor ?? null,

    gravar: (chave, valor) =>
      transacao(['kv'], 'readwrite', ({ kv }) => {
        kv.put({ chave, valor });
      }),

    /** Sair: apaga tudo do aparelho (envios pendentes inclusive; a tela confirma antes). */
    limpar: () =>
      transacao(['fila', 'sacolas', 'kv'], 'readwrite', ({ fila, sacolas, kv }) => {
        fila.clear();
        sacolas.clear();
        kv.clear();
      }),
  };
}

/** Mesma interface, em memória (testes; ou navegador sem IndexedDB: vale só enquanto a aba estiver aberta). */
export function criarArmazemMemoria() {
  let fila = [];
  const sacolas = new Map();
  const kv = new Map();
  const copia = (x) => structuredClone(x);
  return {
    listarFila: async () => copia(fila),
    atualizarFila: async (fn) => {
      fila = copia(fn(copia(fila)));
      return copia(fila);
    },
    enfileirar: async (entrada, { chaveSacola = null } = {}) => {
      fila = [...fila.filter((e) => e.id !== entrada.id), copia(entrada)];
      if (chaveSacola) sacolas.delete(chaveSacola);
    },
    lerSacola: async (chave) => copia(sacolas.get(chave) ?? []),
    gravarSacola: async (chave, itens) => {
      if (itens.length) sacolas.set(chave, copia(itens));
      else sacolas.delete(chave);
    },
    apagarSacolas: async (prefixo) => {
      for (const k of [...sacolas.keys()]) if (k.startsWith(prefixo)) sacolas.delete(k);
    },
    esquecer: async (chaves) => {
      for (const k of chaves) kv.delete(k);
    },
    moverSacola: async (de, para) => {
      if (!sacolas.has(de)) return;
      sacolas.set(para, [...(sacolas.get(para) ?? []), ...sacolas.get(de)]);
      sacolas.delete(de);
    },
    ler: async (chave) => (kv.has(chave) ? copia(kv.get(chave)) : null),
    gravar: async (chave, valor) => {
      kv.set(chave, copia(valor));
    },
    limpar: async () => {
      fila = [];
      sacolas.clear();
      kv.clear();
    },
  };
}
