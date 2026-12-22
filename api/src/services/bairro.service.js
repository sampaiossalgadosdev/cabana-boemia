/**
 * Cidades, bairros e a taxa de entrega de cada loja (lote das cidades, 2026-12-20).
 *
 * - O ADMIN cadastra as CIDADES (a sede é Abatiá) e os BAIRROS de cada uma, e a tabela do Taaki:
 *   a taxa padrão de cada cidade e as exceções por bairro (`TaxaBairroTaaki`; exceção inativa = o
 *   Taaki não entrega lá). Regra única da taxa do Taaki: `taxaTaakiDoBairro`.
 * - Toda loja entrega em TODOS os bairros ativos da cidade dela (`Loja.cidadeId`, null = a sede) e
 *   das outras cidades que o dono ligar (`LojaCidade`). Não dá para desligar um bairro.
 * - A taxa (regra única: `entregaNoBairro`):
 *   - motoboy próprio e híbrida: a taxa PRÓPRIA da loja (`AreaEntrega`) ou, sem ela, a do Taaki (o
 *     valor acompanha o Taaki até o dono mudar); sem nenhuma das duas, a loja não entrega lá até o
 *     dono definir o valor. Taxa por turno (`TaxaTurno`) por cima, no turno ativo.
 *   - entregador do Taaki (PLATAFORMA): só a taxa do Taaki (o dono não muda).
 * - LOCAL DA LOJA (`Bairro.lojaId`): só a loja com motoboy próprio cria ("Outro local", ex.: um
 *   sítio), na cidade dela, com a taxa dela; liga/desliga pelo `AreaEntrega.ativo`. Na híbrida e na
 *   do Taaki os locais não valem.
 * - O endereço do cliente aponta para o bairro e vale para qualquer loja; se a loja entrega lá é
 *   conferido no pedido (422 BAIRRO_FORA_DA_AREA).
 * - Outra cidade (regras do pagamento, frete grátis, desconto no frete): a cidade do bairro não é a
 *   da loja. O nome para mostrar leva a cidade fora da sede (`rotuloDoBairro`).
 * - Não se exclui cidade nem bairro (endereços e pedidos apontam para eles): desativa-se.
 */
import { ErroHttp, ehDuplicado, ehInexistente } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as bairroRepo from '../repositories/bairro.repository.js';
import { rotuloDoBairro } from '@restaurante/shared/cidades';
import * as lojaRepo from '../repositories/loja.repository.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import { prisma } from '../lib/prisma.js';
import { calcularTurnoAtivo } from './turno.service.js';
import { paraBusca } from '../lib/texto.js';

/** A loja usa a tabela de bairros do Taaki? (entregador do Taaki) */
export const usaTabelaTaaki = (modoEntrega) => modoEntrega === 'PLATAFORMA';

/** Nome do bairro para mostrar (fora da sede, com a cidade). */
export const rotulo = (b) => rotuloDoBairro(b?.nome, b?.cidade);

/**
 * Função pura, a REGRA ÚNICA da taxa do Taaki: centavos, ou null = o Taaki não entrega lá.
 * Bairro ou cidade inativos e local de loja = null; a exceção vale primeiro (inativa = null); sem
 * exceção, a taxa padrão da cidade.
 * @param {{ ativo: boolean, lojaId?: number | null, cidade?: { ativo?: boolean, taxaTaakiPadraoCentavos?: number | null },
 *   taxaTaaki?: { taxaCentavos: number, ativo: boolean } | null } | null} bairro
 */
export function taxaTaakiDoBairro(bairro) {
  if (!bairro?.ativo || bairro.lojaId != null || bairro.cidade?.ativo === false) return null;
  if (bairro.taxaTaaki) return bairro.taxaTaaki.ativo ? bairro.taxaTaaki.taxaCentavos : null;
  return bairro.cidade?.taxaTaakiPadraoCentavos ?? null;
}

/**
 * Função pura, a REGRA ÚNICA da entrega da loja no bairro: `{ taxaCentavos, origem, taxaTaakiCentavos,
 * propria, local }` ou null (a loja não entrega lá agora).
 * @param {object} bairro com a cidade, a exceção do Taaki e as áreas (`selectBairroCompleto`)
 * @param {{ lojaId: number | null, modoEntrega: string, cidadeIds: Set<number>, taxasTurno?: Map<number, number> }} vista
 */
