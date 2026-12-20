/**
 * Bairros: lista única da CIDADE (cadastrada pelo ADMIN) + ÁREA DE ENTREGA de
 * cada loja (bairro, taxa e ativo; editada pelo DONO na retaguarda).
 *
 * - O endereço do cliente aponta para o bairro da cidade e vale para qualquer loja.
 * - A taxa sai da área da loja do pedido; fora da área = 422 BAIRRO_FORA_DA_AREA.
 * - Não se exclui (endereços e pedidos apontam para o bairro): desativa-se.
 *   Bairro desativado na cidade = nenhuma loja entrega lá; área desativada = só aquela loja.
 * - A taxa vale para pedidos novos (o pedido grava o snapshot).
 * - TABELA DO TAAKI (lojas com entregador do Taaki, `modoEntrega` PLATAFORMA): a loja entrega com a
 *   taxa do Taaki (do ADMIN) e a área própria dela é ignorada. Vale no app, no site e no PDV. A taxa
 *   é a PADRÃO DA CIDADE (`ConfiguracaoPlataforma.taxaTaakiPadraoCentavos`) em todo bairro da
 *   cidade, menos onde há EXCEÇÃO (`TaxaBairroTaaki`: ex.: Vila Rural R$ 5; exceção inativa = o Taaki
 *   não entrega lá). Entrada de outra cidade só com exceção. Regra única: `taxaTaakiDoBairro`.
 * - LOCAL DA LOJA (`Bairro.lojaId`): criado pela loja com motoboy próprio ("Outro local"); só ela vê
 *   e usa. Nunca entra na tabela do Taaki nem nas opções das outras lojas.
 * - TAXA POR TURNO (área própria; `TaxaTurno`): o bairro pode ter outra taxa num turno (ex.: grátis
 *   na cidade no almoço). Vale o turno ativo; encomenda = o turno do horário marcado; sem turno = a
 *   taxa da área. Não vale na tabela do Taaki.
 */
import { ErroHttp, ehDuplicado, ehInexistente } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as bairroRepo from '../repositories/bairro.repository.js';
import { chamaTaakiSobDemanda, modoDoPedido } from '@restaurante/shared/hibrido';
import { nomeParaCliente } from '@restaurante/shared/outraCidade';
import * as lojaRepo from '../repositories/loja.repository.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import { prisma } from '../lib/prisma.js';
import { calcularTurnoAtivo } from './turno.service.js';
import { paraBusca } from '../lib/texto.js';

/** A loja usa a tabela de bairros do Taaki? (entregador do Taaki) */
export const usaTabelaTaaki = (modoEntrega) => modoEntrega === 'PLATAFORMA';

/** O bairro é da cidade (vale para todas as lojas) ou de uma loja só? */
const daCidade = (bairro) => bairro.lojaId == null;

/** A loja pode usar o bairro: da cidade ou um local dela. */
const visivelPara = (bairro, lojaId) => daCidade(bairro) || bairro.lojaId === lojaId;

/**
 * Função pura, a REGRA ÚNICA da taxa do Taaki: centavos, ou null = o Taaki não entrega lá.
 * Bairro inativo ou local de loja = null; exceção da tabela vale primeiro (inativa = null); sem
 * exceção, a taxa padrão da cidade (nunca na entrada de outra cidade).
 * @param {{ ativo: boolean, outraCidade?: boolean, lojaId?: number | null,
 *   taxaTaaki?: { taxaCentavos: number, ativo: boolean } | null } | null} bairro
 * @param {number | null | undefined} padraoCentavos
 */
export function taxaTaakiDoBairro(bairro, padraoCentavos) {
  if (!bairro?.ativo || !daCidade(bairro)) return null;
  if (bairro.taxaTaaki) return bairro.taxaTaaki.ativo ? bairro.taxaTaaki.taxaCentavos : null;
  if (bairro.outraCidade) return null;
  return padraoCentavos ?? null;
}

/**
 * Onde as lojas com entregador do Taaki entregam agora, por nome:
 * `[{ bairroId, taxaCentavos, excecao, bairro: { nome, outraCidade } }]`.
 */
