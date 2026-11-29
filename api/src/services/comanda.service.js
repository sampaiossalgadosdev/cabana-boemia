/**
 * Comandas do salão: Pedido canal SALAO que fica ABERTO enquanto o cliente
 * come, recebendo itens aos poucos.
 *
 * - Abrir: pedido sem itens, total 0, com número do dia; não imprime nada.
 * - Lançar item: na hora, numa transação que trava a comanda, revalida o
 *   produto, calcula o preço SÓ com o banco (POR_KG = round(preço × g / 1000)),
 *   baixa o estoque com a mesma regra atômica do `criarPedido` e recalcula os totais.
 * - Remover item: marca `canceladoEm` e devolve exatamente o que aquele item baixou.
 * - Observação e quantidade de uma linha da tela (vários itens de uma vez):
 *   mais unidades = itens novos de 1 (baixa como o lançamento); menos =
 *   remove os mais recentes (devolve o que baixaram).
 * - Enviar à cozinha ("Enviar à cozinha e sair" do PDV): os itens ainda não enviados vão numa
 *   ordem de produção por ilha ("ADICIONAL" do segundo envio em diante). Item removido depois
 *   de enviado = aviso "CANCELADO" na ilha dele; item já enviado não muda de observação nem de
 *   adicionais (409 ITEM_JA_ENVIADO: remova e lance de novo).
 * - Fechar ("Receber e finalizar"): forma de pagamento obrigatória e caixa aberto (409
 *   CAIXA_FECHADO) → envia à cozinha o que faltava e FINALIZADO com o `caixaId`; cupom CONTA
 *   só se pedido. Fechar não mexe no estoque (a baixa já aconteceu no lançamento).
 *
 * Toda alteração trava a linha do pedido primeiro (pedido → produtos →
 * insumos, a mesma ordem do cancelamento): lançar e fechar ao mesmo tempo
 * nunca deixa item numa comanda fechada. Eventos só depois do commit.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { diaOperacional, paraCampoData } from '../lib/fuso.js';
import { horaVirada } from './diaOperacional.service.js';
import { emitirParaEquipe } from '../lib/eventos.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import * as comandaRepo from '../repositories/comanda.repository.js';
import {
  OPCOES_TRANSACAO,
  baixarEstoque,
  calcularValores,
  estornarVendas,
  gravarItens,
  motivoIndisponivel,
  necessidadesDeEstoque,
  pedidoPublico,
  ehDaLoja,
  resolverAdicionais,
  erroAdicionalIndisponivel,
} from './pedido.service.js';
import { valorDaLinha } from '@restaurante/shared/adicionais';
import { exigirCaixaAberto } from './caixa.service.js';
import * as ilhaService from './ilha.service.js';

const naoEncontrada = () => new ErroHttp(404, 'Comanda não encontrada', { codigo: 'NAO_ENCONTRADO' });

/**
 * Trava a comanda e confere que ainda está aberta.
 * Não existe ou não é do salão = 404; fechada/cancelada = 409 PEDIDO_ENCERRADO.
 */
async function travarAberta(tx, lojaId, id) {
  const c = await comandaRepo.travar(lojaId, id, tx);
  if (!c || c.canal !== 'SALAO') throw naoEncontrada();
  if (c.status !== 'ABERTO') {
    const situacao = c.status === 'CANCELADO' ? 'cancelada' : 'fechada';
    throw new ErroHttp(409, `Comanda já está ${situacao}`, { codigo: 'PEDIDO_ENCERRADO' });
  }
  return c;
}

function avisar(lojaId, comanda, trabalhos = []) {
  emitirParaEquipe(lojaId, 'pedido:atualizado', comanda);
  // Um aviso basta: o agente reserva todos os pendentes da loja.
  if (trabalhos.length) emitirParaEquipe(lojaId, 'impressao:nova', trabalhos[0]);
  return comanda;
}

const itemJaEnviado = () =>
  new ErroHttp(409, 'Já foi para a cozinha: remova e lance de novo', { codigo: 'ITEM_JA_ENVIADO' });

/**
 * "Enviar à cozinha": os itens ainda não enviados saem numa ordem de produção por ilha.
 * Nada a enviar = nada impresso. Comanda fechada/cancelada = 409 PEDIDO_ENCERRADO.
 * @returns {Promise<{ comanda: object, enviados: number }>} `enviados` = unidades que foram agora
 */
