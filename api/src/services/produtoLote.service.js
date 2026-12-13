/**
 * Alteração em lote dos produtos (retaguarda › "Alterar em lote").
 *
 * - Um campo por vez, o mesmo destino para todos: categoria, ativo no cadastro, disponível
 *   hoje, ilha de impressão (null = seguir a categoria), adicionais (incluir ou tirar) ou o
 *   preço, só como reajuste (percentual ou valor fixo, para mais ou para menos; nunca "o mesmo
 *   preço para todos"). O cálculo do reajuste é o do shared (`reajuste.js`), o mesmo da tela.
 * - Tudo ou nada: uma transação, com os produtos travados em ordem de id. Algum produto de
 *   outra loja (ou inexistente) recusa tudo; qualquer regra quebrada também, com a lista dos
 *   produtos que a quebram.
 * - Preço: a tela manda o preço novo que mostrou na conferência; se o daqui der diferente (o
 *   preço mudou no meio), 409 `PRECO_ALTERADO` e a tela refaz a conferência.
 * - `alterados` conta só o que mudou de verdade (tirar um adicional que o produto não tem, ou
 *   mandar para a categoria em que ele já está, não conta).
 * - Mudou algo: `cardapio:atualizado` depois do commit (o PDV recarrega).
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import { conferirReajuste, reajustarPreco, PRECO_MAXIMO_CENTAVOS } from '@restaurante/shared/reajuste';
import * as produtoRepo from '../repositories/produto.repository.js';
import * as adicionalRepo from '../repositories/adicional.repository.js';
import { OPCOES_TRANSACAO } from './pedido.service.js';
import { conferirIlhaDoProduto } from './ilha.service.js';

const nomes = (lista) => lista.map((p) => p.nome).join(', ');
const resumo = (lista) => lista.map(({ id, nome }) => ({ id, nome }));

/** 422 que impede o lote inteiro, com os produtos que causaram. */
const bloqueio = (mensagem, codigo, produtos) =>
  new ErroHttp(422, `${mensagem}: ${nomes(produtos)}.`, { codigo, detalhes: { produtos } });

/** Campos simples: o mesmo valor em todos; só grava nos que estão diferentes. */
async function definirCampo(tx, lojaId, linhas, coluna, valor) {
  const mudam = linhas.filter((p) => p[coluna] !== valor).map((p) => p.id);
  if (mudam.length) await produtoRepo.definirEmLote(lojaId, mudam, { [coluna]: valor }, tx);
  return mudam.length;
}

async function alterarAdicionais(tx, lojaId, linhas, { acao, adicionalIds }) {
  if ((await adicionalRepo.contarDaLoja(lojaId, adicionalIds, tx)) !== adicionalIds.length) {
    throw new ErroHttp(422, 'Adicional não encontrado nesta loja', { codigo: 'ADICIONAL_INVALIDO' });
  }
  const ids = linhas.map((p) => p.id);
  const existentes = await produtoRepo.vinculosDeAdicionais(ids, adicionalIds, tx);
  const tem = new Set(existentes.map((v) => `${v.produtoId}:${v.adicionalId}`));
  if (acao === 'TIRAR') {
    await produtoRepo.tirarAdicionais(ids, adicionalIds, tx);
    return new Set(existentes.map((v) => v.produtoId)).size;
  }
  const porKg = linhas.filter((p) => p.tipoPreco === 'POR_KG');
  if (porKg.length) throw bloqueio('Produto por quilo não tem adicionais', 'POR_KG_SEM_ADICIONAIS', resumo(porKg));
  const pizzas = linhas.filter((p) => p.pizza);
  if (pizzas.length) throw bloqueio('Pizza não tem adicionais (a borda é escolhida na pizza)', 'PIZZA_SEM_ADICIONAIS', resumo(pizzas));
  const novos = linhas.flatMap((p) =>
    adicionalIds.filter((a) => !tem.has(`${p.id}:${a}`)).map((adicionalId) => ({ produtoId: p.id, adicionalId })),
  );
  await produtoRepo.incluirAdicionais(novos, tx);
  return new Set(novos.map((v) => v.produtoId)).size;
}