export async function tabelaTaakiAtiva(db) {
  const [padrao, bairros] = await Promise.all([bairroRepo.taxaTaakiPadrao(db), bairroRepo.listarCidadeComTaaki(db)]);
  return bairros.flatMap((b) => {
    const taxaCentavos = taxaTaakiDoBairro(b, padrao);
    if (taxaCentavos == null) return [];
    return [{ bairroId: b.id, taxaCentavos, excecao: Boolean(b.taxaTaaki), bairro: { nome: b.nome, outraCidade: b.outraCidade } }];
  });
}

/** Taxa do Taaki para o bairro da cidade com esse nome (o pedido guarda só o nome); null = fora. */
export async function taxaTaakiPorNome(nome, db) {
  if (!nome) return null;
  const [padrao, bairro] = await Promise.all([bairroRepo.taxaTaakiPadrao(db), bairroRepo.buscarCidadePorNomeComTaaki(nome, db)]);
  return taxaTaakiDoBairro(bairro, padrao);
}

/**
 * Modo de entrega da loja para a taxa e os bairros (sem loja ou inexistente = PROPRIO, a área da
 * própria loja). Loja HÍBRIDA = PROPRIO (tradução única: `modoDoPedido`).
 */
export async function modoEntregaDaLoja(lojaId, db) {
  if (lojaId == null) return 'PROPRIO';
  return modoDoPedido((await lojaRepo.buscarPorId(lojaId, db))?.modoEntrega);
}

/**
 * Taxas do turno ativo em `agora` (Map bairroId → centavos); vazio sem turno ativo, sem taxa por
 * turno ou na loja com a tabela do Taaki.
 */
export async function taxasDoTurnoAgora(lojaId, agora = new Date(), modoEntrega, db) {
  if (lojaId == null || usaTabelaTaaki(modoEntrega)) return new Map();
  const [turnos, ajuste] = await Promise.all([turnoRepo.listarAtivosComHorarios(lojaId, db), turnoRepo.ajusteDaLoja(lojaId, db)]);
  const turno = calcularTurnoAtivo(turnos, agora, ajuste);
  if (!turno) return new Map();
  return new Map((await bairroRepo.taxasDoTurno(turno.id, db)).map((t) => [t.bairroId, t.taxaCentavos]));
}

/**
 * Como a loja vê os bairros agora: o modo de entrega e as taxas do turno ativo, para
 * `bairroParaLoja` (endereços do cliente e da equipe).
 * @returns {Promise<{ modoEntrega: string, taxasTurno: Map<number, number> }>}
 */
export async function vistaDaLoja(lojaId, agora = new Date()) {
  const modoEntrega = await modoEntregaDaLoja(lojaId);
  if (usaTabelaTaaki(modoEntrega)) return { modoEntrega, taxasTurno: new Map(), taxaTaakiPadrao: await bairroRepo.taxaTaakiPadrao() };
  return { modoEntrega, taxasTurno: await taxasDoTurnoAgora(lojaId, agora, modoEntrega) };
}

/** Tabela do Taaki ativa, no formato da tela "Bairros e taxas" (só leitura). */
const tabelaTaakiParaDono = async () =>
  (await tabelaTaakiAtiva()).map((a) => ({
    id: a.bairroId,
    nome: a.bairro.nome,
    taxaCentavos: a.taxaCentavos,
    ativo: true,
    ativoNaCidade: true,
  }));

/**
 * Função pura: o bairro de um endereço visto por uma loja, no formato de sempre
 * do site, do app e do PDV: `{ id, nome, taxaCentavos, ativo }`. `ativo` = a loja
 * entrega lá agora; fora da área, `taxaCentavos` = null.
 * Loja com a tabela do Taaki (`modoEntrega` PLATAFORMA): a taxa do Taaki (`taxaTaakiDoBairro`, com a
 * padrão de `vista.taxaTaakiPadrao`) no lugar da área.
 * Taxa do turno ativo (`vista.taxasTurno`) no lugar da taxa da área, quando houver.
 * @param {{ id: number, nome: string, ativo: boolean, areas?: { lojaId: number, taxaCentavos: number, ativo: boolean }[],
 *   taxaTaaki?: { taxaCentavos: number, ativo: boolean } | null }} bairro
 * @param {number | null} lojaId
 * @param {'PROPRIO' | 'PLATAFORMA' | { modoEntrega?: string, taxasTurno?: Map<number, number>, taxaTaakiPadrao?: number | null }} [vista]
 *   o modo de entrega ou a vista da loja (`vistaDaLoja`)
 */
