/**
 * Opções do produto: UMA escolha obrigatória, com preço por opção (ex.: suco "Tamanho": Copo
 * R$ 10,00 / Jarra R$ 20,00; Fanta 2L "Sabor": Laranja / Uva, mesmo preço). O preço do item é o da
 * opção escolhida (sempre o do banco); o card mostra a faixa ("R$ 10,00 a R$ 20,00") e o nome do
 * item no pedido leva a opção ("Suco de Abacaxi (Jarra)"), então cupom, PDV e relatórios mostram
 * sem mudar. O produto guarda em `precoCentavos` o MENOR preço das opções ativas (apps antigos).
 *
 * Formato do cardápio: `opcoes: { titulo, itens: [{ id, nome, precoCentavos }] } | null`.
 * Usada pela API, pelo app, pelo PDV e pela retaguarda.
 */
import { faixaDePreco, textoDaFaixa } from './pizza.js';
import { PRECO_MAXIMO_CENTAVOS } from './reajuste.js';

export const OPCOES_MAX = 10;
export const NOME_OPCAO_MAX = 40;
export const TITULO_OPCOES_MAX = 30;

const ativa = (o) => o != null && o.ativo !== false;
const limpo = (v) => String(v ?? '').trim();

/** Opções ativas, na ordem do dono (`ordem`, depois a ordem da lista). */
export function opcoesAtivas(opcoes = []) {
  return opcoes.filter(ativa);
}

/** O produto (formato do cardápio) pede a escolha? */
export function temOpcoes(produto) {
  return Boolean(produto?.opcoes?.itens?.length);
}

/** `{ minCentavos, maxCentavos }` das opções ativas; null sem opção. */
export function faixaDasOpcoes(itens = []) {
  return faixaDePreco(opcoesAtivas(itens));
}

/** "R$ 10,00 a R$ 20,00" (um preço só quando todas custam igual); null sem opção. */
export function textoDaFaixaDasOpcoes(itens = []) {
  return textoDaFaixa(faixaDasOpcoes(itens));
}

/** Menor preço das opções ativas (vai para `Produto.precoCentavos`); null sem opção ativa. */
export function precoMinimoDasOpcoes(itens = []) {
  return faixaDasOpcoes(itens)?.minCentavos ?? null;
}

/** Nome do item no pedido: "Suco de Abacaxi (Jarra)". */
export function nomeComOpcao(nome, opcaoNome) {
  return opcaoNome ? `${nome} (${opcaoNome})` : nome;
}

/**
 * Confere a opção escolhida de um item contra o produto do banco (`opcoes` = TODAS as opções do
 * produto, com `ativo`; `tituloOpcoes` = o título; sem título = produto sem opções).
 * @returns {null | { status: number, codigo: string, mensagem: string }}
 */
export function problemaNaOpcao({ produto, opcaoId }) {
  const titulo = limpo(produto?.tituloOpcoes);
  const ativas = titulo ? opcoesAtivas(produto?.opcoes ?? []) : [];
  if (!titulo) {
    if (opcaoId == null) return null;
    return { status: 422, codigo: 'OPCAO_INVALIDA', mensagem: `"${produto.nome}" não tem opções para escolher.` };
  }
  if (!ativas.length) {
    return { status: 409, codigo: 'OPCAO_INDISPONIVEL', mensagem: `"${produto.nome}" está indisponível agora.` };
  }
  if (opcaoId == null) {
    return { status: 422, codigo: 'OPCAO_OBRIGATORIA', mensagem: `Escolha ${titulo.toLowerCase()} de "${produto.nome}".` };
  }
  if (!ativas.some((o) => o.id === opcaoId)) {
    return { status: 409, codigo: 'OPCAO_INDISPONIVEL', mensagem: `A opção escolhida de "${produto.nome}" não está mais disponível. Escolha de novo.` };
  }
  return null;
}

/**
 * Cadastro das opções (retaguarda e JSON de loja nova): `{ titulo, itens: [{ nome, precoCentavos,
 * ativo? }] }`. Título 1 a 30; 1 a 10 opções; nome 1 a 40 sem repetir (sem diferenciar maiúsculas);
 * preço inteiro de R$ 0,01 a R$ 100.000,00; pelo menos uma ativa.
 * @returns {{ campo: string, mensagem: string }[]} vazio = válido
 */
export function errosDasOpcoes(opcoes) {
  const erros = [];
  const titulo = limpo(opcoes?.titulo);
  if (!titulo) erros.push({ campo: 'opcoes.titulo', mensagem: 'Informe o título da escolha (ex.: Tamanho)' });
  else if (titulo.length > TITULO_OPCOES_MAX) erros.push({ campo: 'opcoes.titulo', mensagem: `Título com até ${TITULO_OPCOES_MAX} caracteres` });
  const itens = Array.isArray(opcoes?.itens) ? opcoes.itens : [];
  if (!itens.length) erros.push({ campo: 'opcoes.itens', mensagem: 'Cadastre pelo menos uma opção' });
  if (itens.length > OPCOES_MAX) erros.push({ campo: 'opcoes.itens', mensagem: `No máximo ${OPCOES_MAX} opções` });
  const vistos = new Set();
  itens.forEach((o, i) => {
    const nome = limpo(o?.nome);
    if (!nome || nome.length > NOME_OPCAO_MAX) erros.push({ campo: `opcoes.itens.${i}.nome`, mensagem: `Nome da opção com 1 a ${NOME_OPCAO_MAX} caracteres` });
    else if (vistos.has(nome.toLowerCase())) erros.push({ campo: `opcoes.itens.${i}.nome`, mensagem: `Opção repetida: ${nome}` });
    vistos.add(nome.toLowerCase());
    const preco = o?.precoCentavos;
    if (!Number.isInteger(preco) || preco <= 0 || preco > PRECO_MAXIMO_CENTAVOS) {
      erros.push({ campo: `opcoes.itens.${i}.precoCentavos`, mensagem: `Preço de "${nome || 'opção'}" inválido` });
    }
  });
  if (itens.length && !itens.some(ativa)) erros.push({ campo: 'opcoes.itens', mensagem: 'Deixe pelo menos uma opção ativa' });
  return erros;
}
