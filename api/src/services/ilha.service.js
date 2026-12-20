/**
 * Ilhas de impressão (cozinhas) e impressoras da loja.
 *
 * - Toda loja tem uma ilha padrão ("Cozinha", criada sozinha): produto sem ilha (e de
 *   categoria sem ilha) imprime nela. O dono renomeia e escolhe outra como padrão.
 * - A ilha do item é gravada no lançamento (`ItemPedido.ilhaId`): produto > categoria > padrão.
 * - Documentos do pedido: o ticket de entrega na impressora PRINCIPAL e uma ordem de produção (OP)
 *   por ilha com impressora PRÓPRIA que tem itens. Ilha sem impressora própria só ganha OP (na
 *   principal) com a opção da loja "Imprimir ordem de produção": loja com uma impressora só e a
 *   opção desligada imprime um papel só, como antes.
 * - Salão: "Enviar à cozinha" manda os itens ainda não enviados, numa OP por ilha (sempre, mesmo
 *   sem impressora própria: é o único papel da cozinha). Item removido depois de enviado = aviso
 *   "CANCELADO" (CANCELAMENTO_ITEM) na ilha dele.
 * - Sem excluir: desativar tira a ilha do roteamento (os itens vão para a seguinte).
 * Mudanças avisam o PDV (`impressoras:atualizadas`): o agente recarrega a configuração.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp, ehDuplicado, ehInexistente } from '../lib/erros.js';
import { emitirParaEquipe } from '../lib/eventos.js';
import { ilhaDoProduto, ilhasDasOrdens, itensPorIlha } from '@restaurante/shared/ilhas';
import * as ilhaRepo from '../repositories/ilha.repository.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';

export const NOME_ILHA_PADRAO = 'Cozinha';

const nomeEmUso = () => new ErroHttp(409, 'Já existe uma ilha com este nome', { codigo: 'NOME_EM_USO' });
const naoEncontrada = () => new ErroHttp(404, 'Ilha não encontrada', { codigo: 'NAO_ENCONTRADO' });
const ilhaInvalida = () => new ErroHttp(422, 'Ilha não encontrada nesta loja', { codigo: 'ILHA_INVALIDA' });

export const avisarImpressoras = (lojaId) => emitirParaEquipe(lojaId, 'impressoras:atualizadas', {});

/** Formato da impressora para o PDV e a retaguarda. */
export const impressoraPublica = (i) =>
  i
    ? {
        tipo: i.tipo,
        nomeWindows: i.nomeWindows ?? null,
        ip: i.ip ?? null,
        porta: i.porta ?? null,
        largura: i.largura,
        tabela: i.tabela,
        guilhotina: i.guilhotina,
        qrMapa: i.qrMapa,
      }
    : null;

const ilhaPublica = ({ _count, impressora, ...i }) => ({
  ...i,
  impressora: impressoraPublica(impressora),
  quantidadeProdutos: _count?.produtos ?? 0,
  quantidadeCategorias: _count?.categorias ?? 0,
});

/**
 * Cria a ilha padrão se a loja não tiver (loja nova, banco de teste). "Cozinha" já existindo
 * sem ser padrão vira a padrão. Corrida com outra chamada = a outra venceu (nada a fazer).
 */
export async function garantirIlhaPadrao(lojaId, db = prisma) {
  if (await ilhaRepo.buscarPadrao(lojaId, db)) return;
  try {
    const mesmoNome = await ilhaRepo.buscarPorNome(lojaId, NOME_ILHA_PADRAO, db);
    if (mesmoNome) await ilhaRepo.atualizar(lojaId, mesmoNome.id, { padrao: true, ativa: true }, db);
    else await ilhaRepo.criar(lojaId, { nome: NOME_ILHA_PADRAO, padrao: true }, db);
  } catch (err) {
    if (!ehDuplicado(err)) throw err;
  }
}

export async function listar(lojaId) {
  await garantirIlhaPadrao(lojaId);
  return (await ilhaRepo.listar(lojaId)).map(ilhaPublica);
}

