/**
 * Criação de pedido, reutilizável por SITE, WHATSAPP e SALAO.
 *
 * Tudo numa transação: revalida turno e produtos, recalcula preços SÓ com o
 * banco (o front nunca manda preço), baixa estoque com decremento condicionado
 * (estoque >= qtd), gera o numeroDia, grava snapshots, movimentações e o
 * trabalho de impressão. Eventos para a equipe só depois do commit.
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { diaOperacional, paraCampoData } from '../lib/fuso.js';
import { horaViradaDe } from './diaOperacional.service.js';
import { emitirParaEquipe } from '../lib/eventos.js';
import { freteGratisDaConfig, taxaDeEntrega } from '@restaurante/shared/frete';
import { linkDoMapa, pinDe } from '@restaurante/shared/mapa';
import { formaNaEntregaPermitida, formasDePagamento } from '@restaurante/shared/formasPagamento';
import { modoDoPedido } from '@restaurante/shared/hibrido';
import { formasPorEndereco, freteGratisValeNoBairro, problemaNoPagamentoPorEndereco } from '@restaurante/shared/outraCidade';
import { descontoDoPedido as descontoFreteDoPedido, liberarDesconto, nomeDoDesconto, reservarDesconto } from './descontoFrete.service.js';
import * as comandaRepo from '../repositories/comanda.repository.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import * as enderecoRepo from '../repositories/endereco.repository.js';
import { enderecoCompleto } from '@restaurante/shared/endereco';
import { etapaDoCliente } from '@restaurante/shared/chamado';
import * as chamadoRepo from '../repositories/chamado.repository.js';
import { lancarGanho } from './fechamentoEntregador.service.js';
import { formatarDinheiro } from '@restaurante/shared/cupom';
import { avisarEncerrado as avisarChamadoEncerrado, notificarEntregador } from './chamado.service.js';
import { emitirParaEntregadores } from '../lib/eventos.js';
import { contarDisponiveis as contarEntregadoresDisponiveis } from './entregador.service.js';
import * as clienteRepo from '../repositories/cliente.repository.js';
import * as clienteLojaRepo from '../repositories/clienteLoja.repository.js';
import * as caixaRepo from '../repositories/caixa.repository.js';
import * as lojaRepo from '../repositories/loja.repository.js';
import { calcularTurnoAtivo } from './turno.service.js';
import { calcularTempoEstimado } from './publico.service.js';
import { garantirTelefone } from './cliente.service.js';
import { taxaDaLoja } from './bairro.service.js';
import * as configuracaoPlataforma from './configuracaoPlataforma.service.js';
import { mapasPadrao } from './mapa.service.js';
import * as mapaRepo from '../repositories/mapa.repository.js';
import { limparChave, problemaNaChave } from '../lib/nfce.js';
import { campanhaElegivel, liberarCampanha, reservarCampanha } from './campanha.service.js';
import { estornarDoPedido } from './livroRazao.service.js';
import { cupomDoPedido, cupomPublico, direitoAoCupom, liberarCupom, reservarCupom } from './cupomLancamento.service.js';
import * as cupons from './cupom.service.js';
import { calcularSplit } from '@restaurante/shared/split';
import { origemDoPedido } from '@restaurante/shared/origem';
import { normalizarAdicionais, valorDaLinha } from '@restaurante/shared/adicionais';
import { ehPizza, ehSabor, idsDosSabores, problemaNaPizza, tituloDaPizza, valorDaPizza } from '@restaurante/shared/pizza';
import * as pizzaService from './pizza.service.js';
import { opcoesAtivas, problemaNaOpcao } from '@restaurante/shared/opcoes';
import { nomeComEscolhas, problemaNasEscolhas, somaDasEscolhas } from '@restaurante/shared/escolhas';
import { campanhaLigada, pagamentoOnlineDisponivel } from '../lib/pagamentoOnline.js';
import * as conexaoRepo from '../repositories/conexaoMp.repository.js';
import * as pagamentoRepo from '../repositories/pagamento.repository.js';
import * as ilhaService from './ilha.service.js';
import { conferirSemPendencia } from './insumoDiario.service.js';
import { PRAZO_ACEITE_MS } from '@restaurante/shared/aceite';
import { avisarClienteDoPedido } from './pushCliente.service.js';

/** APP: o app Taaki Delivery (antes ia como SITE). Fica por último: a ordem dos relatórios não muda. */
export const CANAIS = ['SITE', 'WHATSAPP', 'SALAO', 'APP'];
export const FORMAS_PAGAMENTO = ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'];
/** Meios de pagamento online aceitos no pedido: Pix (Etapa 4) e cartão pelo Checkout Pro (Etapa 7). */
export const PAGAMENTOS_ONLINE = ['PIX', 'CARTAO'];
/** Prazo do pagamento online (Pix e cartão) para o cliente (Decisão 5): encerramos aos 15 minutos. */
export const PRAZO_PIX_MS = 15 * 60 * 1000;
/** Meio pedido no corpo → `Pedido.meioOnline` / `Pagamento.metodo`. */
const MEIO_ONLINE = { PIX: 'PIX', CARTAO: 'CARTAO_ONLINE' };
/**
 * Forma gravada enquanto o pagamento online não é aprovado: PIX no Pix, CREDITO no cartão (na
 * aprovação o cartão passa à forma do tipo real: crédito, débito, pré-pago; ver lib/cartaoOnline.js).
 */
export const FORMA_DO_ONLINE = { PIX: 'PIX', CARTAO: 'CREDITO' };

/**
 * Situação do pagamento online para a equipe e o cliente (Etapa 5), a partir do status do
 * último `Pagamento`. Nulo = pago na entrega.
 */
const SITUACAO_DO_PAGAMENTO = {
  PENDENTE: 'AGUARDANDO',
  APROVADO: 'PAGO',
  REEMBOLSADO: 'ESTORNADO',
  REEMBOLSO_PARCIAL: 'ESTORNADO_PARCIAL',
  REEMBOLSO_PENDENTE: 'ESTORNO_PENDENTE',
  A_ESTORNAR: 'ESTORNO_PENDENTE',
  CONTESTADO: 'CONTESTADO',
  RECUSADO: 'NAO_PAGO',
  EXPIRADO: 'NAO_PAGO',
  CANCELADO: 'NAO_PAGO',
};

/** `{ meio, tipo, situacao, aprovadoEm, valorEstornadoCentavos }` do pedido pago online, ou null. */
export function pagamentoOnlineDoPedido(p) {
  if (!p.meioOnline) return null;
  const ultimo = p.pagamentos?.[0] ?? null;
  return {
    meio: p.meioOnline,
    // Cartão: o tipo real (CREDITO, DEBITO, PRE_PAGO, SALDO_MERCADO_PAGO, OUTRO), depois da aprovação.
    tipo: p.tipoPagamentoOnline ?? null,
    situacao: ultimo ? (SITUACAO_DO_PAGAMENTO[ultimo.status] ?? 'AGUARDANDO') : 'AGUARDANDO',
    aprovadoEm: ultimo?.aprovadoEm ?? null,
    valorEstornadoCentavos: ultimo?.valorReembolsadoCentavos ?? 0,
  };
}

/** Entrega pelos entregadores do Taaki (decidido na criação do pedido). */
export const entregaPeloTaaki = (p) => p.valorEntregadorCentavos != null && Boolean(p.enderecoTexto) && !p.retirarNoBalcao;

/** Status em que a loja ainda não mexeu no pedido (o cliente ainda cancela pelo app). */
const STATUS_SEM_PREPARO = ['AGUARDANDO_ACEITE', 'ABERTO', 'CONFIRMADO'];

/**
 * Por que o cliente não cancela pelo app (null = pode). Regra do dono (dezembro/2026), em toda
 * loja e qualquer forma de pagamento: só enquanto a loja não mexeu no pedido. Aceitou (aceite
 * manual ou o aceite do pago online), pôs "Em preparo", saiu para entrega ou marcou "Pronto
 * (chamar entregador)" = não cancela mais (fala com a loja pelo WhatsApp). Loja com aceite
 * automático em dinheiro: o bloqueio começa no "Em preparo". Pedido lançado no PDV: nunca.
 * `p`: o pedido do banco (`chamado`) ou a linha travada do cancelamento (`temChamado`).
 * @returns {null | 'CANCELAR_PELO_WHATSAPP' | 'PEDIDO_PRONTO' | 'PEDIDO_JA_ACEITO'}
 */
export function bloqueioDoCancelamentoPeloCliente(p) {
  if (!ehCanalDoCliente(p.canal)) return 'CANCELAR_PELO_WHATSAPP';
  if (p.temChamado ?? Boolean(p.chamado)) return 'PEDIDO_PRONTO';
  if (p.status === 'AGUARDANDO_ACEITE') return null;
  if (!STATUS_SEM_PREPARO.includes(p.status) || p.aceitoEm || p.aceiteManual) return 'PEDIDO_JA_ACEITO';
  return null;
}

/** O cliente ainda pode cancelar pelo app? (o botão "Cancelar pedido"; pago online, só com o pagamento aprovado) */
export const clientePodeCancelar = (p) =>
  STATUS_SEM_PREPARO.includes(p.status) &&
  bloqueioDoCancelamentoPeloCliente(p) === null &&
  (!p.meioOnline || pagamentoOnlineDoPedido(p)?.situacao === 'PAGO');

/** Pedido feito pelo próprio cliente (site ou app): mesmas regras de cardápio, horário e total. */
export const ehCanalDoCliente = (canal) => canal === 'SITE' || canal === 'APP';

/**
 * Só o cliente (site e app) depende do horário: a equipe (WHATSAPP, SALAO) lança fora do
 * turno, ex.: cliente do salão que continua comendo depois do fim do turno.
 */
export const canalExigeLojaAberta = ehCanalDoCliente;

/** Comanda do salão nasce aberta; site, app e WhatsApp já confirmados (é quando baixa o estoque). */
const STATUS_INICIAL = { SITE: 'CONFIRMADO', APP: 'CONFIRMADO', WHATSAPP: 'CONFIRMADO', SALAO: 'ABERTO' };

/**
 * Status de pedido "ainda aberto" (no painel; pode ser finalizado ou cancelado).
 * EM_PREPARO e SAIU_ENTREGA: andamento do delivery/encomenda, só no PDV.
 */
export const STATUS_ABERTOS = ['ABERTO', 'CONFIRMADO', 'EM_PREPARO', 'SAIU_ENTREGA'];

/**
 * Aceite manual (loja em MANUAL, pedido do cliente): no PDV esperando "Aceitar" ou "Recusar". Fora
 * de STATUS_ABERTOS de propósito (não finaliza, não muda status, não chama entregador); entra só
 * onde precisa: cancelamento, a lista "abertos" da equipe e o "cliente pode cancelar".
 */
export const STATUS_AGUARDANDO_ACEITE = 'AGUARDANDO_ACEITE';

/** Pode ser cancelado (pela loja, pelo cliente, pelo ADMIN ou pelo prazo do aceite). */
export const STATUS_CANCELAVEIS = [STATUS_AGUARDANDO_ACEITE, ...STATUS_ABERTOS];

/** O pedido do cliente entra esperando o aceite da loja? (loja em MANUAL; app e site) */
export const entraAguardandoAceite = (loja, canal) => ehCanalDoCliente(canal) && loja?.aceitePedidos === 'MANUAL';

/** Status que a equipe escolhe no painel (delivery/encomenda abertos). */
export const STATUS_ANDAMENTO = ['ABERTO', 'EM_PREPARO', 'SAIU_ENTREGA'];

/**
 * Pagamento online ainda não aprovado (ou que expirou): o pedido não existe para a
 * equipe (lista do dia, fila, caixa, ações do painel) até a aprovação.
 */
export const STATUS_FORA_DO_PDV = ['AGUARDANDO_PAGAMENTO', 'EXPIRADO'];

/** Teto da taxa de entrega digitada no PDV (R$ 1.000,00): acima disso é erro de digitação. */
export const TAXA_MANUAL_MAX_CENTAVOS = 100_000;

export const OPCOES_TRANSACAO = { maxWait: 10_000, timeout: 15_000 };

// ───────── Funções puras (testáveis sem banco) ─────────

/**
 * Motivo para o produto não poder ser vendido agora no canal, ou null.
 * Todos os canais: produto (e categoria) ativo. Só o SITE: disponível hoje,
 * do turno ativo e vendido no site. O saldo é conferido na baixa.
 * @param {object | undefined} produto linha de buscarProdutosParaPedido
 */
export function motivoIndisponivel(produto, { canal, turnoId }) {
  if (!produto) return 'não existe mais';
  if (!produto.ativo || !produto.categoria.ativo) return 'saiu do cardápio';
  if (!ehCanalDoCliente(canal)) return null;
  if (!produto.disponivelHoje) return 'não está disponível hoje';
  if (!produto.turnos.some((t) => t.turnoId === turnoId)) return 'não é servido neste horário';
  if (!produto.vendidoNoSite) return 'não é vendido pelo site';
  return null;
}

/**
 * SITE: o total que o cliente viu precisa bater com o recalculado. Se não
 * bater (o dono mudou um preço), 409 com os preços novos, antes de baixar estoque.
 */
export function conferirTotalEsperado(
  totalEsperadoCentavos,
  valores,
  { taxaBairroCentavos = null, freteGratis = null, origemFreteGratis = 'NENHUM', cupom = null, exibicao = null } = {},
) {
  if (totalEsperadoCentavos === valores.totalCentavos) return;
  // Com o desconto no frete (app 1.0.0): a taxa e a linha do desconto como a prévia mostra.
  const mostrar = exibicao ?? { taxaEntregaCentavos: valores.taxaEntregaCentavos, cupom: cupom ? { nome: cupom.nome, descontoCentavos: cupom.descontoCentavos } : null };
  throw new ErroHttp(409, 'Os preços mudaram. Confira o novo total e confirme de novo.', {
    codigo: 'PRECO_ALTERADO',
    detalhes: {
      subtotalCentavos: valores.subtotalCentavos,
      taxaEntregaCentavos: mostrar.taxaEntregaCentavos,
      totalCentavos: valores.totalCentavos,
      // Para o site/app refazer a prévia: taxa cheia (do bairro ou por km, antes do frete
      // grátis), a regra da loja e de onde veio o frete grátis (LOJA, CAMPANHA ou NENHUM).
      taxaBairroCentavos,
      freteGratis,
      origemFreteGratis,
      // Cupom de lançamento de agora (null = acabou o período, já usado ou sem direito).
      descontoCentavos: valores.descontoCentavos ?? 0,
      cupom: mostrar.cupom,
      // Pizza: o preço de agora de cada tamanho e da borda nele (o app refaz a linha da pizza).
      tamanhosPizza: [...new Map(valores.linhas.filter((l) => l.pizza).map((l) => [l.pizza.tamanho.id, l.pizza.tamanho])).values()].map(
        (t) => ({ id: t.id, precoCentavos: t.precoCentavos, bordaPrecoCentavos: t.bordaPrecoCentavos }),
      ),
      itens: [...new Map(valores.linhas.filter((l) => !l.pizza).map((l) => [l.produto.id, l])).values()].map((l) => ({
        produtoId: l.produto.id,
        nome: l.produto.nome,
        // Sem os acréscimos das outras escolhas (o app soma os de agora, que vão em `escolhas`).
        precoUnitarioCentavos: l.precoUnitarioCentavos - somaDasEscolhas(l.escolhas ?? []),
        // Preço de agora dos adicionais do produto (o app atualiza a sacola).
        adicionais: [...adicionaisDoProduto(l.produto).values()].map((a) => ({
          id: a.id,
          nome: a.nome,
          precoCentavos: a.precoCentavos,
        })),
        // Preço de agora de cada opção ativa (o app atualiza a linha da opção escolhida).
        opcoes: l.produto.tituloOpcoes ? opcoesAtivas(l.produto.opcoes ?? []).map((o) => ({ id: o.id, nome: o.nome, precoCentavos: o.precoCentavos })) : [],
        // Acréscimo de agora de cada outra escolha ativa (o app refaz a linha com as marcadas).
        escolhas: escolhasDoCardapio(l.produto),
      })),
    },
  });
}

