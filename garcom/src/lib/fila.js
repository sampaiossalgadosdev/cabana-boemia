/**
 * Fila de envios do celular (lógica pura, testada com node:test).
 *
 * Cada envio (abrir comanda ou lançar itens) leva um id gerado no celular (UUID): a API grava o id
 * e, se receber o mesmo de novo, devolve o resultado original sem lançar nem baixar estoque outra
 * vez. Por isso o reenvio é sempre seguro.
 *
 * - Envia em ORDEM (do mais antigo para o mais novo). Falha de rede, 5xx, 408 e 429 = tenta de novo
 *   o MESMO envio depois de uma espera crescente (2 s, 4 s, 8 s… até 60 s), sem passar à frente
 *   dele (a comanda aberta offline sempre chega antes dos itens dela).
 * - Recusa da API (4xx: produto esgotado, comanda finalizada, sem permissão, recurso desligado…) =
 *   o envio fica RECUSADO com o motivo e a fila segue; nunca tenta sozinho para sempre. O garçom
 *   escolhe "Tentar de novo" (outro id) ou "Descartar".
 * - Lançamento aceito em parte (linhas esgotadas): sai da fila e as linhas recusadas viram um
 *   registro RECUSADO com o motivo de cada uma.
 * - Abertura recusada: os lançamentos daquela comanda também ficam recusados ("a comanda não foi
 *   aberta").
 * - Cada envio guarda o AUTOR (quem estava logado). Só vão os envios de quem está logado agora: se a
 *   sessão expirar e outra pessoa entrar no mesmo celular, os envios da anterior ficam parados
 *   ("N envios pendentes de Ana": entrar como Ana para enviar, ou descartar), nunca vão no nome errado.
 *   Envio sem autor (fila de antes desta regra) vale como de quem está logado.
 */

import { pizzaParaApi } from './pizza.js';

export const PENDENTE = 'PENDENTE';
export const RECUSADO = 'RECUSADO';
export const ABRIR = 'ABRIR';
export const LANCAR = 'LANCAR';

export const ESPERA_INICIAL_MS = 2000;
export const ESPERA_MAXIMA_MS = 60_000;

/**
 * @typedef {{ produtoId: number, nome: string, precoCentavos: number, quantidade: number,
 *   observacao?: string | null, adicionais?: { adicionalId: number, nome: string, precoCentavos: number, quantidade: number }[],
 *   motivo?: string }} ItemDoEnvio
 * @typedef {{ id: number, nome: string, email?: string }} Autor
 * @typedef {{ id: string, tipo: 'ABRIR' | 'LANCAR', criadoEm: number, situacao: 'PENDENTE' | 'RECUSADO',
 *   autor?: Autor, tentativas: number, proximaTentativaEm: number, ultimoErro: string | null, motivo: string | null,
 *   dados: { nomeCliente?: string, mesaRotulo?: string | null, comandaId?: number, comandaIdEnvio?: string,
 *     nomeComanda?: string, itens?: ItemDoEnvio[] } }} Entrada
 */

/** @returns {Entrada} */
export function novaEntrada({ id, tipo, dados, agora, autor = null }) {
  return {
    id,
    tipo,
    dados,
    criadoEm: agora,
    situacao: PENDENTE,
    ...(autor && { autor: { id: autor.id, nome: autor.nome, email: autor.email ?? null } }),
    tentativas: 0,
    proximaTentativaEm: 0,
    ultimoErro: null,
    motivo: null,
  };
}

/** O envio é de quem está logado? (sem autor = da fila antiga: vale como de quem está logado) */
export const ehDoUsuario = (e, usuarioId) => !e.autor || e.autor.id === usuarioId;

/**
 * O que fazer com o erro de um envio:
 * - 'repetir': sem resposta (rede, tempo esgotado), 5xx, 408 ou 429;
 * - 'sessao': 401 (renovar a sessão e repetir; o envio continua pendente);
 * - 'recusar': os demais 4xx (a API recusou: não adianta repetir igual).
 */
export function classificarErro(err) {
  const status = err?.status;
  if (status == null || status === 0) return 'repetir';
  if (status === 401) return 'sessao';
  if (status === 408 || status === 429 || status >= 500) return 'repetir';
  return 'recusar';
}

/** Espera antes da tentativa seguinte: 2 s, 4 s, 8 s… até 60 s. */
export function esperaDoBackoff(tentativas) {
  return Math.min(ESPERA_MAXIMA_MS, ESPERA_INICIAL_MS * 2 ** Math.max(0, tentativas - 1));
}

export const ordenar = (fila) => [...fila].sort((a, b) => a.criadoEm - b.criadoEm || (a.id < b.id ? -1 : 1));

/**
 * O próximo a enviar: o pendente mais antigo DE QUEM ESTÁ LOGADO (`usuarioId`; sem usuário, nenhum).
 * Se ele ainda está esperando o backoff, ninguém vai (a ordem nunca é furada). null = nada agora.
 */