/** @param {{ nome: string, ordem?: number }} dados */
export async function criar(lojaId, dados) {
  try {
    const ilha = await ilhaRepo.criar(lojaId, { nome: dados.nome, ordem: dados.ordem ?? 0 });
    avisarImpressoras(lojaId);
    return ilhaPublica(ilha);
  } catch (err) {
    if (ehDuplicado(err)) throw nomeEmUso();
    throw err;
  }
}

/**
 * @param {{ nome?: string, ativa?: boolean, ordem?: number, padrao?: true }} dados
 *   `padrao: true` passa a padrão para esta ilha (a antiga deixa de ser). A padrão não se
 *   desativa (422 ILHA_PADRAO): escolha outra como padrão antes.
 */
export async function atualizar(lojaId, id, dados) {
  try {
    const ilha = await prisma.$transaction(async (tx) => {
      const atual = await ilhaRepo.buscar(lojaId, id, tx);
      if (!atual) throw naoEncontrada();
      const ficaPadrao = dados.padrao === true || atual.padrao;
      if (ficaPadrao && dados.ativa === false) {
        throw new ErroHttp(422, 'A ilha padrão não pode ser desativada. Escolha outra como padrão antes.', { codigo: 'ILHA_PADRAO' });
      }
      const { padrao, ...resto } = dados;
      if (padrao === true && !atual.padrao) {
        await ilhaRepo.tirarPadrao(lojaId, tx);
        resto.padrao = true;
        resto.ativa = true;
      }
      return ilhaRepo.atualizar(lojaId, id, resto, tx);
    });
    avisarImpressoras(lojaId);
    return ilhaPublica(ilha);
  } catch (err) {
    if (ehDuplicado(err)) throw nomeEmUso();
    if (ehInexistente(err)) throw naoEncontrada();
    throw err;
  }
}

async function conferirIlha(lojaId, ilhaId, db = prisma) {
  if (ilhaId == null) return;
  if (!(await ilhaRepo.buscar(lojaId, ilhaId, db))) throw ilhaInvalida();
}

/** Ilha da categoria inteira (null = a padrão). Os produtos sem ilha própria seguem a categoria. */
export async function definirIlhaDaCategoria(lojaId, categoriaId, ilhaId) {
  await conferirIlha(lojaId, ilhaId);
  const count = await ilhaRepo.definirIlhaDaCategoria(lojaId, categoriaId, ilhaId);
  if (!count) throw new ErroHttp(404, 'Categoria não encontrada', { codigo: 'NAO_ENCONTRADO' });
  return { categoriaId, ilhaId };
}

/** Cadastro do produto (unitário e em lote): a ilha precisa ser da loja. */
export const conferirIlhaDoProduto = conferirIlha;

// ───────── Roteamento ─────────

/** Ilha de cada produto (linha de buscarProdutosParaPedido) no lançamento. */
export async function resolvedorDeIlhas(lojaId, db = prisma) {
  const ctx = await ilhaRepo.contexto(lojaId, db);
  return (produto) => ilhaDoProduto({ ilhaId: produto.ilhaId, categoriaIlhaId: produto.categoria?.ilhaId }, ctx);
}

/** Uma OP (ou aviso) por ilha, cada uma com os seus itens. Item sem ilha = a padrão. */
async function documentosPorIlha(tx, { lojaId, pedidoId, tipo, itens, ilhas, usuarioId = null, adicional = false, refacao = false }) {
  const { padraoId } = await ilhaRepo.contexto(lojaId, tx);
  const porIlha = itensPorIlha(itens, padraoId);
  const trabalhos = [];
  for (const ilhaId of ilhas) {
    const itemIds = (porIlha.get(ilhaId) ?? []).map((i) => i.id);
    if (!itemIds.length) continue;
    trabalhos.push(
      await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId, tipo, status: 'PENDENTE', ilhaId, itemIds, usuarioId, adicional, ...(refacao && { refacao: true }) }, tx),
    );
  }
  return trabalhos;
}