/** Adicionais ativos ligados ao produto (linha de buscarProdutosParaPedido), por id. */
export function adicionaisDoProduto(produto) {
  return new Map(
    (produto.adicionais ?? [])
      .map((pa) => pa.adicional)
      .filter((a) => a.ativo && (produto.lojaId == null || a.lojaId === produto.lojaId))
      .map((a) => [a.id, a]),
  );
}

/**
 * Adicionais escolhidos de um item, conferidos com o banco: ligados ao
 * produto, da loja e ativos; o preço é SEMPRE o do banco (o do corpo nunca é lido).
 * Os que não valem vão para `indisponiveis` (quem chama junta e responde 409).
 * Produto por quilo não tem adicionais (422 ADICIONAL_INVALIDO).
 * @returns {{ adicionalId: number, nome: string, precoUnitarioCentavos: number, quantidade: number }[]}
 */
export function resolverAdicionais(produto, escolhidos, indisponiveis = []) {
  const lista = normalizarAdicionais(escolhidos);
  if (!lista.length) return [];
  if (produto.tipoPreco === 'POR_KG' || ehPizza(produto)) {
    throw new ErroHttp(422, `"${produto.nome}" não tem adicionais`, { codigo: 'ADICIONAL_INVALIDO' });
  }
  const validos = adicionaisDoProduto(produto);
  const resolvidos = [];
  for (const e of lista) {
    const a = validos.get(e.adicionalId);
    if (!a) {
      indisponiveis.push({ produtoId: produto.id, produto: produto.nome, adicionalId: e.adicionalId, nome: e.nome ?? null });
      continue;
    }
    resolvidos.push({ adicionalId: a.id, nome: a.nome, precoUnitarioCentavos: a.precoCentavos, quantidade: e.quantidade });
  }
  return resolvidos;
}

/**
 * Opção escolhida do item conferida com o banco (`problemaNaOpcao`): produto com opções exige a
 * escolha (422 OPCAO_OBRIGATORIA), a opção precisa estar ativa e ser dele (409 OPCAO_INDISPONIVEL);
 * produto sem opções com `opcaoId` = 422 OPCAO_INVALIDA. O preço é SEMPRE o da opção no banco.
 * @returns {null | { id: number, nome: string, precoCentavos: number }}
 */
export function resolverOpcao(produto, opcaoId) {
  const p = problemaNaOpcao({ produto, opcaoId: opcaoId ?? null });
  if (p) throw new ErroHttp(p.status, p.mensagem, { codigo: p.codigo, detalhes: { produtoId: produto.id, opcaoId: opcaoId ?? null } });
  return opcaoId == null ? null : (produto.opcoes ?? []).find((o) => o.id === opcaoId);
}

/** Outras escolhas no formato do cardápio (só grupos e opções ativas; grupo sem opção ativa sai). */
export function escolhasDoCardapio(produto) {
  return (produto.gruposEscolha ?? [])
    .filter((g) => g.ativo !== false)
    .map((g) => ({
      id: g.id,
      titulo: g.titulo,
      minimo: g.minimo,
      maximo: g.maximo,
      itens: (g.opcoes ?? []).filter((o) => o.ativo !== false).map((o) => ({ id: o.id, nome: o.nome, precoCentavos: o.precoCentavos })),
    }))
    .filter((g) => g.itens.length);
}

/**
 * Outras escolhas marcadas do item conferidas com o banco (`problemaNasEscolhas`: mínimo e máximo
 * de cada grupo ativo, opção ativa e do produto). O acréscimo é SEMPRE o do banco. Vêm na ordem
 * dos grupos e das opções (o nome do item segue essa ordem).
 * @returns {{ opcaoId: number, grupo: string, nome: string, precoCentavos: number }[]}
 */
export function resolverEscolhas(produto, escolhidas) {
  const lista = escolhidas ?? [];
  const p = problemaNasEscolhas({ produto, escolhidas: lista });
  if (p) throw new ErroHttp(p.status, p.mensagem, { codigo: p.codigo, detalhes: { produtoId: produto.id, escolhas: lista } });
  if (!lista.length) return [];
  const set = new Set(lista);
  return (produto.gruposEscolha ?? []).flatMap((g) =>
    (g.opcoes ?? []).filter((o) => set.has(o.id)).map((o) => ({ opcaoId: o.id, grupo: g.titulo, nome: o.nome, precoCentavos: o.precoCentavos })),
  );
}

/** 409 ADICIONAL_INDISPONIVEL (inativo, de outro produto ou de outra loja), com os nomes. */
export function erroAdicionalIndisponivel(indisponiveis) {
  const nomes = [...new Set(indisponiveis.map((i) => (i.nome ? `${i.nome} (${i.produto})` : `adicional de ${i.produto}`)))];
  return new ErroHttp(409, `Adicional indisponível agora: ${nomes.join(', ')}. Confira o item e tente de novo.`, {
    codigo: 'ADICIONAL_INDISPONIVEL',
    detalhes: indisponiveis,
  });
}

/**
 * Ids de todos os produtos que o pedido usa: os dos itens e os sabores das pizzas (todos são
 * lidos do banco e conferidos: um sabor que saiu do cardápio = 409 PRODUTO_INDISPONIVEL).
 */
export function idsDosItens(itens) {
  return [...new Set(itens.flatMap((i) => [i.produtoId, ...idsDosSabores(i.pizza)]))];
}

/**
 * Produtos dos itens e dos sabores (da loja) e, se houver pizza, os tamanhos e as bordas da
 * loja. É o que `calcularValores` precisa.
 */
export async function carregarParaValores(tx, lojaId, itens) {
  const ids = idsDosItens(itens);
  const produtosPorId = new Map((await pedidoRepo.buscarProdutosParaPedido(lojaId, ids, tx)).map((p) => [p.id, p]));
  const temPizza = itens.some((i) => i.pizza) || [...produtosPorId.values()].some(ehPizza);
  const pizzaria = temPizza ? await pizzaService.paraPedido(lojaId, tx) : null;
  return { ids, produtosPorId, pizzaria };
}

/**
 * Pizza do item conferida com o banco (`problemaNaPizza`: tamanho ativo, sabores dentro do
 * máximo, sem repetir, sem doce com salgado, borda ativa) ou null se o item não é pizza.
 * Sem `sabores` no corpo, o produto do sabor é o único sabor. 409 ou 422 com o código.
 */
export function resolverPizza(produto, item, produtosPorId, pizzaria) {
  const corpo = item.pizza ?? null;
  const pizza = corpo && { ...corpo, sabores: corpo.sabores?.length ? corpo.sabores : ehSabor(produto) ? [produto.id] : [] };
  const tamanho = pizza?.tamanhoId != null ? (pizzaria?.tamanhos.get(pizza.tamanhoId) ?? undefined) : null;
  const sabores = (pizza?.sabores ?? []).map((id) => produtosPorId.get(id));
  const borda = pizza?.bordaId != null ? (pizzaria?.bordas.get(pizza.bordaId) ?? undefined) : null;
  const p = problemaNaPizza({ produto, pizza, tamanho, sabores, borda });
  if (p) throw new ErroHttp(p.status, p.mensagem, { codigo: p.codigo });
  return pizza ? { tamanho, sabores, borda } : null;
}

/**
 * Preço de cada linha e totais, só com dados do banco.
 * UNIDADE: (preço + adicionais de uma unidade) × quantidade. POR_KG: preço do quilo ×
 * gramas / 1000 (arredondado), sem adicionais. Adicional que não vale = 409 ADICIONAL_INDISPONIVEL.
 * PIZZA: (preço do tamanho + borda no tamanho) × quantidade (`precoDaPizza`), sem adicionais;
 * `pizzaria` = tamanhos e bordas da loja (`carregarParaValores`).
 */
export function calcularValores(itens, produtosPorId, taxaEntregaCentavos = 0, pizzaria = null) {
  const indisponiveis = [];
  const linhas = itens.map((item) => {
    const produto = produtosPorId.get(item.produtoId);
    const pizza = resolverPizza(produto, item, produtosPorId, pizzaria);
    // Opção (escolha obrigatória): pizza e por quilo nunca têm (com opcaoId = 422 OPCAO_INVALIDA).
    const opcao = resolverOpcao(produto, item.opcaoId);
    // Outras escolhas (pizza e por quilo nunca têm grupos: escolha marcada nelas = 422 ESCOLHA_INVALIDA).
    const escolhas = resolverEscolhas(produto, item.escolhas);
    if (pizza) {
      resolverAdicionais(produto, item.adicionais, indisponiveis); // pizza com adicional = 422
      return {
        produto,
        quantidade: item.quantidade,
        pesoGramas: null,
        observacao: item.observacao ?? null,
        precoUnitarioCentavos: pizza.tamanho.precoCentavos,
        adicionais: [],
        pizza,
        totalCentavos: valorDaPizza(pizza.tamanho, pizza.borda, item.quantidade),
      };
    }
    const adicionais = resolverAdicionais(produto, item.adicionais, indisponiveis);
    if (produto.tipoPreco === 'POR_KG') {
      if (!Number.isInteger(item.pesoGramas) || item.pesoGramas <= 0) {
        throw new ErroHttp(400, `Informe o peso de "${produto.nome}"`, { codigo: 'PESO_OBRIGATORIO' });
      }
      return {
        adicionais: [],
        produto,
        quantidade: 1,
        pesoGramas: item.pesoGramas,
        observacao: item.observacao ?? null,
        precoUnitarioCentavos: produto.precoCentavos,
        totalCentavos: Math.round((produto.precoCentavos * item.pesoGramas) / 1000),
      };
    }
    // Com opção, o preço da unidade é o da opção (o `precoCentavos` do produto é só o menor),
    // mais os acréscimos das outras escolhas marcadas.
    const preco = (opcao ? opcao.precoCentavos : produto.precoCentavos) + somaDasEscolhas(escolhas);
    return {
      produto,
      quantidade: item.quantidade,
      pesoGramas: null,
      observacao: item.observacao ?? null,
      precoUnitarioCentavos: preco,
      adicionais,
      opcao,
      escolhas,
      totalCentavos: valorDaLinha(preco, item.quantidade, adicionais),
    };
  });
  if (indisponiveis.length) throw erroAdicionalIndisponivel(indisponiveis);
  const subtotalCentavos = linhas.reduce((s, l) => s + l.totalCentavos, 0);
  return { linhas, subtotalCentavos, taxaEntregaCentavos, totalCentavos: subtotalCentavos + taxaEntregaCentavos };
}

/**
 * Ajustes da equipe (nunca do site): taxa digitada no lugar da do bairro e
 * desconto (até o subtotal dos itens). total = subtotal + taxa − desconto.
 */
export function aplicarAjustes(valores, { descontoCentavos = 0, taxaManualCentavos = null } = {}) {
  const taxaEntregaCentavos = taxaManualCentavos ?? valores.taxaEntregaCentavos;
  if (descontoCentavos > valores.subtotalCentavos) {
    const mensagem = 'O desconto não pode ser maior que o valor dos itens';
    throw new ErroHttp(400, mensagem, { codigo: 'DESCONTO_INVALIDO', detalhes: [{ campo: 'descontoCentavos', mensagem }] });
  }
  return {
    ...valores,
    taxaEntregaCentavos,
    descontoCentavos,
    totalCentavos: valores.subtotalCentavos + taxaEntregaCentavos - descontoCentavos,
  };
}

/**
 * Encomenda: horário no futuro e no MESMO dia operacional de agora (decisão
 * do dono: por enquanto, só encomendas para hoje). 422 AGENDAMENTO_INVALIDO.
 */
export function validarAgendamento(agendadoPara, agora, horaVirada) {
  const erro = (mensagem) =>
    new ErroHttp(422, mensagem, { codigo: 'AGENDAMENTO_INVALIDO', detalhes: [{ campo: 'agendadoPara', mensagem }] });
  if (!(agendadoPara instanceof Date) || Number.isNaN(agendadoPara.getTime())) throw erro('Informe a data e o horário');
  if (agendadoPara.getTime() <= agora.getTime()) throw erro('O horário da encomenda já passou');
  if (diaOperacional(agendadoPara, horaVirada) !== diaOperacional(agora, horaVirada)) {
    throw erro('Por enquanto, encomendas só para o expediente de hoje');
  }
}

/**
 * Quanto baixar de cada produto (estoque próprio) e de cada insumo, somando
 * as linhas, EM ORDEM DE ID: todo pedido trava as linhas na mesma ordem, o
 * que evita deadlock entre pedidos com os mesmos itens em ordens diferentes.
 */
export function necessidadesDeEstoque(linhas) {
  const produtos = new Map();
  const insumos = new Map();
  for (const { produto, quantidade, pesoGramas } of linhas) {
    if (pesoGramas != null) continue; // por kg não controla estoque
    if (produto.controlaEstoque) {
      const p = produtos.get(produto.id) ?? { id: produto.id, nome: produto.nome, quantidade: 0 };
      p.quantidade += quantidade;
      produtos.set(produto.id, p);
    }
    for (const pi of produto.insumos) {
      const i = insumos.get(pi.insumoId) ?? { id: pi.insumoId, nome: pi.insumo.nome, quantidade: 0, produtos: [] };
      i.quantidade += pi.quantidade * quantidade;
      if (!i.produtos.includes(produto.nome)) i.produtos.push(produto.nome);
      insumos.set(pi.insumoId, i);
    }
  }
  const porId = (a, b) => a.id - b.id;
  return { produtos: [...produtos.values()].sort(porId), insumos: [...insumos.values()].sort(porId) };
}

