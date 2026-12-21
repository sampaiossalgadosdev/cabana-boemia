/** Dados públicos do site (sem login) de uma loja: cardápio do turno ativo, bairros, config. */
import { lojasComAgora } from './agora.service.js';
import { contarDisponiveis as contarEntregadoresDisponiveis } from './entregador.service.js';
import { freteGratisDaConfig } from '@restaurante/shared/frete';
import { modoDoPedido } from '@restaurante/shared/hibrido';
import { faixaDeTaxas, rotuloDoBairro } from '@restaurante/shared/cidades';
import * as descontoFreteService from './descontoFrete.service.js';
import { diaOperacional } from '../lib/fuso.js';
import { horaViradaDe } from './diaOperacional.service.js';
import * as publicoRepo from '../repositories/publico.repository.js';
import { adicionaisDoCardapio } from '../repositories/adicional.repository.js';
import { escolhaImpossivel, escolhasDoCardapioAtivo, opcoesDoCardapio, semOpcaoAtiva } from '../repositories/opcao.repository.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import * as lojaService from './loja.service.js';
import * as lojaRepo from '../repositories/loja.repository.js';
import { formasDaLoja, pagamentoOnlineLigado } from '../lib/pagamentoOnline.js';
import { identidade } from './identidade.service.js';
import * as bairroService from './bairro.service.js';
import * as configuracaoPlataforma from './configuracaoPlataforma.service.js';
import { calcularTurnoAtivo, calcularProximaAbertura } from './turno.service.js';
import { bloqueioDoProduto, situacaoDaLoja } from './insumoDiario.service.js';
import * as pizzaService from './pizza.service.js';

/** Máximo por linha de pedido (itemPedidoSchema) e na sacola do site. */
export const MAX_POR_ITEM = 20;

/**
 * Manual vale só no dia OPERACIONAL em que foi definido (o tempo digitado às
 * 23h continua valendo às 00:30); senão, o padrão.
 */
export function manualDeHoje(config, agora) {
  const virada = horaViradaDe(config);
  return (
    config.tempoEstimadoManualMin != null &&
    config.tempoManualDefinidoEm != null &&
    diaOperacional(config.tempoManualDefinidoEm, virada) === diaOperacional(agora, virada)
  );
}

export function calcularTempoEstimado(config, agora) {
  return manualDeHoje(config, agora) ? config.tempoEstimadoManualMin : config.tempoEstimadoPadraoMin;
}

/** Estoque próprio > 0 (se controla) e todo insumo com saldo para 1 unidade. */
/**
 * Unidades possíveis agora pelo estoque próprio e pelos insumos (cada
 * produto sozinho); null = sem controle de estoque.
 */
export function saldoDisponivel(produto) {
  const limites = [];
  if (produto.controlaEstoque) limites.push(Math.max(0, produto.estoque ?? 0));
  for (const pi of produto.insumos) limites.push(Math.max(0, Math.floor(pi.insumo.estoque / pi.quantidade)));
  return limites.length ? Math.min(...limites) : null;
}

export function temSaldo(produto) {
  if (produto.controlaEstoque && !((produto.estoque ?? 0) > 0)) return false;
  return produto.insumos.every((pi) => pi.insumo.estoque >= pi.quantidade);
}

/**
 * Aberto: produtos do turno ativo, disponíveis hoje e com saldo.
 * Fechado: prévia do turno da próxima abertura (ativos e vendidos no site),
 * SEM filtrar disponivelHoje nem saldo, que valem só para o dia corrente.
 * O site mostra a prévia com os botões desabilitados.
 */
