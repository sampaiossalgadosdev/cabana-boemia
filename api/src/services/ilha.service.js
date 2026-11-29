/**
 * Ilhas de impressão (cozinhas) e impressoras da loja.
 *
 * - Toda loja tem uma ilha padrão ("Cozinha", criada sozinha): produto sem ilha (e de
 *   categoria sem ilha) imprime nela. O dono renomeia e escolhe outra como padrão.
 * - A ilha do item é gravada no lançamento (`ItemPedido.ilhaId`): produto > categoria > padrão.
 * - Documentos do pedido: o cupom completo na impressora PRINCIPAL (como antes) e um documento
 *   por ilha com impressora PRÓPRIA que tem itens. Ilha sem impressora própria não gera nada a
 *   mais: loja com uma impressora só imprime exatamente como antes.
 * - Sem excluir: desativar tira a ilha do roteamento (os itens vão para a seguinte).
 * Mudanças avisam o PDV (`impressoras:atualizadas`): o agente recarrega a configuração.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp, ehDuplicado, ehInexistente } from '../lib/erros.js';
import { emitirParaEquipe } from '../lib/eventos.js';
import { ilhaDoProduto, ilhasDosDocumentos } from '@restaurante/shared/ilhas';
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

/** Em lote: a mesma ilha (ou null = seguir a categoria) para vários produtos da loja. */
export async function definirIlhaDosProdutos(lojaId, produtoIds, ilhaId) {
  await conferirIlha(lojaId, ilhaId);
  if ((await ilhaRepo.contarProdutos(lojaId, produtoIds)) !== produtoIds.length) {
    throw new ErroHttp(422, 'Produto não encontrado nesta loja', { codigo: 'PRODUTO_INVALIDO' });
  }
  return { atualizados: await ilhaRepo.definirIlhaDosProdutos(lojaId, produtoIds, ilhaId) };
}

/** Cadastro do produto (unitário): a ilha precisa ser da loja. */
export const conferirIlhaDoProduto = conferirIlha;

// ───────── Roteamento ─────────

/** Ilha de cada produto (linha de buscarProdutosParaPedido) no lançamento. */
export async function resolvedorDeIlhas(lojaId, db = prisma) {
  const ctx = await ilhaRepo.contexto(lojaId, db);
  return (produto) => ilhaDoProduto({ ilhaId: produto.ilhaId, categoriaIlhaId: produto.categoria?.ilhaId }, ctx);
}

/**
 * Trabalhos de impressão do pedido (PEDIDO ou CANCELAMENTO), dentro da transação de quem chama:
 * o da principal (cupom completo, como antes) e um por ilha. PEDIDO: ilhas com impressora
 * própria que têm itens. CANCELAMENTO: as ilhas que receberam o pedido, só com os itens delas.
 * @returns {Promise<object>} o trabalho da principal (o que os chamadores já emitiam)
 */
export async function criarDocumentos(tx, { lojaId, pedidoId, tipo }) {
  const principal = await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId, tipo, status: 'PENDENTE' }, tx);
  const ilhas =
    tipo === 'CANCELAMENTO'
      ? await ilhaRepo.ilhasQueReceberam(pedidoId, tx)
      : ilhasDosDocumentos(await ilhaRepo.ilhasDosItens(pedidoId, tx), (await ilhaRepo.contexto(lojaId, tx)).comImpressora);
  for (const ilhaId of ilhas) {
    await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId, tipo, status: 'PENDENTE', ilhaId }, tx);
  }
  return principal;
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
