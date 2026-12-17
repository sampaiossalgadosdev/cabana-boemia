/**
 * Produtos e cardápio do dia (retaguarda).
 *
 * - Não se exclui produto (itens de pedido apontam para ele): desativa-se.
 * - O saldo (`estoque`) NÃO é editado aqui: só Entrada/Ajuste do estoque e as
 *   vendas mexem nele (CLAUDE.md › Estoque). Ligar `controlaEstoque` num
 *   produto sem saldo começa em 0; desligar mantém o número (só deixa de valer).
 * - `POR_KG` não controla estoque nem consome insumos, nem tem adicionais.
 * - Adicionais (`adicionalIds`): troca a lista inteira; ausente no PUT = não mexe.
 * - Opções (`opcoes`: escolha obrigatória com preço por opção): troca a lista; ausente = não mexe.
 *   O `precoCentavos` do produto vira o menor preço das opções ativas. Opção já vendida nunca é
 *   apagada (o item do pedido aponta para ela): sai da lista = desativada.
 * - Outras escolhas (`escolhas`: grupos com mínimo, máximo e acréscimo por opção): troca a lista;
 *   ausente = não mexe. Opção já vendida sai da lista = desativada (grupo também).
 * - Toda mudança avisa o PDV (`cardapio:atualizado`) depois do commit.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp, ehDuplicado } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as produtoRepo from '../repositories/produto.repository.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import * as adicionalRepo from '../repositories/adicional.repository.js';
import { calcularTurnoAtivo, calcularProximaAbertura } from './turno.service.js';
import { temSaldo } from './publico.service.js';
import { OPCOES_TRANSACAO } from './pedido.service.js';
import { conferirIlhaDoProduto } from './ilha.service.js';
import { ehImagemPropria } from './identidade.service.js';
import * as imagemRepo from '../repositories/imagem.repository.js';
import * as catalogoImagemService from './catalogoImagem.service.js';
import { errosDasOpcoes, precoMinimoDasOpcoes } from '@restaurante/shared/opcoes';
import { errosDasEscolhas } from '@restaurante/shared/escolhas';

const naoEncontrado = () => new ErroHttp(404, 'Produto não encontrado', { codigo: 'NAO_ENCONTRADO' });
const invalido = (mensagem, codigo) => new ErroHttp(422, mensagem, { codigo });

/** Formato da retaguarda: turnos e insumos achatados. */
export function produtoPublico(p) {
  return {
    id: p.id,
    nome: p.nome,
    descricao: p.descricao,
    categoria: p.categoria,
    tipoPreco: p.tipoPreco,
    precoCentavos: p.precoCentavos,
    ativo: p.ativo,
    disponivelHoje: p.disponivelHoje,
    vendidoNoSite: p.vendidoNoSite,
    sugerirNaSacola: p.sugerirNaSacola,
    imagemUrl: p.imagemUrl,
    // Ilha de impressão própria (null = segue a da categoria, ou a padrão).
    ilhaId: p.ilhaId ?? null,
    // Pizza: SALGADA | DOCE (sabor) | MONTAR ("Monte sua pizza"); null = produto comum.
    pizza: p.pizza ?? null,
    controlaEstoque: p.controlaEstoque,
    estoque: p.estoque,
    estoqueMinimo: p.estoqueMinimo,
    ordem: p.ordem,
    turnos: p.turnos.map((t) => t.turno),
    insumos: p.insumos.map((pi) => ({ insumoId: pi.insumo.id, nome: pi.insumo.nome, quantidade: pi.quantidade })),
    // Opções (escolha obrigatória), inclusive as desativadas; null = sem opções.
    opcoes: p.tituloOpcoes
      ? { titulo: p.tituloOpcoes, itens: (p.opcoes ?? []).map((o) => ({ id: o.id, nome: o.nome, precoCentavos: o.precoCentavos, ativo: o.ativo })) }
      : null,
    // Outras escolhas (inclusive as desativadas): `[{ id, titulo, minimo, maximo, ativo, itens }]`.
    escolhas: (p.gruposEscolha ?? []).map((g) => ({
      id: g.id,
      titulo: g.titulo,
      minimo: g.minimo,
      maximo: g.maximo,
      ativo: g.ativo,
      itens: (g.opcoes ?? []).map((o) => ({ id: o.id, nome: o.nome, precoCentavos: o.precoCentavos, ativo: o.ativo })),
    })),
    // Adicionais oferecidos (inclusive inativos, marcados), na ordem do dono.
    adicionais: (p.adicionais ?? [])
      .map((pa) => pa.adicional)
      .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'))
      .map((a) => ({ id: a.id, nome: a.nome, precoCentavos: a.precoCentavos, ativo: a.ativo })),
    esgotado: !temSaldo(p),
  };
}

