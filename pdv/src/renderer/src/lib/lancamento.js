/**
 * Lançamento de delivery do WhatsApp no PDV: carrinho, estado dos botões da
 * grade e pagamento. Lógica pura (testada com node:test). Os valores aqui são
 * só para mostrar: o preço e o total oficiais saem da API.
 */
import { taxaDeEntrega } from '@restaurante/shared/frete';
import { chaveDosAdicionais, normalizarAdicionais, valorDaLinha, valorDaUnidade } from '@restaurante/shared/adicionais';
import { motivoDoBloqueio } from './insumos.js';
import { chaveDaPizza } from '@restaurante/shared/pizza';
import { pizzaParaApi, valorDaUnidadeDaPizza } from './pizza.js';
import { chaveDasEscolhas, nomeComEscolhas, somaDasEscolhas } from '@restaurante/shared/escolhas';

/** Limite da API por linha (itemPedidoSchema). */
export const MAX_POR_LINHA = 20;

let seq = 0;
const novaChave = () => `l${Date.now().toString(36)}${(seq += 1)}`;

const normalizarObs = (obs) => String(obs ?? '').trim().slice(0, 140);

/** Unidades do produto somando todas as linhas. */
export const quantidadeNoCarrinho = (linhas, produtoId) =>
  linhas.filter((l) => l.produtoId === produtoId).reduce((s, l) => s + l.quantidade, 0);

/**
 * Estado do botão do produto na grade.
 * Bloqueado por insumo do dia não informado = desabilitado, com o motivo (a API recusa o
 * lançamento: NÃO é como o "disponível hoje"). Esgotado (sem saldo agora) = desabilitado. Saldo
 * já todo no carrinho = desabilitado. Fora de "disponível hoje" só ganha um aviso (a equipe pode lançar).
 */
export function estadoDoProduto(produto, linhas = []) {
  const bloqueio = motivoDoBloqueio(produto);
  if (bloqueio) return { desabilitado: true, motivo: 'Bloqueado', bloqueio, foraDeHoje: !produto.disponivelHoje };
  if (produto.esgotado) return { desabilitado: true, motivo: 'Esgotado', foraDeHoje: !produto.disponivelHoje };
  const noCarrinho = quantidadeNoCarrinho(linhas, produto.id);
  if (produto.saldo != null && noCarrinho >= produto.saldo) {
    return { desabilitado: true, motivo: 'Sem mais saldo', foraDeHoje: !produto.disponivelHoje };
  }
  const restam = produto.saldo == null ? null : produto.saldo - noCarrinho;
  return { desabilitado: false, motivo: null, foraDeHoje: !produto.disponivelHoje, restam };
}

const semAdicionais = (l) => !l.adicionais?.length && !l.pizza;
const idDaOpcao = (o) => o?.opcaoId ?? null;

/** O produto pede a escolha obrigatória (ex.: Copo/Jarra)? O toque abre a escolha. */
export const temOpcoes = (produto) => Boolean(produto?.opcoes?.itens?.length);

/** O produto tem outras escolhas (ex.: Açúcar)? O toque abre o diálogo das escolhas. */
export const temEscolhas = (produto) => Boolean(produto?.escolhas?.length);

/** Escolhas marcadas (ids) no formato da linha, na ordem dos grupos: `{ opcaoId, grupo, nome, precoCentavos }`. */
export function escolhasDaLinha(grupos = [], marcadas = []) {
  const set = new Set(marcadas);
  return grupos.flatMap((g) => g.itens.filter((o) => set.has(o.id)).map((o) => ({ opcaoId: o.id, grupo: g.titulo, nome: o.nome, precoCentavos: o.precoCentavos })));
}

const chaveDaLinha = (l) => chaveDasEscolhas(l.escolhas ?? []);

/**
 * Toque no produto: +1 na linha sem observação e sem adicionais daquele
 * produto (ou linha nova). Linhas com observação ou adicionais ficam
 * separadas. Respeita saldo e limite. Produto com escolha obrigatória só entra com a `opcao`
 * escolhida (`{ opcaoId, nome }`; nome e preço da linha são os dela; opções diferentes, linhas diferentes).
 */
