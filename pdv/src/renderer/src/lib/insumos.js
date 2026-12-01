/**
 * Insumos do dia no PDV (lógica pura, testada): janela de informe, faixa de aviso e bloqueio
 * dos produtos. A regra é da API (`GET /equipe/insumos/pendentes`, `POST /equipe/insumos/informes`
 * e `bloqueado`/`bloqueadoPorInsumo` no cardápio); aqui só se monta a tela.
 *
 * - Janela "pendência" (abre sozinha): só os insumos pendentes, todos obrigatórios.
 * - Janela "atualizar" (botão "Atualizar estoque"): todos os insumos marcados, os pendentes
 *   primeiro; linha em branco é ignorada, basta uma preenchida; linha pela metade trava.
 */

export const TIPOS = [
  { valor: 'SUBSTITUIR', rotulo: 'Substituir (contagem do que tem)' },
  { valor: 'SOMAR', rotulo: 'Somar (chegou mais)' },
];
export const QUANTIDADE_MAX = 1_000_000;

/** Lista "a, b e c". */
export const listaDeNomes = (nomes) =>
  nomes.length <= 1 ? (nomes[0] ?? '') : `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}`;

/** Quantidade digitada: só número inteiro (0 a 1.000.000); vazio = null; inválido = NaN. */
export function lerQuantidade(texto) {
  const t = String(texto ?? '').trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return NaN;
  const n = Number(t);
  return n > QUANTIDADE_MAX ? NaN : n;
}

/** Estoque depois do informe (a mesma conta da API). */
export function estoquePrevisto(estoque, tipo, quantidade) {
  if (!Number.isInteger(quantidade)) return null;
  if (tipo === 'SUBSTITUIR') return quantidade;
  if (tipo === 'SOMAR') return estoque + quantidade;
  return null;
}

/**
 * Linhas da janela. Pendência: os pendentes (com os produtos bloqueados). Atualizar: todos os
 * marcados, pendentes primeiro (cada grupo em ordem de nome, como a API manda).
 * @param {{ pendentes?: object[], marcados?: object[] } | null} situacao
 * @param {'pendencia' | 'atualizar'} modo
 * @returns {{ id: number, nome: string, estoque: number, pendente: boolean, produtos: { id: number, nome: string }[] }[]}
 */
export function linhasDaJanela(situacao, modo) {
  const pendentes = situacao?.pendentes ?? [];
  const daPendencia = (p) => ({ id: p.id, nome: p.nome, estoque: p.estoque, pendente: true, produtos: p.produtos ?? [] });
  if (modo === 'pendencia') return pendentes.map(daPendencia);
  const porId = new Map(pendentes.map((p) => [p.id, p]));
  const marcados = situacao?.marcados ?? [];
  const linhas = marcados.map((m) =>
    porId.has(m.id) ? daPendencia({ ...porId.get(m.id), estoque: m.estoque }) : { id: m.id, nome: m.nome, estoque: m.estoque, pendente: false, produtos: [] },
  );
  // Pendente que (ainda) não veio nos marcados (API antiga): entra assim mesmo.
  for (const p of pendentes) if (!marcados.some((m) => m.id === p.id)) linhas.push(daPendencia(p));
  return [...linhas.filter((l) => l.pendente), ...linhas.filter((l) => !l.pendente)];
}

/**
 * Situação de cada linha e o que vai para a API.
 * @param {{ id: number }[]} linhas
 * @param {Record<number, { tipo?: string, quantidade?: string }>} valores
 * @param {'pendencia' | 'atualizar'} modo
 * @returns {{ pode: boolean, motivo: string, incompletas: number[], informes: { insumoId: number, tipo: string, quantidade: number }[] }}
 */