/** Troco só em dinheiro e maior que o total (calculado no servidor). */
export function validarPagamento({ forma, trocoParaCentavos }, totalCentavos, { obrigatorio }) {
  if (!forma) {
    if (obrigatorio) {
      throw new ErroHttp(400, 'Escolha a forma de pagamento', {
        codigo: 'VALIDACAO',
        detalhes: [{ campo: 'formaPagamento', mensagem: 'Escolha a forma de pagamento' }],
      });
    }
    return;
  }
  if (!FORMAS_PAGAMENTO.includes(forma)) {
    throw new ErroHttp(400, 'Forma de pagamento inválida', { codigo: 'VALIDACAO' });
  }
  if (trocoParaCentavos == null) return;
  const erro = (mensagem) =>
    new ErroHttp(400, mensagem, {
      codigo: 'TROCO_INVALIDO',
      detalhes: [{ campo: 'trocoParaCentavos', mensagem }],
    });
  if (forma !== 'DINHEIRO') throw erro('Troco só para pagamento em dinheiro');
  if (!(trocoParaCentavos > totalCentavos)) throw erro('O valor para troco precisa ser maior que o total do pedido');
}

const estoqueAcabou = (nomes, insumo) =>
  new ErroHttp(
    409,
    `Acabou: ${nomes.join(', ')}${insumo ? ` (sem ${insumo.toLowerCase()})` : ''}. Remova do pedido para continuar.`,
    { codigo: 'ESTOQUE_INSUFICIENTE', detalhes: { produtos: nomes, insumo: insumo ?? null } },
  );

/**
 * Baixa atômica, na ordem de `necessidadesDeEstoque`. Qualquer count = 0
 * lança 409 dizendo o que acabou; a transação desfaz as baixas anteriores.
 */
export async function baixarEstoque(tx, { produtos, insumos }) {
  // Produtos e insumos já vêm da loja do pedido (buscarProdutosParaPedido filtra a loja).
  for (const p of produtos) {
    if ((await pedidoRepo.baixarEstoqueProduto(p.id, p.quantidade, tx)) === 0) throw estoqueAcabou([p.nome]);
  }
  for (const i of insumos) {
    if ((await pedidoRepo.baixarEstoqueInsumo(i.id, i.quantidade, tx)) === 0) {
      throw estoqueAcabou(i.produtos, i.nome);
    }
  }
}

/**
 * Posições e distância para gravar no pedido (fotos do momento da compra).
 * Sem pino do endereço ou da loja: grava o que houver, sem distância. Nunca lança.
 */
async function distanciaDaEntrega(lojaId, destino, agora, mapas = mapasPadrao()) {
  try {
    const loja = pinDe(await mapaRepo.pinDaLoja(lojaId));
    return await mapas.distanciaDoPedido({ loja, destino, agora });
  } catch (err) {
    console.warn(`[mapas] distância do pedido não calculada: ${err.message}`);
    return null;
  }
}

/** "Rua das Flores, 120 - Casa 2 (Ref.: perto da praça)" */
export function formatarEndereco(e) {
  let texto = `${e.rua}, ${e.numero}`;
  if (e.complemento) texto += ` - ${e.complemento}`;
  if (e.referencia) texto += ` (Ref.: ${e.referencia})`;
  return texto;
}

/** Pedido devolvido ao site e enviado à equipe. */
/** Pizza do item no formato público (null = não é pizza). */
export function pizzaDoItem(i) {
  if (i.tamanhoPizzaId == null) return null;
  return {
    tamanhoId: i.tamanhoPizzaId,
    tamanho: i.tamanhoNomeSnapshot,
    fatias: i.fatiasSnapshot,
    sabores: (i.sabores ?? []).map((s) => ({ produtoId: s.produtoId, nome: s.nomeSnapshot })),
    bordaId: i.bordaPizzaId ?? null,
    borda: i.bordaNomeSnapshot ?? null,
    bordaPrecoCentavos: i.bordaPrecoCentavos ?? null,
  };
}

/** O cupom da aba "Cupons" no formato do cupom de lançamento (PDV instalado e app 1.0.0). */
function cupomComoLancamento(p) {
  const c = cupons.cupomDoPedidoPublico(p);
  return c ? { descontoCentavos: c.descontoCentavos, percentual: null, tetoCentavos: null, nome: c.nome } : null;
}

export function pedidoPublico(p) {
  return {
    id: p.id,
    numeroDia: p.numeroDia,
    canal: p.canal,
    // App, Site, PDV – Delivery, PDV – Balcão/Retirada ou Salão (do canal e da retirada; nunca do cliente).
    origem: origemDoPedido(p),
    status: p.status,
    nomeCliente: p.nomeCliente,
    telefone: p.telefone,
    enderecoTexto: p.enderecoTexto,
    bairroNome: p.bairroNome,
    subtotalCentavos: p.subtotalCentavos,
    taxaEntregaCentavos: p.taxaEntregaCentavos,
    // Desconto total (da equipe + o cupom de lançamento); a parte do cupom vem à parte.
    descontoCentavos: p.descontoCentavos ?? 0,
    // O cupom da aba "Cupons" também sai aqui (com o nome "Cupom CODIGO"): o PDV instalado e o app 1.0.0
    // já mostram este campo como "pago pelo Taaki", separado do desconto da loja.
    cupomLancamento: cupomPublico(p) ?? cupomComoLancamento(p),
    // Cupom da aba "Cupons" (null = sem): o código e o valor.
    cupom: cupons.cupomDoPedidoPublico(p),
    totalCentavos: p.totalCentavos,
    formaPagamento: p.formaPagamento,
    trocoParaCentavos: p.trocoParaCentavos,
    pagoEm: p.pagoEm ?? null,
    mesaRotulo: p.mesaRotulo,
    // Comanda do salão: quem abriu (no PDV ou pelo app do garçom).
    ...(p.canal === 'SALAO' && { abertaPor: p.criadoPor?.nome ?? null }),
    tempoEstimadoMin: p.tempoEstimadoMin,
    encomenda: p.encomenda ?? false,
    agendadoPara: p.agendadoPara ?? null,
    retirarNoBalcao: p.retirarNoBalcao ?? false,
    observacao: p.observacao ?? null,
    // Bebida alcoólica (+18): o PDV, o cupom e o entregador avisam para conferir o documento.
    temBebidaAlcoolica: Boolean(p.temBebidaAlcoolica),
    criadoEm: p.criadoEm,
    // Pago online (Etapa 5): meio, situação (pago, estornado…), aceite da loja e se o cliente ainda cancela pelo app.
    pagamentoOnline: pagamentoOnlineDoPedido(p),
    aceitoEm: p.aceitoEm ?? null,
    // Aceite manual: prazo da loja (AGUARDANDO_ACEITE) e o motivo da recusa ou do prazo (cancelado).
    aceiteAte: p.aceiteAte ?? null,
    motivoRecusa: p.motivoRecusa ?? null,
    podeCancelar: clientePodeCancelar(p),
    // Etapa do pedido para o cliente (Aguardando a loja → … → Entregue; Etapa 2 dos entregadores).
    ...(p.canal !== 'SALAO' && { etapa: etapaDoCliente(p) }),
    // Loja do pedido (histórico do app multi-loja; o site atual ignora).
    ...(p.loja && { loja: { nome: p.loja.nome, slug: p.loja.slug, logoUrl: p.loja.logoUrl ?? null } }),
    itens: p.itens.map((i) => ({
      id: i.id,
      produtoId: i.produtoId,
      nome: i.nomeSnapshot,
      quantidade: i.quantidade,
      pesoGramas: i.pesoGramas,
      precoUnitarioCentavos: i.precoUnitarioCentavos,
      totalCentavos: i.totalCentavos,
      observacao: i.observacao,
      // Já foi para a cozinha (OP)? A comanda do salão mostra o que falta enviar.
      enviadoCozinha: i.enviadoCozinhaEm != null,
      // Salão (só a equipe vê a comanda): quem lançou e de onde (PDV ou app do garçom).
      ...(p.canal === 'SALAO' && {
        origemLancamento: i.origemLancamento ?? 'PDV',
        lancadoPor: i.lancadoPor?.nome ?? null,
      }),
      // Por unidade do item, com o nome e o preço da compra (snapshot).
      adicionais: (i.adicionais ?? []).map((a) => ({
        adicionalId: a.adicionalId,
        nome: a.nomeSnapshot,
        precoUnitarioCentavos: a.precoUnitarioCentavos,
        quantidade: a.quantidade,
      })),
      // Pizza: tamanho, sabores (na ordem; fração 1/N) e borda, do momento da compra.
      pizza: pizzaDoItem(i),
      // Opção escolhida (ex.: Jarra), do momento da compra; o `nome` do item já vem com ela.
      opcao: i.opcaoProdutoId != null ? { opcaoId: i.opcaoProdutoId, nome: i.opcaoNomeSnapshot } : null,
      // Outras escolhas marcadas (grupo, nome e acréscimo da compra); o `nome` do item já vem com elas.
      escolhas: (i.escolhas ?? []).map((e) => ({
        opcaoId: e.opcaoEscolhaId,
        grupo: e.grupoTituloSnapshot,
        nome: e.nomeSnapshot,
        precoCentavos: e.precoCentavos,
      })),
      // Comanda do salão: pago inteiro (recebimentoId) ou dividido em partes pagas à parte.
      recebimentoId: i.recebimentoId ?? null,
      partes: (i.partes ?? []).map((pt) => ({
        id: pt.id,
        numero: pt.numero,
        partes: pt.partes,
        valorCentavos: pt.valorCentavos,
        recebimentoId: pt.recebimentoId ?? null,
      })),
    })),
    // Pagamentos recebidos na comanda do salão (desfeitos também, com quem desfez).
    recebimentos: (p.recebimentos ?? []).map((r) => ({
      id: r.id,
      formaPagamento: r.formaPagamento,
      valorCentavos: r.valorCentavos,
      trocoParaCentavos: r.trocoParaCentavos ?? null,
      criadoEm: r.criadoEm,
      usuario: r.usuario ? { nome: r.usuario.nome } : null,
      desfeitoEm: r.desfeitoEm ?? null,
      desfeitoPor: r.desfeitoPor ? { nome: r.desfeitoPor.nome } : null,
    })),
  };
}

/**
 * Mapa da entrega para a equipe (PDV e cupom): link do Google Maps com o pino
 * do momento da compra e a distância da loja (estimada = linha reta × 1,3).
 */
export function entregaNoMapa(p) {
  const pin = pinDe(p, { lat: 'latitudeEntrega', lng: 'longitudeEntrega' });
  return {
    linkMapa: linkDoMapa(pin),
    distanciaMetros: p.distanciaMetros ?? null,
    distanciaEstimada: p.distanciaOrigem === 'ESTIMADA',
  };
}

/**
 * Pedido como a equipe vê (lista do PDV e eventos do socket): o público +
 * dia operacional, quem registrou, quando encerrou e o mapa da entrega. Nunca vai para o site.
 */
export function pedidoDaEquipe(p) {
  return {
    ...pedidoPublico(p),
    ...entregaNoMapa(p),
    dataRef: p.dataRef ? new Date(p.dataRef).toISOString().slice(0, 10) : null,
    registradoPor: p.criadoPor?.nome ?? null,
    finalizadoEm: p.finalizadoEm ?? null,
    canceladoEm: p.canceladoEm ?? null,
    chaveNfce: p.chaveNfce ?? null,
    // Quando o cliente declarou ter 18 anos ou mais (app e site, pedido com bebida alcoólica).
    maioridadeDeclaradaEm: p.maioridadeDeclaradaEm ?? null,
    // Entrega pelos entregadores do Taaki (o PDV troca "Finalizar" por "Recebi o dinheiro").
    entregaPlataforma: p.valorEntregadorCentavos != null,
    // Etapa 3: "Não entregue: cliente não atendeu" e "Cancelado pelo cliente" (o PDV destaca).
    naoEntregueEm: p.naoEntregueEm ?? null,
    canceladoPeloCliente: Boolean(p.canceladoPeloCliente),
    // Auditoria: a loja entregou com o motoboy dela (a taxa fica com ela).
    entregaPelaLojaEm: p.entregaPelaLojaEm ?? null,
    // Loja HÍBRIDA: chamou o entregador do Taaki (quando) e a taxa da tabela que a loja vai dever.
    taakiChamadoEm: p.taakiChamadoEm ?? null,
    taxaTaakiCentavos: p.taakiChamadoEm ? (p.valorEntregadorCentavos ?? 0) + (p.valorPlataformaEntregaCentavos ?? 0) : null,
    // Chamado do entregador do Taaki: situação e, depois do aceite, o nome e o telefone dele.
    chamado: p.chamado
      ? {
          status: p.chamado.status,
          disponivelDesde: p.chamado.disponivelDesde,
          aceitoEm: p.chamado.aceitoEm ?? null,
          retiradoEm: p.chamado.retiradoEm ?? null,
          // Etapa 3: a situação da entrega (PDV: saiu, chegou, cliente não atendeu, refação, dinheiro pendente).
          chegouEm: p.chamado.chegouEm ?? null,
          naoAtendidoEm: p.chamado.naoAtendidoEm ?? null,
          entregueEm: p.chamado.entregueEm ?? null,
          refacoes: p.chamado.refacoes ?? 0,
          refacaoDesde: p.chamado.refacaoDesde ?? null,
          refacaoProntaEm: p.chamado.refacaoProntaEm ?? null,
          dinheiroCentavos: p.chamado.dinheiroCentavos ?? null,
          dinheiroRecebidoEm: p.chamado.dinheiroRecebidoEm ?? null,
          dinheiroLiberadoEm: p.chamado.dinheiroLiberadoEm ?? null,
          reaberturas: p.chamado.reaberturas ?? 0,
          bonusCentavos: p.chamado.bonusCentavos ?? 0,
          entregador: p.chamado.entregador ? { nome: p.chamado.entregador.usuario.nome, telefone: p.chamado.entregador.telefone } : null,
        }
      : null,
  };
}

// ───────── Itens e estoque (pedido inteiro ou item avulso da comanda) ─────────

/**
 * Grava os itens (snapshot de nome e preço) e uma MovimentacaoEstoque VENDA
 * por baixa (delta negativo). O estoque já foi baixado por `baixarEstoque`.
 * @returns {Promise<number[]>} ids dos itens criados
 */
