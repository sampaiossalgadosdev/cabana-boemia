/**
 * Relatório do dia OPERACIONAL de uma loja (vira às Loja.horaViradaDia, padrão 4h).
 *
 * - Venda = pedido FINALIZADO com finalizadoEm em [D virada, D+1 virada) local
 *   (o dinheiro entrou no expediente D; mesmo critério dos caixas do dia).
 * - Itens: só os NÃO cancelados de pedidos finalizados. A comanda recalcula o
 *   total sem os itens removidos, então Σ itens + Σ taxa − Σ desconto = Σ total
 *   (desconto só existe em pedido lançado pela equipe no delivery).
 * - Cancelados (por canceladoEm no dia) e itens removidos aparecem à parte,
 *   fora dos totais. EXPIRADO (Pix não pago) não é cancelado e não aparece.
 * - Formas de pagamento: as pagas NA ENTREGA; o pago online (Pix/cartão no app) à parte, e os
 *   estornos de pedidos finalizados (feitos pelo ADMIN) também à parte (Etapa 5).
 */
import { emitirParaEquipe } from '../lib/eventos.js';
import { paraCampoData } from '../lib/fuso.js';
import * as relatorioRepo from '../repositories/relatorio.repository.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import { resolverDia } from './diaOperacional.service.js';
import { CANAIS, FORMAS_PAGAMENTO } from './pedido.service.js';
import { ORIGENS, origemDoPedido } from '@restaurante/shared/origem';

export const TOP = 10;
// Ordem fixa (o gráfico tem sempre as 4 barras; Dinheiro primeiro, como no caixa).
const ORDEM_FORMAS = ['DINHEIRO', 'PIX', 'DEBITO', 'CREDITO'];
// Pago online: Pix e cartão pelo app (o cartão vem com o tipo real, Etapa 7).
const MEIOS_ONLINE = ['PIX', 'CARTAO_ONLINE'];
// Tipos do cartão pelo app, na ordem do relatório (sem tipo = pedido antigo: conta como crédito).
export const TIPOS_CARTAO_ONLINE = ['CREDITO', 'DEBITO', 'PRE_PAGO', 'SALDO_MERCADO_PAGO', 'OUTRO'];

/**
 * Pago online por meio; o cartão leva `porTipo` (só os tipos que venderam). Os grupos vêm por
 * meio + tipo do groupBy.
 */
export function pagoOnlinePorMeio(grupos) {
  return MEIOS_ONLINE.map((meio) => {
    const doMeio = grupos.filter((g) => g.meioOnline === meio);
    const soma = (lista, campo) => lista.reduce((s, g) => s + (campo === 'q' ? g._count._all : (g._sum.totalCentavos ?? 0)), 0);
    const linha = { meio, quantidade: soma(doMeio, 'q'), totalCentavos: soma(doMeio, 't') };
    if (meio !== 'CARTAO_ONLINE') return linha;
    const porTipo = TIPOS_CARTAO_ONLINE.map((tipo) => {
      const doTipo = doMeio.filter((g) => (g.tipoPagamentoOnline ?? 'CREDITO') === tipo);
      return { tipo, quantidade: soma(doTipo, 'q'), totalCentavos: soma(doTipo, 't') };
    }).filter((t) => t.quantidade > 0);
    return { ...linha, porTipo };
  });
}

/** Grupos do groupBy → lista completa na ordem dada, com zero no que não vendeu. */
function completar(grupos, chave, ordem) {
  const por = new Map(grupos.map((g) => [g[chave], g]));
  return ordem.map((valor) => ({
    [chave === 'formaPagamento' ? 'forma' : chave === 'meioOnline' ? 'meio' : chave]: valor,
    quantidade: por.get(valor)?._count._all ?? 0,
    totalCentavos: por.get(valor)?._sum.totalCentavos ?? 0,
  }));
}

/**
 * Grupos por canal e retirada → as 5 origens, na ordem de `ORIGENS`, zeros incluídos.
 * Canal desconhecido fica de fora (não existe hoje).
 */
export function somarPorOrigem(grupos) {
  const soma = new Map(ORIGENS.map((o) => [o, { origem: o, quantidade: 0, totalCentavos: 0 }]));
  for (const g of grupos) {
    const linha = soma.get(origemDoPedido(g));
    if (!linha) continue;
    linha.quantidade += g._count._all;
    linha.totalCentavos += g._sum.totalCentavos ?? 0;
  }
  return [...soma.values()];
}

/** Funções puras de ordenação dos tops (desempate estável pelo nome). */
export const porQuantidade = (a, b) =>
  b.quantidade - a.quantidade || b.totalCentavos - a.totalCentavos || a.nome.localeCompare(b.nome, 'pt-BR');