export function avaliarInformes(linhas, valores, modo) {
  const incompletas = [];
  const informes = [];
  let vazias = 0;
  for (const l of linhas) {
    const v = valores?.[l.id] ?? {};
    const tipo = TIPOS.some((t) => t.valor === v.tipo) ? v.tipo : null;
    const quantidade = lerQuantidade(v.quantidade);
    if (!tipo && quantidade === null) {
      vazias += 1;
      if (modo === 'pendencia') incompletas.push(l.id);
    } else if (!tipo || !Number.isInteger(quantidade)) {
      incompletas.push(l.id);
    } else {
      informes.push({ insumoId: l.id, tipo, quantidade });
    }
  }
  let motivo = '';
  if (!linhas.length) motivo = 'Nenhum insumo para informar.';
  else if (modo === 'pendencia' && incompletas.length) motivo = 'Escolha substituir ou somar e digite a quantidade em todos os insumos.';
  else if (incompletas.length) motivo = 'Complete as linhas destacadas (tipo e quantidade) ou deixe-as em branco.';
  else if (!informes.length) motivo = vazias ? 'Preencha pelo menos um insumo.' : 'Nenhum insumo para informar.';
  return { pode: !motivo, motivo, incompletas, informes };
}

/** Texto da faixa, um por insumo pendente. */
export function textosDaFaixa(pendentes) {
  return (pendentes ?? []).map((p) => {
    const produtos = (p.produtos ?? []).map((x) => x.nome);
    const bloqueados = produtos.length === 1 ? 'bloqueado' : 'bloqueados';
    return produtos.length
      ? `${p.nome} não informado: ${listaDeNomes(produtos)} ${bloqueados} no app e no PDV`
      : `${p.nome} não informado`;
  });
}

/**
 * A janela abre sozinha quando aparece um insumo pendente que ainda não estava na lista vista.
 * `vistos` vira a lista de agora: um insumo que sai (informado) e volta (outro dia) abre de novo.
 * @param {Set<number>} vistos ids pendentes da última consulta
 * @returns {{ abrir: boolean, vistos: Set<number> }}
 */
export function conferirNovasPendencias(vistos, pendentes) {
  const ids = (pendentes ?? []).map((p) => p.id);
  return { abrir: ids.some((id) => !vistos.has(id)), vistos: new Set(ids) };
}

/** Motivo do bloqueio do produto do cardápio da equipe ("Falta informar: Pão de lanche") ou null. */
export function motivoDoBloqueio(produto) {
  if (!produto?.bloqueado) return null;
  const nomes = (produto.bloqueadoPorInsumo ?? []).map((i) => i.nome);
  return nomes.length ? `Falta informar: ${listaDeNomes(nomes)}` : 'Falta informar o estoque de hoje';
}

/**
 * Linhas do novo pedido com produto bloqueado agora (pelo cardápio carregado).
 * @param {{ chave: string, produtoId: number }[]} linhas
 * @param {Map<number, object>} produtosPorId
 * @returns {Map<string, string>} chave da linha → texto "Bloqueado · falta informar X"
 */
export function linhasBloqueadas(linhas, produtosPorId) {
  const r = new Map();
  for (const l of linhas) {
    const p = produtosPorId.get(l.produtoId);
    if (!p?.bloqueado) continue;
    const nomes = (p.bloqueadoPorInsumo ?? []).map((i) => i.nome);
    r.set(l.chave, `Bloqueado · falta informar ${nomes.length ? listaDeNomes(nomes) : 'o estoque de hoje'}`);
  }
  return r;
}

/**
 * Explicação do "Lançar" desabilitado (null = pode lançar).
 * @param {Map<string, string>} bloqueadas de linhasBloqueadas
 */
export function avisoDoLancar(linhas, bloqueadas) {
  if (!bloqueadas?.size) return null;
  const nomes = [...new Set(linhas.filter((l) => bloqueadas.has(l.chave)).map((l) => l.nome))];
  return `Remova ${nomes.length === 1 ? 'o item bloqueado' : 'os itens bloqueados'} para lançar (${listaDeNomes(nomes)}): falta informar o estoque de hoje.`;
}
