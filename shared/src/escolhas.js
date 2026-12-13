/**
 * Outras escolhas do produto (além da escolha que define o preço, `opcoes.js`): grupos com MÍNIMO e
 * MÁXIMO de opções marcadas, cada opção com um ACRÉSCIMO (zero = sem custo). Ex.: "Açúcar" (1 a 1):
 * Com / Sem / Adoçante; "Molhos" (0 a 2): Barbecue + R$ 1, Maionese verde. Decisões do dono
 * (2026-12-13): uma escolha define o preço e as outras somam; cada uma com mínimo e máximo.
 *
 * Preço da unidade = (preço da opção que define o valor, ou o do produto) + Σ acréscimos marcados.
 * Nome do item no pedido = "Suco de Abacaxi (Jarra, Sem açúcar)" (cupom, PDV e relatórios mostram sem
 * mudar). Formato do cardápio: `escolhas: [{ id, titulo, minimo, maximo, itens: [{ id, nome,
 * precoCentavos }] }]` (só os grupos e as opções ativas). Usada pela API, pelo app, pelo PDV e pela
 * retaguarda.
 */
import { PRECO_MAXIMO_CENTAVOS } from './reajuste.js';

export const GRUPOS_MAX = 5;
export const OPCOES_POR_GRUPO_MAX = 15;
export const TITULO_GRUPO_MAX = 30;
export const NOME_OPCAO_ESCOLHA_MAX = 40;

const limpo = (v) => String(v ?? '').trim();
const ativa = (o) => o != null && o.ativo !== false;

/** "Escolha 1", "Escolha 2", "Escolha até 3", "Escolha de 1 a 3" (o selo do grupo no app e no PDV). */
export function textoDaRegra({ minimo, maximo }) {
  if (minimo === maximo) return `Escolha ${maximo}`;
  if (minimo === 0) return `Escolha até ${maximo}`;
  return `Escolha de ${minimo} a ${maximo}`;
}

/** O grupo obriga a marcar (mínimo > 0)? */
export const grupoObrigatorio = (g) => (g?.minimo ?? 0) > 0;

/** Soma dos acréscimos das opções marcadas (`[{ precoCentavos }]`). */
export function somaDasEscolhas(escolhidas = []) {
  return escolhidas.reduce((s, e) => s + (e.precoCentavos ?? 0), 0);
}

/**
 * Nome do item com a opção que define o preço e as escolhas marcadas, na ordem dos grupos:
 * "Suco de Abacaxi (Jarra, Sem açúcar)"; sem nada marcado, só o nome.
 */
export function nomeComEscolhas(nome, opcaoNome = null, escolhasNomes = []) {
  const partes = [opcaoNome, ...escolhasNomes].filter((p) => limpo(p));
  return partes.length ? `${nome} (${partes.join(', ')})` : nome;
}

/** Chave das escolhas marcadas (ids em ordem): itens com escolhas diferentes não se juntam. */
export function chaveDasEscolhas(escolhas = []) {
  return escolhas
    .map((e) => e.opcaoId ?? e.id ?? e)
    .sort((a, b) => a - b)
    .join(',');
}

/** Marca/desmarca uma opção respeitando o máximo do grupo (máximo 1 = troca a marcada). */
export function alternarEscolha(marcadas = [], grupo, opcaoId) {
  const doGrupo = new Set(grupo.itens.map((o) => o.id));
  const noGrupo = marcadas.filter((id) => doGrupo.has(id));
  if (noGrupo.includes(opcaoId)) return marcadas.filter((id) => id !== opcaoId);
  if (grupo.maximo === 1) return [...marcadas.filter((id) => !doGrupo.has(id)), opcaoId];
  if (noGrupo.length >= grupo.maximo) return marcadas;
  return [...marcadas, opcaoId];
}

/** Grupos (do cardápio) cujo mínimo ainda não foi marcado: os que travam o "Adicionar". */
export function gruposPendentes(grupos = [], marcadas = []) {
  const set = new Set(marcadas);
  return grupos.filter((g) => g.itens.filter((o) => set.has(o.id)).length < g.minimo);
}

/**
 * Confere as escolhas marcadas de um item contra o produto do banco (`gruposEscolha`: TODOS os grupos,
 * com `ativo`, `minimo`, `maximo` e as opções com `ativo`). Grupo desativado não conta (nem o mínimo).
 * @param {{ produto: { nome: string, gruposEscolha?: object[] }, escolhidas: number[] }} p
 * @returns {null | { status: number, codigo: string, mensagem: string }}
 */