/**
 * Função pura: regras do produto que o schema zod não cobre.
 * @returns {ErroHttp | null}
 */
export function conferirRegras(d) {
  // Opções: só em produto por unidade que não é pizza; título, 1 a 10 opções, nomes e preços válidos.
  if (d.opcoes) {
    if (d.pizza) return invalido('Pizza não tem opções: o tamanho é escolhido na própria pizza.', 'OPCOES_INVALIDAS');
    if (d.tipoPreco === 'POR_KG') return invalido('Produto por quilo não tem opções.', 'OPCOES_INVALIDAS');
    const erros = errosDasOpcoes(d.opcoes);
    if (erros.length) return new ErroHttp(400, erros[0].mensagem, { codigo: 'VALIDACAO', detalhes: erros });
  }
  // Outras escolhas: só em produto por unidade que não é pizza; até 5 grupos com as regras do shared.
  if (d.escolhas?.length) {
    if (d.pizza) return invalido('Pizza não tem outras escolhas: sabores e borda são escolhidos na própria pizza.', 'ESCOLHAS_INVALIDAS');
    if (d.tipoPreco === 'POR_KG') return invalido('Produto por quilo não tem outras escolhas.', 'ESCOLHAS_INVALIDAS');
    const erros = errosDasEscolhas(d.escolhas);
    if (erros.length) return new ErroHttp(400, erros[0].mensagem, { codigo: 'VALIDACAO', detalhes: erros });
  }
  // Pizza: o preço é o do tamanho; sem estoque, insumos nem adicionais (por enquanto).
  if (d.pizza) {
    if (d.tipoPreco !== 'UNIDADE') return invalido('Pizza é vendida por unidade, não por quilo.', 'PIZZA_POR_UNIDADE');
    if (d.controlaEstoque || d.insumos.length) {
      return invalido('Pizza não controla estoque nem consome insumos (por enquanto).', 'PIZZA_SEM_ESTOQUE');
    }
    if (d.adicionalIds?.length) return invalido('Pizza não tem adicionais: a borda é escolhida na própria pizza.', 'PIZZA_SEM_ADICIONAIS');
    return null;
  }
  if (d.tipoPreco === 'POR_KG' && (d.controlaEstoque || d.insumos.length)) {
    return invalido('Produto por quilo não controla estoque nem consome insumos.', 'POR_KG_SEM_ESTOQUE');
  }
  if (d.tipoPreco === 'POR_KG' && d.adicionalIds?.length) {
    return invalido('Produto por quilo não tem adicionais.', 'POR_KG_SEM_ADICIONAIS');
  }
  if (d.ativo && d.precoCentavos <= 0) {
    return invalido('Defina o preço antes de ativar o produto.', 'PRECO_OBRIGATORIO');
  }
  return null;
}