export function bairroParaLoja(bairro, lojaId, vista = 'PROPRIO') {
  const { modoEntrega = 'PROPRIO', taxasTurno, taxaTaakiPadrao } = typeof vista === 'string' ? { modoEntrega: vista } : (vista ?? {});
  if (usaTabelaTaaki(modoEntrega)) {
    const taxa = taxaTaakiDoBairro(bairro, taxaTaakiPadrao);
    return { id: bairro.id, nome: bairro.nome, taxaCentavos: taxa, ativo: taxa != null };
  }
  const area = bairro.areas?.find((a) => a.lojaId === lojaId);
  const entrega = Boolean(bairro.ativo && area?.ativo);
  const doTurno = taxasTurno?.get(bairro.id);
  return { id: bairro.id, nome: bairro.nome, taxaCentavos: entrega ? (doTurno ?? area.taxaCentavos) : null, ativo: entrega };
}

/** Select do bairro de um endereço com as áreas, para `bairroParaLoja`. */
export const SELECT_BAIRRO_ENDERECO = {
  select: {
    id: true,
    nome: true,
    ativo: true,
    outraCidade: true,
    lojaId: true,
    areas: { select: { lojaId: true, taxaCentavos: true, ativo: true } },
    taxaTaaki: { select: { taxaCentavos: true, ativo: true } },
  },
};

const naoEntrega = (lojaNome, bairroNome) =>
  new ErroHttp(422, `${lojaNome ?? 'A loja'} não entrega no bairro ${bairroNome}. Escolha outro endereço.`, {
    codigo: 'BAIRRO_FORA_DA_AREA',
    detalhes: { bairro: bairroNome },
  });

/**
 * Taxa da loja para o bairro, dentro da transação do pedido. Fora da área (ou
 * área/bairro desativado) = 422 BAIRRO_FORA_DA_AREA. Bairro inexistente = 422 BAIRRO_INVALIDO.
 * Loja com a tabela do Taaki: a taxa do Taaki (padrão ou exceção; `origem` TABELA_TAAKI), senão fora da área.
 * Área própria com `turnoId`: a taxa do bairro naquele turno, se houver (senão a da área).
 * @returns {Promise<{ id: number, nome: string, taxaCentavos: number, origem: 'AREA' | 'TABELA_TAAKI' }>}
 */
export async function taxaDaLoja(lojaId, bairroId, { lojaNome, modoEntrega = 'PROPRIO', turnoId = null } = {}, db) {
  if (usaTabelaTaaki(modoEntrega)) {
    const [bairro, padrao] = await Promise.all([bairroRepo.buscarComTaaki(bairroId, db), bairroRepo.taxaTaakiPadrao(db)]);
    if (!bairro) throw new ErroHttp(422, 'Bairro não encontrado', { codigo: 'BAIRRO_INVALIDO' });
    const taxaCentavos = taxaTaakiDoBairro(bairro, padrao);
    if (taxaCentavos == null) throw naoEntrega(lojaNome, bairro.nome);
    return { id: bairroId, nome: bairro.nome, taxaCentavos, origem: 'TABELA_TAAKI', outraCidade: Boolean(bairro.outraCidade) };
  }
  const area = await bairroRepo.buscarArea(lojaId, bairroId, db);
  if (area?.ativo && area.bairro.ativo) {
    const doTurno = turnoId != null ? await bairroRepo.buscarTaxaTurno(turnoId, bairroId, db) : null;
    return {
      id: bairroId,
      nome: area.bairro.nome,
      taxaCentavos: doTurno?.taxaCentavos ?? area.taxaCentavos,
      origem: 'AREA',
      outraCidade: Boolean(area.bairro.outraCidade),
    };
  }
  const bairro = area?.bairro ?? (await bairroRepo.buscarCidade(bairroId, db));
  if (!bairro) throw new ErroHttp(422, 'Bairro não encontrado', { codigo: 'BAIRRO_INVALIDO' });
  throw naoEntrega(lojaNome, bairro.nome);
}