export function entregaNoBairro(bairro, vista) {
  if (!bairro?.ativo || bairro.cidade?.ativo === false || vista?.lojaId == null) return null;
  const area = bairro.areas?.find((a) => a.lojaId === vista.lojaId);
  const doTurno = vista.taxasTurno?.get(bairro.id);
  if (bairro.lojaId != null) {
    if (bairro.lojaId !== vista.lojaId || vista.modoEntrega !== 'PROPRIO' || !area?.ativo) return null;
    return { taxaCentavos: doTurno ?? area.taxaCentavos, origem: 'AREA', taxaTaakiCentavos: null, propria: true, local: true };
  }
  if (!vista.cidadeIds?.has(bairro.cidadeId)) return null;
  const taaki = taxaTaakiDoBairro(bairro);
  if (usaTabelaTaaki(vista.modoEntrega)) {
    return taaki == null ? null : { taxaCentavos: taaki, origem: 'TABELA_TAAKI', taxaTaakiCentavos: taaki, propria: false, local: false };
  }
  const base = area ? area.taxaCentavos : taaki;
  if (base == null) return null;
  return { taxaCentavos: doTurno ?? base, origem: 'AREA', taxaTaakiCentavos: taaki, propria: Boolean(area), local: false };
}

/** A cidade do bairro é outra que a da loja? (sem loja: fora da sede) */
const ehOutraCidade = (b, cidadeDaLojaId) => (cidadeDaLojaId != null ? b.cidadeId !== cidadeDaLojaId : b.cidade?.sede === false);

/** A cidade do bairro para o app e o PDV (aditivo): o nome curto, a cidade e a marca de outra cidade. */
const daCidade = (b, cidadeDaLojaId) => ({
  bairro: b.nome,
  cidadeId: b.cidadeId,
  cidade: b.cidade?.nome ?? null,
  ...(ehOutraCidade(b, cidadeDaLojaId) && { outraCidade: true }),
});

// ───────── Contexto da loja ─────────

/** Id da sede (Abatiá). */
export async function idDaSede(db) {
  return (await bairroRepo.sede(db))?.id ?? null;
}

/**
 * Quem a loja é para a entrega: o modo (cru: PROPRIO, HIBRIDO ou PLATAFORMA), a cidade dela e as
 * cidades onde entrega (a dela + as ligadas). Sem loja = não entrega em lugar nenhum.
 */
export async function contextoDaLoja(lojaId, db) {
  const loja = lojaId == null ? null : await lojaRepo.buscarPorId(lojaId, db);
  if (!loja) return { lojaId: null, loja: null, modoEntrega: 'PROPRIO', cidadeDaLojaId: null, cidadeIds: new Set() };
  const cidadeDaLojaId = loja.cidadeId ?? (await idDaSede(db));
  const ligadas = await bairroRepo.cidadesLigadas(lojaId, db);
  return { lojaId, loja, modoEntrega: loja.modoEntrega ?? 'PROPRIO', cidadeDaLojaId, cidadeIds: new Set([cidadeDaLojaId, ...ligadas]) };
}

/** Taxas de um turno (Map bairroId → centavos). */
async function mapaDoTurno(turnoId, db) {
  if (turnoId == null) return new Map();
  return new Map((await bairroRepo.taxasDoTurno(turnoId, db)).map((t) => [t.bairroId, t.taxaCentavos]));
}

/**
 * Taxas do turno ativo em `agora` (Map bairroId → centavos); vazio sem turno ativo, sem taxa por
 * turno ou na loja com a tabela do Taaki.
 */
export async function taxasDoTurnoAgora(lojaId, agora = new Date(), modoEntrega, db) {
  if (lojaId == null || usaTabelaTaaki(modoEntrega)) return new Map();
  const [turnos, ajuste] = await Promise.all([turnoRepo.listarAtivosComHorarios(lojaId, db), turnoRepo.ajusteDaLoja(lojaId, db)]);
  const turno = calcularTurnoAtivo(turnos, agora, ajuste);
  return mapaDoTurno(turno?.id, db);
}

/**
 * Como a loja vê os bairros agora (para `bairroParaLoja`: endereços do cliente e da equipe): o
 * contexto da loja e as taxas do turno ativo.
 */
export async function vistaDaLoja(lojaId, agora = new Date(), db) {
  const ctx = await contextoDaLoja(lojaId, db);
  return { ...ctx, taxasTurno: await taxasDoTurnoAgora(ctx.lojaId, agora, ctx.modoEntrega, db) };
}