export async function cardapio(lojaId, agora = new Date()) {
  const [turnos, config] = await Promise.all([turnoRepo.listarAtivosComHorarios(lojaId), lojaService.buscar(lojaId)]);
  const turno = calcularTurnoAtivo(turnos, agora, config);
  const proximaAbertura = turno ? null : calcularProximaAbertura(turnos, agora, config);
  const base = {
    aberto: turno !== null,
    turno,
    proximaAbertura,
    tempoEstimadoMin: calcularTempoEstimado(config, agora),
    // Também aqui (além de /publico/config): o site recarrega o cardápio a
    // cada 30 s, então a barra de frete grátis acompanha a retaguarda.
    freteGratis: freteGratisDaConfig(config),
  };

  const turnoDoCardapio = turno ?? proximaAbertura?.turno;
  if (!turnoDoCardapio) return { ...base, pizzaria: null, categorias: [] };

  const [produtos, pizzaria] = await Promise.all([
    publicoRepo.listarProdutosDoSite(lojaId, turnoDoCardapio.id, { somenteDisponiveisHoje: Boolean(turno) }),
    // Tamanhos (preço, fatias, sabores, borda) e bordas ativos; null = a loja não é pizzaria.
    pizzaService.doCardapio(lojaId),
  ]);

  // Insumo do dia não informado: os produtos que o usam somem (calculado agora, sem cache).
  const { pendentes } = turno ? await situacaoDaLoja(lojaId, agora) : { pendentes: [] };

  // Produtos já vêm ordenados por categoria.ordem e produto.ordem.
  const categorias = [];
  for (const p of produtos) {
    if (turno && !temSaldo(p)) continue;
    if (bloqueioDoProduto(p, pendentes).length) continue;
    // Pizza sem nenhum tamanho ativo não tem como ser pedida; nem produto com opções sem nenhuma ativa.
    if (p.pizza && !pizzaria) continue;
    if (semOpcaoAtiva(p) || escolhaImpossivel(p)) continue;
    let cat = categorias.at(-1);
    if (cat?.id !== p.categoria.id) {
      cat = { id: p.categoria.id, nome: p.categoria.nome, produtos: [] };
      categorias.push(cat);
    }
    cat.produtos.push({
      id: p.id,
      nome: p.nome,
      descricao: p.descricao,
      tipoPreco: p.tipoPreco,
      precoCentavos: p.precoCentavos,
      sugerirNaSacola: p.sugerirNaSacola,
      imagemUrl: p.imagemUrl,
      // Pizza: SALGADA | DOCE (sabor) | MONTAR ("Monte sua pizza"); null = produto comum. O preço
      // da pizza é o do tamanho (`pizzaria`), não o `precoCentavos` (aditivo).
      pizza: p.pizza ?? null,
      // Limite do "+" na sacola: o saldo, mas nunca acima do máximo por item, para
      // não revelar o estoque (prévia; a API confere na baixa). Fechado: null.
      maxSacola: turno ? Math.min(saldoDisponivel(p) ?? MAX_POR_ITEM, MAX_POR_ITEM) : null,
      // Adicionais ativos ligados ao produto `[{ id, nome, precoCentavos }]` (por unidade; aditivo).
      adicionais: adicionaisDoCardapio(p),
      // Escolha obrigatória `{ titulo, itens: [{ id, nome, precoCentavos }] }` ou null (aditivo). O
      // preço do item é o da opção; `precoCentavos` é o menor (apps antigos).
      opcoes: opcoesDoCardapio(p),
      // Dica do campo de observação (a da categoria, ex.: "Ex.: sem açúcar, com gelo"); null = a padrão do app.
      dicaObservacao: p.categoria.dicaObservacao ?? null,
      // Outras escolhas `[{ id, titulo, minimo, maximo, itens }]` (acréscimo por opção; aditivo).
      escolhas: escolhasDoCardapioAtivo(p),
      // Bebida alcoólica (+18, da categoria): o app pede a confirmação de maioridade (aditivo).
      alcoolico: Boolean(p.categoria.alcoolica),
      // Campo de observação no app (false = some; a categoria decide; aditivo).
      aceitaObservacao: p.categoria.aceitaObservacao !== false,
    });
  }
  return { ...base, pizzaria, categorias };
}

/**
 * Onde a loja entrega agora: `{ id, nome, taxaCentavos }` (o nome leva a cidade fora da sede:
 * "Centro · Ribeirão do Pinhal") + a cidade (`bairro`, `cidadeId`, `cidade`, `outraCidade`; aditivo).
 */
export function bairros(lojaId, agora = new Date()) {
  return bairroService.listarOndeEntrega(lojaId, { agora });
}

/**
 * Bairros ativos das cidades ativas (o endereço do cliente vale para qualquer loja): `{ bairros: [{ id,
 * nome (com a cidade fora da sede), bairro, cidadeId, cidade, outraCidade? }], cidades: [{ id, nome, uf,
 * sede }] }` (a sede primeiro). Os locais cadastrados por uma loja ficam de fora (o cliente os escolhe
 * no checkout daquela loja).
 */
export async function bairrosDaCidade() {
  const todos = (await bairroService.listarBairrosAdmin()).filter((b) => b.ativo && !b.loja);
  const cidades = (await bairroService.listarCidades()).filter((c) => c.ativo && todos.some((b) => b.cidadeId === c.id));
  const ativas = new Set(cidades.map((c) => c.id));
  return {
    bairros: todos
      .filter((b) => ativas.has(b.cidadeId))
      .map((b) => ({
        id: b.id,
        nome: rotuloDoBairro(b.nome, b.cidade),
        bairro: b.nome,
        cidadeId: b.cidadeId,
        cidade: b.cidade?.nome ?? null,
        ...(b.cidade?.sede === false && { outraCidade: true }),
      })),
    cidades: cidades.map((c) => ({ id: c.id, nome: c.nome, uf: c.uf, sede: c.sede })),
  };
}

