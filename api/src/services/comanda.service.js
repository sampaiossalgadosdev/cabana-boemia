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
 * - Receber por item: o atendente escolhe itens (ou partes de uma unidade dividida) e recebe numa
 *   forma; cada recebimento fica gravado na hora (`Recebimento`, caixa aberto exigido) e conta no
 *   caixa no recebimento. Item pago não é removido nem muda (409 ITEM_PAGO "Item já pago.").
 *   Desfazer um recebimento solta os itens (fica o registro: quem e quando).
 * - Dividir uma unidade não paga em 2–20 partes (só para receber; o item, o estoque, os relatórios e o
 *   envio à cozinha não mudam). Desfazer a divisão: só sem parte paga.
 * - Finalizar ("Receber e finalizar" → "Finalizar"): caixa aberto; sem a forma, só com tudo pago
 *   (409 COMANDA_COM_SALDO); com a forma (PDV antigo, atalho do fechamento do caixa), recebe o que
 *   falta nela antes. Envia à cozinha o que faltava; ticket da conta conforme a opção da loja.
 *   Fechar não mexe no estoque (a baixa já aconteceu no lançamento).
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
  carregarParaValores,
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
import { chaveDaPizza, ehPizza } from '@restaurante/shared/pizza';
import { chaveDasEscolhas } from '@restaurante/shared/escolhas';
import { dividirValor, emAberto, itemComPagamento, PARTES_MAX, PARTES_MIN } from '@restaurante/shared/recebimento';
import { formatarDinheiro } from '@restaurante/shared/cupom';
import { exigirCaixaAberto } from './caixa.service.js';
import * as ilhaService from './ilha.service.js';
import { conferirSemPendencia } from './insumoDiario.service.js';

const naoEncontrada = () => new ErroHttp(404, 'Comanda não encontrada', { codigo: 'NAO_ENCONTRADO' });

/** Produto (e sabores da pizza) que não pode ser lançado agora = 409 PRODUTO_INDISPONIVEL com o motivo. */
function conferirDisponiveis(ids, produtosPorId) {
  for (const produtoId of ids) {
    const produto = produtosPorId.get(produtoId);
    const motivo = motivoIndisponivel(produto, { canal: 'SALAO' });
    if (motivo) {
      throw new ErroHttp(409, `Indisponível agora: ${produto?.nome ?? `produto ${produtoId}`} (${motivo})`, {
        codigo: 'PRODUTO_INDISPONIVEL',
        detalhes: [{ produtoId, nome: produto?.nome ?? null, motivo }],
      });
    }
  }
}

/** Pizza de um item gravado no formato do corpo (`{ tamanhoId, sabores, bordaId }`), ou null. */
function pizzaDaLinha(item) {
  if (item.tamanhoPizzaId == null) return null;
  return {
    tamanhoId: item.tamanhoPizzaId,
    sabores: (item.sabores ?? []).map((s) => s.produtoId),
    bordaId: item.bordaPizzaId ?? null,
    bordaPrecoCentavos: item.bordaPrecoCentavos ?? null,
  };
}

/**
 * Trava a comanda e confere que ainda está aberta.
 * Não existe ou não é do salão = 404; fechada/cancelada = 409 PEDIDO_ENCERRADO.
 */