/** Modo de entrega da loja PARA O PEDIDO (sem loja = PROPRIO; HÍBRIDA = PROPRIO). */
export async function modoEntregaDaLoja(lojaId, db) {
  if (lojaId == null) return 'PROPRIO';
  const modo = (await lojaRepo.buscarPorId(lojaId, db))?.modoEntrega;
  return modo === 'PLATAFORMA' ? 'PLATAFORMA' : 'PROPRIO';
}

// ───────── Endereços e pedido ─────────

/** Select do bairro de um endereço (com a cidade, a exceção do Taaki e as áreas), para `bairroParaLoja`. */
export const SELECT_BAIRRO_ENDERECO = { select: bairroRepo.selectBairroCompleto(null) };

/**
 * Função pura: o bairro de um endereço visto por uma loja, no formato de sempre do site, do app e
 * do PDV (`{ id, nome, taxaCentavos, ativo }`: `ativo` = a loja entrega lá agora; senão a taxa é
 * null) + a cidade (`bairro`, `cidadeId`, `cidade`, `outraCidade`). `nome` leva a cidade fora da sede.
 * @param {object} bairro `SELECT_BAIRRO_ENDERECO`
 * @param {number | null} lojaId
 * @param {Awaited<ReturnType<typeof vistaDaLoja>>} vista
 */
export function bairroParaLoja(bairro, lojaId, vista) {
  const e = vista?.lojaId === lojaId ? entregaNoBairro(bairro, vista) : null;
  return {
    id: bairro.id,
    nome: rotulo(bairro),
    taxaCentavos: e ? e.taxaCentavos : null,
    ativo: Boolean(e),
    ...daCidade(bairro, vista?.cidadeDaLojaId ?? null),
  };
}

const naoEntrega = (lojaNome, bairroNome) =>
  new ErroHttp(422, `${lojaNome ?? 'A loja'} não entrega no bairro ${bairroNome}. Escolha outro endereço.`, {
    codigo: 'BAIRRO_FORA_DA_AREA',
    detalhes: { bairro: bairroNome },
  });

/**
 * Taxa da loja para o bairro, dentro da transação do pedido. A loja não entrega lá = 422
 * BAIRRO_FORA_DA_AREA; bairro inexistente = 422 BAIRRO_INVALIDO. Com `turnoId`, a taxa do bairro
 * naquele turno, se houver. `origem`: TABELA_TAAKI na loja com entregador do Taaki, senão AREA.
 * @returns {Promise<{ id: number, nome: string, bairro: string, cidade: string | null, taxaCentavos: number,
 *   origem: 'AREA' | 'TABELA_TAAKI', outraCidade: boolean }>}
 */
export async function taxaDaLoja(lojaId, bairroId, { lojaNome, turnoId = null } = {}, db) {
  const ctx = await contextoDaLoja(lojaId, db);
  const b = await bairroRepo.buscarCompleto(bairroId, lojaId, db);
  if (!b) throw new ErroHttp(422, 'Bairro não encontrado', { codigo: 'BAIRRO_INVALIDO' });
  const taxasTurno = usaTabelaTaaki(ctx.modoEntrega) ? new Map() : await mapaDoTurno(turnoId, db);
  const e = entregaNoBairro(b, { ...ctx, taxasTurno });
  if (!e) throw naoEntrega(lojaNome ?? ctx.loja?.nome, rotulo(b));
  return {
    id: b.id,
    nome: rotulo(b),
    bairro: b.nome,
    cidade: b.cidade?.nome ?? null,
    taxaCentavos: e.taxaCentavos,
    origem: e.origem,
    outraCidade: ehOutraCidade(b, ctx.cidadeDaLojaId),
  };
}

/**
 * Taxa do Taaki para o bairro do pedido (loja HÍBRIDA chamando o entregador do Taaki); null = o
 * Taaki não entrega lá. Pedidos de antes do lote das cidades: pelo nome, entre os bairros da sede.
 * @param {{ bairroId?: number | null, bairroNome?: string | null }} pedido
 */
export async function taxaTaakiDoPedido({ bairroId, bairroNome }, db) {
  const b = bairroId != null ? await bairroRepo.buscarCompleto(bairroId, false, db) : bairroNome ? await bairroRepo.buscarNaSedePorNome(bairroNome, db) : null;
  return taxaTaakiDoBairro(b);
}

// ───────── Onde a loja entrega (app, site e PDV) ─────────

/** Ordem: a cidade da loja primeiro, depois as outras por nome; dentro da cidade, por bairro. */
const porCidade = (cidadeDaLojaId) => (a, b) => {
  const ca = a.cidadeId === cidadeDaLojaId ? 0 : 1;
  const cb = b.cidadeId === cidadeDaLojaId ? 0 : 1;
  return ca - cb || String(a.cidade ?? '').localeCompare(String(b.cidade ?? ''), 'pt-BR') || a.bairro.localeCompare(b.bairro, 'pt-BR');
};