export function proximaParaEnviar(fila, agora, usuarioId) {
  if (usuarioId == null) return null;
  const primeiro = ordenar(fila).find((e) => e.situacao === PENDENTE && ehDoUsuario(e, usuarioId));
  if (!primeiro || primeiro.proximaTentativaEm > agora) return null;
  return primeiro;
}

/** Quando o próximo envio pendente de quem está logado pode ir (timer); null = nenhum. */
export function proximoHorario(fila, usuarioId) {
  if (usuarioId == null) return null;
  const primeiro = ordenar(fila).find((e) => e.situacao === PENDENTE && ehDoUsuario(e, usuarioId));
  return primeiro ? primeiro.proximaTentativaEm : null;
}

const semEntrada = (fila, id) => fila.filter((e) => e.id !== id);
const trocar = (fila, id, fn) => fila.map((e) => (e.id === id ? fn(e) : e));

/** Os lançamentos que dependem da comanda aberta por este envio (comanda aberta offline). */
const dependentes = (fila, idAbertura) => fila.filter((e) => e.tipo === LANCAR && e.dados.comandaIdEnvio === idAbertura);

/** Falha temporária (rede, servidor): o mesmo envio de novo depois da espera. */
export function aposFalhaTemporaria(fila, id, err, agora) {
  return trocar(fila, id, (e) => {
    const tentativas = e.tentativas + 1;
    return { ...e, tentativas, proximaTentativaEm: agora + esperaDoBackoff(tentativas), ultimoErro: err?.message ?? 'Sem conexão' };
  });
}

/** Itens com o motivo de cada recusa (resultado do lançamento: `recusados` com o índice da linha). */
function itensRecusados(itens, recusados) {
  return recusados.map((r) => ({ ...itens[r.indice], motivo: r.motivo }));
}

/**
 * A API recusou o envio: fica RECUSADO com o motivo (e, se era a abertura, os lançamentos da comanda
 * também). Lote todo recusado (LOTE_RECUSADO) traz o motivo de cada item.
 */
export function aposRecusa(fila, id, err) {
  const entrada = fila.find((e) => e.id === id);
  if (!entrada) return fila;
  const motivo = err?.message || 'Recusado pelo servidor';
  const recusados = err?.codigo === 'LOTE_RECUSADO' ? err?.detalhes?.envio?.recusados : null;
  let nova = trocar(fila, id, (e) => ({
    ...e,
    situacao: RECUSADO,
    motivo,
    codigo: err?.codigo ?? null,
    ...(recusados && { dados: { ...e.dados, itens: itensRecusados(e.dados.itens, recusados) } }),
  }));
  if (entrada.tipo === ABRIR) {
    const ids = new Set(dependentes(fila, id).map((e) => e.id));
    nova = nova.map((e) =>
      ids.has(e.id) ? { ...e, situacao: RECUSADO, motivo: `A comanda não foi aberta: ${motivo}`, codigo: 'COMANDA_NAO_ABERTA' } : e,
    );
  }
  return nova;
}

/**
 * A API aceitou: o envio sai da fila. Lançamento com linhas recusadas: elas ficam num registro
 * RECUSADO novo (id novo), com o motivo de cada uma.
 * @param {() => string} gerarId
 */
export function aposSucesso(fila, id, resposta, { gerarId, agora }) {
  const entrada = fila.find((e) => e.id === id);
  let nova = semEntrada(fila, id);
  const recusados = entrada?.tipo === LANCAR ? resposta?.envio?.recusados ?? [] : [];
  if (entrada && recusados.length) {
    nova = [
      ...nova,
      {
        ...entrada,
        id: gerarId(),
        situacao: RECUSADO,
        criadoEm: agora,
        motivo: recusados.length === 1 ? recusados[0].motivo : 'Alguns itens foram recusados',
        codigo: 'ITENS_RECUSADOS',
        // Já com o id da comanda do servidor (a abertura offline já foi aceita).
        dados: {
          ...entrada.dados,
          comandaId: resposta?.comanda?.id ?? entrada.dados.comandaId,
          comandaIdEnvio: undefined,
          itens: itensRecusados(entrada.dados.itens, recusados),
        },
      },
    ];
  }
  return nova;
}

/**
 * "Tentar de novo" um recusado: volta ao fim da fila com OUTRO id (o id antigo, na API, devolveria a
 * mesma recusa). Abertura: os lançamentos dela também voltam, apontando para o id novo.
 */
export function tentarDeNovo(fila, id, { gerarId, agora }) {
  const entrada = fila.find((e) => e.id === id && e.situacao === RECUSADO);
  if (!entrada) return fila;
  const novoId = gerarId();
  const limpo = (e, extra = {}) => ({
    ...e,
    ...extra,
    situacao: PENDENTE,
    tentativas: 0,
    proximaTentativaEm: 0,
    ultimoErro: null,
    motivo: null,
    codigo: null,
    dados: { ...e.dados, ...extra.dados, itens: e.dados.itens?.map(({ motivo, ...i }) => i) },
  });
  let nova = trocar(fila, id, (e) => limpo(e, { id: novoId, criadoEm: agora }));
  if (entrada.tipo === ABRIR) {
    let passo = 1;
    nova = nova.map((e) =>
      e.tipo === LANCAR && e.dados.comandaIdEnvio === id
        ? limpo(e, { id: gerarId(), criadoEm: agora + passo++, dados: { comandaIdEnvio: novoId } })
        : e,
    );
  }
  return nova;
}