export async function gravarItens(tx, pedidoId, linhas, usuarioId = null, { origem = 'PDV', envioGarcomId = null } = {}) {
  const ids = [];
  const movimentacoes = [];
  // Ilha de impressão de cada item, gravada no lançamento (produto > categoria > padrão).
  const ilhaDe = linhas.length ? await ilhaService.resolvedorDeIlhas(linhas[0].produto.lojaId, tx) : null;
  for (const l of linhas) {
    const { id: itemPedidoId } = await pedidoRepo.criarItem(
      {
        pedidoId,
        produtoId: l.produto.id,
        // Com opção, o nome já leva a opção ("Suco de Abacaxi (Jarra)"): cupom, PDV e relatórios mostram sem mudar.
        // As outras escolhas também ("Suco de Abacaxi (Jarra, Sem açúcar)").
        nomeSnapshot: l.pizza
          ? tituloDaPizza(l.pizza.tamanho.nome, l.pizza.tamanho.fatias)
          : nomeComEscolhas(l.produto.nome, l.opcao?.nome, (l.escolhas ?? []).map((e) => e.nome)),
        ...(l.opcao && { opcaoProdutoId: l.opcao.id, opcaoNomeSnapshot: l.opcao.nome }),
        ...(l.escolhas?.length && {
          escolhas: {
            create: l.escolhas.map((e, ordem) => ({
              opcaoEscolhaId: e.opcaoId,
              grupoTituloSnapshot: e.grupo,
              nomeSnapshot: e.nome,
              precoCentavos: e.precoCentavos,
              ordem,
            })),
          },
        }),
        precoUnitarioCentavos: l.precoUnitarioCentavos,
        quantidade: l.quantidade,
        pesoGramas: l.pesoGramas,
        totalCentavos: l.totalCentavos,
        observacao: l.observacao,
        ilhaId: ilhaDe(l.produto),
        // Quem lançou (equipe; null no pedido do cliente) e de onde: PDV ou app do garçom.
        lancadoPorId: usuarioId,
        origemLancamento: origem,
        envioGarcomId,
        // Snapshot de nome e preço de cada adicional (por unidade do item).
        ...(l.adicionais?.length && {
          adicionais: {
            create: l.adicionais.map((a) => ({
              adicionalId: a.adicionalId,
              nomeSnapshot: a.nome,
              precoUnitarioCentavos: a.precoUnitarioCentavos,
              quantidade: a.quantidade,
            })),
          },
        }),
        // Pizza: snapshot do tamanho, da borda (preço no tamanho) e dos sabores na ordem.
        ...(l.pizza && {
          tamanhoPizzaId: l.pizza.tamanho.id,
          tamanhoNomeSnapshot: l.pizza.tamanho.nome,
          fatiasSnapshot: l.pizza.tamanho.fatias,
          ...(l.pizza.borda && {
            bordaPizzaId: l.pizza.borda.id,
            bordaNomeSnapshot: l.pizza.borda.nome,
            bordaPrecoCentavos: l.pizza.tamanho.bordaPrecoCentavos,
          }),
          sabores: { create: l.pizza.sabores.map((s, ordem) => ({ produtoId: s.id, nomeSnapshot: s.nome, ordem })) },
        }),
      },
      tx,
    );
    ids.push(itemPedidoId);
    if (l.pesoGramas != null) continue; // por kg não controla estoque
    const base = { tipo: 'VENDA', itemPedidoId, usuarioId };
    if (l.produto.controlaEstoque) {
      movimentacoes.push({ ...base, produtoId: l.produto.id, quantidade: -l.quantidade });
    }
    for (const pi of l.produto.insumos) {
      movimentacoes.push({ ...base, insumoId: pi.insumoId, quantidade: -(pi.quantidade * l.quantidade) });
    }
  }
  if (movimentacoes.length) await pedidoRepo.criarMovimentacoes(movimentacoes, tx);
  return ids;
}

/**
 * Devolve EXATAMENTE o que as vendas baixaram (somado, em ordem de id, como
 * a baixa) e grava um ESTORNO por VENDA (delta oposto).
 * @param {{ produtoId: number|null, insumoId: number|null, quantidade: number, itemPedidoId: number }[]} vendas
 */
export async function estornarVendas(tx, vendas, usuarioId = null) {
  if (!vendas.length) return;
  const devolver = somarDevolucoes(vendas);
  for (const p of devolver.produtos) await pedidoRepo.devolverEstoqueProduto(p.id, p.quantidade, tx);
  for (const i of devolver.insumos) await pedidoRepo.devolverEstoqueInsumo(i.id, i.quantidade, tx);
  await pedidoRepo.criarMovimentacoes(
    vendas.map((v) => ({
      tipo: 'ESTORNO',
      produtoId: v.produtoId,
      insumoId: v.insumoId,
      quantidade: -v.quantidade,
      itemPedidoId: v.itemPedidoId,
      usuarioId,
    })),
    tx,
  );
}

// ───────── Criação ─────────

/**
 * @param {{
 *   lojaId: number,  // o pedido é sempre de uma loja: produtos, bairro, caixa, número e configuração dela
 *   canal: 'SITE' | 'APP' | 'WHATSAPP' | 'SALAO',
 *   itens: { produtoId: number, quantidade: number, pesoGramas?: number, observacao?: string | null }[],
 *   cliente?: { id?: number, nome: string, telefone?: string | null, telefoneVerificado?: boolean } | null,
 *   endereco?: { texto: string, bairroId: number, pin?: { latitude: number, longitude: number } | null } | null,
 *   pagamento?: { forma?: string | null, trocoParaCentavos?: number | null },
 *   pagamentoOnline?: 'PIX' | 'CARTAO' | null,  // só APP: nasce AGUARDANDO_PAGAMENTO (Pix ou preferência criados depois)
 *   entrega?: { encomenda?: boolean, agendadoPara?: Date | null, retirarNoBalcao?: boolean },
 *   ajustes?: { descontoCentavos?: number, taxaManualCentavos?: number | null },  // só equipe (WHATSAPP)
 *   observacao?: string | null,
 *   pagoAgora?: boolean,  // só equipe: grava pagoEm + caixaId (exige caixa aberto)
 *   usuarioId?: number | null,
 *   mesaRotulo?: string | null,
 *   chaveIdempotencia?: string | null,
 *   totalEsperadoCentavos?: number,  // obrigatório no SITE e no APP: total que o cliente viu
 *   maioridadeConfirmada?: boolean,  // SITE e APP: o cliente declarou ter 18+ (obrigatório com bebida alcoólica)
 *   agora?: Date,
 *   mapas?: object,  // serviço de mapas (padrão: o do ambiente); distância loja → cliente
 *   env?: object,    // ambiente (campanha, pagamento online, taxa por km); padrão process.env
 * }} dados
 * @returns {Promise<{ pedido: object, criado: boolean }>} criado=false: mesma chave já tinha pedido.
 *   Pagamento online: o pedido volta AGUARDANDO_PAGAMENTO e quem chamou cria o Pix (pagamento.service).
 */
export async function criarPedido({
  lojaId,
  canal,
  itens,
  cliente = null,
  endereco = null,
  pagamento = {},
  pagamentoOnline = null,
  entrega = {},
  ajustes = {},
  observacao = null,
  pagoAgora = false,
  usuarioId = null,
  mesaRotulo = null,
  chaveIdempotencia = null,
  totalEsperadoCentavos,
  maioridadeConfirmada = false,
  cupomId = null,
  agora = new Date(),
  mapas,
  env = process.env,
}) {
  if (!Number.isInteger(lojaId)) throw new Error('criarPedido: lojaId obrigatório');
  const { ent, aj } = validarEntrada({ canal, itens, endereco, entrega, ajustes, pagoAgora, pagamentoOnline, totalEsperadoCentavos });

  if (chaveIdempotencia) {
    const existente = await pedidoRepo.buscarPorChave(chaveIdempotencia);
    if (existente) return reaproveitar(existente, cliente, lojaId);
  }

  // Distância loja → cliente, FORA da transação (não segura travas): cache, rota
  // com tempo limite de 1,5 s ou linha reta × 1,3. Nunca falha o pedido. É dela que sai a
  // taxa por km do app em loja com entregador da plataforma.
  const geo = endereco ? await distanciaDaEntrega(lojaId, endereco.pin ?? null, agora, mapas) : null;

  let resultado;
  try {
    resultado = await prisma.$transaction(
      (tx) =>
        criarNaTransacao(tx, {
          lojaId,
          canal,
          itens,
          cliente,
          endereco,
          pagamento,
          pagamentoOnline,
          entrega: ent,
          ajustes: aj,
          observacao,
          pagoAgora,
          usuarioId,
          mesaRotulo,
          chaveIdempotencia,
          totalEsperadoCentavos,
          maioridadeConfirmada,
          cupomId,
          agora,
          geo,
          env,
        }),
      OPCOES_TRANSACAO,
    );
  } catch (err) {
    // Duas requisições com a mesma chave ao mesmo tempo: a segunda bate no
    // unique, sofre rollback (estoque devolvido) e devolve o pedido da primeira.
    if (
      chaveIdempotencia &&
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002' &&
      String(err.meta?.target).includes('chaveIdempotencia')
    ) {
      return reaproveitar(await pedidoRepo.buscarPorChave(chaveIdempotencia), cliente, lojaId);
    }
    throw err;
  }

  // Só depois do commit: a equipe nunca recebe pedido que não existe. Pagamento online:
  // nada vai à equipe até a aprovação (pagamento.service).
  if (!resultado.pagamentoId) {
    emitirParaEquipe(lojaId, 'pedido:novo', pedidoDaEquipe(resultado.pedido));
    if (resultado.trabalho) emitirParaEquipe(lojaId, 'impressao:nova', resultado.trabalho);
  }
  return { pedido: pedidoPublico(resultado.pedido), criado: true };
}

/**
 * Um pedido esperando o pagamento online por vez para o cliente e para o telefone (outra conta com
 * o mesmo número também espera). Travas na ordem (cliente, depois telefone) antes de qualquer outra:
 * dois pedidos ao mesmo tempo não passam juntos. O reenvio com a mesma chave segue (vira o mesmo pedido).
 */
