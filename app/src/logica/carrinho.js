/**
 * Lógica pura do carrinho (sem React), testada com node:test. Cópia de
 * site/src/carrinho/carrinho.js; a persistência é assíncrona (AsyncStorage).
 * O app ganhou os adicionais (o site, guardado para o plano B, ainda não).
 *
 * Cada linha é { id, produtoId, nome, precoCentavos, quantidade, observacao,
 * adicionais }. `adicionais` = [{ adicionalId, nome, precoCentavos, quantidade }],
 * quantidade POR UNIDADE do item (3 lanches com 2x bacon = 6 bacons). O id da
 * linha = produto + observação normalizada + adicionais: igual soma na mesma
 * linha; diferente vira outra linha. Sem adicionais o id é o de antes.
 * Pizza: a linha tem também `pizza` (tamanho, sabores, borda; ver logica/pizza.js), o
 * `precoCentavos` é o do tamanho e o id leva a chave da pizza (pizzas diferentes, linhas diferentes).
 * Opção (escolha obrigatória, ex.: Jarra): a linha tem `opcao: { opcaoId, nome }`, o `nome` já vem
 * com a opção ("Suco de Abacaxi (Jarra)"), o `precoCentavos` é o da opção e o id leva a opção.
 * Outras escolhas (ex.: Sem açúcar): `escolhas: [{ opcaoId, grupo, nome, precoCentavos }]` (acréscimo);
 * o `nome` vem com elas ("Suco de Abacaxi (Jarra, Sem açúcar)"), o `precoCentavos` da linha já soma os
 * acréscimos e o id leva as escolhas.
 */
import { chaveDosAdicionais, normalizarAdicionais, valorDaLinha } from '@restaurante/shared/adicionais';
import { chaveDaPizza } from '@restaurante/shared/pizza';
import { chaveDasEscolhas, gruposPendentes, nomeComEscolhas, somaDasEscolhas } from '@restaurante/shared/escolhas';
import { pizzaDeAgora, valorDaUnidadeDaPizza } from './pizza.js';
import { formatarPreco } from './dinheiro.js';
import { lerTexto, gravarTexto } from './armazenamento.js';

// Prefixo do app (não do site).
export const CHAVE_STORAGE = 'delivery-abatia:carrinho:v1';
export const OBSERVACAO_MAX = 140;
export const QUANTIDADE_MAX = 20;

export function normalizarObservacao(texto = '') {
  return String(texto).replace(/\s+/g, ' ').trim().slice(0, OBSERVACAO_MAX);
}