/** Categoria, turnos e insumos precisam existir NA LOJA do produto. */
async function conferirReferencias(lojaId, d, tx) {
  if ((await produtoRepo.contarCategorias(lojaId, [d.categoriaId], tx)) !== 1) {
    throw invalido('Categoria não encontrada.', 'CATEGORIA_INVALIDA');
  }
  if ((await produtoRepo.contarTurnos(lojaId, d.turnoIds, tx)) !== d.turnoIds.length) {
    throw invalido('Turno não encontrado.', 'TURNO_INVALIDO');
  }
  const insumoIds = d.insumos.map((i) => i.insumoId);
  if ((await produtoRepo.contarInsumos(lojaId, insumoIds, tx)) !== insumoIds.length) {
    throw invalido('Insumo não encontrado.', 'INSUMO_INVALIDO');
  }
  const adicionalIds = d.adicionalIds ?? [];
  if ((await adicionalRepo.contarDaLoja(lojaId, adicionalIds, tx)) !== adicionalIds.length) {
    throw invalido('Adicional não encontrado.', 'ADICIONAL_INVALIDO');
  }
  if (d.ilhaId != null) await conferirIlhaDoProduto(lojaId, d.ilhaId, tx);
  // Foto guardada no banco ("/api/publico/imagens/12"): precisa ser uma imagem desta loja.
  if (ehImagemPropria(d.imagemUrl)) {
    const imagem = await imagemRepo.buscarDados(Number(d.imagemUrl.split('/').pop()), tx);
    if (imagem?.lojaId !== lojaId) throw invalido('Imagem não encontrada nesta loja.', 'IMAGEM_INVALIDA');
  }
  // Foto do banco de imagens da plataforma ("/api/publico/catalogo/imagens/3"): precisa existir.
  if (catalogoImagemService.ehImagemDoCatalogo(d.imagemUrl) && !(await catalogoImagemService.existe(d.imagemUrl, tx))) {
    throw invalido('Foto não encontrada no banco de imagens.', 'IMAGEM_INVALIDA');
  }
  if (d.pizza === 'MONTAR') {
    const outro = await produtoRepo.outroMontar(lojaId, d.id ?? null, tx);
    if (outro) throw new ErroHttp(409, `A loja já tem o "Monte sua pizza" (${outro.nome}).`, { codigo: 'MONTAR_EM_USO' });
  }
}

const camposDoProduto = (d) => ({
  nome: d.nome,
  descricao: d.descricao,
  categoriaId: d.categoriaId,
  tipoPreco: d.tipoPreco,
  // Pizza: o preço é o do tamanho (o do produto fica zero e não é usado).
  precoCentavos: d.pizza ? 0 : d.precoCentavos,
  ativo: d.ativo,
  vendidoNoSite: d.vendidoNoSite,
  sugerirNaSacola: d.sugerirNaSacola,
  imagemUrl: d.imagemUrl,
  controlaEstoque: d.controlaEstoque,
  estoqueMinimo: d.estoqueMinimo,
  ordem: d.ordem,
  // Ausente = não mexe (formulário antigo não apaga a ilha).
  ...(d.ilhaId !== undefined && { ilhaId: d.ilhaId }),
  ...(d.pizza !== undefined && { pizza: d.pizza }),
  // Opções: o título (null = sem opções); ausente = não mexe.
  ...(d.opcoes !== undefined && { tituloOpcoes: d.opcoes ? d.opcoes.titulo.trim() : null }),
});

/** Com opções, o preço do produto é o menor das ativas (o que o card e os apps antigos mostram). */
const comPrecoDasOpcoes = (d) => (d.opcoes ? { ...d, precoCentavos: precoMinimoDasOpcoes(d.opcoes.itens) ?? d.precoCentavos } : d);

/**
 * Troca as opções do produto pela lista (na ordem dada). Com `id` = a mesma opção (de outro produto =
 * 422); sem `id` com o nome de uma que já existe = ela de volta. As que saem: apagadas se nunca
 * vendidas, senão desativadas (o item do pedido aponta para elas). `null` = sem opções.
 */