// ───────── Público (site/app/PDV): onde a loja entrega ─────────

/**
 * Onde a loja entrega agora. `paraCliente` (app e site): o nome da entrada de outra cidade com a
 * instrução do complemento. A entrada de outra cidade sai com `outraCidade: true` (só nela).
 * A taxa é a do turno ativo em `agora`, quando o bairro tem taxa própria nele.
 */
export async function listarOndeEntrega(lojaId, { paraCliente = false, agora = new Date() } = {}) {
  const modo = await modoEntregaDaLoja(lojaId);
  const linhas = usaTabelaTaaki(modo) ? await tabelaTaakiAtiva() : await bairroRepo.listarAreaAtiva(lojaId);
  const doTurno = await taxasDoTurnoAgora(lojaId, agora, modo);
  return linhas.map((a) => ({
    id: a.bairroId,
    nome: paraCliente ? nomeParaCliente(a.bairro) : a.bairro.nome,
    taxaCentavos: doTurno.get(a.bairroId) ?? a.taxaCentavos,
    // App novo: o nome limpo da cidade (o `nome` do cliente leva a instrução, pelo app 1.0.0 e o site).
    ...(a.bairro.outraCidade && { outraCidade: true, ...(paraCliente && { cidade: a.bairro.nome }) }),
  }));
}

// ───────── Retaguarda (DONO): área de entrega da loja ─────────

/** Formato de sempre da retaguarda (`id` = id do bairro) + se o bairro está ativo na cidade. */
const areaPublica = (a) => ({
  id: a.bairroId,
  nome: a.bairro.nome,
  taxaCentavos: a.taxaCentavos,
  ativo: a.ativo,
  ativoNaCidade: a.bairro.ativo,
  // Entrada de outra cidade (a retaguarda mostra a etiqueta "Cidade"; aditivo, só nela).
  ...(a.bairro.outraCidade && { outraCidade: true }),
});

export async function listar(lojaId) {
  const taxas = await bairroRepo.listarTaxasTurnoDaLoja(lojaId);
  return (await bairroRepo.listarArea(lojaId)).map((a) => ({
    ...areaPublica(a),
    // Taxa própria do bairro em cada turno (aditivo): `[{ turnoId, taxaCentavos }]`.
    taxasPorTurno: taxas.filter((t) => t.bairroId === a.bairroId).map(({ turnoId, taxaCentavos }) => ({ turnoId, taxaCentavos })),
  }));
}

/**
 * Tela "Bairros e taxas" do dono. Loja com entregador do Taaki: a tabela do Taaki (só leitura).
 * @returns {Promise<{ tabelaDoTaaki: boolean, bairros: object[] }>}
 */
export async function listarParaDono(lojaId) {
  const modo = (await lojaRepo.buscarPorId(lojaId))?.modoEntrega ?? 'PROPRIO';
  // Loja HÍBRIDA: a área própria (editável) e a tabela do Taaki só para leitura (o que a loja deve
  // quando chama o entregador do Taaki).
  if (chamaTaakiSobDemanda(modo)) return { tabelaDoTaaki: false, bairros: await listar(lojaId), tabelaTaakiChamada: await tabelaTaakiParaDono() };
  if (!usaTabelaTaaki(modo)) return { tabelaDoTaaki: false, bairros: await listar(lojaId) };
  return { tabelaDoTaaki: true, bairros: await tabelaTaakiParaDono() };
}

/**
 * Troca as taxas do turno na área da loja: `taxas` = os bairros com taxa própria no turno (os que
 * ficam de fora voltam à taxa da área). Turno de outra loja = 404; bairro fora da área = 422.
 * @param {{ bairroId: number, taxaCentavos: number }[]} taxas
 */
export async function definirTaxasDoTurno(lojaId, turnoId, taxas) {
  await exigirAreaPropria(lojaId);
  await prisma.$transaction(async (tx) => {
    const turno = await tx.turno.findFirst({ where: { id: turnoId, lojaId }, select: { id: true } });
    if (!turno) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
    const naArea = new Set((await bairroRepo.listarArea(lojaId, tx)).map((a) => a.bairroId));
    const fora = taxas.filter((t) => !naArea.has(t.bairroId));
    if (fora.length) {
      throw new ErroHttp(422, 'Algum bairro não está na área de entrega da loja', {
        codigo: 'BAIRRO_FORA_DA_AREA',
        detalhes: fora.map((t) => ({ bairroId: t.bairroId })),
      });
    }
    await bairroRepo.substituirTaxasDoTurno(lojaId, turnoId, taxas, tx);
  });
  avisarCardapioAtualizado(lojaId, 'bairros');
  return listar(lojaId);
}