export function adicionarProduto(linhas, produto, opcao = null, escolhas = []) {
  if (estadoDoProduto(produto, linhas).desabilitado) return linhas;
  const escolhida = opcao ? produto.opcoes?.itens?.find((o) => o.id === opcao.opcaoId) : null;
  if (temOpcoes(produto) && !escolhida) return linhas;
  const chave = chaveDasEscolhas(escolhas);
  const i = linhas.findIndex(
    (l) => l.produtoId === produto.id && l.observacao === '' && semAdicionais(l) && idDaOpcao(l.opcao) === idDaOpcao(opcao) && chaveDaLinha(l) === chave,
  );
  if (i >= 0) {
    if (linhas[i].quantidade >= MAX_POR_LINHA) return linhas;
    return linhas.map((l, j) => (j === i ? { ...l, quantidade: l.quantidade + 1 } : l));
  }
  return [
    ...linhas,
    {
      chave: novaChave(),
      produtoId: produto.id,
      // Nome e preço com a opção e as outras escolhas ("Suco (Jarra, Sem açúcar)"; opção + acréscimos).
      nome: nomeComEscolhas(produto.nome, escolhida?.nome, escolhas.map((e) => e.nome)),
      precoCentavos: (escolhida ? escolhida.precoCentavos : produto.precoCentavos) + somaDasEscolhas(escolhas),
      quantidade: 1,
      observacao: '',
      adicionais: [],
      ...(escolhida && { opcao: { opcaoId: escolhida.id, nome: escolhida.nome } }),
      ...(escolhas.length && { escolhas }),
    },
  ];
}

/**
 * Adicionais de uma linha (por unidade), no formato { adicionalId, nome,
 * precoCentavos, quantidade }; lista vazia tira todos. Depois junta com uma
 * linha igual (consolidar). O preço aqui é prévia: a API cobra o do banco.
 */
export function definirAdicionais(linhas, chave, adicionais) {
  const lista = normalizarAdicionais(adicionais).map((a) => ({
    adicionalId: a.adicionalId ?? a.id,
    nome: a.nome,
    precoCentavos: a.precoCentavos ?? a.precoUnitarioCentavos ?? 0,
    quantidade: a.quantidade,
  }));
  return consolidar(linhas.map((l) => (l.chave === chave ? { ...l, adicionais: lista } : l)));
}

/**
 * Pizza escolhida no diálogo (`pizzaDaEscolha`) como uma linha nova do pedido (junta com uma
 * pizza igual). `produtoId` = o sabor tocado ou o "Monte sua pizza".
 */
export function adicionarPizza(linhas, produtoId, escolha, quantidade = 1, observacao = '') {
  const linha = {
    chave: novaChave(),
    produtoId,
    nome: escolha.nome,
    precoCentavos: escolha.precoCentavos,
    quantidade: Math.min(MAX_POR_LINHA, Math.max(1, quantidade)),
    observacao: normalizarObs(observacao),
    adicionais: [],
    pizza: escolha.pizza,
  };
  return consolidar([...linhas, linha]);
}

/** Valor de UMA unidade da linha: produto + adicionais; pizza = tamanho + borda. */
export const valorDaUnidadeDaLinha = (l) => (l.pizza ? valorDaUnidadeDaPizza(l) : valorDaUnidade(l.precoCentavos, l.adicionais));

/** (preço + adicionais de uma unidade) × quantidade. Pizza: (tamanho + borda) × quantidade. */
export const valorDaLinhaPdv = (l) => (l.pizza ? valorDaUnidadeDaPizza(l) * l.quantidade : valorDaLinha(l.precoCentavos, l.quantidade, l.adicionais));

