/**
 * Insumos do dia: a loja informa todo dia o estoque de alguns insumos (pão de lanche, massa de
 * pizza). Enquanto não informa, os produtos que usam o insumo ficam BLOQUEADOS em todos os
 * canais (app, site, PDV e garçom), para não vender o que não existe.
 *
 * - Pendente = insumo com `informarTodoDia`, usado por algum produto do TURNO ATIVO (ativo,
 *   categoria ativa e "disponível hoje") e sem informe na data de referência. Sem turno ativo,
 *   nada fica pendente (o estoque continua barrando quando zera).
 * - Data de referência = dia operacional (virada da loja, lib/fuso.diaOperacional) do instante
 *   em que o turno ativo começou; fora de turno, o dia operacional de agora. Assim o turno que
 *   passa da meia-noite fica no dia em que começou, a sobra contada às 00:30 depois dele não
 *   vale para o dia seguinte e dois turnos do mesmo dia operacional perguntam uma vez só.
 * - Bloqueado = o produto usa (ficha técnica, ProdutoInsumo) algum insumo pendente, seja de
 *   qual turno for. Calculado sempre no servidor, a cada requisição (sem cache).
 * - Informe: SUBSTITUIR (contagem: o estoque passa a ser a quantidade) ou SOMAR (chegou mais).
 *   Cada um grava InformeInsumo e o histórico (MovimentacaoEstoque AJUSTE/ENTRADA).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { diaOperacional, paraCampoData } from '../lib/fuso.js';
import { aoEmitirParaEquipe, avisarCardapioAtualizado } from '../lib/eventos.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import * as lojaRepo from '../repositories/loja.repository.js';
import { horaViradaDe } from './diaOperacional.service.js';
import { calcularTurnoAtivoComInicio } from './turno.service.js';

export const TIPOS_INFORME = ['SUBSTITUIR', 'SOMAR'];
export const MOTIVO_INFORME = 'Informe do dia';
/** Começo de turno não gera evento: a rotina confere as pendências a cada minuto. */
export const INTERVALO_MONITOR_MS = 60_000;

// ───────── Regras puras ─────────

/**
 * Data de referência "YYYY-MM-DD": dia operacional do início do turno ativo; sem turno ativo,
 * o dia operacional de agora.
 * @param {{ inicioEm: Date } | null} ativo de calcularTurnoAtivoComInicio
 */
export function dataDeReferencia(ativo, agora, horaVirada) {
  return diaOperacional(ativo ? ativo.inicioEm : agora, horaVirada);
}

/** Estoque depois do informe (inteiro >= 0). */
export function estoqueDepois(antes, tipo, quantidade) {
  if (tipo === 'SUBSTITUIR') return quantidade;
  if (tipo === 'SOMAR') return antes + quantidade;
  throw new Error(`Tipo de informe inválido: ${tipo}`);
}

/**
 * Pendências a partir dos usos (insumo marcado × produto do turno ativo) e dos insumos já
 * informados na data. Em ordem de nome.
 * @param {{ insumo: { id: number, nome: string, estoque: number }, produto: { id: number, nome: string } }[]} usos
 * @param {Iterable<number>} informados ids com informe na data
 * @returns {{ id: number, nome: string, estoque: number, produtos: { id: number, nome: string }[] }[]}
 */
