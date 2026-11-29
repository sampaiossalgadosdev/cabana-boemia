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
 */
import { chaveDosAdicionais, normalizarAdicionais, valorDaLinha } from '@restaurante/shared/adicionais';
import { formatarPreco } from './dinheiro.js';
import { lerTexto, gravarTexto } from './armazenamento.js';

// Prefixo do app (não do site).
export const CHAVE_STORAGE = 'delivery-abatia:carrinho:v1';
export const OBSERVACAO_MAX = 140;
export const QUANTIDADE_MAX = 20;

export function normalizarObservacao(texto = '') {
  return String(texto).replace(/\s+/g, ' ').trim().slice(0, OBSERVACAO_MAX);
}

export function idLinha(produtoId, observacao, adicionais = []) {
  const chave = chaveDosAdicionais(adicionais);
  return `${produtoId}:${normalizarObservacao(observacao).toLocaleLowerCase('pt-BR')}${chave ? `|${chave}` : ''}`;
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

/** @param {{ id: number, nome: string, precoCentavos: number }} produto */
export function adicionar(itens, produto, quantidade = 1, observacao = '', adicionais = []) {
  const obs = normalizarObservacao(observacao);
  const ads = adicionaisDaLinha(adicionais);
  const id = idLinha(produto.id, obs, ads);
  if (itens.some((i) => i.id === id)) {
    return itens.map((i) =>
      i.id === id
        ? {
            ...i,
            nome: produto.nome,
            precoCentavos: produto.precoCentavos,
            adicionais: ads,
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
    },
  ];
}

/**
 * Muda quantidade, observação e (se vierem) os adicionais de uma linha. Se a
 * linha nova coincidir com outra do mesmo produto, as duas se juntam.
 * `adicionais` ausente = mantém os da linha.
 */
export function editar(itens, id, { quantidade, observacao, adicionais }) {
  const atual = itens.find((i) => i.id === id);
  if (!atual) return itens;
  const obs = normalizarObservacao(observacao);
  const ads = adicionais === undefined ? (atual.adicionais ?? []) : adicionaisDaLinha(adicionais);
  const novoId = idLinha(atual.produtoId, obs, ads);
  const qtd = limitarQuantidade(quantidade);

  if (novoId !== id && itens.some((i) => i.id === novoId)) {
    return itens
      .filter((i) => i.id !== id)
      .map((i) => (i.id === novoId ? { ...i, quantidade: limitarQuantidade(i.quantidade + qtd) } : i));
  }
  return itens.map((i) => (i.id === id ? { ...i, id: novoId, observacao: obs, adicionais: ads, quantidade: qtd } : i));
}

export function remover(itens, id) {
  return itens.filter((i) => i.id !== id);
}

/** (preço + adicionais de uma unidade) × quantidade. */
export const subtotal = (item) => valorDaLinha(item.precoCentavos, item.quantidade, item.adicionais);
export const totalCentavos = (itens) => itens.reduce((s, i) => s + subtotal(i), 0);
export const totalItens = (itens) => itens.reduce((s, i) => s + i.quantidade, 0);

/** Junta linhas que ficaram iguais (mesmo id) depois de uma mudança. */
function juntarRepetidas(itens) {
  return itens.reduce(
    (acc, i) =>
      adicionar(acc, { id: i.produtoId, nome: i.nome, precoCentavos: i.precoCentavos }, i.quantidade, i.observacao, i.adicionais),
    [],
  );
}

/**
 * Confronta o carrinho com o cardápio recém-buscado: tira o que sumiu e
 * atualiza nome/preço do produto e dos adicionais (adicional desativado ou
 * tirado do produto sai da linha). Só chamar com uma resposta bem-sucedida da API.
 * @returns {{ itens: any[], removidos: string[], precosAlterados: { nome: string, de: number, para: number }[],
 *   adicionaisRemovidos: { nome: string, produto: string }[], mudou: boolean }}
 */
export function conciliar(itens, categorias) {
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
    if (p.precoCentavos !== item.precoCentavos) {
      precos.set(p.nome, { nome: p.nome, de: item.precoCentavos, para: p.precoCentavos });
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
    novos.push(
      p.nome === item.nome && p.precoCentavos === item.precoCentavos && adicionaisIguais
        ? item
        : {
            ...item,
            nome: p.nome,
            precoCentavos: p.precoCentavos,
            adicionais,
            id: idLinha(item.produtoId, item.observacao, adicionais),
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
      // Reconstrói pela mesma regra de adicionar(): normaliza e junta duplicatas.
      itens = adicionar(
        itens,
        { id: i.produtoId, nome: i.nome, precoCentavos: i.precoCentavos },
        limitarQuantidade(i.quantidade),
        typeof i.observacao === 'string' ? i.observacao : '',
        adicionaisSalvos(i.adicionais),
      );
    }
  }
  return itens;
}

/** @returns {Promise<boolean>} */
export function salvarCarrinho(itens, storage) {
  return gravarTexto(CHAVE_STORAGE, JSON.stringify(itens), storage);
}
