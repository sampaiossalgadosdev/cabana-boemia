/**
 * Lógica pura do envio de pedido (cópia de site/src/pedido/pedido.js; UUID
 * pelo expo-crypto, ver uuid.js), testada com node:test.
 * O total mostrado aqui é só uma prévia: a API recalcula tudo com os preços
 * do banco e o pedido devolvido é a fonte da verdade.
 */
import { TEXTO_ETAPA_CLIENTE } from '@restaurante/shared/chamado';
import { textoAguardandoAceite, textoDaRecusa } from '@restaurante/shared/aceite';
import { taxaDeEntrega } from '@restaurante/shared/frete';
import { resumoDosAdicionais } from '@restaurante/shared/adicionais';
import { adicionaisQueValem, adicionar, opcaoDeAgora, totalCentavos } from './carrinho.js';
import { nomeComEscolhas, somaDasEscolhas } from '@restaurante/shared/escolhas';
import { linhasDaPizza } from '@restaurante/shared/pizza';
import { pizzaDeAgora, pizzaParaCorpo } from './pizza.js';
import { formatarPreco } from './dinheiro.js';
import { novoUuid } from './uuid.js';

export const FORMAS_PAGAMENTO = [
  { valor: 'PIX', rotulo: 'Pix' },
  { valor: 'DINHEIRO', rotulo: 'Dinheiro' },
  { valor: 'DEBITO', rotulo: 'Cartão de débito' },
  { valor: 'CREDITO', rotulo: 'Cartão de crédito' },
];

export const rotuloPagamento = (valor) => FORMAS_PAGAMENTO.find((f) => f.valor === valor)?.rotulo ?? valor;

/**
 * Prévia do total: itens da sacola + taxa do bairro escolhido, zerada pelo
 * frete grátis (`{ minimoCentavos }` do cardápio; null = desligado) com a
 * mesma regra da API. A taxa nunca vai no corpo do pedido.
 */
export function resumoDoPedido(itens, taxaBairroCentavos = 0, freteGratis = null) {
  const subtotal = totalCentavos(itens);
  const taxa = taxaDeEntrega(taxaBairroCentavos, subtotal, freteGratis);
  return { subtotalCentavos: subtotal, taxaEntregaCentavos: taxa, totalCentavos: subtotal + taxa };
}

/** Valor da linha "Entrega": "Grátis" quando não há taxa. */
export const textoTaxa = (centavos) => (centavos === 0 ? 'Grátis' : formatarPreco(centavos));

/** "2× X-Bacon (+ 2x Bacon extra), 1× Coca-Cola 1L e mais 2" (histórico de pedidos). */
export function resumoItens(itens, maximo = 3) {
  const partes = itens
    .slice(0, maximo)
    .map(
      (i) =>
        `${i.quantidade}× ${i.nome}${i.adicionais?.length ? ` (+ ${resumoDosAdicionais(i.adicionais)})` : ''}${
          i.pizza ? ` (${linhasDaPizza(i.pizza).join(', ')})` : ''
        }`,
    );
  const resto = itens.length - maximo;
  return resto > 0 ? `${partes.join(', ')} e mais ${resto}` : partes.join(', ');
}