/**
 * Outra cidade no app novo (aditivo; o site e o app 1.0.0 ignoram). Só na loja que usa o recurso, para
 * a resposta das outras lojas ficar como antes: na loja HÍBRIDA, `outraCidadeSoPeloApp` (lá o pagamento
 * é só pelo app; nos bairros da cidade, só na entrega); na loja que entrega em outra cidade, as
 * entradas de outra cidade de agora (a faixa da loja), se o frete grátis dela vale lá e o desconto no
 * frete do Taaki ligado (null = desligado).
 */
async function outraCidadeDaConfig(lojaId, c, agora) {
  const hibrida = c.modoEntrega === 'HIBRIDO';
  const outras = (await bairroService.listarOndeEntrega(lojaId, { agora })).filter((b) => b.outraCidade);
  if (!outras.length) return hibrida ? { outraCidadeSoPeloApp: true } : {};
  const desconto = await descontoFreteService.obterConfig();
  // Uma linha por cidade, com a faixa das taxas dos bairros dela (`taxaCentavos` = a menor).
  const porCidade = new Map();
  for (const b of outras) porCidade.set(b.cidadeId, [...(porCidade.get(b.cidadeId) ?? []), b]);
  return {
    outrasCidades: [...porCidade.values()].map((bs) => {
      const faixa = faixaDeTaxas(bs.map((b) => b.taxaCentavos));
      return { id: bs[0].cidadeId, nome: bs[0].cidade, taxaCentavos: faixa?.minimoCentavos ?? null, taxaMaximaCentavos: faixa?.maximoCentavos ?? null };
    }),
    freteGratisOutraCidade: Boolean(c.freteGratisOutraCidade),
    outraCidadeSoPeloApp: hibrida,
    descontoFrete: desconto.ativo && descontoFreteService.segredoOk() ? { valorCentavos: desconto.valorCentavos, compras: desconto.compras } : null,
  };
}

export async function config(lojaId, agora = new Date()) {
  const c = await lojaService.buscar(lojaId);
  return {
    nome: c.nome,
    // Identidade da loja (app multi-loja; o site atual ignora).
    slug: c.slug,
    logoUrl: c.logoUrl ?? null,
    corPrimaria: identidade(c).corPrimaria,
    corTexto: identidade(c).corTexto,
    corFundo: c.corFundo ?? null,
    // Identificação do fornecedor (Decreto 7.962/2013, art. 2º): o app mostra na página da loja.
    razaoSocial: c.razaoSocial ?? null,
    documento: c.documento ?? null,
    endereco: c.endereco ?? null,
    whatsapp: c.whatsapp,
    // null = desligado; { minimoCentavos } = frete grátis com subtotal >= mínimo.
    freteGratis: freteGratisDaConfig(c),
    // A loja oferece "Retirar no balcão" no app e no site (aditivo).
    aceitaRetirada: Boolean(c.aceitaRetirada),
    // Loja com os entregadores do Taaki: há entregador disponível agora? (false = "Sem
    // entregadores disponíveis no momento"; só retirada). Motoboy próprio = sempre true.
    // Loja HÍBRIDA: motoboy próprio (tradução única), sempre true.
    entregadoresDisponiveis: modoDoPedido(c.modoEntrega) !== 'PLATAFORMA' || (await contarEntregadoresDisponiveis()) > 0,
    // Formas que o app oferece (tipo de loja; online só com a flag, a loja ligada e
    // a conexão com o Mercado Pago ativa). Aditivo: o site ignora.
    formasPagamento: formasDaLoja(c, pagamentoOnlineLigado() ? await lojaRepo.buscarConexaoMp(lojaId) : null),
    // O Client ID OAuth é público: o site precisa dele para desenhar o botão do Google.
    googleClientId: process.env.GOOGLE_CLIENT_ID || null,
    // "Exigir telefone verificado para pedir" (plataforma): o checkout do app e do site pede o
    // código antes de enviar (a API recusa com 422 TELEFONE_NAO_VERIFICADO de qualquer jeito).
    exigeTelefoneVerificado: (await configuracaoPlataforma.obter()).exigirTelefoneVerificado,
    // Agora (story) no ar: o anel na logo da página da loja (aditivo).
    temAgora: (await lojasComAgora([lojaId], agora)).has(lojaId),
    ...(await outraCidadeDaConfig(lojaId, c, agora)),
  };
}