/**
 * Bairros da cidade (ativos) e locais da própria loja que ela ainda não tem na área: as opções do
 * "Adicionar bairro". Os locais das outras lojas não aparecem.
 */
export async function disponiveisParaLoja(lojaId) {
  const naArea = new Set((await bairroRepo.listarArea(lojaId)).map((a) => a.bairroId));
  return (await bairroRepo.listarCidade())
    .filter((b) => b.ativo && visivelPara(b, lojaId) && !naArea.has(b.id))
    .map((b) => ({ id: b.id, nome: b.nome, ...(b.outraCidade && { outraCidade: true }) }));
}

/** O dono de loja com a tabela do Taaki não edita a área (ela é ignorada): 409 TABELA_DO_TAAKI. */
async function exigirAreaPropria(lojaId) {
  if (usaTabelaTaaki(await modoEntregaDaLoja(lojaId))) {
    throw new ErroHttp(409, 'Sua loja usa a tabela de bairros do Taaki (entregadores do Taaki).', { codigo: 'TABELA_DO_TAAKI' });
  }
}

async function gravarArea(lojaId, fn) {
  await exigirAreaPropria(lojaId);
  try {
    const area = await fn();
    avisarCardapioAtualizado(lojaId, 'bairros');
    return areaPublica(area);
  } catch (err) {
    if (ehDuplicado(err)) throw new ErroHttp(409, 'Este bairro já está na área de entrega', { codigo: 'BAIRRO_JA_NA_AREA' });
    if (ehInexistente(err)) throw new ErroHttp(404, 'Bairro não está na área de entrega', { codigo: 'NAO_ENCONTRADO' });
    throw err;
  }
}

/**
 * Acrescenta à área de entrega um bairro da lista (`bairroId`) ou um LOCAL NOVO pelo nome
 * (`nome`: um sítio…): a loja com motoboy próprio ou híbrida cadastra onde entrega sem depender do
 * ADMIN. O local é SÓ DESTA LOJA (`Bairro.lojaId`): fica fora da tabela do Taaki e das outras lojas.
 * Se já existe um bairro da cidade ou um local dela com o mesmo nome (sem diferenciar acento,
 * maiúsculas e espaços), usa esse. Desativado = 422 (só o ADMIN reativa). Local de outra loja pelo
 * `bairroId` = 422.
 * @param {{ bairroId?: number, nome?: string, taxaCentavos: number, ativo?: boolean }} dados
 */
export async function criar(lojaId, dados) {
  if (dados.nome !== undefined) return criarLocal(lojaId, dados);
  const bairro = await bairroRepo.buscarCidade(dados.bairroId);
  if (!bairro?.ativo || !visivelPara(bairro, lojaId)) {
    throw new ErroHttp(422, 'Escolha um bairro da lista da cidade', {
      codigo: 'BAIRRO_INVALIDO',
      detalhes: [{ campo: 'bairroId', mensagem: 'Escolha um bairro da lista da cidade' }],
    });
  }
  return gravarArea(lojaId, () => bairroRepo.criarArea(lojaId, dados));
}

async function criarLocal(lojaId, { nome, taxaCentavos, ativo = true }) {
  const limpo = nome.trim().replace(/\s+/g, ' ');
  return gravarArea(lojaId, () =>
    prisma.$transaction(async (tx) => {
      // Dois cadastros do mesmo nome ao mesmo tempo: um cria, o outro reaproveita.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('bairros-da-cidade', 0))`;
      const chave = paraBusca(limpo);
      const iguais = (await bairroRepo.listarCidade(tx)).filter((b) => visivelPara(b, lojaId) && paraBusca(b.nome) === chave);
      // O da cidade vence o local da loja (o endereço do cliente nele vale para todas as lojas).
      const existente = iguais.find(daCidade) ?? iguais[0];
      if (existente && !existente.ativo) {
        throw new ErroHttp(422, `${existente.nome} está desativado na lista da cidade. Fale com o Taaki para reativar.`, {
          codigo: 'BAIRRO_INVALIDO',
          detalhes: [{ campo: 'nome', mensagem: `${existente.nome} está desativado na lista da cidade` }],
        });
      }
      const bairroId = existente?.id ?? (await tx.bairro.create({ data: { nome: limpo, lojaId }, select: { id: true } })).id;
      return bairroRepo.criarArea(lojaId, { bairroId, taxaCentavos, ativo }, tx);
    }),
  );
}