/** +1/−1 numa linha; chegar a 0 remove. O +1 respeita saldo e limite. */
export function alterarQuantidade(linhas, chave, delta, produto) {
  const linha = linhas.find((l) => l.chave === chave);
  if (!linha) return linhas;
  if (delta > 0) {
    if (linha.quantidade >= MAX_POR_LINHA) return linhas;
    if (produto && estadoDoProduto(produto, linhas).desabilitado) return linhas;
  }
  const quantidade = linha.quantidade + delta;
  if (quantidade <= 0) return linhas.filter((l) => l.chave !== chave);
  return linhas.map((l) => (l.chave === chave ? { ...l, quantidade } : l));
}

export const removerLinha = (linhas, chave) => linhas.filter((l) => l.chave !== chave);

/** Observação digitada (sem juntar enquanto digita). */
export function definirObservacao(linhas, chave, observacao) {
  return linhas.map((l) => (l.chave === chave ? { ...l, observacao: String(observacao ?? '').slice(0, 140) } : l));
}

/**
 * Ao sair do campo: normaliza e junta linhas do mesmo produto com a mesma
 * observação e os mesmos adicionais (como na sacola do app), sem passar do limite por linha.
 */
export function consolidar(linhas) {
  const saida = [];
  for (const l of linhas) {
    const obs = normalizarObs(l.observacao);
    const igual = saida.find(
      (s) =>
        s.produtoId === l.produtoId &&
        s.observacao === obs &&
        chaveDosAdicionais(s.adicionais) === chaveDosAdicionais(l.adicionais) &&
        chaveDaPizza(s.pizza) === chaveDaPizza(l.pizza) &&
        idDaOpcao(s.opcao) === idDaOpcao(l.opcao) &&
        chaveDaLinha(s) === chaveDaLinha(l) &&
        s.quantidade + l.quantidade <= MAX_POR_LINHA,
    );
    if (igual) igual.quantidade += l.quantidade;
    else saida.push({ ...l, observacao: obs });
  }
  return saida;
}

/**
 * Atualiza nome/preço com o cardápio recarregado. Não remove o que não veio:
 * o cardápio é de um turno só (trocar de turno não pode esvaziar o carrinho);
 * produto que saiu de fato é recusado pela API (PRODUTO_INDISPONIVEL, com o nome).
 * Pizza: o preço de agora do tamanho e da borda nele (`pizzaria` do cardápio); o que saiu fica
 * (a API recusa com TAMANHO_INDISPONIVEL / BORDA_INDISPONIVEL).
 */
export function atualizarPrecos(linhas, produtosPorId, pizzaria = null) {
  return linhas.map((l) => {
    if (l.pizza) {
      const t = pizzaria?.tamanhos?.find((x) => x.id === l.pizza.tamanhoId);
      if (!t) return l;
      const bordaPrecoCentavos = l.pizza.bordaId != null ? t.bordaPrecoCentavos : null;
      return { ...l, precoCentavos: t.precoCentavos, pizza: { ...l.pizza, bordaPrecoCentavos } };
    }
    const p = produtosPorId.get(l.produtoId);
    if (!p) return l;
    // Opção: o preço de agora dela; a que saiu fica (a API recusa com OPCAO_INDISPONIVEL).
    const op = l.opcao ? p.opcoes?.itens?.find((o) => o.id === l.opcao.opcaoId) : null;
    if (l.opcao && !op) return l;
    // Preço de agora dos adicionais; o que saiu do produto fica (a API recusa com ADICIONAL_INDISPONIVEL, com o nome).
    const atuais = new Map((p.adicionais ?? []).map((a) => [a.id, a]));
    const adicionais = (l.adicionais ?? []).map((a) => {
      const n = atuais.get(a.adicionalId);
      return n ? { ...a, nome: n.nome, precoCentavos: n.precoCentavos } : a;
    });
    // Outras escolhas: o acréscimo de agora de cada uma; a que saiu fica (a API recusa com ESCOLHA_INDISPONIVEL).
    const dosGrupos = new Map((p.escolhas ?? []).flatMap((g) => g.itens.map((o) => [o.id, o])));
    const escolhas = (l.escolhas ?? []).map((e) => {
      const o = dosGrupos.get(e.opcaoId);
      return o ? { ...e, nome: o.nome, precoCentavos: o.precoCentavos } : e;
    });
    const base = op ? op.precoCentavos : p.precoCentavos;
    return {
      ...l,
      nome: nomeComEscolhas(p.nome, op?.nome, escolhas.map((e) => e.nome)),
      precoCentavos: base + somaDasEscolhas(escolhas),
      adicionais,
      ...(escolhas.length && { escolhas }),
    };
  });
}