export function idLinha(produtoId, observacao, adicionais = [], pizza = null, opcao = null, escolhas = []) {
  const chave = chaveDosAdicionais(adicionais);
  const chaveEscolhas = chaveDasEscolhas(escolhas ?? []);
  return `${produtoId}:${normalizarObservacao(observacao).toLocaleLowerCase('pt-BR')}${chave ? `|${chave}` : ''}${
    pizza ? `#${chaveDaPizza(pizza)}` : ''
  }${opcao ? `~${opcao.opcaoId}` : ''}${chaveEscolhas ? `^${chaveEscolhas}` : ''}`;
}

/**
 * Escolhas marcadas (ids) no formato da linha, com o grupo, o nome e o acréscimo do cardápio, na
 * ordem dos grupos. Id que não está no cardápio é ignorado.
 */
export function escolhasDaLinha(grupos = [], marcadas = []) {
  const set = new Set(marcadas);
  return grupos.flatMap((g) => g.itens.filter((o) => set.has(o.id)).map((o) => ({ opcaoId: o.id, grupo: g.titulo, nome: o.nome, precoCentavos: o.precoCentavos })));
}

/**
 * Opção e outras escolhas da linha no cardápio de agora: `{ opcao, escolhas, nome, precoCentavos }`
 * (preço = opção ou produto + acréscimos de agora) ou null se a opção ou uma escolha saiu do produto,
 * ou se o produto passou a pedir uma escolha que a linha não tem. Produto sem a lista `escolhas`
 * (API antiga) = mantém as escolhas da linha.
 */
export function opcaoDeAgora(item, produto) {
  const itens = produto?.opcoes?.itens ?? null;
  let opcao = null;
  let base = produto.precoCentavos;
  if (item.opcao) {
    const o = itens?.find((x) => x.id === item.opcao.opcaoId);
    if (!o) return null;
    opcao = { opcaoId: o.id, nome: o.nome };
    base = o.precoCentavos;
  } else if (itens) return null;
  const marcadas = (item.escolhas ?? []).map((e) => e.opcaoId);
  let escolhas = item.escolhas ?? [];
  if (Array.isArray(produto.escolhas)) {
    escolhas = escolhasDaLinha(produto.escolhas, marcadas);
    if (escolhas.length !== marcadas.length || gruposPendentes(produto.escolhas, marcadas).length) return null;
  }
  return {
    opcao,
    escolhas,
    nome: nomeComEscolhas(produto.nome, opcao?.nome, escolhas.map((e) => e.nome)),
    precoCentavos: base + somaDasEscolhas(escolhas),
  };
}

export function limitarQuantidade(q) {
  const n = Math.trunc(Number(q));
  return Number.isFinite(n) ? Math.min(QUANTIDADE_MAX, Math.max(1, n)) : 1;
}

/** Adicionais no formato da linha (só os campos que a sacola guarda), limpos e em ordem de id. */
export function adicionaisDaLinha(adicionais = []) {
  return normalizarAdicionais(adicionais).map((a) => ({
    adicionalId: a.adicionalId ?? a.id,
    nome: a.nome,
    precoCentavos: a.precoCentavos ?? a.precoUnitarioCentavos ?? 0,
    quantidade: a.quantidade,
  }));
}

/**
 * Adicionais escolhidos (de um pedido antigo ou da sacola salva) que o produto
 * ainda oferece agora, com o nome e o preço de agora. Os que saíram vão em `fora`.
 * Produto sem a lista (API antiga) = mantém todos.
 */
export function adicionaisQueValem(escolhidos = [], produto) {
  const lista = adicionaisDaLinha(escolhidos);
  if (!Array.isArray(produto?.adicionais)) return { adicionais: lista, fora: [] };
  const porId = new Map(produto.adicionais.map((a) => [a.id, a]));
  const adicionais = [];
  const fora = [];
  for (const a of lista) {
    const atual = porId.get(a.adicionalId);
    if (atual) adicionais.push({ ...a, nome: atual.nome, precoCentavos: atual.precoCentavos });
    else fora.push(a);
  }
  return { adicionais, fora };
}

/**
 * @param {{ id: number, nome: string, precoCentavos: number }} produto na pizza, `nome` e `precoCentavos`
 *   são os da pizza montada ("Pizza Grande (8 fatias)", preço do tamanho; `pizzaDaEscolha`)
 * @param {object | null} pizza tamanho, sabores e borda (null = produto comum)
 * @param {{ opcaoId: number, nome: string } | null} opcao escolha obrigatória; com ela, `nome` e
 *   `precoCentavos` do produto são os da opção ("Suco de Abacaxi (Jarra)", preço da Jarra)
 */
export function adicionar(itens, produto, quantidade = 1, observacao = '', adicionais = [], pizza = null, opcao = null, escolhas = []) {
  const obs = normalizarObservacao(observacao);
  const ads = pizza ? [] : adicionaisDaLinha(adicionais);
  const esc = pizza ? [] : (escolhas ?? []);
  const id = idLinha(produto.id, obs, ads, pizza, opcao, esc);
  if (itens.some((i) => i.id === id)) {
    return itens.map((i) =>
      i.id === id
        ? {
            ...i,
            nome: produto.nome,
            precoCentavos: produto.precoCentavos,
            adicionais: ads,
            ...(pizza && { pizza }),
            ...(opcao && { opcao }),
            ...(esc.length && { escolhas: esc }),
            quantidade: limitarQuantidade(i.quantidade + quantidade),
          }
        : i,
    );
  }
  return [
    ...itens,
    {
      id,
      produtoId: produto.id,
      nome: produto.nome,
      precoCentavos: produto.precoCentavos,
      quantidade: limitarQuantidade(quantidade),
      observacao: obs,
      adicionais: ads,
      ...(pizza && { pizza }),
      ...(opcao && { opcao }),
      ...(esc.length && { escolhas: esc }),
    },
  ];
}

/**
 * Muda quantidade, observação e (se vierem) os adicionais de uma linha. Se a
 * linha nova coincidir com outra do mesmo produto, as duas se juntam.
 * `adicionais` ausente = mantém os da linha. Pizza: `pizza` (com `nome` e `precoCentavos` da pizza
 * nova, de `pizzaDaEscolha`) troca tamanho, sabores e borda; ausente = mantém. Opção: `opcao` (com
 * `nome` e `precoCentavos` da opção nova) troca a escolha; ausente = mantém.
 */
export function editar(itens, id, { quantidade, observacao, adicionais, pizza, opcao, escolhas, nome, precoCentavos }) {
  const atual = itens.find((i) => i.id === id);
  if (!atual) return itens;
  const obs = normalizarObservacao(observacao);
  const pz = pizza === undefined ? (atual.pizza ?? null) : pizza;
  const op = opcao === undefined ? (atual.opcao ?? null) : opcao;
  const ads = pz ? [] : adicionais === undefined ? (atual.adicionais ?? []) : adicionaisDaLinha(adicionais);
  const esc = escolhas === undefined ? (atual.escolhas ?? []) : escolhas;
  const novoId = idLinha(atual.produtoId, obs, ads, pz, op, esc);
  const qtd = limitarQuantidade(quantidade);
  const daPizza = pizza ? { pizza, nome: nome ?? atual.nome, precoCentavos: precoCentavos ?? atual.precoCentavos } : {};
  const daOpcao = opcao ? { opcao, nome: nome ?? atual.nome, precoCentavos: precoCentavos ?? atual.precoCentavos } : {};
  // Escolhas trocadas: as novas (com o nome e o preço da linha nova; nenhuma = tira o campo).
  const daEscolha = escolhas !== undefined ? { escolhas: esc, nome: nome ?? atual.nome, precoCentavos: precoCentavos ?? atual.precoCentavos } : {};

  if (novoId !== id && itens.some((i) => i.id === novoId)) {
    return itens
      .filter((i) => i.id !== id)
      .map((i) => (i.id === novoId ? { ...i, quantidade: limitarQuantidade(i.quantidade + qtd) } : i));
  }
  return itens.map((i) => {
    if (i.id !== id) return i;
    const nova = { ...i, ...daPizza, ...daOpcao, ...daEscolha, id: novoId, observacao: obs, adicionais: ads, quantidade: qtd };
    if (!nova.escolhas?.length) delete nova.escolhas;
    return nova;
  });
}

export function remover(itens, id) {
  return itens.filter((i) => i.id !== id);
}

/** (preço + adicionais de uma unidade) × quantidade. Pizza: (tamanho + borda) × quantidade. */
export const subtotal = (item) =>
  item.pizza ? valorDaUnidadeDaPizza(item) * item.quantidade : valorDaLinha(item.precoCentavos, item.quantidade, item.adicionais);
export const totalCentavos = (itens) => itens.reduce((s, i) => s + subtotal(i), 0);
export const totalItens = (itens) => itens.reduce((s, i) => s + i.quantidade, 0);

/** Junta linhas que ficaram iguais (mesmo id) depois de uma mudança. */
function juntarRepetidas(itens) {
  return itens.reduce(
    (acc, i) =>
      adicionar(
        acc,
        { id: i.produtoId, nome: i.nome, precoCentavos: i.precoCentavos },
        i.quantidade,
        i.observacao,
        i.adicionais,
        i.pizza ?? null,
        i.opcao ?? null,
        i.escolhas ?? [],
      ),
    [],
  );
}

/** Mesma pizza (tamanho, sabores, borda e nomes)? */
const mesmaPizza = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Confronta o carrinho com o cardápio recém-buscado: tira o que sumiu e
 * atualiza nome/preço do produto e dos adicionais (adicional desativado ou
 * tirado do produto sai da linha). Só chamar com uma resposta bem-sucedida da API.
 * Pizza: tamanho, borda e sabores do cardápio de agora (`pizzaria`); um que saiu tira a linha.
 * @returns {{ itens: any[], removidos: string[], precosAlterados: { nome: string, de: number, para: number }[],
 *   adicionaisRemovidos: { nome: string, produto: string }[], mudou: boolean }}
 */
export function conciliar(itens, categorias, pizzaria = null) {
  const porId = new Map(categorias.flatMap((c) => c.produtos).map((p) => [p.id, p]));
  const removidos = new Set();
  const precos = new Map();
  const adicionaisRemovidos = [];
  const novos = [];
  let mudouAdicional = false;

  for (const item of itens) {
    const p = porId.get(item.produtoId);
    if (!p) {
      removidos.add(item.nome);
      continue;
    }
    if (item.pizza) {
      const agora = pizzaDeAgora(item, porId, pizzaria);
      if (!agora) {
        removidos.add(item.nome);
        continue;
      }
      const de = valorDaUnidadeDaPizza(item);
      const para = valorDaUnidadeDaPizza(agora);
      if (de !== para) precos.set(`pizza:${item.id}`, { nome: agora.nome, de, para });
      const igual = agora.nome === item.nome && agora.precoCentavos === item.precoCentavos && mesmaPizza(agora.pizza, item.pizza);
      if (!igual) mudouAdicional = true;
      novos.push(
        igual
          ? item
          : { ...item, ...agora, id: idLinha(item.produtoId, item.observacao, [], agora.pizza) },
      );
      continue;
    }
    // Opção (escolha obrigatória): a de agora (nome e preço) ou a linha sai (opção fora do ar, ou o
    // produto passou a pedir a escolha). Sem opção: o nome e o preço do produto.
    const agora = opcaoDeAgora(item, p);
    if (!agora) {
      removidos.add(item.nome);
      continue;
    }
    if (agora.precoCentavos !== item.precoCentavos) {
      precos.set(agora.nome, { nome: agora.nome, de: item.precoCentavos, para: agora.precoCentavos });
    }
    const antes = item.adicionais ?? [];
    const { adicionais, fora } = adicionaisQueValem(antes, p);
    for (const a of fora) adicionaisRemovidos.push({ nome: a.nome, produto: p.nome });
    for (const a of adicionais) {
      const velho = antes.find((x) => x.adicionalId === a.adicionalId);
      if (velho && velho.precoCentavos !== a.precoCentavos) {
        precos.set(`${p.nome}:${a.nome}`, { nome: `${a.nome} (${p.nome})`, de: velho.precoCentavos, para: a.precoCentavos });
      }
    }
    const adicionaisIguais =
      adicionais.length === antes.length &&
      adicionais.every((a, k) => a.precoCentavos === antes[k].precoCentavos && a.nome === antes[k].nome);
    if (!adicionaisIguais) mudouAdicional = true;
    const escolhasIguais = JSON.stringify(agora.escolhas) === JSON.stringify(item.escolhas ?? []);
    novos.push(
      agora.nome === item.nome && agora.precoCentavos === item.precoCentavos && adicionaisIguais && escolhasIguais
        ? item
        : {
            ...item,
            nome: agora.nome,
            precoCentavos: agora.precoCentavos,
            adicionais,
            ...(agora.escolhas.length && { escolhas: agora.escolhas }),
            id: idLinha(item.produtoId, item.observacao, adicionais, null, agora.opcao, agora.escolhas),
          },
    );
  }

  const mudou = novos.length !== itens.length || novos.some((n, i) => n !== itens[i]);
  const final = mudou ? (mudouAdicional ? juntarRepetidas(novos) : novos) : itens;
  return { itens: final, removidos: [...removidos], precosAlterados: [...precos.values()], adicionaisRemovidos, mudou };
}

/** Textos para avisar o cliente sobre o que a conciliação mudou. */
export function mensagensDaConciliacao({ removidos, precosAlterados, adicionaisRemovidos = [] }) {
  const msgs = [];
  if (removidos.length === 1) {
    msgs.push(`${removidos[0]} saiu do cardápio e foi removido da sua sacola.`);
  } else if (removidos.length > 1) {
    const lista = `${removidos.slice(0, -1).join(', ')} e ${removidos.at(-1)}`;
    msgs.push(`${lista} saíram do cardápio e foram removidos da sua sacola.`);
  }
  for (const a of adicionaisRemovidos) {
    msgs.push(`O adicional ${a.nome} não está mais disponível em ${a.produto} e saiu da sua sacola.`);
  }
  for (const p of precosAlterados) {
    msgs.push(`O preço de ${p.nome} mudou de ${formatarPreco(p.de)} para ${formatarPreco(p.para)}.`);
  }
  return msgs;
}

// ───────────── Persistência ─────────────

const ehInteiroPositivo = (n) => Number.isInteger(n) && n > 0;

/** Adicionais salvos válidos (o resto é descartado). */
export function adicionaisSalvos(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.filter(
    (a) =>
      a &&
      ehInteiroPositivo(a.adicionalId) &&
      typeof a.nome === 'string' &&
      Number.isInteger(a.precoCentavos) &&
      a.precoCentavos >= 0 &&
      ehInteiroPositivo(a.quantidade),
  );
}

/** Pizza salva válida (formato de `pizzaDaEscolha`) ou null. */
export function pizzaSalva(p) {
  if (!p || typeof p !== 'object') return null;
  const okSabores =
    Array.isArray(p.sabores) &&
    p.sabores.length >= 1 &&
    p.sabores.length <= 6 &&
    p.sabores.every((s) => s && ehInteiroPositivo(s.produtoId) && typeof s.nome === 'string');
  const okBorda =
    p.bordaId == null
      ? p.borda == null && p.bordaPrecoCentavos == null
      : ehInteiroPositivo(p.bordaId) && typeof p.borda === 'string' && Number.isInteger(p.bordaPrecoCentavos) && p.bordaPrecoCentavos >= 0;
  if (!ehInteiroPositivo(p.tamanhoId) || typeof p.tamanho !== 'string' || !ehInteiroPositivo(p.fatias) || !okSabores || !okBorda) return null;
  return {
    tamanhoId: p.tamanhoId,
    tamanho: p.tamanho,
    fatias: p.fatias,
    sabores: p.sabores.map((s) => ({ produtoId: s.produtoId, nome: s.nome })),
    bordaId: p.bordaId ?? null,
    borda: p.borda ?? null,
    bordaPrecoCentavos: p.bordaPrecoCentavos ?? null,
  };
}

/** Opção salva válida (`{ opcaoId, nome }`) ou null. */
export function opcaoSalva(o) {
  if (!o || typeof o !== 'object' || !ehInteiroPositivo(o.opcaoId) || typeof o.nome !== 'string') return null;
  return { opcaoId: o.opcaoId, nome: o.nome };
}

/** Escolhas salvas válidas (`[{ opcaoId, grupo, nome, precoCentavos }]`) ou null (formato errado). */
export function escolhasSalvas(lista) {
  if (lista == null) return [];
  if (!Array.isArray(lista)) return null;
  const ok = lista.every(
    (e) => e && ehInteiroPositivo(e.opcaoId) && typeof e.grupo === 'string' && typeof e.nome === 'string' && Number.isInteger(e.precoCentavos) && e.precoCentavos >= 0,
  );
  return ok ? lista.map((e) => ({ opcaoId: e.opcaoId, grupo: e.grupo, nome: e.nome, precoCentavos: e.precoCentavos })) : null;
}

/** Lê o carrinho salvo (AsyncStorage). Qualquer coisa inválida vira carrinho vazio (ou some a linha ruim). */
export async function carregarCarrinho(storage) {
  const texto = await lerTexto(CHAVE_STORAGE, storage);
  if (!texto) return [];
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch {
    return [];
  }
  if (!Array.isArray(dados)) return [];

  let itens = [];
  for (const i of dados) {
    if (
      i &&
      ehInteiroPositivo(i.produtoId) &&
      typeof i.nome === 'string' &&
      Number.isInteger(i.precoCentavos) &&
      i.precoCentavos >= 0
    ) {
      // Pizza com o formato errado: a linha some (não dá para pedir sem tamanho e sabores).
      const pizza = i.pizza != null ? pizzaSalva(i.pizza) : null;
      if (i.pizza != null && !pizza) continue;
      const opcao = i.opcao != null ? opcaoSalva(i.opcao) : null;
      if (i.opcao != null && !opcao) continue;
      const escolhas = escolhasSalvas(i.escolhas);
      if (!escolhas) continue;
      // Reconstrói pela mesma regra de adicionar(): normaliza e junta duplicatas.
      itens = adicionar(
        itens,
        { id: i.produtoId, nome: i.nome, precoCentavos: i.precoCentavos },
        limitarQuantidade(i.quantidade),
        typeof i.observacao === 'string' ? i.observacao : '',
        adicionaisSalvos(i.adicionais),
        pizza,
        opcao,
        escolhas,
      );
    }
  }
  return itens;
}

/** @returns {Promise<boolean>} */
export function salvarCarrinho(itens, storage) {
  return gravarTexto(CHAVE_STORAGE, JSON.stringify(itens), storage);
}