export const porValor = (a, b) =>
  b.totalCentavos - a.totalCentavos || b.quantidade - a.quantidade || a.nome.localeCompare(b.nome, 'pt-BR');

/** Ticket médio arredondado ao centavo; 0 sem pedidos. */
export const ticketMedio = (total, quantidade) => (quantidade ? Math.round(total / quantidade) : 0);

/**
 * @param {string} data "hoje" ou "YYYY-MM-DD" (dia operacional)
 */
export async function relatorioDoDia(lojaId, data, agora = new Date()) {
  const { dia, horaVirada, inicio, fim } = await resolverDia(lojaId, data, agora);
  const [resumo, formas, canais, origens, produtos, cancelados, removidos, online, estornos] = await Promise.all([
    relatorioRepo.resumo(lojaId, inicio, fim),
    relatorioRepo.porFormaPagamento(lojaId, inicio, fim),
    relatorioRepo.porCanal(lojaId, inicio, fim),
    relatorioRepo.porCanalERetirada(lojaId, inicio, fim),
    relatorioRepo.porProduto(lojaId, inicio, fim),
    relatorioRepo.cancelados(lojaId, inicio, fim),
    relatorioRepo.itensRemovidos(lojaId, inicio, fim),
    relatorioRepo.porMeioOnline(lojaId, inicio, fim),
    relatorioRepo.estornosDeFinalizados(lojaId, inicio, fim),
  ]);

  const nomes = new Map(
    (await relatorioRepo.nomesDosProdutos(produtos.map((p) => p.produtoId))).map((p) => [p.id, p]),
  );
  const linhas = produtos.map((p) => ({
    produtoId: p.produtoId,
    nome: nomes.get(p.produtoId)?.nome ?? `Produto ${p.produtoId}`,
    tipoPreco: nomes.get(p.produtoId)?.tipoPreco ?? 'UNIDADE',
    quantidade: p._sum.quantidade ?? 0,
    pesoGramas: p._sum.pesoGramas ?? null,
    totalCentavos: p._sum.totalCentavos ?? 0,
  }));

  const totalCentavos = resumo._sum.totalCentavos ?? 0;
  const quantidadePedidos = resumo._count._all;
  return {
    data: dia,
    horaViradaDia: horaVirada,
    inicio,
    fim,
    totalCentavos,
    quantidadePedidos,
    ticketMedioCentavos: ticketMedio(totalCentavos, quantidadePedidos),
    subtotalCentavos: resumo._sum.subtotalCentavos ?? 0,
    taxaEntregaCentavos: resumo._sum.taxaEntregaCentavos ?? 0,
    descontoCentavos: resumo._sum.descontoCentavos ?? 0,
    // Pagas na entrega (com a gaveta ou a maquininha da loja); o pago online vem à parte (Decisão 19).
    porFormaPagamento: completar(formas, 'formaPagamento', ORDEM_FORMAS.filter((f) => FORMAS_PAGAMENTO.includes(f))),
    pagoOnline: pagoOnlinePorMeio(online),
    estornosDeFinalizados: { quantidade: estornos._count._all, totalCentavos: estornos._sum.valorCentavos ?? 0 },
    // Só pela compatibilidade com o PDV 0.3.4 instalado (o cupom do resumo dele lê o porCanal).
    porCanal: completar(canais, 'canal', CANAIS),
    porOrigem: somarPorOrigem(origens),
    topPorQuantidade: [...linhas].sort(porQuantidade).slice(0, TOP),
    topPorValor: [...linhas].sort(porValor).slice(0, TOP),
    cancelados: { quantidade: cancelados._count._all, totalCentavos: cancelados._sum.totalCentavos ?? 0 },
    itensRemovidos: { quantidade: removidos._count._all, totalCentavos: removidos._sum.totalCentavos ?? 0 },
  };
}

/**
 * "Imprimir fechamento do dia": trabalho RELATORIO_DIA com o dia operacional.
 * O resumo é calculado na hora de imprimir (fila de impressão), como o FECHAMENTO.
 */
export async function imprimirRelatorio(lojaId, data, agora = new Date()) {
  const { dia } = await resolverDia(lojaId, data, agora);
  const trabalho = await pedidoRepo.criarTrabalhoImpressao({
    lojaId,
    tipo: 'RELATORIO_DIA',
    status: 'PENDENTE',
    dataRelatorio: paraCampoData(dia),
  });
  emitirParaEquipe(lojaId, 'impressao:nova', trabalho);
  return { trabalho: { id: trabalho.id, tipo: trabalho.tipo, status: trabalho.status, dataRelatorio: dia } };
}