/**
 * Prévia dos totais. `freteGratis` (do GET /equipe/cardapio, null = desligado)
 * zera a taxa do bairro com subtotal >= mínimo, a mesma regra da API.
 */
export function totais(linhas, taxaBairroCentavos = 0, freteGratis = null) {
  const subtotalCentavos = linhas.reduce((s, l) => s + valorDaLinhaPdv(l), 0);
  const taxaEntregaCentavos = taxaDeEntrega(taxaBairroCentavos, subtotalCentavos, freteGratis);
  return { subtotalCentavos, taxaEntregaCentavos, totalCentavos: subtotalCentavos + taxaEntregaCentavos };
}

/** Valor da linha "Entrega" na prévia: "Grátis" sem taxa (frete grátis ou bairro sem taxa), como no cupom. */
export const textoTaxaEntrega = (centavos, formatar) => (centavos === 0 ? 'Grátis' : formatar(centavos));

export const itensParaApi = (linhas) =>
  consolidar(linhas).map((l) => ({
    produtoId: l.produtoId,
    quantidade: l.quantidade,
    observacao: l.observacao || null,
    ...(l.adicionais?.length && { adicionais: l.adicionais.map((a) => ({ adicionalId: a.adicionalId, quantidade: a.quantidade })) }),
    ...(l.pizza && { pizza: pizzaParaApi(l.pizza) }),
    // Opção escolhida (só o id; o preço é o da opção no banco).
    ...(l.opcao && { opcaoId: l.opcao.opcaoId }),
    // Outras escolhas: só os ids; o acréscimo é o do banco.
    ...(l.escolhas?.length && { escolhas: l.escolhas.map((e) => e.opcaoId) }),
  }));

/** "50" / "50,00" / "R$ 50,5" → centavos (Int) ou null se vazio/ inválido. */
export function lerReais(texto) {
  const t = String(texto ?? '').replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  return Math.round(Number(t) * 100);
}

/**
 * Troco: só em dinheiro; vazio = não precisa; senão tem que ser maior que o total.
 * @returns {{ trocoParaCentavos: number | null, erro: string | null, levarCentavos: number | null }}
 */
export function avaliarTroco(forma, texto, totalCentavos) {
  if (forma !== 'DINHEIRO') return { trocoParaCentavos: null, erro: null, levarCentavos: null };
  const centavos = lerReais(texto);
  if (centavos == null) return { trocoParaCentavos: null, erro: null, levarCentavos: null };
  if (Number.isNaN(centavos)) return { trocoParaCentavos: null, erro: 'Valor inválido', levarCentavos: null };
  if (centavos <= totalCentavos) {
    return { trocoParaCentavos: null, erro: 'O troco precisa ser para um valor maior que o total', levarCentavos: null };
  }
  return { trocoParaCentavos: centavos, erro: null, levarCentavos: centavos - totalCentavos };
}

/** Texto do endereço para confirmar com o cliente. */
export function textoEndereco(e) {
  let t = `${e.rua}, ${e.numero}`;
  if (e.complemento) t += ` - ${e.complemento}`;
  if (e.referencia) t += ` (Ref.: ${e.referencia})`;
  return t;
}

/** A busca parece um telefone? (para pré-preencher o cadastro rápido) */
export const pareceTelefone = (busca) => {
  const t = String(busca ?? '').trim();
  return /^[\d\s()+.-]+$/.test(t) && t.replace(/\D/g, '').length >= 4;
};