/** Só taxa e ativo: o nome é da lista da cidade (ADMIN). @param {{ taxaCentavos?: number, ativo?: boolean }} dados */
export function atualizar(lojaId, bairroId, dados) {
  return gravarArea(lojaId, () => bairroRepo.atualizarArea(lojaId, bairroId, dados));
}

// ───────── Plataforma (ADMIN): bairros da cidade ─────────

/** Formato da tela "Bairros da cidade"; o local de uma loja sai com `loja: { id, nome }` (só ele). */
const cidadePublica = ({ _count, outraCidade, lojaId, loja, ...b }) => ({
  ...b,
  ...(outraCidade && { outraCidade: true }),
  ...(lojaId != null && { loja }),
  lojas: _count.areas,
  enderecos: _count.enderecos,
});

export async function listarCidade() {
  return (await bairroRepo.listarCidade()).map(cidadePublica);
}

async function gravarCidade(fn) {
  try {
    const bairro = await fn();
    // Nome/ativo mudam o que o PDV de cada loja que entrega lá mostra.
    for (const lojaId of await bairroRepo.lojasDoBairro(bairro.id)) avisarCardapioAtualizado(lojaId, 'bairros');
    return cidadePublica(bairro);
  } catch (err) {
    if (ehDuplicado(err)) throw new ErroHttp(409, 'Já existe um bairro com este nome', { codigo: 'NOME_EM_USO' });
    if (ehInexistente(err)) throw new ErroHttp(404, 'Bairro não encontrado', { codigo: 'NAO_ENCONTRADO' });
    throw err;
  }
}

/** @param {{ nome: string, ativo?: boolean, outraCidade?: boolean }} dados */
export function criarCidade(dados) {
  return gravarCidade(() => bairroRepo.criarCidade(dados));
}

/** @param {{ nome?: string, ativo?: boolean, outraCidade?: boolean }} dados */
export function atualizarCidade(id, dados) {
  return gravarCidade(() => bairroRepo.atualizarCidade(id, dados));
}

// ───────── Plataforma (ADMIN): tabela de bairros do Taaki ─────────

/**
 * Lojas que usam a tabela do Taaki (para avisar o PDV de cada uma quando a tabela muda): as
 * PLATAFORMA e as HÍBRIDAS (o PDV mostra a taxa que a loja vai dever ao chamar o Taaki).
 */
async function avisarLojasDaTabela() {
  const ids = [...(await lojaRepo.idsPorModoEntrega('PLATAFORMA')), ...(await lojaRepo.idsPorModoEntrega('HIBRIDO'))];
  for (const lojaId of ids) avisarCardapioAtualizado(lojaId, 'bairros');
}

/**
 * Tabela do Taaki para o ADMIN: a taxa padrão e todos os bairros DA CIDADE (os locais das lojas
 * ficam de fora) com a exceção (ou null) e a taxa que vale: `{ padraoCentavos, bairros: [{ id, nome,
 * ativoNaCidade, outraCidade?, naTabela (= tem exceção), taxaCentavos (da exceção), ativo (da
 * exceção), taxaVigenteCentavos (null = o Taaki não entrega lá) }] }`.
 */
export async function listarTaaki() {
  const [padraoCentavos, bairros] = await Promise.all([bairroRepo.taxaTaakiPadrao(), bairroRepo.listarCidadeComTaaki()]);
  return {
    padraoCentavos,
    bairros: bairros.map((b) => ({
      id: b.id,
      nome: b.nome,
      ativoNaCidade: b.ativo,
      ...(b.outraCidade && { outraCidade: true }),
      naTabela: Boolean(b.taxaTaaki),
      taxaCentavos: b.taxaTaaki?.taxaCentavos ?? null,
      ativo: b.taxaTaaki?.ativo ?? false,
      taxaVigenteCentavos: taxaTaakiDoBairro(b, padraoCentavos),
    })),
  };
}

