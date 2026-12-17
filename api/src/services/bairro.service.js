/**
 * Bairros: lista única da CIDADE (cadastrada pelo ADMIN) + ÁREA DE ENTREGA de
 * cada loja (bairro, taxa e ativo; editada pelo DONO na retaguarda).
 *
 * - O endereço do cliente aponta para o bairro da cidade e vale para qualquer loja.
 * - A taxa sai da área da loja do pedido; fora da área = 422 BAIRRO_FORA_DA_AREA.
 * - Não se exclui (endereços e pedidos apontam para o bairro): desativa-se.
 *   Bairro desativado na cidade = nenhuma loja entrega lá; área desativada = só aquela loja.
 * - A taxa vale para pedidos novos (o pedido grava o snapshot).
 * - TABELA DO TAAKI (lojas com entregador do Taaki, `modoEntrega` PLATAFORMA): a loja entrega em
 *   todo bairro ATIVO da tabela do Taaki (`TaxaBairroTaaki`, do ADMIN), com a taxa de lá; a área
 *   própria da loja é ignorada. Vale no app, no site e no PDV.
 */
import { ErroHttp, ehDuplicado, ehInexistente } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as bairroRepo from '../repositories/bairro.repository.js';
import { chamaTaakiSobDemanda, modoDoPedido } from '@restaurante/shared/hibrido';
import { nomeParaCliente } from '@restaurante/shared/outraCidade';
import * as lojaRepo from '../repositories/loja.repository.js';

/** A loja usa a tabela de bairros do Taaki? (entregador do Taaki) */
export const usaTabelaTaaki = (modoEntrega) => modoEntrega === 'PLATAFORMA';

/**
 * Modo de entrega da loja para a taxa e os bairros (sem loja ou inexistente = PROPRIO, a área da
 * própria loja). Loja HÍBRIDA = PROPRIO (tradução única: `modoDoPedido`).
 */
export async function modoEntregaDaLoja(lojaId, db) {
  if (lojaId == null) return 'PROPRIO';
  return modoDoPedido((await lojaRepo.buscarPorId(lojaId, db))?.modoEntrega);
}

