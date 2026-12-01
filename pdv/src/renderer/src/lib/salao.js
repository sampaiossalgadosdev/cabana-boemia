import { agruparItens } from '@restaurante/shared/itens';
import { itemComPagamento } from '@restaurante/shared/recebimento';
import { motivoDoBloqueio } from './insumos.js';

/**
 * Salão: comandas abertas, busca pelo nome, tempo aberta e teclado de peso.
 * Lógica pura (testada com node:test). Os valores aqui são só para mostrar:
 * o preço e o total oficiais saem da API.
 */

/** Peso máximo aceito pela API (gramas). */
export const PESO_MAX_GRAMAS = 5000;
const DIGITOS_PESO = String(PESO_MAX_GRAMAS).length;

/** "João  da Silva" → "joao da silva" (sem acento, minúsculo, espaços simples). */
export const normalizarBusca = (t) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Comandas cujo nome (ou mesa) contém a busca, ignorando acento e maiúsculas.
 * Busca vazia devolve todas.
 */
export function filtrarComandas(comandas, busca) {
  const termo = normalizarBusca(busca);
  if (!termo) return comandas;
  return comandas.filter(
    (c) => normalizarBusca(c.nomeCliente).includes(termo) || normalizarBusca(c.mesaRotulo).includes(termo),
  );
}

/** Insere/atualiza a comanda vinda da API ou do socket; sai se não estiver mais aberta. */
export function aplicarComanda(lista, comanda) {
  if (comanda?.canal !== 'SALAO') return lista;
  const sem = lista.filter((c) => c.id !== comanda.id);
  if (comanda.status !== 'ABERTO') return sem;
  return [...sem, comanda].sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)) || a.id - b.id);
}