/**
 * Onde a loja entrega agora: `[{ id, nome (com a cidade fora da sede), taxaCentavos, bairro, cidadeId,
 * cidade, outraCidade? }]` (o mesmo formato para o app, o site e o PDV). A taxa é a do turno ativo em
 * `agora`, quando o bairro tem taxa nele.
 */
export async function listarOndeEntrega(lojaId, { agora = new Date() } = {}) {
  const vista = await vistaDaLoja(lojaId, agora);
  if (vista.lojaId == null) return [];
  const candidatos = await bairroRepo.candidatosDaLoja(lojaId, [...vista.cidadeIds]);
  return candidatos
    .flatMap((b) => {
      const e = entregaNoBairro(b, vista);
      return e ? [{ id: b.id, nome: rotulo(b), taxaCentavos: e.taxaCentavos, ...daCidade(b, vista.cidadeDaLojaId) }] : [];
    })
    .sort(porCidade(vista.cidadeDaLojaId));
}

/**
 * Tabela do Taaki para a loja HÍBRIDA (o PDV mostra quanto a loja vai dever ao chamar o entregador):
 * os bairros onde ela entrega com a taxa do Taaki, `[{ bairroId, nome, taxaCentavos }]`.
 */
export async function tabelaTaakiDaLoja(lojaId) {
  const ctx = await contextoDaLoja(lojaId);
  if (ctx.lojaId == null) return [];
  return (await bairroRepo.candidatosDaLoja(lojaId, [...ctx.cidadeIds]))
    .filter((b) => b.lojaId == null)
    .flatMap((b) => {
      const taxa = taxaTaakiDoBairro(b);
      return taxa == null ? [] : [{ bairroId: b.id, nome: rotulo(b), taxaCentavos: taxa, ...daCidade(b, ctx.cidadeDaLojaId) }];
    })
    .sort(porCidade(ctx.cidadeDaLojaId))
    .map(({ bairroId, nome, taxaCentavos }) => ({ bairroId, nome, taxaCentavos }));
}

// ───────── Retaguarda (DONO): o frete da loja ─────────

/** Linha da tela do dono. */
function linhaDoDono(b, ctx, taxasDoBairro) {
  const local = b.lojaId != null;
  const area = b.areas?.find((a) => a.lojaId === ctx.lojaId);
  const taaki = taxaTaakiDoBairro(b);
  const doTaaki = usaTabelaTaaki(ctx.modoEntrega);
  return {
    id: b.id,
    nome: b.nome,
    rotulo: rotulo(b),
    ...daCidade(b, ctx.cidadeDaLojaId),
    local,
    // Só o local da loja se liga/desliga; o bairro do Taaki está sempre ligado.
    ativo: local ? Boolean(area?.ativo) : true,
    ativoNaCidade: b.ativo,
    // A taxa normal (sem turno): a da loja ou a do Taaki; null = sem valor (a loja não entrega lá
    // até o dono definir).
    taxaCentavos: doTaaki ? taaki : (area?.taxaCentavos ?? taaki),
    // O dono mudou o valor (senão acompanha o Taaki).
    propria: !doTaaki && Boolean(area),
    taxaTaakiCentavos: taaki,
    taxasPorTurno: taxasDoBairro.filter((t) => t.bairroId === b.id).map(({ turnoId, taxaCentavos }) => ({ turnoId, taxaCentavos })),
  };
}

/** Os bairros que a loja pode atender (para a tela e para conferir as mudanças). */
async function bairrosDaLoja(ctx, db) {
  const candidatos = await bairroRepo.candidatosDaLoja(ctx.lojaId, [...ctx.cidadeIds], db);
  return candidatos.filter((b) => (b.lojaId != null ? ctx.modoEntrega === 'PROPRIO' && b.lojaId === ctx.lojaId : b.ativo && b.cidade?.ativo !== false));
}

/**
 * Tela "Frete por bairro/cidade" do dono: `{ modoEntrega, tabelaDoTaaki, podeCriarLocal, cidadeDaLoja,
 * cidades: [{ id, nome, uf, daLoja, ligada }], bairros: [linha] }`. Entregador do Taaki: as taxas do
 * Taaki (só leitura; só os bairros onde o Taaki entrega).
 */