/**
 * Trabalhos de impressão do pedido (PEDIDO ou CANCELAMENTO), dentro da transação de quem chama.
 * PEDIDO: o ticket de entrega na principal e uma OP por ilha (as com impressora própria; todas
 * com a opção da loja ligada); os itens ficam marcados como enviados à cozinha.
 * CANCELAMENTO: o cancelamento completo na principal e o "CANCELADO" nas ilhas com impressora
 * própria que receberam a OP (a que imprimiu na principal já tem o cancelamento completo ali).
 * @returns {Promise<object>} o trabalho da principal (o que os chamadores já emitiam)
 */
export async function criarDocumentos(tx, { lojaId, pedidoId, tipo, agora = new Date(), usuarioId = null, refacao = false }) {
  // `refacao` (Etapa 3 dos entregadores): comanda nova do mesmo pedido, perdido pelo entregador.
  const principal = await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId, tipo, status: 'PENDENTE', ...(refacao && { refacao: true }) }, tx);
  const ctx = await ilhaRepo.contexto(lojaId, tx);
  if (tipo === 'CANCELAMENTO') {
    const ilhas = (await ilhaRepo.ilhasQueReceberam(pedidoId, tx)).filter((id) => ctx.comImpressora.has(id));
    // Com quem cancelou ("Cancelado por …" no papel da ilha).
    for (const ilhaId of ilhas) await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId, tipo, status: 'PENDENTE', ilhaId, usuarioId }, tx);
    return principal;
  }
  const itens = await ilhaRepo.ilhasDosItens(pedidoId, tx);
  const todas = await ilhaRepo.imprimeOrdemProducao(lojaId, tx);
  const ilhas = ilhasDasOrdens(itens, { comImpressora: ctx.comImpressora, todas, padraoId: ctx.padraoId });
  await documentosPorIlha(tx, { lojaId, pedidoId, tipo: 'PEDIDO', itens, ilhas, refacao });
  await ilhaRepo.marcarEnviados(itens.map((i) => i.id), agora, tx);
  return principal;
}

/**
 * Salão: os itens ainda não enviados vão para a cozinha, numa OP por ilha (todas as ilhas com
 * item, com ou sem impressora própria). Do segundo papel em diante, "ADICIONAL". Itens de
 * categoria que não imprime no salão (ex.: cerveja) contam como enviados, sem papel. Dentro da
 * transação de quem chama (comanda travada). Nada a imprimir = [].
 * @returns {Promise<object[]>} os trabalhos criados
 */
export async function enviarItensACozinha(tx, { lojaId, pedidoId, usuarioId = null, agora = new Date(), itemIds = null }) {
  // `itemIds`: só esses (o lote do app do garçom); sem ele, todos os ainda não enviados (PDV).
  const todos = await ilhaRepo.itensParaEnviar(pedidoId, tx, itemIds);
  const semPapel = todos.filter((i) => i.semPapel).map((i) => i.id);
  if (semPapel.length) await ilhaRepo.marcarEnviados(semPapel, agora, tx);
  const itens = todos.filter((i) => !i.semPapel);
  if (!itens.length) return [];
  const adicional = await ilhaRepo.jaEnviouAlgum(pedidoId, tx);
  const { padraoId } = await ilhaRepo.contexto(lojaId, tx);
  const ilhas = ilhasDasOrdens(itens, { comImpressora: [], todas: true, padraoId });
  const trabalhos = await documentosPorIlha(tx, { lojaId, pedidoId, tipo: 'PEDIDO', itens, ilhas, usuarioId, adicional });
  await ilhaRepo.marcarEnviados(itens.map((i) => i.id), agora, tx);
  return trabalhos;
}

/**
 * Salão: itens recém-lançados de categoria que não imprime no salão contam como enviados na hora
 * (sem papel; fora do "a enviar"). Dentro da transação de quem chama.
 */
export function marcarSemPapel(tx, { pedidoId, itemIds, agora = new Date() }) {
  return ilhaRepo.marcarSemPapel(pedidoId, itemIds, agora, tx);
}

/**
 * Itens removidos (já marcados) que tinham ido para a cozinha: um "CANCELADO" por ilha, só com
 * eles. Os não enviados saem sem papel. Dentro da transação de quem chama.
 * @returns {Promise<object[]>}
 */