const formatoData = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/** ISO → "sáb., 14/11/2026 · 20:15" no horário de Brasília. */
export function dataDoPedido(iso) {
  const p = Object.fromEntries(formatoData.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.weekday}, ${p.day}/${p.month}/${p.year} · ${p.hour}:${p.minute}`;
}

/**
 * Itens do corpo (pedido e prévia): produto, quantidade, observação e os
 * adicionais (id e quantidade por unidade). NUNCA preço nem nome.
 */
export function itensDoCorpo(itens) {
  return itens.map((i) => ({
    produtoId: i.produtoId,
    quantidade: i.quantidade,
    ...(i.observacao ? { observacao: i.observacao } : {}),
    ...(i.adicionais?.length ? { adicionais: i.adicionais.map((a) => ({ adicionalId: a.adicionalId, quantidade: a.quantidade })) } : {}),
    // Pizza: tamanho, sabores e borda (só ids; o preço é o do tamanho no banco).
    ...(i.pizza ? { pizza: pizzaParaCorpo(i.pizza) } : {}),
    // Opção escolhida (ex.: Jarra): só o id; o preço é o da opção no banco.
    ...(i.opcao ? { opcaoId: i.opcao.opcaoId } : {}),
    // Outras escolhas marcadas: só os ids; o acréscimo é o do banco.
    ...(i.escolhas?.length ? { escolhas: i.escolhas.map((e) => e.opcaoId) } : {}),
  }));
}

/**
 * Uma linha de um pedido antigo de volta na sacola. Pizza: refeita com o cardápio de agora
 * (tamanho, borda e sabores ainda no cardápio, preço de agora); null = não dá mais.
 */
export function linhaDoPedido(item, produto, produtosPorId, pizzaria) {
  if (item.pizza) {
    const agora = pizzaDeAgora({ produtoId: item.produtoId, pizza: item.pizza }, produtosPorId, pizzaria);
    if (!agora) return null;
    return { produto: { id: item.produtoId, nome: agora.nome, precoCentavos: agora.precoCentavos }, adicionais: [], pizza: agora.pizza };
  }
  // Opção (escolha obrigatória): a mesma de antes, se ainda está no cardápio (preço de agora).
  // Outras escolhas: as mesmas, se ainda estão no cardápio (acréscimo de agora).
  const agora = opcaoDeAgora({ opcao: item.opcao ?? null, escolhas: item.escolhas ?? [] }, produto);
  if (!agora) return null;
  return {
    produto: { ...produto, nome: agora.nome, precoCentavos: agora.precoCentavos },
    adicionais: adicionaisQueValem(item.adicionais, produto).adicionais,
    pizza: null,
    opcao: agora.opcao,
    escolhas: agora.escolhas,
  };
}

/**
 * Corpo do POST /cliente/pedidos. Itens NUNCA levam preço: só produto,
 * quantidade, observação e os adicionais (id e quantidade por unidade). `totalEsperadoCentavos` é o total que o cliente
 * viu: a API recalcula e, se for diferente, responde 409 PRECO_ALTERADO.
 */
export function corpoDoPedido(
  itens,
  { enderecoId, retirarNoBalcao = false, formaPagamento, trocoParaCentavos, chaveIdempotencia, totalEsperadoCentavos, lojaSlug, maioridadeConfirmada = false, cupomId = null },
) {
  // "Pix pelo app" (PIX_ONLINE) e "Cartão pelo app" (CARTAO_APP): pagamento online, sem forma
  // na entrega nem troco.
  const online = { PIX_ONLINE: 'PIX', CARTAO_APP: 'CARTAO' }[formaPagamento] ?? null;
  return {
    // Pedido feito pelo app (canal APP: campanha, pino e pagamento online). O site não manda.
    origem: 'APP',
    // Loja do pedido (multi-loja); sem ela a API usa a loja padrão.
    ...(lojaSlug ? { lojaSlug } : {}),
    itens: itensDoCorpo(itens),
    // Retirada no balcão (loja que aceita): sem endereço.
    ...(retirarNoBalcao ? { retirarNoBalcao: true } : { enderecoId }),
    ...(online ? { pagamentoOnline: online } : { formaPagamento }),
    ...(totalEsperadoCentavos != null ? { totalEsperadoCentavos } : {}),
    ...(formaPagamento === 'DINHEIRO' && trocoParaCentavos ? { trocoParaCentavos } : {}),
    ...(chaveIdempotencia ? { chaveIdempotencia } : {}),
    // Bebida alcoólica: o cliente declarou ter 18 anos ou mais (a API grava a declaração).
    ...(maioridadeConfirmada ? { maioridadeConfirmada: true } : {}),
    // Cupom da carteira (aba "Cupons") escolhido na sacola: só o id; a API calcula o desconto.
    ...(cupomId != null ? { cupomId } : {}),
  };
}

/** "50" → 5000, "50,5" → 5050, "R$ 1.234,56" → 123456; inválido → null. */
export function lerReais(texto) {
  const limpo = String(texto ?? '').replace(/[R$\s.]/g, '');
  const m = /^(\d{1,6})(?:,(\d{1,2}))?$/.exec(limpo);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
}

/** Mensagem de erro do troco, ou null se está ok (sem troco também é ok). */
export function erroDoTroco(trocoParaCentavos, totalCentavos) {
  if (trocoParaCentavos == null) return null;
  if (!(trocoParaCentavos > totalCentavos)) return 'O troco precisa ser para um valor maior que o total.';
  return null;
}

/**
 * Link do WhatsApp para pedir o cancelamento (único jeito de cancelar).
 * @returns {string | null} null se o restaurante não cadastrou o WhatsApp
 */
export function linkCancelamento(whatsapp, numeroPedido, nome) {
  const numero = String(whatsapp ?? '').replace(/\D/g, '');
  if (!numero) return null;
  const texto = `Olá, gostaria de cancelar o pedido ${numeroPedido}, em nome de ${nome}`;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

/**
 * "Repetir pedido" (o último ou um do histórico): joga na sacola só o que está no cardápio AGORA,
 * com o preço de agora (não o do pedido antigo), a mesma observação e os
 * adicionais que o produto ainda oferece (pelo preço de agora; os outros saem). O
 * cardápio público já tira o que está inativo, sem saldo (bebidas, pão dos
 * lanches), fora do turno, fora de hoje ou fora do site: esses viram
 * `indisponiveis`.
 * @returns {{ itens: any[], adicionados: number, indisponiveis: string[] }}
 */
export function repetirPedido(itensCarrinho, ultimoPedido, categorias, pizzaria = null) {
  const porId = new Map(categorias.flatMap((c) => c.produtos).map((p) => [p.id, p]));
  let itens = itensCarrinho;
  let adicionados = 0;
  const indisponiveis = [];
  for (const item of ultimoPedido?.itens ?? []) {
    const produto = porId.get(item.produtoId);
    const linha = produto ? linhaDoPedido(item, produto, porId, pizzaria) : null;
    if (!linha) {
      if (!indisponiveis.includes(item.nome)) indisponiveis.push(item.nome);
      continue;
    }
    itens = adicionar(itens, linha.produto, item.quantidade, item.observacao ?? '', linha.adicionais, linha.pizza, linha.opcao ?? null, linha.escolhas ?? []);
    adicionados += item.quantidade;
  }
  return { itens, adicionados, indisponiveis };
}

export const AVISO_INDISPONIVEIS = 'Alguns itens não estão disponíveis e não foram adicionados';

/**
 * Avisos depois de repetir um pedido e se a sacola deve abrir: só abre se
 * algo entrou (nada disponível = só o aviso, sem sacola vazia).
 * @param {{ adicionados: number, indisponiveis: string[] }} r resultado de repetirPedido
 */
export function avisosDaRepeticao({ adicionados, indisponiveis }) {
  const mensagens = [];
  if (adicionados) mensagens.push(adicionados === 1 ? '1 item foi para a sacola.' : `${adicionados} itens foram para a sacola.`);
  if (indisponiveis.length) mensagens.push(`${AVISO_INDISPONIVEIS}: ${indisponiveis.join(', ')}.`);
  return { mensagens, abrirSacola: adicionados > 0 };
}

/** Uma chave por tentativa de pedido: reenviar (toque duplo, rede caiu) não duplica. */
export function novaChavePedido() {
  return novoUuid();
}

/**
 * 409 PRECO_ALTERADO: aplica os preços novos que a API devolveu ao carrinho
 * (do produto e dos adicionais, `adicionais: [{ id, nome, precoCentavos }]`).
 * Pizza: o preço de agora do tamanho e da borda nele (`tamanhosPizza`), pelo tamanho da linha.
 * @param {{ produtoId: number, nome: string, precoUnitarioCentavos: number, adicionais?: object[] }[]} precosNovos
 * @param {{ id: number, precoCentavos: number, bordaPrecoCentavos: number }[]} [tamanhosPizza]
 * @returns {{ itens: any[], alterados: { nome: string, de: number, para: number }[] }}
 */
export function aplicarPrecosNovos(itens, precosNovos, tamanhosPizza = []) {
  const porId = new Map((precosNovos ?? []).map((p) => [p.produtoId, p]));
  const tamanhos = new Map((tamanhosPizza ?? []).map((t) => [t.id, t]));
  const alterados = new Map();
  const novos = itens.map((item) => {
    if (item.pizza) {
      const t = tamanhos.get(item.pizza.tamanhoId);
      if (!t) return item;
      const borda = item.pizza.bordaId != null ? t.bordaPrecoCentavos : null;
      if (t.precoCentavos === item.precoCentavos && borda === item.pizza.bordaPrecoCentavos) return item;
      const atualizado = { ...item, precoCentavos: t.precoCentavos, pizza: { ...item.pizza, bordaPrecoCentavos: borda } };
      const de = item.precoCentavos + (item.pizza.bordaPrecoCentavos ?? 0);
      alterados.set(`pizza:${item.id}`, { nome: item.nome, de, para: t.precoCentavos + (borda ?? 0) });
      return atualizado;
    }
    const novo = porId.get(item.produtoId);
    if (!novo) return item;
    let mudou = false;
    let atualizado = item;
    // Opção: o preço de agora da opção da linha (`opcoes`); opção que saiu fica (a API recusa de novo).
    const daOpcao = item.opcao ? (novo.opcoes ?? []).find((o) => o.id === item.opcao.opcaoId) : null;
    if (item.opcao && !daOpcao) return item;
    // Outras escolhas: o acréscimo de agora de cada uma (`escolhas` = grupos); uma que saiu fica (a API recusa de novo).
    const opcoesDosGrupos = new Map((novo.escolhas ?? []).flatMap((g) => g.itens.map((o) => [o.id, o])));
    const escolhas = (item.escolhas ?? []).map((e) => {
      const o = opcoesDosGrupos.get(e.opcaoId);
      return o ? { ...e, nome: o.nome, precoCentavos: o.precoCentavos } : e;
    });
    const base = daOpcao ? daOpcao.precoCentavos : novo.precoUnitarioCentavos;
    const preco = base + somaDasEscolhas(escolhas);
    const nome = nomeComEscolhas(novo.nome, daOpcao?.nome, escolhas.map((e) => e.nome));
    if (preco !== item.precoCentavos) {
      alterados.set(item.opcao ? `opcao:${item.opcao.opcaoId}` : item.produtoId, { nome, de: item.precoCentavos, para: preco });
      atualizado = { ...atualizado, nome, precoCentavos: preco, ...(escolhas.length && { escolhas }) };
      mudou = true;
    }
    const precos = new Map((novo.adicionais ?? []).map((a) => [a.id, a]));
    const adicionais = (item.adicionais ?? []).map((a) => {
      const n = precos.get(a.adicionalId);
      if (!n || n.precoCentavos === a.precoCentavos) return a;
      alterados.set(`${item.produtoId}:${a.adicionalId}`, { nome: `${n.nome} (${novo.nome})`, de: a.precoCentavos, para: n.precoCentavos });
      mudou = true;
      return { ...a, nome: n.nome, precoCentavos: n.precoCentavos };
    });
    return mudou ? { ...atualizado, adicionais } : item;
  });
  return { itens: novos, alterados: [...alterados.values()] };
}

// ───────── Etapa do pedido para o cliente (entregadores do Taaki, Etapa 2) ─────────


/** Etapas em que o pedido ainda anda (a aba Pedidos consulta de novo a cada 30 s). */
const ETAPAS_EM_ANDAMENTO = new Set(['AGUARDANDO_ACEITE', 'AGUARDANDO_LOJA', 'EM_PREPARO', 'CHAMANDO_ENTREGADOR', 'ENTREGADOR_A_CAMINHO', 'SAIU_PARA_ENTREGA', 'ATRASADO']);
export const INTERVALO_PEDIDOS_MS = 30_000;
/** Aceite manual: com pedido esperando a loja, a lista e a tela do pedido consultam a cada 15 s. */
export const INTERVALO_ACEITE_MS = 15_000;

/** O pedido espera a loja aceitar (aceite manual). */
export const esperandoAceite = (p) => p?.etapa === 'AGUARDANDO_ACEITE';

export const etapaEmAndamento = (p) => ETAPAS_EM_ANDAMENTO.has(p?.etapa);

/**
 * Quando a aba Pedidos consulta a primeira página de novo (sem perder as antigas, `juntarPedidos`):
 * ao focar a aba e ao voltar para o app (o pedido novo aparece sem puxar), desde que a lista já
 * tenha sido carregada; a cada 30 s só com pedido em andamento (a etapa muda sozinha).
 */
export function consultasDaAbaPedidos({ logado, pedidos }) {
  const carregada = logado && Array.isArray(pedidos);
  const emAndamento = carregada && pedidos.some(etapaEmAndamento);
  return {
    aoFocar: carregada,
    aCada30s: emAndamento,
    // Aceite manual: 15 s enquanto algum pedido espera a loja aceitar.
    intervaloMs: carregada && pedidos.some(esperandoAceite) ? INTERVALO_ACEITE_MS : INTERVALO_PEDIDOS_MS,
  };
}

/** Texto da etapa ("Pronto, chamando entregador"…); null sem etapa (API antiga, aguardando pagamento) e no cancelado. */
export function textoDaEtapa(p) {
  if (!p?.etapa || p.etapa === 'CANCELADO') return null;
  // Aceite manual: o horário do prazo e o motivo da recusa (textos do shared).
  if (p.etapa === 'AGUARDANDO_ACEITE') return textoAguardandoAceite(p.aceiteAte);
  if (p.etapa === 'RECUSADO' || p.etapa === 'SEM_RESPOSTA') return textoDaRecusa(p.motivoRecusa) ?? TEXTO_ETAPA_CLIENTE[p.etapa];
  return TEXTO_ETAPA_CLIENTE[p.etapa] ?? null;
}

/**
 * Topo da tela do pedido enviado (acompanhamento). Aceite automático: "Pedido nº N recebido!" como
 * sempre. Aceite manual: esperando (relógio e o prazo), aceito, recusado com o motivo ou cancelado
 * pelo prazo. `tom`: sucesso | espera | erro. `consultar` = continuar consultando a cada 15 s.
 */
export function topoDoPedidoEnviado(p) {
  const n = p.numeroDia ?? p.id;
  if (p.etapa === 'AGUARDANDO_ACEITE') {
    return { titulo: `Pedido nº ${n} enviado!`, subtitulo: textoAguardandoAceite(p.aceiteAte), icone: 'time-outline', tom: 'espera', previsao: false, cancelamento: true, consultar: true };
  }
  if (p.etapa === 'RECUSADO' || p.etapa === 'SEM_RESPOSTA') {
    return {
      titulo: p.etapa === 'SEM_RESPOSTA' ? `Pedido nº ${n} cancelado` : `Pedido nº ${n} não foi aceito`,
      subtitulo: textoDaEtapa(p),
      icone: 'close',
      tom: 'erro',
      previsao: false,
      cancelamento: false,
      consultar: false,
    };
  }
  if (p.status === 'CANCELADO') return { titulo: `Pedido nº ${n} cancelado`, subtitulo: null, icone: 'close', tom: 'erro', previsao: false, cancelamento: false, consultar: false };
  // Aceite manual já aceito (o prazo existiu): "aceito pela loja".
  const aceitoAgora = Boolean(p.aceiteAte);
  return { titulo: aceitoAgora ? `Pedido nº ${n} aceito pela loja!` : `Pedido nº ${n} recebido!`, subtitulo: null, icone: 'checkmark', tom: 'sucesso', previsao: true, cancelamento: true, consultar: false };
}

/** Atualiza a lista com a primeira página nova sem perder as páginas antigas já carregadas. */
export function juntarPedidos(atual, novos) {
  if (!atual) return novos;
  const porId = new Map(novos.map((p) => [p.id, p]));
  const restantes = atual.filter((p) => !porId.has(p.id));
  return [...novos, ...restantes].sort((a, b) => b.id - a.id);
}