export async function listarParaDono(lojaId) {
  const ctx = await contextoDaLoja(lojaId);
  if (ctx.lojaId == null) throw new ErroHttp(404, 'Loja não encontrada', { codigo: 'NAO_ENCONTRADO' });
  const [bairros, taxas, cidades] = await Promise.all([bairrosDaLoja(ctx), bairroRepo.listarTaxasTurnoDaLoja(lojaId), bairroRepo.listarCidades()]);
  const doTaaki = usaTabelaTaaki(ctx.modoEntrega);
  const linhas = bairros
    .map((b) => linhaDoDono(b, ctx, taxas))
    .filter((l) => !doTaaki || l.taxaCentavos != null)
    .sort(porCidade(ctx.cidadeDaLojaId));
  const daLoja = cidades.find((c) => c.id === ctx.cidadeDaLojaId);
  return {
    modoEntrega: ctx.modoEntrega,
    tabelaDoTaaki: doTaaki,
    podeCriarLocal: ctx.modoEntrega === 'PROPRIO',
    cidadeDaLoja: daLoja ? { id: daLoja.id, nome: daLoja.nome } : null,
    cidades: cidades
      .filter((c) => c.ativo || ctx.cidadeIds.has(c.id))
      .map((c) => ({ id: c.id, nome: c.nome, uf: c.uf, daLoja: c.id === ctx.cidadeDaLojaId, ligada: ctx.cidadeIds.has(c.id) })),
    bairros: linhas,
  };
}

/** A loja com entregador do Taaki não muda as taxas: 409 TABELA_DO_TAAKI. */
function exigirTaxaPropria(ctx) {
  if (usaTabelaTaaki(ctx.modoEntrega)) {
    throw new ErroHttp(409, 'Sua loja usa as taxas do Taaki (entregadores do Taaki): só o Taaki muda os valores.', { codigo: 'TABELA_DO_TAAKI' });
  }
}

const foraDaLoja = () => new ErroHttp(404, 'Este bairro não está entre os da sua loja', { codigo: 'NAO_ENCONTRADO' });

/**
 * Taxa própria e (só no local da loja) liga/desliga. `taxaCentavos`: número = o valor da loja;
 * null = volta ao valor do Taaki (o local precisa de valor). Bairro do Taaki não se desliga: 422
 * BAIRRO_NAO_DESLIGA. Bairro fora das cidades da loja = 404.
 * @param {{ taxaCentavos?: number | null, ativo?: boolean }} dados
 */
export async function atualizar(lojaId, bairroId, { taxaCentavos, ativo }) {
  const ctx = await contextoDaLoja(lojaId);
  exigirTaxaPropria(ctx);
  const b = (await bairrosDaLoja(ctx)).find((x) => x.id === bairroId);
  if (!b) throw foraDaLoja();
  const local = b.lojaId != null;
  if (ativo === false && !local) {
    throw new ErroHttp(422, 'A loja entrega em todos os bairros das cidades dela. Para parar de entregar numa cidade, desligue a cidade.', {
      codigo: 'BAIRRO_NAO_DESLIGA',
    });
  }
  if (taxaCentavos === null) {
    if (local) {
      throw new ErroHttp(422, 'O local da sua loja precisa de um valor (não há taxa do Taaki para ele).', {
        codigo: 'VALIDACAO',
        detalhes: [{ campo: 'taxaCentavos', mensagem: 'Informe a taxa' }],
      });
    }
    await bairroRepo.apagarTaxaPropria(lojaId, bairroId);
  } else if (taxaCentavos !== undefined || (local && ativo !== undefined)) {
    await bairroRepo.definirTaxaPropria(lojaId, bairroId, { taxaCentavos, ...(local && { ativo }) });
  }
  avisarCardapioAtualizado(lojaId, 'bairros');
  return (await listarParaDono(lojaId)).bairros.find((l) => l.id === bairroId) ?? null;
}

/**
 * "Outro local" (só a loja com motoboy próprio): um lugar que não está na lista do Taaki (um sítio),
 * na cidade da loja, com a taxa dela. Já existe um bairro com o mesmo nome na cidade (sem diferenciar
 * acento, maiúsculas e espaços): usa esse (o do Taaki ganha a taxa da loja; desativado = 422);
 * um local da loja com o mesmo nome: muda a taxa e liga.
 * @param {{ nome: string, taxaCentavos: number, ativo?: boolean }} dados
 */