export async function enviarParaCozinha(lojaId, id, { usuarioId = null, agora = new Date() } = {}) {
  const { pedido, trabalhos, enviados } = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    // Unidades (prato por kg = 1), como o "N a enviar" da tela.
    const pendentes = (await pedidoRepo.buscarPorId(id, tx)).itens
      .filter((i) => !i.enviadoCozinhaEm)
      .reduce((s, i) => s + (i.pesoGramas ? 1 : i.quantidade), 0);
    const trabalhos = await ilhaService.enviarItensACozinha(tx, { lojaId, pedidoId: id, usuarioId, agora });
    return { pedido: await pedidoRepo.buscarPorId(id, tx), trabalhos, enviados: pendentes };
  }, OPCOES_TRANSACAO);
  return { comanda: avisar(lojaId, pedidoPublico(pedido), trabalhos), enviados };
}

/** @param {{ nomeCliente: string, mesaRotulo?: string | null }} dados */
export async function abrirComanda(lojaId, { nomeCliente, mesaRotulo = null }, { usuarioId = null, agora = new Date() } = {}) {
  const pedido = await prisma.$transaction(async (tx) => {
    const dia = diaOperacional(agora, await horaVirada(lojaId, tx));
    const numeroDia = await pedidoRepo.proximoNumeroDoDia(lojaId, dia, tx);
    const { id } = await pedidoRepo.criarPedido(
      {
        lojaId,
        numeroDia,
        dataRef: paraCampoData(dia),
        canal: 'SALAO',
        status: 'ABERTO',
        nomeCliente,
        mesaRotulo,
        criadoPorId: usuarioId,
        criadoEm: agora,
      },
      tx,
    );
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  const comanda = pedidoPublico(pedido);
  emitirParaEquipe(lojaId, 'pedido:novo', comanda);
  return comanda;
}

export async function listarAbertas(lojaId) {
  return (await comandaRepo.listarAbertas(lojaId)).map(pedidoPublico);
}

export async function buscarComanda(lojaId, id) {
  const p = await pedidoRepo.buscarPorId(id);
  if (!ehDaLoja(p, lojaId) || p.canal !== 'SALAO') throw naoEncontrada();
  return pedidoPublico(p);
}

/**
 * @param {{ produtoId: number, quantidade?: number, pesoGramas?: number | null, observacao?: string | null }} item
 */
export async function lancarItem(lojaId, id, item, { usuarioId = null } = {}) {
  const pedido = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);

    const [produto] = await pedidoRepo.buscarProdutosParaPedido(lojaId, [item.produtoId], tx);
    const motivo = motivoIndisponivel(produto, { canal: 'SALAO' });
    if (motivo) {
      throw new ErroHttp(409, `Indisponível agora: ${produto?.nome ?? `produto ${item.produtoId}`} (${motivo})`, {
        codigo: 'PRODUTO_INDISPONIVEL',
        detalhes: [{ produtoId: item.produtoId, nome: produto?.nome ?? null, motivo }],
      });
    }
    if (produto.tipoPreco !== 'POR_KG' && item.pesoGramas != null) {
      throw new ErroHttp(400, `"${produto.nome}" não é vendido por peso`, { codigo: 'VALIDACAO' });
    }

    const linha = {
      produtoId: produto.id,
      quantidade: item.quantidade ?? 1,
      pesoGramas: item.pesoGramas,
      observacao: item.observacao,
      adicionais: item.adicionais,
    };
    const { linhas } = calcularValores([linha], new Map([[produto.id, produto]]));
    await baixarEstoque(tx, necessidadesDeEstoque(linhas));
    await gravarItens(tx, id, linhas, usuarioId);
    await comandaRepo.recalcularTotais(id, tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

export async function removerItem(lojaId, id, itemId, { usuarioId = null, agora = new Date() } = {}) {
  const { pedido, trabalhos } = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    if ((await comandaRepo.cancelarItemSeAtivo(id, itemId, agora, tx)) === 0) {
      const item = await comandaRepo.buscarItem(id, itemId, tx);
      if (!item) throw new ErroHttp(404, 'Item não encontrado nesta comanda', { codigo: 'NAO_ENCONTRADO' });
      throw new ErroHttp(409, 'Item já foi removido', { codigo: 'ITEM_JA_REMOVIDO' });
    }
    await estornarVendas(tx, await comandaRepo.vendasDoItem(itemId, tx), usuarioId);
    await comandaRepo.recalcularTotais(id, tx);
    // Já tinha ido para a cozinha: "CANCELADO" na ilha dele.
    const trabalhos = await ilhaService.avisarItensCancelados(tx, { lojaId, pedidoId: id, itemIds: [itemId], usuarioId });
    return { pedido: await pedidoRepo.buscarPorId(id, tx), trabalhos };
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido), trabalhos);
}

/**
 * Itens ativos desta comanda, com esses ids. Algum que não é dela = 404;
 * algum já removido = 409 ITEM_JA_REMOVIDO (outro PDV mexeu antes).
 */
async function itensAtivos(tx, id, itemIds) {
  const itens = await comandaRepo.buscarItens(id, itemIds, tx);
  if (itens.length !== itemIds.length) {
    throw new ErroHttp(404, 'Item não encontrado nesta comanda', { codigo: 'NAO_ENCONTRADO' });
  }
  if (itens.some((i) => i.canceladoEm)) {
    throw new ErroHttp(409, 'Algum item já foi removido. Confira a comanda.', { codigo: 'ITEM_JA_REMOVIDO' });
  }
  return itens;
}

/**
 * Observação de um ou mais itens (as unidades escolhidas de uma linha da
 * tela). `null` apaga. Não mexe em preço nem estoque.
 * @param {{ itemIds: number[], observacao: string | null }} dados
 */
export async function alterarObservacao(lojaId, id, { itemIds, observacao }) {
  const pedido = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    if ((await itensAtivos(tx, id, itemIds)).some((i) => i.enviadoCozinhaEm)) throw itemJaEnviado();
    await comandaRepo.definirObservacao(id, itemIds, observacao, tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

/**
 * Quantidade de uma linha da tela (itens do mesmo produto, sem peso).
 * Mais: cria itens de 1 unidade com a observação da linha (preço do banco,
 * baixa atômica, como o lançamento). Menos: remove os itens mais recentes e
 * devolve exatamente o que eles baixaram. 0 = remove a linha inteira.
 * @param {{ itemIds: number[], quantidade: number }} dados
 */
export async function alterarQuantidade(lojaId, id, { itemIds, quantidade }, { usuarioId = null, agora = new Date() } = {}) {
  const { pedido, trabalhos } = await prisma.$transaction(async (tx) => {
    let trabalhos = [];
    await travarAberta(tx, lojaId, id);
    const itens = await itensAtivos(tx, id, itemIds);
    if (itens.some((i) => i.pesoGramas != null) || new Set(itens.map((i) => i.produtoId)).size > 1) {
      throw new ErroHttp(422, 'Só dá para alterar a quantidade de itens do mesmo produto, vendidos por unidade', {
        codigo: 'LINHA_INVALIDA',
      });
    }
    const atual = itens.reduce((s, i) => s + i.quantidade, 0);

    if (quantidade > atual) {
      const produtoId = itens[0].produtoId;
      const [produto] = await pedidoRepo.buscarProdutosParaPedido(lojaId, [produtoId], tx);
      const motivo = motivoIndisponivel(produto, { canal: 'SALAO' });
      if (motivo) {
        throw new ErroHttp(409, `Indisponível agora: ${produto?.nome ?? `produto ${produtoId}`} (${motivo})`, {
          codigo: 'PRODUTO_INDISPONIVEL',
          detalhes: [{ produtoId, nome: produto?.nome ?? null, motivo }],
        });
      }
      // Unidades novas com a observação e os adicionais da linha (adicionais pelo preço de agora;
      // um que ficou inativo = 409 ADICIONAL_INDISPONIVEL e nada muda).
      const { observacao, adicionais } = itens.at(-1);
      const novos = Array.from({ length: quantidade - atual }, () => ({ produtoId, quantidade: 1, observacao, adicionais }));
      const { linhas } = calcularValores(novos, new Map([[produtoId, produto]]));
      await baixarEstoque(tx, necessidadesDeEstoque(linhas));
      await gravarItens(tx, id, linhas, usuarioId);
    } else if (quantidade < atual) {
      // Do mais recente para o mais antigo, enquanto não passar do pedido.
      let restante = atual;
      const sair = [];
      for (const item of [...itens].reverse()) {
        if (restante - item.quantidade < quantidade) continue;
        sair.push(item.id);
        restante -= item.quantidade;
        if (restante === quantidade) break;
      }
      if (restante !== quantidade) {
        throw new ErroHttp(422, 'Não dá para chegar nessa quantidade: algum item foi lançado em várias unidades de uma vez', {
          codigo: 'QUANTIDADE_INDIVISIVEL',
        });
      }
      const vendas = [];
      for (const itemId of sair) {
        await comandaRepo.cancelarItemSeAtivo(id, itemId, agora, tx);
        vendas.push(...(await comandaRepo.vendasDoItem(itemId, tx)));
      }
      await estornarVendas(tx, vendas, usuarioId);
      trabalhos = await ilhaService.avisarItensCancelados(tx, { lojaId, pedidoId: id, itemIds: sair, usuarioId });
    }
    await comandaRepo.recalcularTotais(id, tx);
    return { pedido: await pedidoRepo.buscarPorId(id, tx), trabalhos };
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido), trabalhos);
}

/**
 * Adicionais das unidades escolhidas de uma linha (itens do mesmo produto, sem
 * peso). Troca a lista inteira de cada item (vazia = tira todos), conferida e
 * precificada pelo banco agora; o preço do produto gravado no item não muda.
 * Não mexe no estoque (adicionais não baixam).
 * @param {{ itemIds: number[], adicionais: { adicionalId: number, quantidade: number }[] }} dados
 */
export async function alterarAdicionais(lojaId, id, { itemIds, adicionais }) {
  const pedido = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    const itens = await itensAtivos(tx, id, itemIds);
    if (itens.some((i) => i.pesoGramas != null) || new Set(itens.map((i) => i.produtoId)).size > 1) {
      throw new ErroHttp(422, 'Só dá para mudar os adicionais de itens do mesmo produto, vendidos por unidade', {
        codigo: 'LINHA_INVALIDA',
      });
    }
    if (itens.some((i) => i.enviadoCozinhaEm)) throw itemJaEnviado();
    const [produto] = await pedidoRepo.buscarProdutosParaPedido(lojaId, [itens[0].produtoId], tx);
    if (!produto) throw new ErroHttp(409, 'Este produto não existe mais', { codigo: 'PRODUTO_INDISPONIVEL' });
    const indisponiveis = [];
    const resolvidos = resolverAdicionais(produto, adicionais, indisponiveis);
    if (indisponiveis.length) throw erroAdicionalIndisponivel(indisponiveis);
    for (const item of itens) {
      const total = valorDaLinha(item.precoUnitarioCentavos, item.quantidade, resolvidos);
      await comandaRepo.trocarAdicionais(item.id, resolvidos, total, tx);
    }
    await comandaRepo.recalcularTotais(id, tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

/**
 * @param {{ formaPagamento: string, imprimirConta?: boolean }} dados
 * @returns {Promise<{ comanda: object, trabalho: object | null }>}
 */
export async function fecharComanda(lojaId, id, { formaPagamento, imprimirConta = false }, { usuarioId = null, agora = new Date() } = {}) {
  const { pedido, trabalho, ordens } = await prisma.$transaction(async (tx) => {
    // Caixa antes da comanda: mesma ordem de travas da finalização do delivery.
    const caixaId = await exigirCaixaAberto(lojaId, tx);
    await travarAberta(tx, lojaId, id);
    if ((await comandaRepo.contarItensAtivos(id, tx)) === 0) {
      throw new ErroHttp(409, 'A comanda não tem itens. Lance os itens ou exclua a comanda.', {
        codigo: 'COMANDA_VAZIA',
      });
    }
    // O que ainda não foi para a cozinha vai agora (finalizar sem ter enviado não perde o pedido).
    const ordens = await ilhaService.enviarItensACozinha(tx, { lojaId, pedidoId: id, usuarioId, agora });
    await comandaRepo.fechar(id, { formaPagamento, finalizadoEm: agora, caixaId }, tx);
    const trabalho = imprimirConta
      ? await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId: id, tipo: 'CONTA', status: 'PENDENTE' }, tx)
      : null;
    return { pedido: await pedidoRepo.buscarPorId(id, tx), trabalho, ordens };
  }, OPCOES_TRANSACAO);
  const comanda = avisar(lojaId, pedidoPublico(pedido), trabalho ? [trabalho] : ordens);
  return { comanda, trabalho };
}