export function calcularPendencias(usos, informados) {
  const feitos = new Set(informados);
  const porInsumo = new Map();
  for (const { insumo, produto } of usos) {
    if (feitos.has(insumo.id)) continue;
    const p = porInsumo.get(insumo.id) ?? { id: insumo.id, nome: insumo.nome, estoque: insumo.estoque, produtos: [] };
    if (!p.produtos.some((x) => x.id === produto.id)) p.produtos.push({ id: produto.id, nome: produto.nome });
    porInsumo.set(insumo.id, p);
  }
  const lista = [...porInsumo.values()];
  for (const p of lista) p.produtos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/**
 * Insumos pendentes que o produto usa (`[]` = livre).
 * @param {{ insumos: { insumoId: number }[] }} produto
 * @param {{ id: number, nome: string }[]} pendentes
 */
export function bloqueioDoProduto(produto, pendentes) {
  if (!pendentes.length) return [];
  const usa = new Set((produto.insumos ?? []).map((pi) => pi.insumoId));
  return pendentes.filter((i) => usa.has(i.id)).map((i) => ({ id: i.id, nome: i.nome }));
}

const listaDeNomes = (nomes) =>
  nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}`;

/**
 * 409 INSUMO_PENDENTE. Cliente: "indisponível agora"; equipe: qual insumo informar.
 * @param {{ produtoId: number, nome: string, insumos: { id: number, nome: string }[] }[]} bloqueados
 */
export function erroInsumoPendente(bloqueados, { cliente = false } = {}) {
  const produtos = bloqueados.map((b) => b.nome);
  const insumos = [...new Set(bloqueados.flatMap((b) => b.insumos.map((i) => i.nome)))];
  const mensagem = cliente
    ? `Indisponível agora: ${listaDeNomes(produtos)}. Remova do pedido para continuar.`
    : `Bloqueado até informar o estoque de hoje de ${listaDeNomes(insumos)}: ${listaDeNomes(produtos)}.`;
  return new ErroHttp(409, mensagem, { codigo: 'INSUMO_PENDENTE', detalhes: bloqueados });
}

/** Produtos (sem repetir) bloqueados, no formato dos `detalhes` do 409. */
export function produtosBloqueados(produtos, pendentes) {
  const vistos = new Set();
  const lista = [];
  for (const p of produtos) {
    if (vistos.has(p.id)) continue;
    vistos.add(p.id);
    const insumos = bloqueioDoProduto(p, pendentes);
    if (insumos.length) lista.push({ produtoId: p.id, nome: p.nome, insumos });
  }
  return lista;
}

// ───────── Banco ─────────

async function turnoEData(lojaId, agora, db) {
  const [turnos, loja] = await Promise.all([turnoRepo.listarAtivosComHorarios(lojaId, db), lojaRepo.buscarPorId(lojaId, db)]);
  const ativo = calcularTurnoAtivoComInicio(turnos, agora, loja);
  return { ativo, dataRef: dataDeReferencia(ativo, agora, horaViradaDe(loja)) };
}

/**
 * Situação da loja agora: turno ativo, data de referência e insumos pendentes.
 * @returns {Promise<{ turno: { id: number, nome: string } | null, dataRef: string,
 *   pendentes: { id: number, nome: string, estoque: number, produtos: { id: number, nome: string }[] }[] }>}
 */
export async function situacaoDaLoja(lojaId, agora = new Date(), db = prisma) {
  const { ativo, dataRef } = await turnoEData(lojaId, agora, db);
  if (!ativo) return { turno: null, dataRef, pendentes: [] };
  const usos = await db.produtoInsumo.findMany({
    where: {
      insumo: { lojaId, informarTodoDia: true },
      produto: {
        lojaId,
        ativo: true,
        disponivelHoje: true,
        categoria: { ativo: true },
        turnos: { some: { turnoId: ativo.turno.id } },
      },
    },
    select: {
      insumo: { select: { id: true, nome: true, estoque: true } },
      produto: { select: { id: true, nome: true } },
    },
  });
  if (!usos.length) return { turno: ativo.turno, dataRef, pendentes: [] };
  const informados = await db.informeInsumo.findMany({
    where: { lojaId, dataRef: paraCampoData(dataRef), insumoId: { in: [...new Set(usos.map((u) => u.insumo.id))] } },
    select: { insumoId: true },
    distinct: ['insumoId'],
  });
  return { turno: ativo.turno, dataRef, pendentes: calcularPendencias(usos, informados.map((i) => i.insumoId)) };
}

/**
 * Para as telas (PDV e retaguarda): a situação de agora e TODOS os insumos com "Informar todo dia"
 * da loja (`marcados`, em ordem de nome, com `pendente`), para a atualização no meio do turno.
 * Fica fora de `situacaoDaLoja` (cardápios, bloqueio e rotina não precisam da lista).
 * @returns {Promise<Awaited<ReturnType<typeof situacaoDaLoja>> & {
 *   marcados: { id: number, nome: string, estoque: number, pendente: boolean }[] }>}
 */
export async function situacaoParaTela(lojaId, agora = new Date(), db = prisma) {
  const [situacao, insumos] = await Promise.all([
    situacaoDaLoja(lojaId, agora, db),
    db.insumo.findMany({ where: { lojaId, informarTodoDia: true }, select: { id: true, nome: true, estoque: true } }),
  ]);
  return { ...situacao, marcados: listarMarcados(insumos, situacao.pendentes) };
}

/** Insumos marcados em ordem de nome, com `pendente` (está na lista de pendências agora). */
export function listarMarcados(insumos, pendentes) {
  const ids = new Set(pendentes.map((p) => p.id));
  return insumos
    .map((i) => ({ id: i.id, nome: i.nome, estoque: i.estoque, pendente: ids.has(i.id) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/**
 * Recusa (409 INSUMO_PENDENTE) a venda de produtos bloqueados. Lê do banco na hora (nunca de
 * cache). `produtos` = linhas com `{ id, nome, insumos: [{ insumoId }] }`.
 */
export async function conferirSemPendencia(db, lojaId, produtos, agora, { cliente = false } = {}) {
  if (!produtos.some((p) => p.insumos?.length)) return;
  const { pendentes } = await situacaoDaLoja(lojaId, agora, db);
  const bloqueados = produtosBloqueados(produtos, pendentes);
  if (bloqueados.length) throw erroInsumoPendente(bloqueados, { cliente });
}

/**
 * Registra os informes dentro da transação de quem chama: insumos da loja travados em ordem de
 * id (a mesma da baixa: sem deadlock), estoque novo, InformeInsumo e o histórico.
 * Insumo de outra loja ou inexistente = 422 INSUMO_INVALIDO (nada gravado).
 * @param {{ insumoId: number, tipo: 'SUBSTITUIR' | 'SOMAR', quantidade: number }[]} informes (insumos sem repetir)
 */
export async function informarNaTransacao(tx, lojaId, informes, { usuarioId = null, agora = new Date() } = {}) {
  for (const i of informes) {
    if (!TIPOS_INFORME.includes(i.tipo)) throw new ErroHttp(400, 'Escolha substituir ou somar', { codigo: 'VALIDACAO' });
    if (!Number.isInteger(i.quantidade) || i.quantidade < 0) {
      throw new ErroHttp(400, 'A quantidade precisa ser um número inteiro maior ou igual a zero', { codigo: 'VALIDACAO' });
    }
  }
  const ids = [...new Set(informes.map((i) => i.insumoId))].sort((a, b) => a - b);
  const travados = await tx.$queryRaw`
    SELECT "id", "nome", "estoque" FROM "Insumo"
    WHERE "lojaId" = ${lojaId} AND "id" IN (${Prisma.join(ids)})
    ORDER BY "id" FOR UPDATE`;
  if (travados.length !== ids.length) {
    throw new ErroHttp(422, 'Insumo não encontrado nesta loja', {
      codigo: 'INSUMO_INVALIDO',
      detalhes: ids.filter((id) => !travados.some((t) => t.id === id)),
    });
  }
  const { dataRef } = await turnoEData(lojaId, agora, tx);
  const porId = new Map(informes.map((i) => [i.insumoId, i]));
  const gravados = [];
  for (const atual of travados) {
    const { tipo, quantidade } = porId.get(atual.id);
    const depois = estoqueDepois(atual.estoque, tipo, quantidade);
    if (depois !== atual.estoque) {
      await tx.insumo.update({ where: { id: atual.id }, data: { estoque: depois } });
      await tx.movimentacaoEstoque.create({
        data: {
          tipo: tipo === 'SOMAR' ? 'ENTRADA' : 'AJUSTE',
          insumoId: atual.id,
          quantidade: depois - atual.estoque,
          motivo: MOTIVO_INFORME,
          usuarioId,
        },
      });
    }
    const informe = await tx.informeInsumo.create({
      data: {
        lojaId,
        insumoId: atual.id,
        dataRef: paraCampoData(dataRef),
        tipo,
        quantidade,
        estoqueAntes: atual.estoque,
        estoqueDepois: depois,
        usuarioId,
        criadoEm: agora,
      },
      select: { id: true },
    });
    gravados.push({ id: informe.id, insumoId: atual.id, nome: atual.nome, tipo, quantidade, estoqueAntes: atual.estoque, estoqueDepois: depois });
  }
  return { dataRef, informes: gravados };
}

/**
 * Registra os informes (vários insumos de uma vez), avisa a loja em tempo real e devolve a
 * situação de agora. Serve para a pendência do dia e para a atualização no meio do turno.
 */
export async function registrarInformes(lojaId, informes, { usuarioId = null, agora = new Date() } = {}) {
  const r = await prisma.$transaction((tx) => informarNaTransacao(tx, lojaId, informes, { usuarioId, agora }), {
    maxWait: 10_000,
    timeout: 15_000,
  });
  avisarCardapioAtualizado(lojaId, 'insumos');
  const { turno, pendentes, marcados } = await situacaoParaTela(lojaId, agora);
  return { dataRef: r.dataRef, informes: r.informes, turno, pendentes, marcados };
}

// ───────── Aviso em tempo real quando uma pendência começa ─────────

const chaveDas = (pendentes) => pendentes.map((p) => p.id).sort((a, b) => a - b).join(',');

/**
 * Confere as pendências das lojas e emite `cardapio:atualizado` (origem `insumos`) quando o
 * conjunto muda. Começo de turno: a rotina de 1 minuto. Mudança na retaguarda (disponível hoje,
 * ficha técnica, turnos, "informar todo dia"…): na hora, pelo próprio `cardapio:atualizado`.
 * O último conjunto fica na memória (reiniciar a API pode reemitir: inofensivo).
 * @returns {{ parar: () => void, conferirLoja: (lojaId: number) => Promise<void>, conferirTodas: () => Promise<void> }}
 */
export function iniciarMonitorDePendencias({ intervaloMs = INTERVALO_MONITOR_MS, relogio = () => new Date(), log = console, rotina = true } = {}) {
  const ultimo = new Map();
  const filas = new Map();

  const conferir = async (lojaId, { emitir }) => {
    const { pendentes } = await situacaoDaLoja(lojaId, relogio());
    const chave = chaveDas(pendentes);
    const antes = ultimo.get(lojaId);
    ultimo.set(lojaId, chave);
    if (emitir && antes !== chave && (antes !== undefined || chave !== '')) avisarCardapioAtualizado(lojaId, 'insumos');
  };
  // Uma conferência por loja de cada vez, na ordem em que foram pedidas.
  const conferirLoja = (lojaId, { emitir = true } = {}) => {
    const proxima = (filas.get(lojaId) ?? Promise.resolve())
      .then(() => conferir(lojaId, { emitir }))
      .catch((err) => log.warn(`[insumos] conferência da loja ${lojaId} falhou: ${err.message}`));
    filas.set(lojaId, proxima);
    return proxima;
  };
  const conferirTodas = async () => {
    const lojas = await prisma.insumo.findMany({ where: { informarTodoDia: true }, select: { lojaId: true }, distinct: ['lojaId'] });
    const comMarcado = new Set(lojas.map((l) => l.lojaId));
    // Loja que deixou de ter insumo marcado: confere uma última vez (as pendências somem).
    for (const lojaId of ultimo.keys()) if (!comMarcado.has(lojaId)) comMarcado.add(lojaId);
    for (const lojaId of comMarcado) await conferirLoja(lojaId);
  };

  const pararEscuta = aoEmitirParaEquipe((evento, dados, lojaId) => {
    if (evento !== 'cardapio:atualizado') return;
    // O próprio aviso (informe ou pendência): só atualiza a memória, sem emitir de novo.
    conferirLoja(lojaId, { emitir: dados?.origem !== 'insumos' });
  });

  let inicial = null;
  let timer = null;
  if (rotina) {
    const rodar = () => conferirTodas().catch((err) => log.warn(`[insumos] rotina falhou: ${err.message}`));
    inicial = setTimeout(rodar, 5_000);
    inicial.unref?.();
    timer = setInterval(rodar, intervaloMs);
    timer.unref?.();
  }
  return {
    parar() {
      pararEscuta();
      if (inicial) clearTimeout(inicial);
      if (timer) clearInterval(timer);
    },
    conferirLoja,
    conferirTodas,
  };
}