/** Tabela do Taaki ativa, no formato da tela "Bairros e taxas" (só leitura). */
const tabelaTaakiParaDono = async () =>
  (await bairroRepo.listarTaakiAtiva()).map((a) => ({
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
 * Loja com a tabela do Taaki (`modoEntrega` PLATAFORMA): a linha da tabela no lugar da área.
 * @param {{ id: number, nome: string, ativo: boolean, areas?: { lojaId: number, taxaCentavos: number, ativo: boolean }[],
 *   taxaTaaki?: { taxaCentavos: number, ativo: boolean } | null }} bairro
 * @param {number | null} lojaId
 * @param {'PROPRIO' | 'PLATAFORMA'} [modoEntrega]
 */
export function bairroParaLoja(bairro, lojaId, modoEntrega = 'PROPRIO') {
  const area = usaTabelaTaaki(modoEntrega) ? bairro.taxaTaaki : bairro.areas?.find((a) => a.lojaId === lojaId);
  const entrega = Boolean(bairro.ativo && area?.ativo);
  return { id: bairro.id, nome: bairro.nome, taxaCentavos: entrega ? area.taxaCentavos : null, ativo: entrega };
}

/** Select do bairro de um endereço com as áreas, para `bairroParaLoja`. */
export const SELECT_BAIRRO_ENDERECO = {
  select: {
    id: true,
    nome: true,
    ativo: true,
    outraCidade: true,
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
 * Loja com a tabela do Taaki: a linha ativa da tabela (`origem` TABELA_TAAKI), senão fora da área.
 * @returns {Promise<{ id: number, nome: string, taxaCentavos: number, origem: 'AREA' | 'TABELA_TAAKI' }>}
 */
export async function taxaDaLoja(lojaId, bairroId, { lojaNome, modoEntrega = 'PROPRIO' } = {}, db) {
  if (usaTabelaTaaki(modoEntrega)) {
    const linha = await bairroRepo.buscarTaaki(bairroId, db);
    if (linha?.ativo && linha.bairro.ativo) {
      return { id: bairroId, nome: linha.bairro.nome, taxaCentavos: linha.taxaCentavos, origem: 'TABELA_TAAKI', outraCidade: Boolean(linha.bairro.outraCidade) };
    }
    const bairro = linha?.bairro ?? (await bairroRepo.buscarCidade(bairroId, db));
    if (!bairro) throw new ErroHttp(422, 'Bairro não encontrado', { codigo: 'BAIRRO_INVALIDO' });
    throw naoEntrega(lojaNome, bairro.nome);
  }
  const area = await bairroRepo.buscarArea(lojaId, bairroId, db);
  if (area?.ativo && area.bairro.ativo) {
    return { id: bairroId, nome: area.bairro.nome, taxaCentavos: area.taxaCentavos, origem: 'AREA', outraCidade: Boolean(area.bairro.outraCidade) };
  }
  const bairro = area?.bairro ?? (await bairroRepo.buscarCidade(bairroId, db));
  if (!bairro) throw new ErroHttp(422, 'Bairro não encontrado', { codigo: 'BAIRRO_INVALIDO' });
  throw naoEntrega(lojaNome, bairro.nome);
}

// ───────── Público (site/app/PDV): onde a loja entrega ─────────

/**
 * Onde a loja entrega agora. `paraCliente` (app e site): o nome da entrada de outra cidade com a
 * instrução do complemento. A entrada de outra cidade sai com `outraCidade: true` (só nela).
 */
export async function listarOndeEntrega(lojaId, { paraCliente = false } = {}) {
  const linhas = usaTabelaTaaki(await modoEntregaDaLoja(lojaId))
    ? await bairroRepo.listarTaakiAtiva()
    : await bairroRepo.listarAreaAtiva(lojaId);
  return linhas.map((a) => ({
    id: a.bairroId,
    nome: paraCliente ? nomeParaCliente(a.bairro) : a.bairro.nome,
    taxaCentavos: a.taxaCentavos,
    ...(a.bairro.outraCidade && { outraCidade: true }),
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
});

export async function listar(lojaId) {
  return (await bairroRepo.listarArea(lojaId)).map(areaPublica);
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

/** Bairros da cidade (ativos) que a loja ainda não tem na área: as opções do "Adicionar bairro". */
export async function disponiveisParaLoja(lojaId) {
  const naArea = new Set((await bairroRepo.listarArea(lojaId)).map((a) => a.bairroId));
  return (await bairroRepo.listarCidade()).filter((b) => b.ativo && !naArea.has(b.id)).map((b) => ({ id: b.id, nome: b.nome }));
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

/** @param {{ bairroId: number, taxaCentavos: number, ativo?: boolean }} dados */
export async function criar(lojaId, dados) {
  const bairro = await bairroRepo.buscarCidade(dados.bairroId);
  if (!bairro?.ativo) {
    throw new ErroHttp(422, 'Escolha um bairro da lista da cidade', {
      codigo: 'BAIRRO_INVALIDO',
      detalhes: [{ campo: 'bairroId', mensagem: 'Escolha um bairro da lista da cidade' }],
    });
  }
  return gravarArea(lojaId, () => bairroRepo.criarArea(lojaId, dados));
}

/** Só taxa e ativo: o nome é da lista da cidade (ADMIN). @param {{ taxaCentavos?: number, ativo?: boolean }} dados */
export function atualizar(lojaId, bairroId, dados) {
  return gravarArea(lojaId, () => bairroRepo.atualizarArea(lojaId, bairroId, dados));
}

// ───────── Plataforma (ADMIN): bairros da cidade ─────────

const cidadePublica = ({ _count, outraCidade, ...b }) => ({ ...b, ...(outraCidade && { outraCidade: true }), lojas: _count.areas, enderecos: _count.enderecos });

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
 * Todos os bairros da cidade com a linha da tabela do Taaki (ou null): `{ id, nome, ativoNaCidade,
 * taxaCentavos, ativo, naTabela }`. Bairro fora da tabela = as lojas com entregador do Taaki não entregam lá.
 */
export async function listarTaaki() {
  return (await bairroRepo.listarCidadeComTaaki()).map((b) => ({
    id: b.id,
    nome: b.nome,
    ativoNaCidade: b.ativo,
    naTabela: Boolean(b.taxaTaaki),
    taxaCentavos: b.taxaTaaki?.taxaCentavos ?? null,
    ativo: b.taxaTaaki?.ativo ?? false,
  }));
}

/**
 * Põe ou muda o bairro na tabela do Taaki (`taxaCentavos` obrigatória na primeira vez; `ativo`
 * opcional). Bairro inexistente = 404.
 * @param {number} bairroId
 * @param {{ taxaCentavos?: number, ativo?: boolean }} dados
 */
export async function definirTaaki(bairroId, dados) {
  const bairro = await bairroRepo.buscarCidade(bairroId);
  if (!bairro) throw new ErroHttp(404, 'Bairro não encontrado', { codigo: 'NAO_ENCONTRADO' });
  const atual = await bairroRepo.buscarTaaki(bairroId);
  if (!atual && dados.taxaCentavos == null) {
    throw new ErroHttp(400, 'Informe a taxa', { codigo: 'VALIDACAO', detalhes: [{ campo: 'taxaCentavos', mensagem: 'Informe a taxa' }] });
  }
  await bairroRepo.gravarTaaki(bairroId, dados);
  await avisarLojasDaTabela();
  return (await listarTaaki()).find((b) => b.id === bairroId);
}