async function conferirPagamentoPendente(tx, cliente, chaveIdempotencia) {
  const chaves = [cliente?.id && `cliente:${cliente.id}`, cliente?.telefone && `telefone:${cliente.telefone}`].filter(Boolean);
  for (const k of chaves) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`pagamento-pendente:${k}`}, 0))`;
  const ou = [cliente?.id && { clienteId: cliente.id }, cliente?.telefone && { telefone: cliente.telefone }].filter(Boolean);
  if (!ou.length) return;
  const pendente = await tx.pedido.findFirst({
    where: { status: 'AGUARDANDO_PAGAMENTO', OR: ou },
    select: { id: true, chaveIdempotencia: true },
  });
  if (!pendente || (chaveIdempotencia && pendente.chaveIdempotencia === chaveIdempotencia)) return;
  throw new ErroHttp(
    409,
    'Você já tem um pedido esperando o pagamento pelo app. Pague esse pedido ou espere ele vencer (até 15 minutos). Pagando na entrega, dá para pedir agora.',
    { codigo: 'PAGAMENTO_PENDENTE', detalhes: { pedidoId: pendente.id } },
  );
}

/** Regras do corpo que não dependem do banco (400 VALIDACAO e afins). */
function validarEntrada({ canal, itens, endereco, entrega, ajustes, pagoAgora, pagamentoOnline, totalEsperadoCentavos }) {
  if (!CANAIS.includes(canal)) throw new ErroHttp(400, 'Canal inválido', { codigo: 'VALIDACAO' });
  if (!itens?.length) throw new ErroHttp(400, 'O pedido não tem itens', { codigo: 'VALIDACAO' });
  if (ehCanalDoCliente(canal) && !Number.isInteger(totalEsperadoCentavos)) {
    throw new ErroHttp(400, 'Informe o total do pedido', { codigo: 'VALIDACAO' });
  }
  if (pagamentoOnline != null && (canal !== 'APP' || !PAGAMENTOS_ONLINE.includes(pagamentoOnline))) {
    throw new ErroHttp(400, 'Pagamento online só pelo app', { codigo: 'VALIDACAO' });
  }
  const ent = {
    encomenda: entrega.encomenda === true,
    agendadoPara: entrega.agendadoPara ?? null,
    retirarNoBalcao: entrega.retirarNoBalcao === true,
  };
  const aj = { descontoCentavos: ajustes.descontoCentavos ?? 0, taxaManualCentavos: ajustes.taxaManualCentavos ?? null };
  // Encomenda, desconto, taxa digitada e "pago agora" são da equipe no delivery: o cliente
  // nunca manda (preço e taxa do site/app saem só do banco). Retirada no balcão: a encomenda
  // do PDV e o cliente (app e site) na loja que aceita retirada (conferido em calcularCobranca).
  const temExtras = ent.encomenda || aj.descontoCentavos !== 0 || aj.taxaManualCentavos != null || pagoAgora;
  if ((canal !== 'WHATSAPP' && temExtras) || (ent.retirarNoBalcao && canal === 'SALAO')) {
    throw new ErroHttp(400, 'Opção não permitida neste canal', { codigo: 'VALIDACAO' });
  }
  if (ent.retirarNoBalcao && canal === 'WHATSAPP' && (!ent.encomenda || endereco)) {
    throw new ErroHttp(400, 'Retirada no balcão é só para encomenda, sem endereço', { codigo: 'VALIDACAO' });
  }
  if (ent.retirarNoBalcao && endereco) {
    throw new ErroHttp(400, 'Retirada no balcão é sem endereço', { codigo: 'VALIDACAO' });
  }
  if (!Number.isInteger(aj.descontoCentavos) || aj.descontoCentavos < 0) {
    throw new ErroHttp(400, 'Desconto inválido', { codigo: 'DESCONTO_INVALIDO' });
  }
  const taxa = aj.taxaManualCentavos;
  if (taxa != null && (!Number.isInteger(taxa) || taxa < 0 || taxa > TAXA_MANUAL_MAX_CENTAVOS)) {
    throw new ErroHttp(400, 'Taxa de entrega inválida', { codigo: 'VALIDACAO' });
  }
  if (ent.retirarNoBalcao) aj.taxaManualCentavos = 0; // retirada nunca tem taxa
  return { ent, aj };
}


function reaproveitar(existente, cliente, lojaId) {
  if ((cliente?.id && existente.clienteId !== cliente.id) || existente.lojaId !== lojaId) {
    throw new ErroHttp(409, 'Chave de pedido já usada', { codigo: 'CHAVE_EM_USO' });
  }
  return { pedido: pedidoPublico(existente), criado: false };
}

const NOME_FORMA = { PIX: 'Pix', DINHEIRO: 'dinheiro', DEBITO: 'cartão de débito', CREDITO: 'cartão de crédito' };

/**
 * Regras do entregador da plataforma (docs/pagamento-online.md, Decisão 11 e as das Etapas 2 a 4):
 * - a taxa é a da tabela de bairros do Taaki em todos os canais (entregadores, Etapa 1): o pino
 *   deixou de ser obrigatório no app; marcado, a distância continua gravada;
 * - pago na entrega, só dinheiro (o entregador não leva maquininha nem recebe Pix da loja):
 *   422 FORMA_INDISPONIVEL. Retirada no balcão, "pago agora" no balcão e o pagamento online
 *   (que não é na entrega) aceitam;
 * - a taxa é da plataforma: o PDV não digita outra (422 TAXA_MANUAL_PROIBIDA; Decisão 8 da
 *   Etapa 3). Retirada no balcão não tem taxa.
 * Loja com motoboy próprio: nada muda.
 */
export function conferirModoEntrega(loja, { canal, endereco, pagamento, pagamentoOnline = null, pagoAgora = false, ajustes = {}, entrega = {} }) {
  // Loja HÍBRIDA = motoboy próprio na criação do pedido (tradução única: modoDoPedido).
  if (modoDoPedido(loja?.modoEntrega) !== 'PLATAFORMA' || canal === 'SALAO') return;
  if (ajustes.taxaManualCentavos != null && !entrega.retirarNoBalcao) {
    throw new ErroHttp(422, 'Nesta loja a entrega é dos entregadores do Taaki e a taxa é a da tabela do Taaki: não dá para digitar outra.', {
      codigo: 'TAXA_MANUAL_PROIBIDA',
    });
  }
  const forma = pagamento?.forma;
  if (pagamentoOnline) return;
  if (forma && !formaNaEntregaPermitida({ modoEntrega: loja.modoEntrega, forma, comEntrega: Boolean(endereco), pagoAgora })) {
    throw new ErroHttp(422, `${loja.nome} não aceita ${NOME_FORMA[forma] ?? forma} na entrega. Escolha outra forma de pagamento.`, {
      codigo: 'FORMA_INDISPONIVEL',
      detalhes: { aceitas: formasDePagamento({ modoEntrega: loja.modoEntrega }).naEntrega },
    });
  }
}

/**
 * Loja com os entregadores do Taaki, pedido do app ou do site com entrega e nenhum entregador
 * disponível = 422 SEM_ENTREGADORES (retirada passa). O PDV lança mesmo assim (a tela avisa).
 * A contagem é a única da plataforma (`entregador.service.contarDisponiveis`).
 */
async function conferirEntregadores(loja, d, tx) {
  if (modoDoPedido(loja?.modoEntrega) !== 'PLATAFORMA' || !ehCanalDoCliente(d.canal) || !d.endereco) return;
  if ((await contarEntregadoresDisponiveis(tx)) > 0) return;
  throw new ErroHttp(
    422,
    loja.aceitaRetirada
      ? 'Sem entregadores disponíveis no momento. Você pode pedir para retirar no balcão.'
      : 'Sem entregadores disponíveis no momento. Tente de novo em alguns minutos.',
    { codigo: 'SEM_ENTREGADORES', detalhes: { aceitaRetirada: Boolean(loja.aceitaRetirada) } },
  );
}

/**
 * Taxa de entrega cheia (antes de qualquer frete grátis) e de onde veio:
 * - taxa digitada no PDV (só loja com motoboy próprio): ela mesma (origem AREA);
 * - o resto: a do bairro, que já vem de `taxaDaLoja`: a área de entrega da loja (origem AREA)
 *   ou, na loja com entregador do Taaki, a tabela de bairros do Taaki (origem TABELA_TAAKI), em
 *   todos os canais. A taxa por km (`shared/taxaKm.js`, origem KM) fica sem uso até janeiro/2027.
 */
export function resolverTaxa({ comEntrega, taxaManualCentavos, taxaBairroCentavos, origemBairro = 'AREA' }) {
  if (!comEntrega) return { taxaCheiaCentavos: 0, origemTaxa: null };
  if (taxaManualCentavos != null) return { taxaCheiaCentavos: taxaManualCentavos, origemTaxa: 'AREA' };
  return { taxaCheiaCentavos: taxaBairroCentavos, origemTaxa: origemBairro };
}

/**
 * Passos 1 a 4 da criação, também usados pela prévia do app (sem gravar nada): loja aberta,
 * produtos, área de entrega, taxa (km ou área), frete grátis (da loja ou da campanha), divisão
 * da taxa (`calcularSplit`) e totais. Tudo recalculado no servidor, nunca vindo do cliente.
 */
async function calcularCobranca(tx, d) {
  // 1. Loja aberta agora? (só o cliente; a equipe lança fora do horário)
  // Com o "abrir/fechar agora" do PDV (a mesma regra da vitrine e do cardápio).
  const turnosAtivos = await turnoRepo.listarAtivosComHorarios(d.lojaId, tx);
  const ajuste = await turnoRepo.ajusteDaLoja(d.lojaId, tx);
  const turno = calcularTurnoAtivo(turnosAtivos, d.agora, ajuste);
  if (!turno && canalExigeLojaAberta(d.canal)) {
    throw new ErroHttp(409, 'Estamos fechados agora. Os pedidos voltam quando abrirmos.', { codigo: 'LOJA_FECHADA' });
  }

  // 2. Produtos ainda vendáveis (lidos do banco, nunca do front), com os sabores das pizzas.
  const { ids, produtosPorId, pizzaria } = await carregarParaValores(tx, d.lojaId, d.itens);
  const indisponiveis = [];
  for (const id of ids) {
    const motivo = motivoIndisponivel(produtosPorId.get(id), { canal: d.canal, turnoId: turno?.id });
    if (motivo) indisponiveis.push({ produtoId: id, nome: produtosPorId.get(id)?.nome ?? null, motivo });
  }
  if (indisponiveis.length) {
    const nomes = indisponiveis.map((i) => i.nome ?? `produto ${i.produtoId}`).join(', ');
    throw new ErroHttp(409, `Indisponível agora: ${nomes}. Remova do pedido para continuar.`, {
      codigo: 'PRODUTO_INDISPONIVEL',
      detalhes: indisponiveis,
    });
  }

  // 3. Área de entrega da loja para o bairro do endereço (bairro da cidade). A loja não
  //    entrega lá = 422 BAIRRO_FORA_DA_AREA. Regras do entregador da plataforma.
  const config = await lojaRepo.buscarPorId(d.lojaId, tx);
  let bairro = null;
  if (d.endereco) {
    // Taxa por turno: o turno ativo agora; encomenda = o turno do horário marcado; sem turno = a da área.
    const agendado = d.entrega?.encomenda && d.entrega.agendadoPara instanceof Date ? d.entrega.agendadoPara : null;
    const turnoDaTaxa = agendado ? calcularTurnoAtivo(turnosAtivos, agendado, ajuste) : turno;
    bairro = await taxaDaLoja(d.lojaId, d.endereco.bairroId, { lojaNome: config?.nome, turnoId: turnoDaTaxa?.id ?? null }, tx);
  }
  conferirModoEntrega(config, d);
  // Loja HÍBRIDA (Lote B): outra cidade = só pagamento pelo app; bairro da cidade = só na entrega.
  // (a prévia não escolhe o pagamento: lá só as formas mudam.)
  const porEndereco = (d.pagamento?.forma || d.pagamentoOnline) && problemaNoPagamentoPorEndereco({
    modoEntrega: config?.modoEntrega,
    bairro: d.endereco ? bairro : null,
    canal: d.canal,
    pagamentoOnline: d.pagamentoOnline,
    pagoAgora: d.pagoAgora,
  });
  if (porEndereco) throw new ErroHttp(422, porEndereco.mensagem, { codigo: porEndereco.codigo });
  await conferirEntregadores(config, d, tx);
  if (d.entrega.retirarNoBalcao && ehCanalDoCliente(d.canal) && !config?.aceitaRetirada) {
    throw new ErroHttp(422, `${config?.nome ?? 'A loja'} não aceita retirada no balcão. Escolha um endereço de entrega.`, {
      codigo: 'RETIRADA_INDISPONIVEL',
    });
  }

  // 4. Preços, taxa e frete grátis recalculados. Frete grátis da loja: site e app sempre;
  //    WhatsApp só com `freteGratisWhatsapp`. Taxa digitada no PDV substitui a do bairro e o
  //    frete grátis da loja. Campanha da primeira compra: só no app (Decisão 3 da Etapa 2).
  const doItens = calcularValores(d.itens, produtosPorId, 0, pizzaria);
  if (d.ajustes.descontoCentavos > doItens.subtotalCentavos) aplicarAjustes(doItens, { descontoCentavos: d.ajustes.descontoCentavos });
  // HÍBRIDO = motoboy próprio (o split não leva nada; a loja chama o Taaki depois, pedido a pedido).
  const modoEntrega = modoDoPedido(config?.modoEntrega);
  const comEntrega = Boolean(d.endereco);
  const { taxaCheiaCentavos, origemTaxa } = resolverTaxa({
    comEntrega,
    taxaManualCentavos: d.ajustes.taxaManualCentavos,
    taxaBairroCentavos: bairro?.taxaCentavos ?? 0,
    origemBairro: bairro?.origem,
  });
  // Parte do entregador do Taaki na taxa (configuração da plataforma; só divide a taxa por dentro).
  const { percentualEntregador } = await configuracaoPlataforma.obter(tx);
  // Frete grátis da loja: não vale nas entradas de outra cidade (em nenhum modo), a não ser com a
  // opção da loja (ADMIN).
  const freteGratis = freteGratisValeNoBairro(config, bairro) ? freteGratisDaConfig(config, { canal: ehCanalDoCliente(d.canal) ? 'SITE' : d.canal }) : null;
  // Desconto no frete de outra cidade (pago pelo Taaki): só app, entrega, telefone verificado, até N
  // compras do telefone. Na criação a contagem fica travada por telefone até o commit.
  const descontoFrete =
    d.cliente && d.ajustes.taxaManualCentavos == null
      ? await descontoFreteDoPedido(tx, d.cliente, { canal: d.canal, bairro: d.endereco ? bairro : null, env: d.env, travar: Boolean(d.travarCupom) })
      : null;
  // Cupom da aba "Cupons" escolhido pelo cliente (só no app, sobre os produtos). Na criação a linha do
  // resgate fica travada até o commit e qualquer problema é 422; na prévia volta o motivo (`recusado`).
  let cupomEscolhido = null;
  let cupomRecusado = null;
  if (d.cupomId != null) {
    if (d.canal !== 'APP') throw new ErroHttp(422, 'Cupons só pelo app.', { codigo: 'CUPOM_INVALIDO' });
    const r = await cupons.cupomDoPedido(tx, d.cliente, d.cupomId, doItens.subtotalCentavos, { agora: d.agora, travar: Boolean(d.travarCupom) });
    if (r.recusado) cupomRecusado = r.recusado;
    else cupomEscolhido = r;
  }
  // Cupom de lançamento (Etapa 5): só no app, sobre os produtos (nunca a taxa). Na criação a
  // leitura do direito e do teto total fica travada até o commit (`travarCupom`). Ligadas as
  // duas, vale o cupom e a campanha de frete grátis não é aplicada. Um cupom por pedido: com o da
  // aba "Cupons" escolhido, o de lançamento não entra.
  const cupom =
    d.canal === 'APP' && d.cliente && !cupomEscolhido
      ? await cupomDoPedido(tx, d.cliente, doItens.subtotalCentavos, {
          canal: d.canal,
          agora: d.agora,
          env: d.env,
          travar: Boolean(d.travarCupom),
        })
      : null;
  const descontoCentavos = d.ajustes.descontoCentavos + (cupom?.descontoCentavos ?? 0) + (cupomEscolhido?.descontoCentavos ?? 0);
  const elegivel =
    !cupom && !cupomEscolhido && d.canal === 'APP' && comEntrega && campanhaLigada(d.env) && (await campanhaElegivel(d.cliente, tx, d.env));
  const split = calcularSplit({
    subtotalCentavos: doItens.subtotalCentavos,
    descontoCentavos,
    modoEntrega,
    comEntrega,
    taxaEntregaCentavos: taxaCheiaCentavos,
    origemTaxa: origemTaxa ?? 'AREA',
    percentualEntregador,
    freteGratisLoja: d.ajustes.taxaManualCentavos != null ? null : freteGratis,
    campanhaElegivel: elegivel,
    descontoFreteTaakiCentavos: descontoFrete?.valorCentavos ?? 0,
  });
  // O desconto que valeu (o frete grátis vence; nunca mais que a taxa).
  const freteTaaki =
    descontoFrete && split.origemFreteGratis === 'NENHUM' && split.taxaCheiaCentavos > split.taxaCobradaCentavos
      ? { ...descontoFrete, descontoCentavos: split.taxaCheiaCentavos - split.taxaCobradaCentavos, nome: nomeDoDesconto(descontoFrete) }
      : null;
  const valores = {
    ...doItens,
    taxaEntregaCentavos: split.taxaCobradaCentavos,
    descontoCentavos,
    totalCentavos: split.valorCobradoCentavos,
  };
  // O que a tela mostra como cupom: o da aba "Cupons" ou o de lançamento (um só por pedido).
  const cupomNaTela = cupomEscolhido ?? cupom;
  return { config, bairro, valores, split, freteGratis, taxaCheiaCentavos, percentualEntregador, cupom, cupomEscolhido, cupomRecusado, cupomNaTela, freteTaaki };
}

/**
 * O que o app mostra (prévia e 409): com o desconto no frete, a taxa cheia e a linha verde do
 * desconto (junto com a do cupom de lançamento, se houver: o app 1.0.0 desenha uma linha só).
 */
function linhasDoDesconto(valores, cupom, freteTaaki) {
  if (!freteTaaki) {
    return { taxaEntregaCentavos: valores.taxaEntregaCentavos, cupom: cupom ? { nome: cupom.nome, descontoCentavos: cupom.descontoCentavos } : null };
  }
  const linha = cupom
    ? { nome: `${cupom.nome} + ${freteTaaki.nome}`, descontoCentavos: cupom.descontoCentavos + freteTaaki.descontoCentavos }
    : { nome: freteTaaki.nome, descontoCentavos: freteTaaki.descontoCentavos };
  return { taxaEntregaCentavos: valores.taxaEntregaCentavos + freteTaaki.descontoCentavos, cupom: linha };
}

async function criarNaTransacao(tx, d) {
  // 0a. Pagamento pelo app: no máximo um pedido esperando o pagamento por cliente e por telefone.
  //     O pedido não pago segura o estoque por 15 minutos (auditoria de segurança, 14/12/2026).
  if (d.pagamentoOnline) await conferirPagamentoPendente(tx, d.cliente, d.chaveIdempotencia);

  // 0. "Pago agora": trava o caixa aberto antes de tudo (mesma ordem de travas
  //    da finalização: caixa → resto). O pedido já entra neste caixa.
  let caixaId = null;
  if (d.pagoAgora) {
    caixaId = await caixaRepo.travarAbertoCompartilhado(d.lojaId, tx);
    if (!caixaId) {
      throw new ErroHttp(409, 'O caixa está fechado. Abra o caixa para continuar.', { codigo: 'CAIXA_FECHADO' });
    }
  }

  // 1 a 4. Loja aberta, produtos, área, taxa, frete grátis, divisão e totais.
  const { config, bairro, valores, split, freteGratis, taxaCheiaCentavos, percentualEntregador, cupom, cupomEscolhido, cupomNaTela, freteTaaki } =
    await calcularCobranca(tx, {
      ...d,
      travarCupom: true,
    });
  if (d.entrega.encomenda) validarAgendamento(d.entrega.agendadoPara, d.agora, horaViradaDe(config));
  if (ehCanalDoCliente(d.canal)) {
    conferirTotalEsperado(d.totalEsperadoCentavos, valores, {
      taxaBairroCentavos: d.endereco ? taxaCheiaCentavos : null,
      freteGratis,
      origemFreteGratis: split.origemFreteGratis,
      cupom: cupomNaTela,
      exibicao: linhasDoDesconto(valores, cupomNaTela, freteTaaki),
    });
  }
  // 4a. Bebida alcoólica (+18, pela categoria): no app e no site o cliente precisa declarar ter
  //     18 anos ou mais (a declaração fica gravada no pedido); o PDV não pergunta.
  const temBebidaAlcoolica = valores.linhas.some((l) => l.produto.categoria?.alcoolica);
  if (temBebidaAlcoolica && ehCanalDoCliente(d.canal) && d.maioridadeConfirmada !== true) {
    throw new ErroHttp(422, 'Bebida alcoólica só para maiores de 18 anos. Confirme que você tem 18 anos ou mais.', {
      codigo: 'MAIORIDADE_NAO_CONFIRMADA',
    });
  }
  validarPagamento(d.pagamento, valores.totalCentavos, { obrigatorio: d.canal !== 'SALAO' });
  if (d.pagamentoOnline && !pagamentoOnlineDisponivel(config, await conexaoRepo.buscarDaLoja(d.lojaId, tx), d.env)) {
    throw new ErroHttp(409, `${config?.nome ?? 'A loja'} não está recebendo pagamento pelo app agora. Escolha pagar na entrega.`, {
      codigo: 'PAGAMENTO_ONLINE_INDISPONIVEL',
    });
  }

  // 4b. Insumo do dia não informado bloqueia os produtos que o usam (todos os canais).
  await conferirSemPendencia(
    tx,
    d.lojaId,
    valores.linhas.map((l) => l.produto),
    d.agora,
    { cliente: ehCanalDoCliente(d.canal) },
  );

  // 5. Baixa atômica do estoque (409 com o nome do que acabou). No Pix é a reserva dos 15 minutos.
  await baixarEstoque(tx, necessidadesDeEstoque(valores.linhas));

  // 6. Número do dia (dia OPERACIONAL: vira às horaViradaDia, não à meia-noite),
  //    atômico e sem buraco em caso de rollback. Pagamento online: só na aprovação
  //    (Decisão 6); até lá o dia é o da criação e é trocado pelo da aprovação.
  const dia = diaOperacional(d.agora, horaViradaDe(config));
  const numeroDia = d.pagamentoOnline ? null : await pedidoRepo.proximoNumeroDoDia(d.lojaId, dia, tx);
  // Aceite manual (gravado no pedido: mudar o modo da loja não mexe nos que já existem). Pago
  // online: o prazo começa na aprovação (pagamento.service).
  const aceiteManual = entraAguardandoAceite(config, d.canal);

  // 7. Pedido com snapshots e a divisão da taxa (só com entregador da plataforma).
  const { id: pedidoId } = await pedidoRepo.criarPedido(
    {
      lojaId: d.lojaId,
      numeroDia,
      dataRef: paraCampoData(dia),
      canal: d.canal,
      status: d.pagamentoOnline ? 'AGUARDANDO_PAGAMENTO' : aceiteManual ? STATUS_AGUARDANDO_ACEITE : STATUS_INICIAL[d.canal],
      aceiteManual,
      aceiteAte: aceiteManual && !d.pagamentoOnline ? new Date(d.agora.getTime() + PRAZO_ACEITE_MS) : null,
      clienteId: d.cliente?.id ?? null,
      nomeCliente: d.cliente?.nome ?? (d.mesaRotulo ? `Mesa ${d.mesaRotulo}` : 'Cliente'),
      telefone: d.cliente?.telefone ?? null,
      enderecoTexto: d.endereco?.texto ?? null,
      enderecoId: d.endereco?.id ?? null,
      bairroNome: bairro?.nome ?? null,
      bairroId: bairro?.id ?? null,
      subtotalCentavos: valores.subtotalCentavos,
      taxaEntregaCentavos: valores.taxaEntregaCentavos,
      descontoCentavos: valores.descontoCentavos,
      totalCentavos: valores.totalCentavos,
      formaPagamento: d.pagamentoOnline ? FORMA_DO_ONLINE[d.pagamentoOnline] : (d.pagamento?.forma ?? null),
      trocoParaCentavos: d.pagamentoOnline ? null : (d.pagamento?.trocoParaCentavos ?? null),
      meioOnline: d.pagamentoOnline ? MEIO_ONLINE[d.pagamentoOnline] : null,
      mesaRotulo: d.mesaRotulo,
      // Encomenda tem horário marcado: sem "tempo estimado".
      tempoEstimadoMin: config && !d.entrega.encomenda ? calcularTempoEstimado(config, d.agora) : null,
      encomenda: d.entrega.encomenda,
      agendadoPara: d.entrega.encomenda ? d.entrega.agendadoPara : null,
      retirarNoBalcao: d.entrega.retirarNoBalcao,
      observacao: d.observacao,
      pagoEm: d.pagoAgora ? d.agora : null,
      caixaId,
      criadoPorId: d.usuarioId,
      chaveIdempotencia: d.chaveIdempotencia,
      origemFreteGratis: split.origemFreteGratis,
      origemTaxaEntrega: split.origemTaxaEntrega,
      valorEntregadorCentavos: split.valorEntregadorCentavos,
      valorPlataformaEntregaCentavos: split.valorPlataformaEntregaCentavos,
      // Entregadores, Etapa 4: o percentual que valia agora (os valores acima já saíram dele).
      percentualEntregador: split.valorEntregadorCentavos != null ? percentualEntregador : null,
      // Taxa antes do frete grátis: base do crédito da campanha no livro-razão (Etapa 6).
      taxaEntregaCheiaCentavos: d.endereco ? split.taxaCheiaCentavos : null,
      // Cupom de lançamento: a parte do cupom no desconto e a regra que valia (o relatório não muda depois).
      cupomLancamentoCentavos: cupom?.descontoCentavos ?? null,
      // Desconto no frete de outra cidade (pago pelo Taaki; a taxa cobrada já está sem ele).
      descontoFreteCentavos: freteTaaki?.descontoCentavos ?? null,
      descontoFreteCompra: freteTaaki?.compra ?? null,
      descontoFreteCompras: freteTaaki?.compras ?? null,
      cupomPercentual: cupom?.percentual ?? null,
      cupomTetoCentavos: cupom?.tetoCentavos ?? null,
      // Cupom da aba "Cupons": o cupom, o código na hora e a parte dele no desconto (pago pelo Taaki).
      cupomId: cupomEscolhido?.cupomId ?? null,
      cupomCodigo: cupomEscolhido?.codigo ?? null,
      cupomCentavos: cupomEscolhido?.descontoCentavos ?? null,
      // Bebida alcoólica: o aviso de conferir o documento (PDV, cupom, entregador) e a declaração do cliente.
      temBebidaAlcoolica,
      maioridadeDeclaradaEm: temBebidaAlcoolica && ehCanalDoCliente(d.canal) ? d.agora : null,
      ...(d.geo ?? {}),
    },
    tx,
  );

  // 8. Itens (snapshot de nome e preço) + histórico de estoque por item.
  await gravarItens(tx, pedidoId, valores.linhas, d.usuarioId);

  // 8a. O cliente passa a ser desta loja (a equipe dela o encontra no PDV). Auditoria de 14/12/2026.
  if (d.cliente?.id) await clienteLojaRepo.vincular(d.cliente.id, d.lojaId, tx);

  // 9. Campanha da primeira compra: reservada agora (usada na aprovação/finalização). Outro
  //    pedido do mesmo telefone reservou no meio: o total mudou (409, nada fica gravado).
  if (split.consumirCampanha) {
    const reservou = await reservarCampanha(
      tx,
      { telefone: d.cliente.telefone, clienteId: d.cliente.id ?? null, pedidoId, agora: d.agora },
      d.env,
    );
    if (!reservou) {
      throw new ErroHttp(409, 'O frete grátis da primeira compra já foi usado neste telefone. Confira o novo total.', {
        codigo: 'PRECO_ALTERADO',
        detalhes: { origemFreteGratis: 'NENHUM' },
      });
    }
  }

  // 9a. Cupom da aba "Cupons": o resgate (já travado) fica preso a este pedido.
  if (cupomEscolhido) await cupons.usarCupom(tx, cupomEscolhido.resgateId, pedidoId, d.agora);

  // 9b. Cupom de lançamento: uma vez por telefone e por conta. A leitura já estava travada; o
  //     único do banco é a segunda defesa (409, nada fica gravado).
  if (cupom) {
    const reservou = await reservarCupom(tx, { telefoneHash: cupom.telefoneHash, clienteId: d.cliente.id ?? null, pedidoId, agora: d.agora });
    if (!reservou) {
      throw new ErroHttp(409, 'O cupom de lançamento já foi usado neste telefone ou nesta conta. Confira o novo total.', {
        codigo: 'PRECO_ALTERADO',
        detalhes: { cupom: null },
      });
    }
  }

  // 9c. Desconto no frete de outra cidade: o uso do telefone (a contagem já estava travada).
  if (freteTaaki) await reservarDesconto(tx, { telefoneHash: freteTaaki.telefoneHash, pedidoId, agora: d.agora });

  // 10. Pagamento online: o registro do pagamento (o Pix é criado depois do commit). Senão,
  //     a fila de impressão.
  if (d.pagamentoOnline) {
    const { id: pagamentoId } = await pagamentoRepo.criar(
      {
        pedidoId,
        metodo: MEIO_ONLINE[d.pagamentoOnline],
        status: 'PENDENTE',
        valorTotalCentavos: valores.totalCentavos,
        valorPlataformaCentavos: split.valorPlataformaSplitCentavos,
        idempotencyKey: randomUUID(),
        expiraEm: new Date(d.agora.getTime() + PRAZO_PIX_MS),
      },
      tx,
    );
    return { pedido: await pedidoRepo.buscarPorId(pedidoId, tx), trabalho: null, pagamentoId, split };
  }
  // Cupom completo na principal e um documento por ilha com impressora própria. Aceite manual:
  // nada imprime antes do aceite (aceitarPedido cria os documentos).
  const trabalho = aceiteManual ? null : await ilhaService.criarDocumentos(tx, { lojaId: d.lojaId, pedidoId, tipo: 'PEDIDO', agora: d.agora });

  return { pedido: await pedidoRepo.buscarPorId(pedidoId, tx), trabalho, pagamentoId: null, split };
}

// ───────── Site e app ─────────

/**
 * Pedido do cliente (site ou app) na loja dada: exige telefone e um endereço do próprio
 * cliente; nome e telefone vêm do cadastro, não do corpo da requisição. `origem: 'APP'`
 * = canal APP (o app manda); sem ela, SITE. Pix exige e-mail no cadastro (Decisão 13).
 */
export async function criarPedidoDoSite(
  lojaId,
  cliente,
  { itens, enderecoId, retirarNoBalcao = false, formaPagamento, trocoParaCentavos, chaveIdempotencia, totalEsperadoCentavos, origem, pagamentoOnline, maioridadeConfirmada, cupomId },
  { agora, mapas, env } = {},
) {
  garantirTelefone(cliente);
  await garantirTelefoneVerificado(cliente);
  if (cliente.somenteOnline && !pagamentoOnline) throw somenteOnline();
  if (pagamentoOnline && !cliente.email) {
    throw new ErroHttp(422, 'Informe seu e-mail para pagar pelo app', { codigo: 'EMAIL_OBRIGATORIO' });
  }
  const endereco = retirarNoBalcao ? null : await enderecoDoCliente(cliente, enderecoId, { exigirCompleto: true });
  return criarPedido({
    lojaId,
    canal: origem === 'APP' ? 'APP' : 'SITE',
    itens,
    cliente: clienteDoPedido(cliente),
    endereco,
    entrega: { retirarNoBalcao },
    pagamento: { forma: pagamentoOnline ? FORMA_DO_ONLINE[pagamentoOnline] : formaPagamento, trocoParaCentavos: pagamentoOnline ? null : (trocoParaCentavos ?? null) },
    pagamentoOnline: pagamentoOnline ?? null,
    chaveIdempotencia,
    totalEsperadoCentavos,
    maioridadeConfirmada: maioridadeConfirmada === true,
    cupomId: cupomId ?? null,
    agora,
    mapas,
    env,
  });
}

/**
 * Pedido do app e do site só com o telefone verificado por código, quando o ADMIN liga
 * "Exigir telefone verificado para pedir" (configuração da plataforma; nasce desligado).
 * O PDV não passa por aqui.
 */
export async function garantirTelefoneVerificado(cliente) {
  if (cliente.telefoneVerificado) return;
  const { exigirTelefoneVerificado } = await configuracaoPlataforma.obter();
  if (!exigirTelefoneVerificado) return;
  throw new ErroHttp(422, 'Confirme seu celular com o código por SMS para fazer o pedido.', {
    codigo: 'TELEFONE_NAO_VERIFICADO',
    detalhes: { telefone: cliente.telefone ?? null },
  });
}

/** Cliente marcado ("cliente não atendeu"): só paga online, até o ADMIN desmarcar. */
const somenteOnline = () =>
  new ErroHttp(422, 'Nesta conta os pedidos são só com pagamento online pelo app, por causa de uma entrega em que o cliente não atendeu.', {
    codigo: 'SOMENTE_PAGAMENTO_ONLINE',
  });

const clienteDoPedido = (c) => ({ id: c.id, nome: c.nome, telefone: c.telefone, telefoneVerificado: Boolean(c.telefoneVerificado) });

/**
 * Endereço do cliente para o pedido. `exigirCompleto`: sem complemento ou referência (endereço
 * salvo antes da regra) = 422 ENDERECO_INCOMPLETO; o app e o site pedem para completar.
 */
async function enderecoDoCliente(cliente, enderecoId, { exigirCompleto = false } = {}) {
  const endereco = await enderecoRepo.buscarDoCliente(cliente.id, enderecoId);
  if (!endereco) {
    throw new ErroHttp(422, 'Escolha um endereço de entrega', { codigo: 'ENDERECO_INVALIDO' });
  }
  if (exigirCompleto && !enderecoCompleto(endereco)) {
    throw new ErroHttp(422, 'Complete o endereço: informe o complemento e o ponto de referência.', {
      codigo: 'ENDERECO_INCOMPLETO',
      detalhes: { enderecoId },
    });
  }
  return { id: endereco.id, texto: formatarEndereco(endereco), bairroId: endereco.bairro.id, pin: pinDe(endereco) };
}

/**
 * Prévia do checkout do app (nada é gravado nem baixado): taxa (por km ou da área), frete
 * grátis (da loja ou da campanha), total e formas de pagamento da loja. O app mostra isto e
 * manda o total no pedido (`totalEsperadoCentavos`). Mesmas recusas da criação (loja fechada,
 * produto indisponível, fora da área, sem pino em loja PLATAFORMA).
 */
export async function previaDoPedido(
  lojaId,
  cliente,
  { itens, enderecoId, retirarNoBalcao = false, origem, cupomId },
  { agora = new Date(), mapas, env = process.env } = {},
) {
  const canal = origem === 'APP' ? 'APP' : 'SITE';
  const endereco = retirarNoBalcao ? null : await enderecoDoCliente(cliente, enderecoId);
  const geo = endereco ? await distanciaDaEntrega(lojaId, endereco.pin ?? null, agora, mapas) : null;
  const d = {
    lojaId,
    canal,
    itens,
    cliente: clienteDoPedido(cliente),
    endereco,
    pagamento: {},
    ajustes: { descontoCentavos: 0, taxaManualCentavos: null },
    entrega: { retirarNoBalcao },
    cupomId: cupomId ?? null,
    agora,
    geo,
    env,
  };
  const r = await calcularCobranca(prisma, d);
  const conexao = await conexaoRepo.buscarDaLoja(lojaId);
  // Cupom de lançamento: sem direito só porque o telefone não está verificado = a faixa.
  const verificarTelefoneCupom =
    canal === 'APP' && !r.cupomNaTela && (await direitoAoCupom(prisma, d.cliente, { canal, agora, env })).motivo === 'VERIFICAR_TELEFONE'
      ? !(await direitoAoCupom(prisma, { ...d.cliente, telefoneVerificado: true }, { canal, agora, env })).motivo
      : false;
  const campanhaPossivel =
    !r.cupomNaTela &&
    !verificarTelefoneCupom &&
    canal === 'APP' &&
    campanhaLigada(env) &&
    !cliente.telefoneVerificado &&
    r.split.origemFreteGratis === 'NENHUM' &&
    r.split.taxaCobradaCentavos > 0 &&
    (await prisma.pedido.count({ where: { clienteId: cliente.id, status: 'FINALIZADO' } })) === 0;
  // Desconto no frete de outra cidade: a taxa cheia e a linha verde "Desconto no frete (1ª de 2
  // compras) − R$ 5,00" (junto com o cupom, se houver), que o app 1.0.0 já desenha.
  const exibicao = linhasDoDesconto(r.valores, r.cupomNaTela, r.freteTaaki);
  return {
    subtotalCentavos: r.valores.subtotalCentavos,
    taxaEntregaCentavos: exibicao.taxaEntregaCentavos,
    taxaCheiaCentavos: r.taxaCheiaCentavos,
    descontoCentavos: r.valores.descontoCentavos + (r.freteTaaki?.descontoCentavos ?? 0),
    totalCentavos: r.valores.totalCentavos,
    // Cupom de lançamento já aplicado (null = sem cupom) e a faixa "Verifique seu telefone…".
    cupom: exibicao.cupom
      ? {
          ...exibicao.cupom,
          ...(r.cupom && { percentual: r.cupom.percentual, tetoCentavos: r.cupom.tetoCentavos }),
        }
      : null,
    // Desconto no frete à parte (aditivo; null = sem desconto).
    descontoFrete: r.freteTaaki
      ? { nome: r.freteTaaki.nome, descontoCentavos: r.freteTaaki.descontoCentavos, compra: r.freteTaaki.compra, compras: r.freteTaaki.compras }
      : null,
    verificarTelefoneCupom,
    // Cupom da aba "Cupons" (aditivo): o que valeu ou por que não serve neste pedido (o app mostra).
    cupomEscolhido: r.cupomEscolhido
      ? { id: r.cupomEscolhido.resgateId, codigo: r.cupomEscolhido.codigo, nome: r.cupomEscolhido.nome, descontoCentavos: r.cupomEscolhido.descontoCentavos }
      : null,
    cupomRecusado: r.cupomRecusado,
    origemTaxa: r.split.origemTaxaEntrega ?? (r.split.taxaCheiaCentavos > 0 ? 'AREA' : null),
    distanciaMetros: geo?.distanciaMetros ?? null,
    distanciaEstimada: geo?.distanciaOrigem === 'ESTIMADA',
    origemFreteGratis: r.split.origemFreteGratis,
    freteGratis: r.freteGratis,
    // Sem telefone verificado o app oferece "Verifique seu telefone para ganhar frete grátis".
    campanha: { aplicada: r.split.origemFreteGratis === 'CAMPANHA', disponivelSeVerificar: campanhaPossivel },
    // Loja HÍBRIDA: as formas pelo endereço (outra cidade só pelo app; bairro da cidade só na entrega).
    formasPagamento: semNaEntrega(
      formasPorEndereco(formasDePagamentoDaLoja(r.config, conexao, env, canal), { modoEntrega: r.config?.modoEntrega, bairro: d.endereco ? r.bairro : null }),
      cliente,
    ),
    somenteOnline: Boolean(cliente.somenteOnline),
  };
}

/** Cliente marcado: some o pagamento na entrega. */
const semNaEntrega = (formas, cliente) => (cliente.somenteOnline ? { ...formas, naEntrega: [] } : formas);

/** Formas que o cliente pode escolher (o online só no app e com a loja apta). */
function formasDePagamentoDaLoja(loja, conexao, env, canal) {
  return formasDePagamento({
    modoEntrega: modoDoPedido(loja?.modoEntrega),
    onlineDisponivel: canal === 'APP' && pagamentoOnlineDisponivel(loja, conexao, env),
  });
}

export const PEDIDOS_POR_PAGINA = 20;

/**
 * Histórico do cliente (aba "Pedidos" do site), mais novo primeiro.
 * `proximo` = id para pedir a página seguinte (null = acabou).
 */
export async function pedidosDoCliente(clienteId, { antesDeId, lojaId } = {}) {
  const lista = await pedidoRepo.listarDoCliente(clienteId, { antesDeId, lojaId, limite: PEDIDOS_POR_PAGINA + 1 });
  const pagina = lista.slice(0, PEDIDOS_POR_PAGINA);
  return {
    pedidos: pagina.map(pedidoPublico),
    proximo: lista.length > PEDIDOS_POR_PAGINA ? pagina.at(-1).id : null,
  };
}

/** Um pedido do próprio cliente (acompanhamento no app); de outro cliente ou inexistente = 404. */
export async function pedidoDoCliente(clienteId, id) {
  const p = await pedidoRepo.buscarPorId(id);
  if (!p || p.clienteId !== clienteId) throw pedidoNaoEncontrado();
  return pedidoPublico(p);
}

/** Último pedido do cliente NA LOJA (para "Repetir último pedido"), ou null. */
export async function ultimoPedidoDoCliente(clienteId, lojaId) {
  const p = await pedidoRepo.ultimoDoCliente(clienteId, lojaId);
  return p ? pedidoPublico(p) : null;
}

// ───────── WhatsApp (lançado pela equipe no PDV) ─────────

/**
 * Pedido do WhatsApp: cliente e endereço do cadastro (o endereço precisa ser
 * daquele cliente). Mesmo `criarPedido` do site: preço do banco, baixa
 * atômica, número do dia, impressão. Sem trava de horário (canal da equipe).
 */
export async function criarPedidoDoWhatsapp(
  lojaId,
  {
    clienteId,
    enderecoId,
    itens,
    formaPagamento,
    trocoParaCentavos,
    chaveIdempotencia,
    encomenda = false,
    agendadoPara = null,
    retirarNoBalcao = false,
    descontoCentavos = 0,
    taxaEntregaCentavos = null,
    observacao = null,
    pagoAgora = false,
  },
  { usuarioId, agora, mapas } = {},
) {
  // Só cliente vinculado à loja (já pediu, foi cadastrado ou buscado pelo telefone completo) e só
  // endereço que a loja pode ver (auditoria de segurança, 14/12/2026).
  const cliente = await clienteLojaRepo.clienteVinculado(clienteId, lojaId);
  if (!cliente) throw new ErroHttp(422, 'Escolha o cliente', { codigo: 'CLIENTE_INVALIDO' });
  // Retirada no balcão (só encomenda) não tem endereço; o resto exige um endereço do cliente.
  let endereco = null;
  if (!retirarNoBalcao) {
    endereco = enderecoId ? await clienteLojaRepo.enderecoVisivelParaLoja(cliente, enderecoId, lojaId) : null;
    if (!endereco) {
      throw new ErroHttp(422, 'Escolha um endereço de entrega do cliente', { codigo: 'ENDERECO_INVALIDO' });
    }
  }
  return criarPedido({
    lojaId,
    canal: 'WHATSAPP',
    itens,
    cliente: { id: cliente.id, nome: cliente.nome, telefone: cliente.telefone },
    endereco: endereco && { id: endereco.id, texto: formatarEndereco(endereco), bairroId: endereco.bairro.id, pin: pinDe(endereco) },
    pagamento: { forma: formaPagamento, trocoParaCentavos: trocoParaCentavos ?? null },
    entrega: { encomenda, agendadoPara, retirarNoBalcao },
    ajustes: { descontoCentavos, taxaManualCentavos: taxaEntregaCentavos },
    observacao,
    pagoAgora,
    usuarioId,
    chaveIdempotencia,
    agora,
    mapas,
  });
}

// ───────── Andamento no painel do PDV ─────────

const pedidoNaoEncontrado = () => new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });

/**
 * Pedido de outra loja não existe para quem é desta (404, como inexistente). O que
 * aguarda pagamento online ou expirou também não existe para a equipe.
 */
export const ehDaLoja = (pedido, lojaId) =>
  Boolean(pedido) && pedido.lojaId === lojaId && !STATUS_FORA_DO_PDV.includes(pedido.status);

function pedidoEncerrado(status) {
  return new ErroHttp(409, `Pedido já está ${status === 'CANCELADO' ? 'cancelado' : 'finalizado'}`, {
    codigo: 'PEDIDO_ENCERRADO',
  });
}

/** Aceite manual: recusar (ou o prazo) um pedido que já foi aceito no meio. */
export const pedidoJaAceito = () => new ErroHttp(409, 'Este pedido já foi aceito.', { codigo: 'PEDIDO_JA_ACEITO' });

/** Aceite manual: o pedido esperando aceite só sai com "Recusar pedido" (com o motivo). */
const recusarComMotivo = () =>
  new ErroHttp(409, 'Este pedido espera o aceite da loja: use "Recusar pedido" e escolha o motivo.', { codigo: 'RECUSAR_COM_MOTIVO' });

/**
 * Andamento do delivery/encomenda (Em aberto, Em preparo, Saiu para entrega).
 * Só pedido do site/WhatsApp (comanda do salão = 404); UPDATE condicionado
 * ao status aberto (já encerrado = 409 PEDIDO_ENCERRADO).
 */
export async function alterarStatus(lojaId, id, status, agora = new Date()) {
  if (!STATUS_ANDAMENTO.includes(status)) throw new ErroHttp(400, 'Status inválido', { codigo: 'VALIDACAO' });
  const pedido = await prisma.$transaction(async (tx) => {
    const atual = await pedidoRepo.buscarStatus(id, tx);
    if (!ehDaLoja(atual, lojaId) || atual.canal === 'SALAO') throw pedidoNaoEncontrado();
    // Entregadores, Etapa 3: depois do "Retirei" quem anda com o pedido é o entregador.
    const ch = await tx.chamadoEntrega.findUnique({ where: { pedidoId: id }, select: { status: true, retiradoEm: true, entregueEm: true, naoAtendidoEm: true } });
    if (ch?.status === 'ACEITO' && (ch.retiradoEm || ch.entregueEm || ch.naoAtendidoEm)) {
      throw new ErroHttp(409, 'O pedido já está com o entregador do Taaki: a loja não muda mais o status.', { codigo: 'PEDIDO_COM_ENTREGADOR' });
    }
    if (status === 'SAIU_ENTREGA') {
      const p = await tx.pedido.findUnique({ where: { id }, select: { valorEntregadorCentavos: true, enderecoTexto: true, retirarNoBalcao: true, entregaPelaLojaEm: true } });
      // Entrega pela loja (o motoboy dela leva): a loja marca a saída normalmente.
      if (entregaPeloTaaki(p) && !p.entregaPelaLojaEm) {
        throw new ErroHttp(409, 'Com entregador do Taaki, quem marca a saída é o entregador ("Retirei").', { codigo: 'SAIU_PELO_ENTREGADOR' });
      }
    }
    // Pago online: Em preparo ou Saiu para entrega também é o aceite da loja (Decisão 1 da Etapa 5).
    const aceite = atual.meioOnline && !atual.aceitoEm && status !== 'ABERTO' ? { aceitoEm: agora } : {};
    if ((await pedidoRepo.atualizarSeAberto(id, { status, ...aceite }, STATUS_ABERTOS, tx)) === 0) throw pedidoEncerrado(atual.status);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  const equipe = pedidoDaEquipe(pedido);
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  return equipe;
}

/**
 * Aceite da loja de um pedido pago online (Decisão 1 da Etapa 5). Depois dele o cliente não
 * cancela pelo app e a loja não cancela no PDV (só o ADMIN). Pedido pago na entrega = 409
 * `SEM_ACEITE`; já aceito = devolve como está (idempotente); encerrado = 409.
 */
export async function aceitarPedido(lojaId, id, agora = new Date()) {
  let trabalho = null;
  let aceitouManual = false;
  const pedido = await prisma.$transaction(async (tx) => {
    const atual = await pedidoRepo.buscarStatus(id, tx);
    if (!ehDaLoja(atual, lojaId)) throw pedidoNaoEncontrado();
    // Aceite manual: AGUARDANDO_ACEITE → CONFIRMADO (UPDATE condicionado: o prazo ao mesmo tempo
    // vence um só). Só agora a impressão (ticket e ilhas). Pago online: também o aceite de hoje.
    if (atual.status === STATUS_AGUARDANDO_ACEITE) {
      const { count } = await tx.pedido.updateMany({
        where: { id, status: STATUS_AGUARDANDO_ACEITE },
        data: { status: 'CONFIRMADO', ...(atual.meioOnline && { aceitoEm: agora }) },
      });
      if (count === 0) {
        const agoraStatus = (await pedidoRepo.buscarStatus(id, tx)).status;
        if (!STATUS_ABERTOS.includes(agoraStatus)) throw pedidoEncerrado(agoraStatus);
        return pedidoRepo.buscarPorId(id, tx); // aceito por outro computador no mesmo instante
      }
      trabalho = await ilhaService.criarDocumentos(tx, { lojaId, pedidoId: id, tipo: 'PEDIDO', agora });
      aceitouManual = true;
      return pedidoRepo.buscarPorId(id, tx);
    }
    // Aceite manual em dinheiro já resolvido: aceito = devolve como está; cancelado (recusa/prazo) = 409.
    if (atual.aceiteManual && !atual.meioOnline) {
      if (!STATUS_ABERTOS.includes(atual.status)) throw pedidoEncerrado(atual.status);
      return pedidoRepo.buscarPorId(id, tx);
    }
    if (!atual.meioOnline) {
      throw new ErroHttp(409, 'Só pedido pago online precisa de aceite', { codigo: 'SEM_ACEITE' });
    }
    if (!atual.aceitoEm) {
      const { count } = await tx.pedido.updateMany({
        where: { id, status: { in: STATUS_ABERTOS }, aceitoEm: null },
        data: { aceitoEm: agora },
      });
      if (count === 0 && !STATUS_ABERTOS.includes((await pedidoRepo.buscarStatus(id, tx)).status)) throw pedidoEncerrado(atual.status);
    }
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  const equipe = pedidoDaEquipe(pedido);
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  if (trabalho) emitirParaEquipe(lojaId, 'impressao:nova', trabalho);
  if (aceitouManual) void avisarClienteDoPedido(pedido, 'ACEITO');
  return equipe;
}

/** Novo horário de uma encomenda aberta (mesmas regras da criação: futuro e no mesmo dia operacional). */
export async function alterarAgendamento(lojaId, id, agendadoPara, agora = new Date()) {
  const pedido = await prisma.$transaction(async (tx) => {
    const atual = await pedidoRepo.buscarPorId(id, tx);
    if (!ehDaLoja(atual, lojaId) || atual.canal === 'SALAO') throw pedidoNaoEncontrado();
    if (!STATUS_ABERTOS.includes(atual.status)) throw pedidoEncerrado(atual.status);
    if (!atual.encomenda) throw new ErroHttp(409, 'Este pedido não é encomenda', { codigo: 'NAO_E_ENCOMENDA' });
    validarAgendamento(agendadoPara, agora, horaViradaDe(await lojaRepo.buscarPorId(lojaId, tx)));
    if ((await pedidoRepo.atualizarSeAberto(id, { agendadoPara }, STATUS_ABERTOS, tx)) === 0) throw pedidoEncerrado(atual.status);
    return pedidoRepo.buscarPorId(id, tx);
  }, OPCOES_TRANSACAO);
  const equipe = pedidoDaEquipe(pedido);
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  return equipe;
}

// ───────── Cancelamento ─────────

/**
 * Soma as baixas (VENDA, delta negativo) por produto e por insumo, em ordem
 * de id: a devolução trava as linhas na mesma ordem da baixa.
 */
export function somarDevolucoes(vendas) {
  const produtos = new Map();
  const insumos = new Map();
  for (const v of vendas) {
    const alvo = v.produtoId != null ? produtos : insumos;
    const id = v.produtoId ?? v.insumoId;
    alvo.set(id, (alvo.get(id) ?? 0) - v.quantidade);
  }
  const lista = (m) => [...m].map(([id, quantidade]) => ({ id, quantidade })).sort((a, b) => a.id - b.id);
  return { produtos: lista(produtos), insumos: lista(insumos) };
}

/**
 * Cancela um pedido aberto numa transação: muda o status (UPDATE condicionado;
 * já encerrado = 409), devolve EXATAMENTE o que foi baixado na venda (as
 * movimentações VENDA dos itens, não a receita atual), grava ESTORNO por
 * movimentação e cria o TrabalhoImpressao CANCELAMENTO. Comanda do salão: só o
 * "CANCELADO" nas ilhas dos itens que já tinham ido para a cozinha. Eventos depois do commit.
 */
export async function cancelarPedido(lojaId, id, { usuarioId = null, agora = new Date(), admin = false } = {}) {
  const { pedido, trabalho } = await prisma.$transaction(async (tx) => {
    const atual = await pedidoRepo.buscarStatus(id, tx);
    // Pago online cancela pelo serviço de pagamentos (estorno; pagamento.service.cancelarPelaLoja).
    if (ehDaLoja(atual, lojaId) && atual.status === STATUS_AGUARDANDO_ACEITE) throw recusarComMotivo();
    if (ehDaLoja(atual, lojaId) && atual.meioOnline) {
      throw new ErroHttp(409, 'Pedido pago online: cancele pelo painel (o valor volta ao cliente).', { codigo: 'CANCELAR_COM_ESTORNO' });
    }
    // Comanda com pagamento recebido: desfazer os recebimentos antes (trava a comanda, como o receber).
    if (ehDaLoja(atual, lojaId) && atual.canal === 'SALAO') {
      await comandaRepo.travar(lojaId, id, tx);
      if ((await comandaRepo.recebimentosValidos(id, tx)).length) {
        throw new ErroHttp(409, 'A comanda tem pagamento recebido. Desfaça os recebimentos antes de cancelar.', {
          codigo: 'COMANDA_COM_RECEBIMENTO',
        });
      }
    }
    return cancelarNaTransacao(tx, lojaId, id, { usuarioId, agora, permitirDinheiroComEntregador: admin });
  }, OPCOES_TRANSACAO);
  return avisarCancelamento(lojaId, pedido, trabalho);
}

/**
 * Núcleo do cancelamento, dentro da transação de quem chama (também o do pagamento online,
 * que acrescenta o estorno): status (condicionado), estoque, campanha e cupom.
 * @returns {Promise<{ pedido: object, trabalho: object | null }>}
 */
export async function cancelarNaTransacao(
  tx,
  lojaId,
  id,
  { usuarioId = null, agora = new Date(), devolucao = false, peloCliente = false, permitirDinheiroComEntregador = false, recusa = null } = {},
) {
  // Aceite manual: a linha travada diz se o pedido ainda esperava o aceite (nada foi impresso: sem
  // cupom de cancelamento). `recusa` (motivo) = recusa da loja ou o prazo: só vale esperando o aceite.
  const [antes] = await tx.$queryRaw`SELECT "status"::text AS "status" FROM "Pedido" WHERE "id" = ${id} FOR UPDATE`;
  const esperavaAceite = antes?.status === STATUS_AGUARDANDO_ACEITE;
  const count = await pedidoRepo.cancelarSeAberto(lojaId, id, agora, recusa ? [STATUS_AGUARDANDO_ACEITE] : STATUS_CANCELAVEIS, tx);
  if (count === 0) {
    const atual = await pedidoRepo.buscarStatus(id, tx);
    if (!ehDaLoja(atual, lojaId)) throw pedidoNaoEncontrado();
    if (recusa && STATUS_ABERTOS.includes(atual.status)) throw pedidoJaAceito();
    throw pedidoEncerrado(atual.status);
  }
  if (recusa) await tx.pedido.update({ where: { id }, data: { recusadoEm: agora, motivoRecusa: recusa } });
  if (peloCliente) await tx.pedido.update({ where: { id }, data: { canceladoPeloCliente: true } });
  // Trava a linha do chamado ANTES de ler (ordem pedido → chamado, a mesma da entrega): um aceite ao
  // mesmo tempo ou termina antes (e este cancelamento o vê: ocorrência + aviso ao entregador) ou
  // espera e encontra o chamado encerrado (409 CHAMADO_ENCERRADO). Auditoria de 05/12/2026.
  await tx.$queryRaw`SELECT "pedidoId" FROM "ChamadoEntrega" WHERE "pedidoId" = ${id} FOR UPDATE`;
  const chamado = await tx.chamadoEntrega.findUnique({
    where: { pedidoId: id },
    select: { status: true, entregadorId: true, entregueEm: true, retiradoEm: true, naoAtendidoEm: true, dinheiroCentavos: true, dinheiroRecebidoEm: true, ganhoEntregadorCentavos: true, bonusCentavos: true },
  });
  const aceito = chamado?.status === 'ACEITO' ? chamado : null;
  // Entregadores, Etapa 4: entregue em dinheiro e sem a baixa da loja = o dinheiro está com o
  // entregador. Só o ADMIN cancela (e o caso vira ocorrência para ele resolver).
  const comDinheiro = Boolean(aceito?.entregueEm && aceito.dinheiroCentavos != null && !aceito.dinheiroRecebidoEm);
  if (comDinheiro && !permitirDinheiroComEntregador) {
    throw new ErroHttp(409, 'O entregador já entregou e está com o dinheiro deste pedido. Dê a baixa ("Recebi o dinheiro do entregador") ou fale com o Taaki.', {
      codigo: 'DINHEIRO_COM_ENTREGADOR',
    });
  }
  // Cancelado com o entregador do Taaki já com o pedido (não é a devolução "cliente não atendeu"):
  // - antes do "Retirei" (ou na refação, esperando o refeito): ele não recebe a taxa;
  // - depois do "Retirei" (ou do "Cliente não atendeu"): recebe a taxa (já fez a viagem) e o Taaki banca;
  // - já entregue em dinheiro (só o ADMIN chega aqui): a taxa dele fica, o Taaki banca e o ADMIN resolve.
  if (aceito && !devolucao) {
    const p = await tx.pedido.findUnique({ where: { id }, select: { valorEntregadorCentavos: true } });
    // A taxa dele + o bônus das reaberturas (pago pelo Taaki).
    const taxa = (p?.valorEntregadorCentavos ?? 0) + (aceito.bonusCentavos ?? 0);
    let tipo = 'CANCELADO_APOS_ACEITE';
    let detalhe = peloCliente ? 'Cancelado pelo cliente' : usuarioId ? 'Cancelado pela loja ou pelo Taaki' : 'Cancelado';
    if (aceito.entregueEm) {
      if (comDinheiro) {
        tipo = 'CANCELADO_COM_DINHEIRO';
        detalhe = `Cancelado pelo Taaki com ${formatarDinheiro(aceito.dinheiroCentavos)} com o entregador: resolver`;
      }
      await chamadoRepo.atualizar(id, { taxaPagaPeloTaakiCentavos: aceito.ganhoEntregadorCentavos ?? taxa }, tx);
    } else if (aceito.retiradoEm || aceito.naoAtendidoEm) {
      await chamadoRepo.atualizar(id, { ganhoEntregadorCentavos: taxa, taxaPagaPeloTaakiCentavos: taxa }, tx);
      await lancarGanho(tx, { entregadorId: aceito.entregadorId, pedidoId: id, lojaId, valorCentavos: taxa, agora });
      detalhe = `${detalhe} depois da retirada: o Taaki paga a taxa do entregador`;
    } else {
      await chamadoRepo.atualizar(id, { ganhoEntregadorCentavos: 0 }, tx);
    }
    await tx.ocorrenciaEntrega.create({
      data: { tipo, pedidoId: id, lojaId, entregadorId: aceito.entregadorId, detalhe: detalhe.slice(0, 200), registradoPorId: usuarioId, criadoEm: agora },
    });
  }

  await estornarVendas(tx, await pedidoRepo.vendasDoPedido(id, tx), usuarioId);
  // Chamado do entregador do Taaki (se havia): sai de todas as listas.
  await chamadoRepo.encerrar(id, agora, tx);
  // Frete grátis da primeira compra e cupom de lançamento voltam para o telefone. O desconto no frete
  // também, no cancelamento, na recusa e no prazo do aceite; no "cliente não atendeu" (a devolução)
  // NÃO volta (decisão do dono).
  await liberarCampanha(tx, id);
  await liberarCupom(tx, id);
  if (!devolucao) await liberarDesconto(tx, id);
  // Cupom da aba "Cupons": volta para a carteira (no "cliente não atendeu" fica usado, como o desconto no frete).
  if (!devolucao) await cupons.devolverCupom(tx, id);
  // Livro-razão: desfaz o que o pedido já lançou (ex.: complemento da trava no Pix aprovado).
  await estornarDoPedido(tx, id, { usuarioId, agora });

  const pedido = await pedidoRepo.buscarPorId(id, tx);
  const trabalho = esperavaAceite
    ? null
    : pedido.canal === 'SALAO'
      ? ((await ilhaService.avisarItensCancelados(tx, { lojaId, pedidoId: id, itemIds: pedido.itens.map((i) => i.id), usuarioId }))[0] ?? null)
      : await ilhaService.criarDocumentos(tx, { lojaId, pedidoId: id, tipo: 'CANCELAMENTO', usuarioId });
  return { pedido, trabalho };
}

/** Depois do commit: `pedido:atualizado` (e o cupom de cancelamento). Devolve o pedido da equipe. */
export function avisarCancelamento(lojaId, pedido, trabalho) {
  const equipe = pedidoDaEquipe(pedido);
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  if (trabalho) emitirParaEquipe(lojaId, 'impressao:nova', trabalho);
  if (pedido.chamado) void avisarChamadoEncerrado(pedido.id);
  // Etapa 3: o entregador que aceitou recebe o aviso na hora (socket + push), menos na devolução.
  const c = pedido.chamado;
  if (c?.entregadorId && c.aceitoEm && !c.entregueEm && !pedido.naoEntregueEm) void avisarEntregadorDoCancelamento(pedido);
  return equipe;
}

/** Pedido cancelado com o entregador a caminho: aviso imediato no app e push. Nunca lança. */
async function avisarEntregadorDoCancelamento(pedido) {
  const c = pedido.chamado;
  // Pelo cliente (antes do Pronto) ou pela loja/Taaki (o cancelamento comum não diz quem).
  const quem = pedido.canceladoPeloCliente ? ' pelo cliente' : '';
  const mensagem = c.retiradoEm
    ? `Pedido nº ${pedido.numeroDia ?? pedido.id} cancelado${quem}. Devolva o pedido à loja.`
    : `Pedido nº ${pedido.numeroDia ?? pedido.id} cancelado${quem}, não precisa ir à loja.`;
  try {
    emitirParaEntregadores('entrega:cancelada', { pedidoId: pedido.id, numeroDia: pedido.numeroDia, mensagem }, c.entregadorId);
    await notificarEntregador(c.entregadorId, { title: 'Pedido cancelado', body: mensagem, data: { tipo: 'pedido-cancelado', pedidoId: pedido.id } });
  } catch (err) {
    console.warn(`[entrega] aviso de cancelamento falhou: ${err.message}`);
  }
}

// ───────── NFC-e (prova de emissão da nota) ─────────

/**
 * Grava (ou apaga, com null) a chave de acesso da NFC-e da venda. Só pedido da
 * loja (senão 404); cancelado = 409 PEDIDO_CANCELADO; chave inválida (44 números,
 * modelo 65, dígito verificador) = 400 VALIDACAO; chave já usada em outro pedido
 * = 409 CHAVE_NFCE_EM_USO. Avisa a equipe (`pedido:atualizado`).
 * @param {string | null} chave como digitada (espaços e pontos são ignorados)
 */
export async function definirChaveNfce(lojaId, id, chave) {
  const chaveNfce = chave == null ? null : limparChave(chave);
  if (chaveNfce != null) {
    const problema = problemaNaChave(chaveNfce);
    if (problema) {
      throw new ErroHttp(400, problema, { codigo: 'VALIDACAO', detalhes: [{ campo: 'chaveNfce', mensagem: problema }] });
    }
  }
  const atual = await pedidoRepo.buscarStatus(id);
  if (!ehDaLoja(atual, lojaId)) throw pedidoNaoEncontrado();
  if (atual.status === 'CANCELADO') {
    throw new ErroHttp(409, 'Pedido cancelado não tem nota', { codigo: 'PEDIDO_CANCELADO' });
  }
  try {
    await pedidoRepo.definirChaveNfce(id, chaveNfce);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ErroHttp(409, 'Esta chave de NFC-e já está em outro pedido', { codigo: 'CHAVE_NFCE_EM_USO' });
    }
    throw err;
  }
  const equipe = pedidoDaEquipe(await pedidoRepo.buscarPorId(id));
  emitirParaEquipe(lojaId, 'pedido:atualizado', equipe);
  return equipe;
}