async function definirOpcoes(tx, produtoId, opcoes) {
  const atuais = await tx.opcaoProduto.findMany({ where: { produtoId }, select: { id: true, nome: true, _count: { select: { itens: true } } } });
  const porId = new Map(atuais.map((o) => [o.id, o]));
  const porNome = new Map(atuais.map((o) => [o.nome.toLowerCase(), o]));
  const lista = (opcoes?.itens ?? []).map((o, i) => {
    const nome = o.nome.trim();
    const alvo = o.id != null ? porId.get(o.id) : porNome.get(nome.toLowerCase());
    if (o.id != null && !alvo) throw invalido('Opção não encontrada neste produto.', 'OPCAO_INVALIDA');
    return { alvo, dados: { nome, precoCentavos: o.precoCentavos, ativo: o.ativo !== false, ordem: (i + 1) * 10 } };
  });
  const ficam = new Set(lista.filter((l) => l.alvo).map((l) => l.alvo.id));
  if (ficam.size !== lista.filter((l) => l.alvo).length) throw invalido('Opção repetida.', 'OPCAO_INVALIDA');
  // Nome provisório antes do definitivo: trocar "Copo" e "Jarra" de lugar não esbarra no nome único.
  for (const id of ficam) await tx.opcaoProduto.update({ where: { id }, data: { nome: `~${id}` } });
  const nomesFinais = new Set(lista.map((l) => l.dados.nome.toLowerCase()));
  for (const o of atuais.filter((x) => !ficam.has(x.id))) {
    if (!o._count.itens) {
      await tx.opcaoProduto.delete({ where: { id: o.id } });
      continue;
    }
    // Já vendida: desativada. Se outra opção ficou com o nome dela, ela vira "Jarra (antiga 12)".
    const nome = nomesFinais.has(o.nome.toLowerCase()) ? `${o.nome.slice(0, 24)} (antiga ${o.id})` : o.nome;
    await tx.opcaoProduto.update({ where: { id: o.id }, data: { ativo: false, nome } });
  }
  for (const l of lista) {
    if (l.alvo) await tx.opcaoProduto.update({ where: { id: l.alvo.id }, data: l.dados });
    else await tx.opcaoProduto.create({ data: { produtoId, ...l.dados } });
  }
}

/**
 * Troca as outras escolhas do produto pela lista (na ordem dada), com a mesma regra das opções:
 * com `id` = o mesmo grupo/opção (de outro produto = 422); sem `id` com o título/nome de um que já
 * existe = ele de volta. Opção que sai: apagada se nunca vendida, senão desativada; grupo que sai:
 * apagado se nenhuma opção dele foi vendida, senão desativado (com as opções).
 */
async function definirEscolhas(tx, produtoId, grupos) {
  const atuais = await tx.grupoEscolha.findMany({
    where: { produtoId },
    select: { id: true, titulo: true, opcoes: { select: { id: true, nome: true, _count: { select: { itens: true } } } } },
  });
  const vendido = (g) => g.opcoes.some((o) => o._count.itens > 0);
  const porId = new Map(atuais.map((g) => [g.id, g]));
  const porTitulo = new Map(atuais.map((g) => [g.titulo.toLowerCase(), g]));
  const lista = (grupos ?? []).map((g, i) => {
    const titulo = g.titulo.trim();
    const alvo = g.id != null ? porId.get(g.id) : porTitulo.get(titulo.toLowerCase());
    if (g.id != null && !alvo) throw invalido('Escolha não encontrada neste produto.', 'ESCOLHA_INVALIDA');
    return { alvo, g, dados: { titulo, minimo: g.minimo, maximo: g.maximo, ativo: g.ativo !== false, ordem: (i + 1) * 10 } };
  });
  const ficam = new Set(lista.filter((l) => l.alvo).map((l) => l.alvo.id));
  if (ficam.size !== lista.filter((l) => l.alvo).length) throw invalido('Escolha repetida.', 'ESCOLHA_INVALIDA');
  for (const id of ficam) await tx.grupoEscolha.update({ where: { id }, data: { titulo: `~${id}` } });
  const titulosFinais = new Set(lista.map((l) => l.dados.titulo.toLowerCase()));
  for (const g of atuais.filter((x) => !ficam.has(x.id))) {
    if (!vendido(g)) {
      await tx.grupoEscolha.delete({ where: { id: g.id } });
      continue;
    }
    const titulo = titulosFinais.has(g.titulo.toLowerCase()) ? `${g.titulo.slice(0, 16)} (antiga ${g.id})` : g.titulo;
    await tx.grupoEscolha.update({ where: { id: g.id }, data: { ativo: false, titulo } });
  }
  for (const l of lista) {
    const grupoId = l.alvo ? (await tx.grupoEscolha.update({ where: { id: l.alvo.id }, data: l.dados })).id : (await tx.grupoEscolha.create({ data: { produtoId, ...l.dados } })).id;
    await definirOpcoesDoGrupo(tx, grupoId, l.alvo?.opcoes ?? [], l.g.itens);
  }
}