export async function avisarItensCancelados(tx, { lojaId, pedidoId, itemIds, usuarioId = null }) {
  if (!itemIds?.length) return [];
  const itens = await ilhaRepo.itensEnviados(pedidoId, itemIds, tx);
  if (!itens.length) return [];
  const { padraoId } = await ilhaRepo.contexto(lojaId, tx);
  const ilhas = ilhasDasOrdens(itens, { comImpressora: [], todas: true, padraoId });
  return documentosPorIlha(tx, { lojaId, pedidoId, tipo: 'CANCELAMENTO_ITEM', itens, ilhas, usuarioId });
}

/**
 * Opções da loja (retaguarda › Ilhas de impressão › Impressão): ordem de produção nas ilhas sem
 * impressora e o ticket da conta ao finalizar comanda do salão (SEMPRE | NUNCA | PERGUNTAR).
 */
export async function opcoesDeImpressao(lojaId) {
  const o = await ilhaRepo.opcoesDeImpressao(lojaId);
  return { imprimirOrdemProducao: Boolean(o?.imprimirOrdemProducao), ticketContaSalao: o?.ticketContaSalao ?? 'PERGUNTAR' };
}

/** Grava só os campos que vieram. */
export async function definirOpcoesDeImpressao(lojaId, { imprimirOrdemProducao, ticketContaSalao }) {
  const dados = {
    ...(imprimirOrdemProducao !== undefined && { imprimirOrdemProducao }),
    ...(ticketContaSalao !== undefined && { ticketContaSalao }),
  };
  const r = await ilhaRepo.definirOpcoesDeImpressao(lojaId, dados);
  avisarImpressoras(lojaId);
  return r;
}

// ───────── Impressoras (tela "Impressoras" do PDV) ─────────

/** `{ principal, ilhas: [{ id, nome, padrao, ativa, impressora }] }` (só ilhas ativas). */
export async function impressorasDaLoja(lojaId) {
  await garantirIlhaPadrao(lojaId);
  const [ilhas, impressoras] = await Promise.all([ilhaRepo.listar(lojaId), ilhaRepo.listarImpressoras(lojaId)]);
  return {
    principal: impressoraPublica(impressoras.find((i) => i.ilhaId == null)),
    ilhas: ilhas
      .filter((i) => i.ativa)
      .map((i) => ({ id: i.id, nome: i.nome, padrao: i.padrao, impressora: impressoraPublica(i.impressora) })),
  };
}

/**
 * Grava (ou apaga, com `dados` null) a impressora da principal (`ilhaId` null) ou de uma ilha.
 * Ilha sem impressora = os itens dela saem só no cupom completo da principal.
 */
export async function definirImpressora(lojaId, ilhaId, dados) {
  await conferirIlha(lojaId, ilhaId);
  const campos = dados && {
    tipo: dados.tipo,
    nomeWindows: dados.tipo === 'USB' ? dados.nomeWindows : null,
    ip: dados.tipo === 'REDE' ? dados.ip : null,
    porta: dados.tipo === 'REDE' ? dados.porta : null,
    largura: dados.largura,
    tabela: dados.tabela,
    guilhotina: dados.guilhotina,
    qrMapa: dados.qrMapa,
  };
  try {
    const impressora = await prisma.$transaction(async (tx) => {
      if (!campos) {
        await ilhaRepo.apagarImpressora(lojaId, ilhaId, tx);
        return null;
      }
      const atual = await ilhaRepo.buscarImpressora(lojaId, ilhaId, tx);
      return atual
        ? ilhaRepo.atualizarImpressora(atual.id, campos, tx)
        : ilhaRepo.criarImpressora(lojaId, ilhaId, campos, tx);
    });
    avisarImpressoras(lojaId);
    return impressoraPublica(impressora);
  } catch (err) {
    if (ehDuplicado(err)) throw new ErroHttp(409, 'A impressora foi salva ao mesmo tempo em outro lugar. Tente de novo.', { codigo: 'CONFLITO' });
    throw err;
  }
}