/** "Descartar" um recusado (abertura: os lançamentos dela vão junto). */
export function descartar(fila, id) {
  const entrada = fila.find((e) => e.id === id);
  if (!entrada || entrada.situacao !== RECUSADO) return fila;
  const fora = new Set([id, ...(entrada.tipo === ABRIR ? dependentes(fila, id).map((e) => e.id) : [])]);
  return fila.filter((e) => !fora.has(e.id));
}

// ───────── O que a tela mostra ─────────

/** Chave da comanda na tela: `c:<id do servidor>` ou `e:<id do envio>` (aberta offline). */
export const chaveDaComanda = ({ comandaId, comandaIdEnvio }) => (comandaId ? `c:${comandaId}` : `e:${comandaIdEnvio}`);

/**
 * Envios de uma comanda (pendentes e recusados), na ordem. `idAbertura`: o envio que abriu a
 * comanda pelo celular, se houver (os lançamentos feitos antes de ela chegar ao servidor apontam
 * para ele).
 */
export function enviosDaComanda(fila, { comandaId = null, idAbertura = null, usuarioId }) {
  return ordenar(fila).filter(
    (e) =>
      e.tipo === LANCAR &&
      ehDoUsuario(e, usuarioId) &&
      ((comandaId && e.dados.comandaId === comandaId) || (idAbertura && e.dados.comandaIdEnvio === idAbertura)),
  );
}

/**
 * Comandas abertas neste celular que ainda não chegaram ao servidor (pendentes ou recusadas), de quem
 * está logado (as de outro usuário ficam fora: ninguém lança numa comanda que depende de um envio parado).
 */
export const comandasLocais = (fila, usuarioId) => ordenar(fila).filter((e) => e.tipo === ABRIR && ehDoUsuario(e, usuarioId));

/** Pendentes e recusados de quem está logado. */
export const pendentes = (fila, usuarioId) => fila.filter((e) => e.situacao === PENDENTE && ehDoUsuario(e, usuarioId));
export const recusados = (fila, usuarioId) => fila.filter((e) => e.situacao === RECUSADO && ehDoUsuario(e, usuarioId));

/** Envios pendentes de OUTROS usuários (sessão anterior neste celular), por autor: [{ autor, quantidade }]. */
export function pendentesDeOutros(fila, usuarioId) {
  const porAutor = new Map();
  for (const e of fila) {
    if (e.situacao !== PENDENTE || ehDoUsuario(e, usuarioId)) continue;
    const g = porAutor.get(e.autor.id) ?? { autor: e.autor, quantidade: 0 };
    g.quantidade += 1;
    porAutor.set(e.autor.id, g);
  }
  return [...porAutor.values()];
}

/** Tira da fila todos os envios (pendentes e recusados) de um autor. */
export const descartarDoAutor = (fila, autorId) => fila.filter((e) => e.autor?.id !== autorId);

/** Sair com "Descartar e sair": tira os envios de quem está logado (os de outros ficam). */
export const descartarDoUsuario = (fila, usuarioId) => fila.filter((e) => !ehDoUsuario(e, usuarioId));

/** Corpo da requisição de cada envio (só ids, quantidades e textos: preço nunca sai do celular). */
export function corpoDoEnvio(e) {
  if (e.tipo === ABRIR) return { idEnvio: e.id, nomeCliente: e.dados.nomeCliente, mesaRotulo: e.dados.mesaRotulo || null };
  return {
    idEnvio: e.id,
    ...(e.dados.comandaId ? { comandaId: e.dados.comandaId } : { comandaIdEnvio: e.dados.comandaIdEnvio }),
    itens: e.dados.itens.map((i) => ({
      produtoId: i.produtoId,
      quantidade: i.quantidade,
      observacao: i.observacao || null,
      ...(i.adicionais?.length && { adicionais: i.adicionais.map((a) => ({ adicionalId: a.adicionalId, quantidade: a.quantidade })) }),
      // Opção escolhida (ex.: Jarra): só o id; o preço é o da opção no banco.
      ...(i.opcao && { opcaoId: i.opcao.opcaoId }),
      // Outras escolhas: só os ids.
      ...(i.escolhas?.length && { escolhas: i.escolhas.map((e) => e.opcaoId) }),
      // Pizza: tamanho, sabores e borda (só ids; o preço do tamanho e da borda sai do banco).
      ...(i.pizza && { pizza: pizzaParaApi(i.pizza) }),
    })),
  };
}