export async function criar(lojaId, { nome, taxaCentavos, ativo = true }) {
  const ctx = await contextoDaLoja(lojaId);
  exigirTaxaPropria(ctx);
  if (ctx.modoEntrega !== 'PROPRIO') {
    throw new ErroHttp(409, 'Só a loja com motoboy próprio cadastra locais. Na sua loja valem os bairros cadastrados pelo Taaki.', {
      codigo: 'LOCAL_SO_MOTOBOY_PROPRIO',
    });
  }
  const limpo = nome.trim().replace(/\s+/g, ' ');
  let bairroId;
  try {
    bairroId = await prisma.$transaction(async (tx) => {
      // Dois cadastros do mesmo nome ao mesmo tempo: um cria, o outro reaproveita.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('bairros-da-cidade', 0))`;
      const chave = paraBusca(limpo);
      const iguais = (await bairroRepo.listarDaCidade(ctx.cidadeDaLojaId, tx)).filter(
        (b) => (b.lojaId == null || b.lojaId === lojaId) && paraBusca(b.nome) === chave,
      );
      // O do Taaki vence o local da loja (o endereço do cliente nele vale para todas as lojas).
      const existente = iguais.find((b) => b.lojaId == null) ?? iguais[0];
      if (existente && existente.lojaId == null && !existente.ativo) {
        throw new ErroHttp(422, `${existente.nome} está desativado na lista do Taaki. Fale com o Taaki para reativar.`, {
          codigo: 'BAIRRO_INVALIDO',
          detalhes: [{ campo: 'nome', mensagem: `${existente.nome} está desativado na lista do Taaki` }],
        });
      }
      const id =
        existente?.id ??
        (
          await tx.bairro.create({
            data: { nome: limpo, lojaId, cidadeId: ctx.cidadeDaLojaId, outraCidade: ctx.cidadeDaLojaId !== (await idDaSede(tx)) },
            select: { id: true },
          })
        ).id;
      const local = existente ? existente.lojaId != null : true;
      await bairroRepo.definirTaxaPropria(lojaId, id, { taxaCentavos, ...(local && { ativo }) }, tx);
      return id;
    });
  } catch (err) {
    if (ehDuplicado(err)) throw new ErroHttp(409, 'Já existe um local com este nome', { codigo: 'NOME_EM_USO' });
    throw err;
  }
  avisarCardapioAtualizado(lojaId, 'bairros');
  return (await listarParaDono(lojaId)).bairros.find((l) => l.id === bairroId) ?? null;
}

/**
 * Liga ou desliga uma OUTRA cidade (a loja passa a entregar, ou não, em todos os bairros dela). A
 * cidade da loja vale sempre (422). Ligar uma cidade inexistente ou desativada = 422 CIDADE_INVALIDA.
 */
export async function ligarCidade(lojaId, cidadeId, ligada) {
  const ctx = await contextoDaLoja(lojaId);
  if (ctx.lojaId == null) throw new ErroHttp(404, 'Loja não encontrada', { codigo: 'NAO_ENCONTRADO' });
  if (cidadeId === ctx.cidadeDaLojaId) {
    throw new ErroHttp(422, 'É a cidade da sua loja: a loja entrega nela sempre.', { codigo: 'CIDADE_DA_LOJA' });
  }
  const cidade = await bairroRepo.buscarCidadeCadastro(cidadeId);
  if (!cidade || (ligada && !cidade.ativo)) throw new ErroHttp(422, 'Cidade não encontrada', { codigo: 'CIDADE_INVALIDA' });
  if (ligada) await bairroRepo.ligarCidade(lojaId, cidadeId);
  else await bairroRepo.desligarCidade(lojaId, cidadeId);
  avisarCardapioAtualizado(lojaId, 'bairros');
  return listarParaDono(lojaId);
}

/**
 * Troca as taxas do turno da loja: `taxas` = os bairros com taxa própria no turno (os que ficam de
 * fora voltam à taxa normal). Turno de outra loja = 404; bairro fora dos da loja = 422.
 * @param {{ bairroId: number, taxaCentavos: number }[]} taxas
 */
export async function definirTaxasDoTurno(lojaId, turnoId, taxas) {
  const ctx = await contextoDaLoja(lojaId);
  exigirTaxaPropria(ctx);
  await prisma.$transaction(async (tx) => {
    const turno = await tx.turno.findFirst({ where: { id: turnoId, lojaId }, select: { id: true } });
    if (!turno) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
    const daLoja = new Set((await bairrosDaLoja(ctx, tx)).map((b) => b.id));
    const fora = taxas.filter((t) => !daLoja.has(t.bairroId));
    if (fora.length) {
      throw new ErroHttp(422, 'Algum bairro não está entre os da loja', {
        codigo: 'BAIRRO_FORA_DA_AREA',
        detalhes: fora.map((t) => ({ bairroId: t.bairroId })),
      });
    }
    await bairroRepo.substituirTaxasDoTurno(lojaId, turnoId, taxas, tx);
  });
  avisarCardapioAtualizado(lojaId, 'bairros');
  return (await listarParaDono(lojaId)).bairros;
}