export async function travarAberta(tx, lojaId, id) {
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

/** Item (ou parte dele) já pago: não sai, não muda de quantidade, observação nem adicionais. */
const itemPago = () => new ErroHttp(409, 'Item já pago.', { codigo: 'ITEM_PAGO' });

const itemJaEnviado = () =>
  new ErroHttp(409, 'Já foi para a cozinha: remova e lance de novo', { codigo: 'ITEM_JA_ENVIADO' });

/** Item que já saiu num papel da cozinha (o sem papel, ex.: cerveja, ainda muda observação e adicionais). */
const foiNoPapel = (i) => Boolean(i.enviadoCozinhaEm) && (i.impressoes?.length ?? 0) > 0;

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
export async function abrirComanda(lojaId, dados, { usuarioId = null, agora = new Date() } = {}) {
  const pedido = await prisma.$transaction((tx) => criarComanda(tx, lojaId, dados, { usuarioId, agora }), OPCOES_TRANSACAO);
  const comanda = pedidoPublico(pedido);
  emitirParaEquipe(lojaId, 'pedido:novo', comanda);
  return comanda;
}

/**
 * Cria a comanda dentro da transação de quem chama (PDV e app do garçom): número do dia, sem
 * itens. Devolve o pedido do banco. O evento `pedido:novo` é de quem chama, depois do commit.
 */
export async function criarComanda(tx, lojaId, { nomeCliente, mesaRotulo = null }, { usuarioId = null, agora = new Date() } = {}) {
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
export async function lancarItem(lojaId, id, item, { usuarioId = null, agora = new Date() } = {}) {
  const pedido = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);

    const linha = {
      produtoId: item.produtoId,
      quantidade: item.quantidade ?? 1,
      pesoGramas: item.pesoGramas,
      observacao: item.observacao,
      adicionais: item.adicionais,
      pizza: item.pizza,
      opcaoId: item.opcaoId ?? null,
      escolhas: item.escolhas ?? [],
    };
    // O produto e, na pizza, os sabores (todos conferidos: ativo e de categoria ativa).
    const { ids, produtosPorId, pizzaria } = await carregarParaValores(tx, lojaId, [linha]);
    conferirDisponiveis(ids, produtosPorId);
    const produto = produtosPorId.get(item.produtoId);
    if (produto.tipoPreco !== 'POR_KG' && item.pesoGramas != null) {
      throw new ErroHttp(400, `"${produto.nome}" não é vendido por peso`, { codigo: 'VALIDACAO' });
    }
    // Insumo do dia não informado: 409 INSUMO_PENDENTE (antes de baixar estoque).
    await conferirSemPendencia(tx, lojaId, [produto], agora);

    const { linhas } = calcularValores([linha], produtosPorId, 0, pizzaria);
    await baixarEstoque(tx, necessidadesDeEstoque(linhas));
    const itemIds = await gravarItens(tx, id, linhas, usuarioId);
    // Categoria que não imprime no salão (ex.: cerveja): já conta como enviada, sem papel.
    await ilhaService.marcarSemPapel(tx, { pedidoId: id, itemIds, agora });
    await comandaRepo.recalcularTotais(id, tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

export async function removerItem(lojaId, id, itemId, { usuarioId = null, agora = new Date() } = {}) {
  const { pedido, trabalhos } = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    const [atual] = await comandaRepo.buscarItens(id, [itemId], tx);
    if (atual && !atual.canceladoEm && itemComPagamento(atual)) throw itemPago();
    if ((await comandaRepo.cancelarItemSeAtivo(id, itemId, agora, tx)) === 0) {
      const item = await comandaRepo.buscarItem(id, itemId, tx);
      if (!item) throw new ErroHttp(404, 'Item não encontrado nesta comanda', { codigo: 'NAO_ENCONTRADO' });
      throw new ErroHttp(409, 'Item já foi removido', { codigo: 'ITEM_JA_REMOVIDO' });
    }
    await estornarVendas(tx, await comandaRepo.vendasDoItem(itemId, tx), usuarioId);
    await comandaRepo.apagarPartes([itemId], tx);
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
    const itens = await itensAtivos(tx, id, itemIds);
    if (itens.some(itemComPagamento)) throw itemPago();
    if (itens.some(foiNoPapel)) throw itemJaEnviado();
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
    if (
      itens.some((i) => i.pesoGramas != null) ||
      new Set(itens.map((i) => i.produtoId)).size > 1 ||
      new Set(itens.map((i) => chaveDaPizza(pizzaDaLinha(i)))).size > 1 ||
      new Set(itens.map((i) => i.opcaoProdutoId ?? null)).size > 1 ||
      new Set(itens.map((i) => chaveDasEscolhas((i.escolhas ?? []).map((e) => e.opcaoEscolhaId)))).size > 1
    ) {
      throw new ErroHttp(422, 'Só dá para alterar a quantidade de itens do mesmo produto, vendidos por unidade', {
        codigo: 'LINHA_INVALIDA',
      });
    }
    const atual = itens.reduce((s, i) => s + i.quantidade, 0);

    if (quantidade > atual) {
      const produtoId = itens[0].produtoId;
      // Unidades novas com a observação, os adicionais, a pizza e a opção da linha (preço de agora;
      // adicional, tamanho, borda, sabor ou opção que saiu do ar = 409 e nada muda).
      const { observacao, adicionais, opcaoProdutoId: opcaoId } = itens.at(-1);
      const escolhas = (itens.at(-1).escolhas ?? []).map((e) => e.opcaoEscolhaId);
      const pizza = pizzaDaLinha(itens.at(-1)) ?? undefined;
      const novos = Array.from({ length: quantidade - atual }, () => ({ produtoId, quantidade: 1, observacao, adicionais, pizza, opcaoId, escolhas }));
      const { ids, produtosPorId, pizzaria } = await carregarParaValores(tx, lojaId, novos);
      conferirDisponiveis(ids, produtosPorId);
      const produto = produtosPorId.get(produtoId);
      await conferirSemPendencia(tx, lojaId, [produto], agora);
      const { linhas } = calcularValores(novos, produtosPorId, 0, pizzaria);
      await baixarEstoque(tx, necessidadesDeEstoque(linhas));
      const novosIds = await gravarItens(tx, id, linhas, usuarioId);
      await ilhaService.marcarSemPapel(tx, { pedidoId: id, itemIds: novosIds, agora });
    } else if (quantidade < atual) {
      // Do mais recente para o mais antigo, enquanto não passar do pedido; item pago não sai.
      let restante = atual;
      const sair = [];
      for (const item of [...itens].reverse()) {
        if (itemComPagamento(item)) continue;
        if (restante - item.quantidade < quantidade) continue;
        sair.push(item.id);
        restante -= item.quantidade;
        if (restante === quantidade) break;
      }
      if (restante !== quantidade) {
        if (itens.some(itemComPagamento)) throw itemPago();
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
      await comandaRepo.apagarPartes(sair, tx);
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
    if (itens.some(itemComPagamento)) throw itemPago();
    // O valor das partes sairia do valor do item: desfazer a divisão antes.
    if (itens.some((i) => i.partes.length)) {
      throw new ErroHttp(409, 'Item dividido: desfaça a divisão antes de mudar os adicionais.', { codigo: 'ITEM_DIVIDIDO' });
    }
    if (itens.some(foiNoPapel)) throw itemJaEnviado();
    const [produto] = await pedidoRepo.buscarProdutosParaPedido(lojaId, [itens[0].produtoId], tx);
    if (!produto) throw new ErroHttp(409, 'Este produto não existe mais', { codigo: 'PRODUTO_INDISPONIVEL' });
    // Pizza não tem adicionais (e o valor dela inclui a borda, que valorDaLinha não conhece).
    if (ehPizza(produto)) throw new ErroHttp(422, 'Pizza não tem adicionais', { codigo: 'ADICIONAL_INVALIDO' });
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

// ───────── Receber por item ─────────

const nadaAReceber = () => new ErroHttp(422, 'Escolha o que receber.', { codigo: 'NADA_A_RECEBER' });

/**
 * Confere os itens e as partes escolhidos (ativos, desta comanda, ainda não pagos; item dividido só
 * pelas partes) e devolve o valor pelo banco.
 */
function conferirEscolha(itens, { itemIds, parteIds }) {
  const porId = new Map(itens.map((i) => [i.id, i]));
  const partes = new Map(itens.flatMap((i) => i.partes.map((pt) => [pt.id, pt])));
  let valor = 0;
  for (const itemId of itemIds) {
    const item = porId.get(itemId);
    if (!item) throw new ErroHttp(409, 'Algum item saiu da comanda. Confira a comanda.', { codigo: 'ITEM_JA_REMOVIDO' });
    if (itemComPagamento(item)) throw itemPago();
    if (item.partes.length) {
      throw new ErroHttp(409, 'Este item foi dividido: receba as partes.', { codigo: 'ITEM_DIVIDIDO' });
    }
    valor += item.totalCentavos;
  }
  for (const parteId of parteIds) {
    const parte = partes.get(parteId);
    if (!parte) throw new ErroHttp(409, 'A divisão mudou. Confira a comanda.', { codigo: 'PARTE_INVALIDA' });
    if (parte.recebimentoId != null) throw itemPago();
    valor += parte.valorCentavos;
  }
  return valor;
}

/**
 * "Receber": os itens e as partes escolhidos ficam pagos nesta forma, gravado na hora. Caixa aberto
 * (travado antes da comanda, como a finalização). O valor sai do banco; diferente do que a tela
 * mostrou = 409 VALOR_ALTERADO (outro PDV mexeu antes). Troco só em dinheiro e maior que o valor.
 * @param {{ itemIds: number[], parteIds: number[], formaPagamento: string, trocoParaCentavos?: number | null,
 *   valorEsperadoCentavos?: number }} dados
 */
export async function receber(lojaId, id, dados, { usuarioId = null, agora = new Date() } = {}) {
  const { itemIds = [], parteIds = [], formaPagamento, trocoParaCentavos = null, valorEsperadoCentavos } = dados;
  const pedido = await prisma.$transaction(async (tx) => {
    const caixaId = await exigirCaixaAberto(lojaId, tx);
    await travarAberta(tx, lojaId, id);
    if (!itemIds.length && !parteIds.length) throw nadaAReceber();
    const valor = conferirEscolha(await comandaRepo.itensParaReceber(id, tx), { itemIds, parteIds });
    if (valorEsperadoCentavos != null && valorEsperadoCentavos !== valor) {
      throw new ErroHttp(409, `O valor mudou para ${formatarDinheiro(valor)}. Confira e receba de novo.`, {
        codigo: 'VALOR_ALTERADO',
        detalhes: { valorCentavos: valor },
      });
    }
    if (valor <= 0) throw nadaAReceber();
    if (trocoParaCentavos != null && (formaPagamento !== 'DINHEIRO' || trocoParaCentavos <= valor)) {
      throw new ErroHttp(400, 'O valor recebido precisa ser maior que o valor a pagar', { codigo: 'TROCO_INVALIDO' });
    }
    const { id: recebimentoId } = await comandaRepo.criarRecebimento(
      { lojaId, pedidoId: id, caixaId, formaPagamento, valorCentavos: valor, trocoParaCentavos, usuarioId, criadoEm: agora },
      tx,
    );
    await comandaRepo.marcarPagos(recebimentoId, { itemIds, parteIds }, tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

/**
 * Desfaz um recebimento (qualquer pessoa da equipe, com a comanda aberta): os itens voltam a não
 * pagos e o recebimento fica como registro (quem desfez e quando; aparece no fechamento do caixa).
 */
export async function desfazerRecebimento(lojaId, id, recebimentoId, { usuarioId = null, agora = new Date() } = {}) {
  const pedido = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    const r = await comandaRepo.buscarRecebimento(id, recebimentoId, tx);
    if (!r) throw new ErroHttp(404, 'Recebimento não encontrado nesta comanda', { codigo: 'NAO_ENCONTRADO' });
    if (r.desfeitoEm) throw new ErroHttp(409, 'Este recebimento já foi desfeito', { codigo: 'RECEBIMENTO_DESFEITO' });
    await comandaRepo.desfazerRecebimento(recebimentoId, { desfeitoEm: agora, desfeitoPorId: usuarioId }, tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

/**
 * "Dividir em N partes" (2–20) uma unidade não paga: só para receber (estoque, relatórios e envio à
 * cozinha não mudam; nada é impresso). Valores por `dividirValor` (soma = valor da unidade, com os
 * adicionais). Item lançado com várias unidades de uma vez (só pela API) = 422 ITEM_INDIVISIVEL.
 */
export async function dividirItem(lojaId, id, itemId, { partes }) {
  const pedido = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    const [item] = await itensAtivos(tx, id, [itemId]);
    if (itemComPagamento(item)) throw itemPago();
    if (item.partes.length) throw new ErroHttp(409, 'Este item já está dividido', { codigo: 'ITEM_JA_DIVIDIDO' });
    if (!item.pesoGramas && item.quantidade !== 1) {
      throw new ErroHttp(422, 'Só dá para dividir uma unidade: este item foi lançado com várias de uma vez', {
        codigo: 'ITEM_INDIVISIVEL',
      });
    }
    if (!Number.isInteger(partes) || partes < PARTES_MIN || partes > PARTES_MAX) {
      throw new ErroHttp(400, `Divida em ${PARTES_MIN} a ${PARTES_MAX} partes`, { codigo: 'VALIDACAO' });
    }
    const valores = dividirValor(item.totalCentavos, partes);
    if (!valores) {
      throw new ErroHttp(422, `${formatarDinheiro(item.totalCentavos)} não dá para dividir em ${partes} partes`, {
        codigo: 'VALOR_PEQUENO',
      });
    }
    await comandaRepo.criarPartes(itemId, valores, tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

/** Desfaz a divisão: só sem nenhuma parte paga (409 ITEM_PAGO). */
export async function desfazerDivisao(lojaId, id, itemId) {
  const pedido = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    const [item] = await itensAtivos(tx, id, [itemId]);
    if (!item.partes.length) throw new ErroHttp(409, 'Este item não está dividido', { codigo: 'ITEM_NAO_DIVIDIDO' });
    if (itemComPagamento(item)) throw itemPago();
    await comandaRepo.apagarPartes([itemId], tx);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  return avisar(lojaId, pedidoPublico(pedido));
}

/** "Imprimir pré-conta": trabalho PRE_CONTA na principal (o estado da comanda quando o papel sai). */
export async function imprimirPreConta(lojaId, id) {
  const trabalho = await prisma.$transaction(async (tx) => {
    await travarAberta(tx, lojaId, id);
    return pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId: id, tipo: 'PRE_CONTA', status: 'PENDENTE' }, tx);
  }, OPCOES_TRANSACAO);
  emitirParaEquipe(lojaId, 'impressao:nova', trabalho);
  return trabalho;
}

/** Opções do salão que o PDV precisa: o ticket da conta ao finalizar (SEMPRE | NUNCA | PERGUNTAR). */
export async function opcoesDoSalao(lojaId) {
  return { ticketContaSalao: await comandaRepo.ticketContaSalao(lojaId) };
}

/** Imprime o ticket da conta? A opção da loja manda; "perguntar" = o que o PDV respondeu. */
export const imprimeTicketDaConta = (opcao, pedido) => (opcao === 'SEMPRE' ? true : opcao === 'NUNCA' ? false : Boolean(pedido));

/**
 * Finalizar. Sem `formaPagamento`: só com tudo pago (409 COMANDA_COM_SALDO). Com ela (PDV 0.3.9 e o
 * atalho do fechamento do caixa): recebe o que falta nessa forma, depois finaliza. Envia à cozinha o
 * que faltava; `Pedido.formaPagamento` = a forma do maior recebimento (listas e compatibilidade: o
 * dinheiro do salão sai dos recebimentos). Ticket da conta conforme `Loja.ticketContaSalao`.
 * @param {{ formaPagamento?: string, imprimirConta?: boolean }} dados
 * @returns {Promise<{ comanda: object, trabalho: object | null }>}
 */
export async function fecharComanda(lojaId, id, { formaPagamento = null, imprimirConta = false }, { usuarioId = null, agora = new Date() } = {}) {
  const { pedido, trabalho, ordens } = await prisma.$transaction(async (tx) => {
    // Caixa antes da comanda: mesma ordem de travas da finalização do delivery.
    const caixaId = await exigirCaixaAberto(lojaId, tx);
    await travarAberta(tx, lojaId, id);
    if ((await comandaRepo.contarItensAtivos(id, tx)) === 0) {
      throw new ErroHttp(409, 'A comanda não tem itens. Lance os itens ou exclua a comanda.', {
        codigo: 'COMANDA_VAZIA',
      });
    }
    let itens = await comandaRepo.itensParaReceber(id, tx);
    if (formaPagamento) {
      const itemIds = itens.filter((i) => !itemComPagamento(i) && !i.partes.length).map((i) => i.id);
      const parteIds = itens.flatMap((i) => i.partes.filter((pt) => pt.recebimentoId == null).map((pt) => pt.id));
      const valor = itens.reduce((s, i) => s + emAberto(i), 0);
      if (valor > 0) {
        const { id: recebimentoId } = await comandaRepo.criarRecebimento(
          { lojaId, pedidoId: id, caixaId, formaPagamento, valorCentavos: valor, usuarioId, criadoEm: agora },
          tx,
        );
        await comandaRepo.marcarPagos(recebimentoId, { itemIds, parteIds }, tx);
        itens = await comandaRepo.itensParaReceber(id, tx);
      }
    }
    const falta = itens.reduce((s, i) => s + emAberto(i), 0);
    if (falta > 0) {
      throw new ErroHttp(409, `Ainda falta receber ${formatarDinheiro(falta)}.`, {
        codigo: 'COMANDA_COM_SALDO',
        detalhes: { faltaCentavos: falta },
      });
    }
    // O que ainda não foi para a cozinha vai agora (finalizar sem ter enviado não perde o pedido).
    const ordens = await ilhaService.enviarItensACozinha(tx, { lojaId, pedidoId: id, usuarioId, agora });
    const recebidos = await comandaRepo.recebimentosValidos(id, tx);
    const maior = [...recebidos].sort((a, b) => b.valorCentavos - a.valorCentavos || a.id - b.id)[0];
    await comandaRepo.fechar(id, { formaPagamento: maior?.formaPagamento ?? formaPagamento, finalizadoEm: agora, caixaId }, tx);
    const trabalho = imprimeTicketDaConta(await comandaRepo.ticketContaSalao(lojaId, tx), imprimirConta)
      ? await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId: id, tipo: 'CONTA', status: 'PENDENTE' }, tx)
      : null;
    return { pedido: await pedidoRepo.buscarPorId(id, tx), trabalho, ordens };
  }, OPCOES_TRANSACAO);
  const comanda = avisar(lojaId, pedidoPublico(pedido), trabalho ? [trabalho] : ordens);
  return { comanda, trabalho };
}