async function reajustarPrecos(tx, lojaId, linhas, { modo, direcao, valor, precosNovos }) {
  const pizzas = linhas.filter((p) => p.pizza);
  if (pizzas.length) {
    throw bloqueio('O preço da pizza é o do tamanho (ajuste em Tamanhos de pizza)', 'PIZZA_SEM_PRECO', resumo(pizzas));
  }
  const { linhas: conta, zerados, acimaDoMaximo } = conferirReajuste(linhas, { modo, direcao, valor });
  const mostrados = new Map(precosNovos.map((p) => [p.produtoId, p.precoCentavos]));
  const diferentes = conta.filter((l) => mostrados.get(l.id) !== l.novo);
  if (diferentes.length || mostrados.size !== conta.length) {
    throw new ErroHttp(409, 'O preço de algum produto mudou desde a conferência. Confira de novo.', {
      codigo: 'PRECO_ALTERADO',
      detalhes: { produtos: diferentes.map(({ id, nome, atual, novo }) => ({ id, nome, atual, novo })) },
    });
  }
  if (zerados.length) {
    throw bloqueio('Estes produtos ficariam com preço zero ou negativo', 'PRECO_INVALIDO', zerados.map(({ id, nome, atual, novo }) => ({ id, nome, atual, novo })));
  }
  if (acimaDoMaximo.length) {
    throw bloqueio('Estes produtos passariam de R$ 100.000,00', 'PRECO_INVALIDO', acimaDoMaximo.map(({ id, nome, atual, novo }) => ({ id, nome, atual, novo })));
  }
  // Produtos com opções: cada opção (ativa ou não) leva o mesmo reajuste; o preço do produto (o menor
  // das ativas) já é o reajustado acima, porque o reajuste não muda a ordem dos preços.
  const comOpcoes = linhas.filter((p) => p.tituloOpcoes);
  const opcoes = comOpcoes.length
    ? await tx.opcaoProduto.findMany({ where: { produtoId: { in: comOpcoes.map((p) => p.id) } }, select: { id: true, produtoId: true, precoCentavos: true } })
    : [];
  const opcoesNovas = opcoes.map((o) => ({ ...o, novo: reajustarPreco(o.precoCentavos, { modo, direcao, valor }) }));
  const foraDaFaixa = (teste) => comOpcoes.filter((p) => opcoesNovas.some((o) => o.produtoId === p.id && teste(o.novo)));
  if (foraDaFaixa((n) => n <= 0).length) {
    throw bloqueio('Alguma opção destes produtos ficaria com preço zero ou negativo', 'PRECO_INVALIDO', resumo(foraDaFaixa((n) => n <= 0)));
  }
  if (foraDaFaixa((n) => n > PRECO_MAXIMO_CENTAVOS).length) {
    throw bloqueio('Alguma opção destes produtos passaria de R$ 100.000,00', 'PRECO_INVALIDO', resumo(foraDaFaixa((n) => n > PRECO_MAXIMO_CENTAVOS)));
  }
  for (const o of opcoesNovas.filter((x) => x.novo !== x.precoCentavos)) {
    await tx.opcaoProduto.update({ where: { id: o.id }, data: { precoCentavos: o.novo } });
  }
  const mudam = conta.filter((l) => l.novo !== l.atual);
  for (const l of mudam) await produtoRepo.definirPreco(lojaId, l.id, l.novo, tx);
  return mudam.length;
}

/**
 * @param {number} lojaId
 * @param {{ produtoIds: number[], alteracao: { campo: string } & Record<string, unknown> }} dados
 * @returns {Promise<{ alterados: number, total: number }>}
 */
export async function alterarEmLote(lojaId, { produtoIds, alteracao }) {
  const alterados = await prisma.$transaction(async (tx) => {
    const linhas = await produtoRepo.travarParaLote(lojaId, produtoIds, tx);
    if (linhas.length !== produtoIds.length) {
      throw new ErroHttp(422, 'Produto não encontrado nesta loja', { codigo: 'PRODUTO_INVALIDO' });
    }
    switch (alteracao.campo) {
      case 'CATEGORIA':
        if ((await produtoRepo.contarCategorias(lojaId, [alteracao.categoriaId], tx)) !== 1) {
          throw new ErroHttp(422, 'Categoria não encontrada nesta loja', { codigo: 'CATEGORIA_INVALIDA' });
        }
        return definirCampo(tx, lojaId, linhas, 'categoriaId', alteracao.categoriaId);
      case 'ATIVO': {
        // Mesma regra do cadastro: ativo exige preço.
        const semPreco = linhas.filter((p) => alteracao.valor && !p.ativo && !p.pizza && p.precoCentavos <= 0);
        if (semPreco.length) throw bloqueio('Defina o preço antes de ativar estes produtos', 'PRECO_OBRIGATORIO', resumo(semPreco));
        return definirCampo(tx, lojaId, linhas, 'ativo', alteracao.valor);
      }
      case 'DISPONIVEL_HOJE':
        return definirCampo(tx, lojaId, linhas, 'disponivelHoje', alteracao.valor);
      case 'ILHA':
        if (alteracao.ilhaId != null) await conferirIlhaDoProduto(lojaId, alteracao.ilhaId, tx);
        return definirCampo(tx, lojaId, linhas, 'ilhaId', alteracao.ilhaId);
      case 'ADICIONAIS':
        return alterarAdicionais(tx, lojaId, linhas, alteracao);
      case 'PRECO':
        return reajustarPrecos(tx, lojaId, linhas, alteracao);
      default:
        throw new ErroHttp(400, 'Escolha o que alterar', { codigo: 'VALIDACAO' });
    }
  }, OPCOES_TRANSACAO);
  if (alterados) avisarCardapioAtualizado(lojaId, alteracao.campo === 'DISPONIVEL_HOJE' ? 'cardapio-do-dia' : 'produtos');
  return { alterados, total: produtoIds.length };
}