// ───────── Plataforma (ADMIN): cidades e bairros ─────────

/** Avisa o PDV de todas as lojas (as taxas do Taaki valem para todas: são o valor padrão). */
async function avisarTodasAsLojas() {
  for (const { id } of await prisma.loja.findMany({ select: { id: true } })) avisarCardapioAtualizado(id, 'bairros');
}

const cidadePublica = ({ _count, ...c }) => ({ ...c, ...(_count && { bairros: _count.bairros, lojas: _count.lojas + _count.lojasLigadas }) });

export async function listarCidades() {
  // As lojas sem cidade escolhida são da sede.
  const semCidade = await prisma.loja.count({ where: { cidadeId: null } });
  return (await bairroRepo.listarCidades()).map((c) => {
    const p = cidadePublica(c);
    return c.sede && p.lojas != null ? { ...p, lojas: p.lojas + semCidade } : p;
  });
}

async function gravarCidade(fn) {
  try {
    const cidade = await fn();
    await avisarTodasAsLojas();
    return cidadePublica(cidade);
  } catch (err) {
    if (ehDuplicado(err)) throw new ErroHttp(409, 'Já existe uma cidade com este nome', { codigo: 'NOME_EM_USO' });
    if (ehInexistente(err)) throw new ErroHttp(404, 'Cidade não encontrada', { codigo: 'NAO_ENCONTRADO' });
    throw err;
  }
}

/** @param {{ nome: string, uf?: string, ativo?: boolean }} dados */
export function criarCidade(dados) {
  return gravarCidade(() => bairroRepo.criarCidadeCadastro(dados));
}

/** A sede não se desativa (422 SEDE_ATIVA). @param {{ nome?: string, uf?: string, ativo?: boolean }} dados */
export async function atualizarCidade(id, dados) {
  const atual = await bairroRepo.buscarCidadeCadastro(id);
  if (!atual) throw new ErroHttp(404, 'Cidade não encontrada', { codigo: 'NAO_ENCONTRADO' });
  if (atual.sede && dados.ativo === false) throw new ErroHttp(422, 'A sede não pode ser desativada.', { codigo: 'SEDE_ATIVA' });
  return gravarCidade(() => bairroRepo.atualizarCidadeCadastro(id, dados));
}

/** Formato da tela "Bairros e cidades"; o local de uma loja sai com `loja: { id, nome }` (só ele). */
const bairroPublico = ({ _count, outraCidade, lojaId, loja, cidade, ...b }) => ({
  ...b,
  rotulo: rotuloDoBairro(b.nome, cidade),
  cidade: cidade ? { id: cidade.id, nome: cidade.nome, sede: cidade.sede } : null,
  ...(outraCidade && { outraCidade: true }),
  ...(lojaId != null && { loja }),
  lojas: _count.areas,
  enderecos: _count.enderecos,
});

export async function listarBairrosAdmin() {
  return (await bairroRepo.listarBairrosAdmin()).map(bairroPublico);
}

async function gravarBairro(fn) {
  try {
    const bairro = await fn();
    await avisarTodasAsLojas();
    return bairroPublico(bairro);
  } catch (err) {
    if (ehDuplicado(err)) throw new ErroHttp(409, 'Já existe um bairro com este nome nesta cidade', { codigo: 'NOME_EM_USO' });
    if (ehInexistente(err)) throw new ErroHttp(404, 'Bairro não encontrado', { codigo: 'NAO_ENCONTRADO' });
    throw err;
  }
}

/** A cidade do bairro (null/ausente = a sede). Inexistente = 422 CIDADE_INVALIDA. */
async function cidadeOuSede(cidadeId) {
  const cidade = cidadeId != null ? await bairroRepo.buscarCidadeCadastro(cidadeId) : await bairroRepo.sede();
  if (!cidade) {
    throw new ErroHttp(422, 'Cidade não encontrada', { codigo: 'CIDADE_INVALIDA', detalhes: [{ campo: 'cidadeId', mensagem: 'Escolha a cidade' }] });
  }
  return cidade;
}