/** Há quanto tempo a comanda está aberta: "agora", "12 min", "1 h 05". */
export function tempoAberta(criadoEm, agora = new Date()) {
  const min = Math.max(0, Math.floor((agora.getTime() - new Date(criadoEm).getTime()) / 60_000));
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/** Itens lançados na comanda (unidades; prato por kg conta 1). */
/**
 * Unidades que ainda não foram para a cozinha (prato por kg conta 1). Item sem o campo
 * (API anterior ao envio à cozinha) conta como enviado.
 * @param {{ quantidade: number, pesoGramas?: number | null, enviadoCozinha?: boolean }[]} itens
 */
export const unidadesAEnviar = (itens) =>
  (itens ?? []).filter((i) => i.enviadoCozinha === false).reduce((s, i) => s + (i.pesoGramas ? 1 : i.quantidade), 0);

/** Unidades de uma linha da tela (saída de agruparItens) que ainda não foram para a cozinha. */
export function aEnviarDaLinha(linha, itens) {
  const ids = new Set(linha.ids);
  return unidadesAEnviar((itens ?? []).filter((i) => ids.has(i.id)));
}

/** "Enviar 3 itens à cozinha?" / "Enviar 1 item à cozinha?" */
export const perguntaDoEnvio = (n) => `Enviar ${n} ${n === 1 ? 'item' : 'itens'} à cozinha?`;

/**
 * Rótulo de um documento do "Reimprimir" da comanda: "1º envio · Lanche · 2 itens",
 * "2º envio (adicional) · Pastel · 1 item", "Conta", "Pré-conta".
 * @param {{ tipo: string, envio?: number | null, adicional?: boolean, ilha?: { nome: string } | null, quantidade?: number | null }} doc
 */
export function rotuloDoDocumento(doc) {
  if (doc.tipo === 'CONTA') return 'Conta';
  if (doc.tipo === 'PRE_CONTA') return 'Pré-conta';
  const n = doc.quantidade ?? 0;
  const envio = `${doc.envio}º envio${doc.adicional ? ' (adicional)' : ''}`;
  return `${envio} · ${doc.ilha?.nome ?? 'Cozinha'} · ${n} ${n === 1 ? 'item' : 'itens'}`;
}

/** Aviso depois de mandar reimprimir. */
export const mensagemDaReimpressao = (doc) =>
  doc.tipo === 'ORDEM_PRODUCAO'
    ? `Ordem de produção enviada para a ilha ${doc.ilha?.nome ?? 'Cozinha'}.`
    : `${rotuloDoDocumento(doc)} enviada para a impressora.`;

/** "3 a enviar" (rótulo do botão e do cartão da comanda). */
export const textoAEnviar = (n) => `${n} a enviar`;

export const contarItens = (comanda) => (comanda?.itens ?? []).reduce((s, i) => s + (i.pesoGramas ? 1 : i.quantidade), 0);

/**
 * Teclado numérico do peso: devolve o novo texto (só dígitos, sem zero à
 * esquerda, no máximo PESO_MAX_GRAMAS). Tecla inválida não muda nada.
 * @param {string} atual
 * @param {string} tecla '0'–'9' | 'apagar' | 'limpar'
 */
export function teclarPeso(atual, tecla) {
  const texto = String(atual ?? '');
  if (tecla === 'limpar') return '';
  if (tecla === 'apagar') return texto.slice(0, -1);
  if (!/^\d$/.test(tecla)) return texto;
  if (texto === '' && tecla === '0') return texto;
  const novo = texto + tecla;
  if (novo.length > DIGITOS_PESO || Number(novo) > PESO_MAX_GRAMAS) return texto;
  return novo;
}

/** Texto do teclado → gramas (Int) ou null se vazio/zero. */
export function lerGramas(texto) {
  const n = Number.parseInt(String(texto ?? ''), 10);
  return Number.isInteger(n) && n > 0 && n <= PESO_MAX_GRAMAS ? n : null;
}

/** Mesma conta da API: round(preço do quilo × gramas / 1000). */
export const valorPorPeso = (precoKgCentavos, gramas) => Math.round((precoKgCentavos * gramas) / 1000);

/**
 * O × de uma linha agrupada ("4× Refrigerante Lata") remove UMA unidade: o
 * ItemPedido mais recente da linha (cada toque é um item no banco).
 * @param {{ ids: number[] }} linha saída de agruparItens
 */
export const idParaRemover = (linha) => linha.ids.at(-1);

// ───────── Busca de produtos na comanda ─────────

/**
 * Produtos do turno na tela (todas as categorias + prato por kg) que batem
 * com a busca: pelo código (id) ou por qualquer parte do nome, sem acento e
 * sem diferenciar maiúsculas. Ordem: código exato, código que começa com o
 * termo, nome que começa, nome que contém; empate em ordem alfabética.
 * Busca vazia = [] (a tela volta às categorias).
 * @param {{ categorias?: { nome: string, produtos: object[] }[], porKg?: object[] } | null} cardapio
 * @returns {Array<object & { porKg: boolean, categoria: string | null }>}
 */
export function filtrarProdutos(cardapio, busca) {
  const termo = normalizarBusca(busca);
  if (!termo) return [];
  const todos = [
    ...(cardapio?.porKg ?? []).map((p) => ({ ...p, porKg: true, categoria: null })),
    ...(cardapio?.categorias ?? []).flatMap((c) => c.produtos.map((p) => ({ ...p, porKg: false, categoria: c.nome }))),
  ];
  const numero = /^\d+$/.test(termo);
  const pontos = (p) => {
    if (numero && String(p.id) === termo) return 0;
    if (numero && String(p.id).startsWith(termo)) return 1;
    const nome = normalizarBusca(p.nome);
    if (nome.startsWith(termo)) return 2;
    if (nome.includes(termo)) return 3;
    return null;
  };
  return todos
    .map((p) => ({ p, n: pontos(p) }))
    .filter((x) => x.n != null)
    .sort((a, b) => a.n - b.n || a.p.nome.localeCompare(b.p.nome, 'pt-BR'))
    .map((x) => x.p);
}

/**
 * Botão de produto na comanda: esgotado ou bloqueado por insumo do dia = desabilitado. O
 * bloqueado traz o motivo ("Falta informar: Pão de lanche"); a API recusa o lançamento dele.
 */
export function estadoNaComanda(produto) {
  const bloqueio = motivoDoBloqueio(produto);
  if (bloqueio) return { desabilitado: true, selo: 'Bloqueado', bloqueio };
  if (produto.esgotado) return { desabilitado: true, selo: 'Esgotado', bloqueio: null };
  return { desabilitado: false, selo: null, bloqueio: null };
}

/** O Enter da busca lança o primeiro resultado que não está esgotado nem bloqueado (ou nada). */
export const primeiroLancavel = (resultados) => resultados.find((p) => !estadoNaComanda(p).desabilitado) ?? null;

/**
 * Letra/número digitado fora de um campo (comanda aberta) vai para a busca.
 * Atalho com Ctrl/Alt/Meta, teclas especiais e espaço não contam.
 * @param {{ key: string, ctrlKey?: boolean, altKey?: boolean, metaKey?: boolean }} e
 */
export function teclaVaiParaBusca(e) {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  return typeof e.key === 'string' && e.key.length === 1 && e.key.trim() !== '';
}

// ───────── Menu do item (linha agrupada) ─────────

/** Até onde vai o campo "Alterar quantidade" (o mesmo limite da API). */
export const QUANTIDADE_MAX_LINHA = 99;

/**
 * Ids das ÚLTIMAS `unidades` unidades da linha (as que saem para formar a
 * linha com a observação). Cada toque é um item de 1; um item lançado com
 * várias unidades vai inteiro.
 * @param {{ ids: number[] }} linha saída de agruparItens
 * @param {number} unidades
 * @param {{ id: number, quantidade: number }[]} itens itens da comanda
 */
export function idsDasUnidades(linha, unidades, itens) {
  const qtd = new Map(itens.map((i) => [i.id, i.quantidade]));
  const ids = [];
  let soma = 0;
  for (const id of [...linha.ids].reverse()) {
    if (soma >= unidades) break;
    ids.push(id);
    soma += qtd.get(id) ?? 1;
  }
  return ids.reverse();
}

/**
 * Texto do campo de unidades/quantidade → inteiro entre `min` e `max`, ou um erro.
 * @returns {{ valor: number | null, erro: string | null }}
 */
export function lerInteiro(texto, { min, max }) {
  const t = String(texto ?? '').trim();
  if (!/^\d+$/.test(t)) return { valor: null, erro: 'Use só números' };
  const n = Number(t);
  if (n < min || n > max) return { valor: null, erro: `De ${min} a ${max}` };
  return { valor: n, erro: null };
}

/**
 * Adicionais ativos do produto no cardápio carregado (`[{ id, nome, precoCentavos }]`),
 * procurando em todas as categorias. Produto fora do turno carregado = null (não se sabe).
 */
export function adicionaisDoProduto(cardapio, produtoId) {
  for (const c of cardapio?.categorias ?? []) {
    const p = c.produtos.find((x) => x.id === produtoId);
    if (p) return p.adicionais ?? [];
  }
  return null;
}

/**
 * Opções do botão direito numa linha da comanda (e do item do delivery). Prato por kg não altera
 * quantidade (é o peso) nem tem adicionais. "Adicionais" aparece quando o produto oferece algum
 * (`comAdicionais`) ou a linha já tem (para tirar). Só no salão (`salao`): "Dividir em partes…"
 * (uma unidade não paga) e "Desfazer divisão"; linha paga (ou dividida com parte paga) = nenhuma
 * opção ("Item já pago."); dividida sem parte paga = observação, desfazer a divisão e remover.
 * @returns {{ id: string, rotulo: string, perigo?: boolean }[]}
 */
export function opcoesDoItem(linha, { comAdicionais = false, salao = false } = {}) {
  if (salao && itemComPagamento(linha)) return [];
  const opcoes = [{ id: 'observacao', rotulo: linha.observacao ? 'Editar observação' : 'Adicionar observação' }];
  if (salao && linha.partes?.length) {
    opcoes.push({ id: 'desfazerDivisao', rotulo: 'Desfazer divisão' });
    opcoes.push({ id: 'remover', rotulo: 'Remover item', perigo: true });
    return opcoes;
  }
  if (!linha.pesoGramas && (comAdicionais || linha.adicionais?.length)) opcoes.push({ id: 'adicionais', rotulo: 'Adicionais' });
  if (!linha.pesoGramas) opcoes.push({ id: 'quantidade', rotulo: 'Alterar quantidade' });
  if (salao && (linha.totalCentavos ?? 0) > 0) opcoes.push({ id: 'dividir', rotulo: 'Dividir em partes…' });
  opcoes.push({ id: 'remover', rotulo: 'Remover item', perigo: true });
  return opcoes;
}

// ───────── Pagamento na comanda (receber por item) ─────────

/**
 * Parte da chave de agrupamento da comanda: unidade paga não se junta com a não paga, a
 * dividida fica sozinha e o lançado pelo app do garçom não se junta com o do balcão nem com o de
 * outro garçom (a ordem de produção e o cupom continuam com a chave padrão).
 */
export const extraDaComanda = (i) => {
  const pagamento = i.partes?.length ? `d${i.id}` : itemComPagamento(i) ? 'pago' : '';
  return i.origemLancamento === 'GARCOM' ? `${pagamento}|g:${i.lancadoPor ?? ''}` : pagamento;
};

/** Selo da linha lançada pelo app do garçom ("📱 Ana"); null = lançada no PDV. */
export const seloDoGarcom = (linha) => (linha.origemLancamento === 'GARCOM' ? `📱 ${linha.lancadoPor ?? 'Garçom'}` : null);

/** Quem abriu a comanda, no cartão da grade ("por Ana"); vazio se não se sabe. */
export const textoAbertaPor = (comanda) => (comanda.abertaPor ? ` · por ${comanda.abertaPor}` : '');

/** Linhas da comanda na tela (agrupadas, com pago/dividido à parte). */
export const linhasDaComanda = (itens) => agruparItens(itens ?? [], { extra: extraDaComanda });

/**
 * Selo da linha na comanda: "Pago", "Dividida em 3", "Dividida em 3 · 1 paga" ou null.
 * @param {{ recebimentoId?: number | null, partes?: { recebimentoId?: number | null }[] }} linha
 */
export function seloDePagamento(linha) {
  if (linha.recebimentoId != null) return 'Pago';
  const partes = linha.partes ?? [];
  if (!partes.length) return null;
  const pagas = partes.filter((pt) => pt.recebimentoId != null).length;
  if (pagas === partes.length) return 'Pago';
  return `Dividida em ${partes.length}${pagas ? ` · ${pagas} ${pagas === 1 ? 'paga' : 'pagas'}` : ''}`;
}

/** A unidade que "Dividir em partes…" divide: a mais recente da linha (como o ×). */
export const idParaDividir = (linha) => linha.ids.at(-1);

/**
 * "← Voltar" e Esc na comanda (o mesmo caminho): com unidades ainda não enviadas à cozinha,
 * pergunta antes ("Enviar N itens à cozinha?"); sem, volta direto para a grade.
 * @returns {'perguntar' | 'sair'}
 */
export const acaoAoVoltar = (aEnviar) => (aEnviar > 0 ? 'perguntar' : 'sair');