export function problemaNasEscolhas({ produto, escolhidas = [] }) {
  const grupos = (produto?.gruposEscolha ?? []).filter(ativa);
  const lista = [...escolhidas];
  if (new Set(lista).size !== lista.length) {
    return { status: 422, codigo: 'ESCOLHA_INVALIDA', mensagem: `Escolha repetida em "${produto.nome}".` };
  }
  const deQualGrupo = new Map();
  for (const g of produto?.gruposEscolha ?? []) for (const o of g.opcoes ?? []) deQualGrupo.set(o.id, { grupo: g, opcao: o });
  for (const id of lista) {
    const achada = deQualGrupo.get(id);
    if (!achada) return { status: 422, codigo: 'ESCOLHA_INVALIDA', mensagem: `Escolha que não é de "${produto.nome}".` };
    if (!ativa(achada.grupo) || !ativa(achada.opcao)) {
      return { status: 409, codigo: 'ESCOLHA_INDISPONIVEL', mensagem: `Uma escolha de "${produto.nome}" não está mais disponível. Escolha de novo.` };
    }
  }
  for (const g of grupos) {
    const marcadas = lista.filter((id) => deQualGrupo.get(id)?.grupo === g).length;
    if (marcadas < g.minimo) {
      return { status: 422, codigo: 'ESCOLHA_OBRIGATORIA', mensagem: `${textoDaRegra(g)} em "${g.titulo}" de "${produto.nome}".` };
    }
    if (marcadas > g.maximo) {
      return { status: 422, codigo: 'ESCOLHAS_DEMAIS', mensagem: `No máximo ${g.maximo} em "${g.titulo}" de "${produto.nome}".` };
    }
  }
  return null;
}

/**
 * Cadastro das outras escolhas (retaguarda e JSON de loja nova): `[{ titulo, minimo, maximo, ativo?,
 * itens: [{ nome, precoCentavos (acréscimo, >= 0), ativo? }] }]`. Até 5 grupos; título 1 a 30, sem
 * repetir; 1 a 15 opções, nome 1 a 40 sem repetir no grupo; 0 <= mínimo <= máximo; 1 <= máximo <=
 * opções ativas; acréscimo inteiro de R$ 0,00 a R$ 100.000,00.
 * @returns {{ campo: string, mensagem: string }[]} vazio = válido
 */
export function errosDasEscolhas(grupos) {
  const erros = [];
  if (!Array.isArray(grupos)) return [{ campo: 'escolhas', mensagem: 'Escolhas inválidas' }];
  if (grupos.length > GRUPOS_MAX) erros.push({ campo: 'escolhas', mensagem: `No máximo ${GRUPOS_MAX} escolhas por produto` });
  const titulos = new Set();
  grupos.forEach((g, i) => {
    const campo = `escolhas.${i}`;
    const titulo = limpo(g?.titulo);
    if (!titulo || titulo.length > TITULO_GRUPO_MAX) erros.push({ campo: `${campo}.titulo`, mensagem: `Título da escolha com 1 a ${TITULO_GRUPO_MAX} caracteres` });
    else if (titulos.has(titulo.toLowerCase())) erros.push({ campo: `${campo}.titulo`, mensagem: `Escolha repetida: ${titulo}` });
    titulos.add(titulo.toLowerCase());
    const itens = Array.isArray(g?.itens) ? g.itens : [];
    if (!itens.length || itens.length > OPCOES_POR_GRUPO_MAX) erros.push({ campo: `${campo}.itens`, mensagem: `"${titulo || 'Escolha'}": de 1 a ${OPCOES_POR_GRUPO_MAX} opções` });
    const nomes = new Set();
    itens.forEach((o, j) => {
      const nome = limpo(o?.nome);
      if (!nome || nome.length > NOME_OPCAO_ESCOLHA_MAX) erros.push({ campo: `${campo}.itens.${j}.nome`, mensagem: `Nome da opção com 1 a ${NOME_OPCAO_ESCOLHA_MAX} caracteres` });
      else if (nomes.has(nome.toLowerCase())) erros.push({ campo: `${campo}.itens.${j}.nome`, mensagem: `Opção repetida em "${titulo}": ${nome}` });
      nomes.add(nome.toLowerCase());
      if (!Number.isInteger(o?.precoCentavos) || o.precoCentavos < 0 || o.precoCentavos > PRECO_MAXIMO_CENTAVOS) {
        erros.push({ campo: `${campo}.itens.${j}.precoCentavos`, mensagem: `Acréscimo de "${nome || 'opção'}" inválido` });
      }
    });
    const ativas = itens.filter(ativa).length;
    const { minimo, maximo } = g ?? {};
    if (!Number.isInteger(minimo) || !Number.isInteger(maximo) || minimo < 0 || maximo < 1 || minimo > maximo) {
      erros.push({ campo: `${campo}.maximo`, mensagem: `"${titulo || 'Escolha'}": mínimo de 0 para cima, máximo de 1 para cima e o mínimo não passa do máximo` });
    } else if (g.ativo !== false && maximo > ativas) {
      erros.push({ campo: `${campo}.maximo`, mensagem: `"${titulo || 'Escolha'}": o máximo (${maximo}) passa das opções ativas (${ativas})` });
    }
  });
  return erros;
}