/** @param {{ nome: string, cidadeId?: number | null, ativo?: boolean }} dados */
export async function criarBairroAdmin({ cidadeId, ...dados }) {
  const cidade = await cidadeOuSede(cidadeId);
  return gravarBairro(() => bairroRepo.criarBairroAdmin({ ...dados, cidadeId: cidade.id, outraCidade: !cidade.sede }));
}

/** O local de uma loja não muda de cidade (422). @param {{ nome?: string, ativo?: boolean, cidadeId?: number }} dados */
export async function atualizarBairroAdmin(id, { cidadeId, ...dados }) {
  const atual = await bairroRepo.buscarBairro(id);
  if (!atual) throw new ErroHttp(404, 'Bairro não encontrado', { codigo: 'NAO_ENCONTRADO' });
  if (cidadeId === undefined || cidadeId === atual.cidadeId) return gravarBairro(() => bairroRepo.atualizarBairroAdmin(id, dados));
  if (atual.lojaId != null) throw new ErroHttp(422, 'O local de uma loja fica na cidade da loja.', { codigo: 'CIDADE_INVALIDA' });
  const cidade = await cidadeOuSede(cidadeId);
  return gravarBairro(() => bairroRepo.atualizarBairroAdmin(id, { ...dados, cidadeId: cidade.id, outraCidade: !cidade.sede }));
}

// ───────── Plataforma (ADMIN): tabela de bairros do Taaki ─────────

/** Linha do bairro na tabela do Taaki do ADMIN. */
const linhaTaaki = (b) => ({
  id: b.id,
  nome: b.nome,
  ativoNaCidade: b.ativo,
  naTabela: Boolean(b.taxaTaaki),
  taxaCentavos: b.taxaTaaki?.taxaCentavos ?? null,
  ativo: b.taxaTaaki?.ativo ?? false,
  taxaVigenteCentavos: taxaTaakiDoBairro(b),
});

/**
 * Tabela do Taaki para o ADMIN, por cidade: `{ cidades: [{ id, nome, uf, sede, ativo, padraoCentavos,
 * bairros: [{ id, nome, ativoNaCidade, naTabela (= tem exceção), taxaCentavos (da exceção), ativo (da
 * exceção), taxaVigenteCentavos (null = o Taaki não entrega lá) }] }] }`.
 */
export async function listarTaaki() {
  const [cidades, bairros] = await Promise.all([bairroRepo.listarCidades(), bairroRepo.listarComTaaki()]);
  return {
    cidades: cidades.map((c) => ({
      id: c.id,
      nome: c.nome,
      uf: c.uf,
      sede: c.sede,
      ativo: c.ativo,
      padraoCentavos: c.taxaTaakiPadraoCentavos ?? null,
      bairros: bairros.filter((b) => b.cidadeId === c.id).map(linhaTaaki),
    })),
  };
}

/** Taxa padrão do Taaki na cidade (null tira o padrão: só as exceções valem). Sem `cidadeId`, a sede. */
export async function definirTaakiPadrao(cidadeId, taxaCentavos) {
  const cidade = await cidadeOuSede(cidadeId);
  await bairroRepo.atualizarCidadeCadastro(cidade.id, { taxaTaakiPadraoCentavos: taxaCentavos });
  await avisarTodasAsLojas();
  return listarTaaki();
}

/** Bairro do ADMIN para a tabela do Taaki (local de loja = 422; inexistente = 404). */
async function bairroDaTabela(bairroId) {
  const bairro = await bairroRepo.buscarBairro(bairroId);
  if (!bairro) throw new ErroHttp(404, 'Bairro não encontrado', { codigo: 'NAO_ENCONTRADO' });
  if (bairro.lojaId != null) {
    throw new ErroHttp(422, 'Este é um local cadastrado por uma loja e não entra na tabela do Taaki.', { codigo: 'BAIRRO_INVALIDO' });
  }
  return bairro;
}

const linhaDoBairroTaaki = async (bairroId) => {
  const b = await bairroRepo.buscarCompleto(bairroId, false);
  return { ...linhaTaaki(b), cidadeId: b.cidadeId };
};

/** Tira a exceção do bairro (volta à taxa padrão da cidade). */
export async function removerExcecaoTaaki(bairroId) {
  await bairroDaTabela(bairroId);
  await bairroRepo.removerTaaki(bairroId);
  await avisarTodasAsLojas();
  return linhaDoBairroTaaki(bairroId);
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
  await avisarTodasAsLojas();
  return linhaDoBairroTaaki(bairroId);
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