/** Taxa padrão da cidade na tabela do Taaki (null tira o padrão: só as exceções valem). */
export async function definirTaakiPadrao(taxaCentavos) {
  await bairroRepo.gravarTaxaTaakiPadrao(taxaCentavos);
  await avisarLojasDaTabela();
  return listarTaaki();
}

/** Bairro da cidade para a tabela do Taaki (local de loja = 422; inexistente = 404). */
async function bairroDaTabela(bairroId) {
  const bairro = await bairroRepo.buscarCidade(bairroId);
  if (!bairro) throw new ErroHttp(404, 'Bairro não encontrado', { codigo: 'NAO_ENCONTRADO' });
  if (!daCidade(bairro)) {
    throw new ErroHttp(422, 'Este é um local cadastrado por uma loja e não entra na tabela do Taaki.', { codigo: 'BAIRRO_INVALIDO' });
  }
  return bairro;
}

/** Tira a exceção do bairro (volta à taxa padrão). */
export async function removerExcecaoTaaki(bairroId) {
  await bairroDaTabela(bairroId);
  await bairroRepo.removerTaaki(bairroId);
  await avisarLojasDaTabela();
  return (await listarTaaki()).bairros.find((b) => b.id === bairroId);
}

/**
 * Põe ou muda a EXCEÇÃO do bairro na tabela do Taaki (`taxaCentavos` obrigatória na primeira vez;
 * `ativo` opcional; `ativo: false` = o Taaki não entrega lá). Inexistente = 404; local de loja = 422.
 * @param {number} bairroId
 * @param {{ taxaCentavos?: number, ativo?: boolean }} dados
 */
export async function definirTaaki(bairroId, dados) {
  await bairroDaTabela(bairroId);
  const atual = await bairroRepo.buscarTaaki(bairroId);
  if (!atual && dados.taxaCentavos == null) {
    throw new ErroHttp(400, 'Informe a taxa', { codigo: 'VALIDACAO', detalhes: [{ campo: 'taxaCentavos', mensagem: 'Informe a taxa' }] });
  }
  await bairroRepo.gravarTaaki(bairroId, dados);
  await avisarLojasDaTabela();
  return (await listarTaaki()).bairros.find((b) => b.id === bairroId);
}

// ───────── Troca de turno: avisa o PDV quando a taxa muda ─────────

/**
 * A cada minuto, nas lojas com taxa por turno, confere o turno ativo; mudou = `cardapio:atualizado`
 * (origem `bairros`), e o PDV recarrega os bairros com a taxa do turno novo (o app e o site leem a
 * lista ao abrir o checkout). A primeira passada só guarda o turno de cada loja.
 * @returns {{ parar: () => void, conferir: () => Promise<void> }}
 */
export function iniciarAvisoDeTrocaDeTurno({ intervaloMs = 60_000, relogio = () => new Date(), log = console, rotina = true } = {}) {
  const ultimo = new Map();
  const conferir = async () => {
    const lojas = await prisma.taxaTurno.findMany({ select: { lojaId: true }, distinct: ['lojaId'] });
    const agora = relogio();
    for (const { lojaId } of lojas) {
      const [turnos, ajuste] = await Promise.all([turnoRepo.listarAtivosComHorarios(lojaId), turnoRepo.ajusteDaLoja(lojaId)]);
      const turno = calcularTurnoAtivo(turnos, agora, ajuste);
      const id = turno?.id ?? null;
      if (ultimo.has(lojaId) && ultimo.get(lojaId) !== id) avisarCardapioAtualizado(lojaId, 'bairros');
      ultimo.set(lojaId, id);
    }
  };
  let timer = null;
  if (rotina) {
    const rodar = () => conferir().catch((err) => log.warn(`[bairros] troca de turno: ${err.message}`));
    rodar();
    timer = setInterval(rodar, intervaloMs);
    timer.unref?.();
  }
  return {
    parar() {
      if (timer) clearInterval(timer);
    },
    conferir,
  };
}