async function definirOpcoesDoGrupo(tx, grupoId, atuais, itens) {
  const porId = new Map(atuais.map((o) => [o.id, o]));
  const porNome = new Map(atuais.map((o) => [o.nome.toLowerCase(), o]));
  const lista = itens.map((o, i) => {
    const nome = o.nome.trim();
    const alvo = o.id != null ? porId.get(o.id) : porNome.get(nome.toLowerCase());
    if (o.id != null && !alvo) throw invalido('Opção não encontrada nesta escolha.', 'ESCOLHA_INVALIDA');
    return { alvo, dados: { nome, precoCentavos: o.precoCentavos, ativo: o.ativo !== false, ordem: (i + 1) * 10 } };
  });
  const ficam = new Set(lista.filter((l) => l.alvo).map((l) => l.alvo.id));
  if (ficam.size !== lista.filter((l) => l.alvo).length) throw invalido('Opção repetida.', 'ESCOLHA_INVALIDA');
  for (const id of ficam) await tx.opcaoEscolha.update({ where: { id }, data: { nome: `~${id}` } });
  const nomesFinais = new Set(lista.map((l) => l.dados.nome.toLowerCase()));
  for (const o of atuais.filter((x) => !ficam.has(x.id))) {
    if (!o._count.itens) {
      await tx.opcaoEscolha.delete({ where: { id: o.id } });
      continue;
    }
    const nome = nomesFinais.has(o.nome.toLowerCase()) ? `${o.nome.slice(0, 24)} (antiga ${o.id})` : o.nome;
    await tx.opcaoEscolha.update({ where: { id: o.id }, data: { ativo: false, nome } });
  }
  for (const l of lista) {
    if (l.alvo) await tx.opcaoEscolha.update({ where: { id: l.alvo.id }, data: l.dados });
    else await tx.opcaoEscolha.create({ data: { grupoId, ...l.dados } });
  }
}

async function gravar(lojaId, fn) {
  try {
    const id = await prisma.$transaction(fn, OPCOES_TRANSACAO);
    avisarCardapioAtualizado(lojaId, 'produtos');
    return produtoPublico(await produtoRepo.buscarPorId(lojaId, id));
  } catch (err) {
    if (ehDuplicado(err)) throw new ErroHttp(409, 'Já existe um produto com este nome', { codigo: 'NOME_EM_USO' });
    throw err;
  }
}

export async function listar(lojaId) {
  return (await produtoRepo.listar(lojaId)).map(produtoPublico);
}

export async function obter(lojaId, id) {
  const p = await produtoRepo.buscarPorId(lojaId, id);
  if (!p) throw naoEncontrado();
  return produtoPublico(p);
}

/** Produto novo nasce disponível hoje (como no seed) e, se controla estoque, com saldo 0. */
export function criar(lojaId, dados) {
  const d = comPrecoDasOpcoes({ ...dados, pizza: dados.pizza ?? null });
  const erro = conferirRegras(d);
  if (erro) throw erro;
  return gravar(lojaId, async (tx) => {
    await conferirReferencias(lojaId, d, tx);
    const { id } = await produtoRepo.criar(
      lojaId,
      { ...camposDoProduto(d), disponivelHoje: true, estoque: d.controlaEstoque ? 0 : null },
      tx,
    );
    await produtoRepo.definirTurnos(id, d.turnoIds, tx);
    await produtoRepo.definirInsumos(id, d.insumos, tx);
    await produtoRepo.definirAdicionais(id, d.adicionalIds ?? [], tx);
    if (d.opcoes) await definirOpcoes(tx, id, d.opcoes);
    if (d.escolhas?.length) await definirEscolhas(tx, id, d.escolhas);
    return id;
  });
}

