/**
 * Produtos e cardápio do dia (retaguarda).
 *
 * - Não se exclui produto (itens de pedido apontam para ele): desativa-se.
 * - O saldo (`estoque`) NÃO é editado aqui: só Entrada/Ajuste do estoque e as
 *   vendas mexem nele (CLAUDE.md › Estoque). Ligar `controlaEstoque` num
 *   produto sem saldo começa em 0; desligar mantém o número (só deixa de valer).
 * - `POR_KG` não controla estoque nem consome insumos, nem tem adicionais.
 * - Adicionais (`adicionalIds`): troca a lista inteira; ausente no PUT = não mexe.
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
});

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
  const d = { ...dados, pizza: dados.pizza ?? null };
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
    return id;
  });
}

/** Edição completa (o formulário manda tudo). `disponivelHoje` e `estoque` não mudam aqui. */
export function atualizar(lojaId, id, dados) {
  return gravar(lojaId, async (tx) => {
    const atual = await produtoRepo.buscarEstado(lojaId, id, tx);
    if (!atual) throw naoEncontrado();
    // Pizza ausente no PUT = não mexe (formulário antigo); as regras valem pelo valor que fica.
    const d = { ...dados, id, pizza: dados.pizza !== undefined ? dados.pizza : atual.pizza };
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
    return id;
  });
}

// ───────── Cardápio do dia ─────────

/**
 * Produtos ativos (de categoria ativa) do turno escolhido; sem turno: o
 * ativo, senão o da próxima abertura, senão o primeiro (mesma regra do PDV).
 */
export async function cardapioDoDia(lojaId, { turnoId } = {}, agora = new Date()) {
  const todos = await turnoRepo.listarComHorarios(lojaId);
  const ativos = todos.filter((t) => t.ativo);
  const ativo = calcularTurnoAtivo(ativos, agora);
  let turno;
  if (turnoId) {
    const t = todos.find((x) => x.id === turnoId);
    if (!t) throw new ErroHttp(404, 'Turno não encontrado', { codigo: 'NAO_ENCONTRADO' });
    turno = { id: t.id, nome: t.nome };
  } else {
    const primeiro = todos[0] ? { id: todos[0].id, nome: todos[0].nome } : null;
    turno = ativo ?? calcularProximaAbertura(ativos, agora)?.turno ?? primeiro;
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