/** Edição completa (o formulário manda tudo). `disponivelHoje` e `estoque` não mudam aqui. */
export function atualizar(lojaId, id, dados) {
  return gravar(lojaId, async (tx) => {
    const atual = await produtoRepo.buscarEstado(lojaId, id, tx);
    if (!atual) throw naoEncontrado();
    // Pizza ausente no PUT = não mexe (formulário antigo); as regras valem pelo valor que fica.
    const base = { ...dados, id, pizza: dados.pizza !== undefined ? dados.pizza : atual.pizza };
    // Virou pizza ou por quilo: perde as opções. Opções ausentes no PUT = não mexe (e o preço do
    // produto continua o menor das opções que ele já tem).
    if (base.opcoes === undefined && atual.tituloOpcoes && (base.pizza || base.tipoPreco === 'POR_KG')) base.opcoes = null;
    if (base.opcoes === undefined && atual.tituloOpcoes) base.precoCentavos = atual.precoCentavos;
    // Virou pizza ou por quilo: perde as outras escolhas também.
    if (base.escolhas === undefined && atual._count?.gruposEscolha && (base.pizza || base.tipoPreco === 'POR_KG')) base.escolhas = [];
    const d = comPrecoDasOpcoes(base);
    const erro = conferirRegras(d);
    if (erro) throw erro;
    await conferirReferencias(lojaId, d, tx);
    const ligouControle = d.controlaEstoque && atual.estoque == null;
    await produtoRepo.atualizar(lojaId, id, { ...camposDoProduto(d), ...(ligouControle && { estoque: 0 }) }, tx);
    await produtoRepo.definirTurnos(id, d.turnoIds, tx);
    await produtoRepo.definirInsumos(id, d.insumos, tx);
    // Produto virou por quilo: perde os adicionais (sem a lista no PUT).
    if (d.adicionalIds !== undefined || d.tipoPreco === 'POR_KG' || d.pizza) {
      await produtoRepo.definirAdicionais(id, d.adicionalIds ?? [], tx);
    }
    if (d.opcoes !== undefined) await definirOpcoes(tx, id, d.opcoes);
    if (d.escolhas !== undefined) await definirEscolhas(tx, id, d.escolhas);
    return id;
  });
}

// ───────── Cardápio do dia ─────────

/**
 * Produtos ativos (de categoria ativa) do turno escolhido; sem turno: o
 * ativo, senão o da próxima abertura, senão o primeiro (mesma regra do PDV).
 */
export async function cardapioDoDia(lojaId, { turnoId } = {}, agora = new Date()) {
  const [todos, ajuste] = await Promise.all([turnoRepo.listarComHorarios(lojaId), turnoRepo.ajusteDaLoja(lojaId)]);
  const ativos = todos.filter((t) => t.ativo);
  const ativo = calcularTurnoAtivo(ativos, agora, ajuste);
  let turno;
  if (turnoId) {
    const t = todos.find((x) => x.id === turnoId);
    if (!t) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
    turno = { id: t.id, nome: t.nome };
  } else {
    const primeiro = todos[0] ? { id: todos[0].id, nome: todos[0].nome } : null;
    turno = ativo ?? calcularProximaAbertura(ativos, agora, ajuste)?.turno ?? primeiro;
  }
  const produtos = turno ? (await produtoRepo.listarDoTurno(lojaId, turno.id)).map(produtoPublico) : [];
  return { turno, turnoAtivo: ativo, turnos: todos.map((t) => ({ id: t.id, nome: t.nome })), produtos };
}

async function definirCampo(lojaId, id, dados) {
  try {
    const p = await produtoRepo.definirCampo(lojaId, id, dados);
    avisarCardapioAtualizado(lojaId, 'cardapio-do-dia');
    return produtoPublico(p);
  } catch (err) {
    if (err?.code === 'P2025') throw naoEncontrado();
    throw err;
  }
}

export const definirDisponivelHoje = (lojaId, id, disponivelHoje) => definirCampo(lojaId, id, { disponivelHoje });

export const definirDescricao = (lojaId, id, descricao) => definirCampo(lojaId, id, { descricao });

/** Liga disponivelHoje em todos os produtos ativos do turno. */
export async function liberarTudo(lojaId, turnoId) {
  const turnos = await turnoRepo.listarComHorarios(lojaId);
  if (!turnos.some((t) => t.id === turnoId)) {
    throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
  }
  const liberados = await produtoRepo.liberarTudo(lojaId, turnoId);
  avisarCardapioAtualizado(lojaId, 'cardapio-do-dia');
  return { liberados };
}
