/**
 * Cupons da plataforma (aba "Cupons" do app; retaguarda › Cupons do ADMIN).
 *
 * - O ADMIN cria o cupom: código, valor fixo ou porcentagem (teto opcional) sobre os PRODUTOS, pedido
 *   mínimo, período [início, fim) e a QUANTIDADE de resgates. Sem excluir (desativar tira do ar).
 * - O cliente RESGATA pelo código (logado; com o celular confirmado, se o cupom exige, o padrão): os
 *   primeiros N levam. Um resgate por cupom e conta E por cupom e celular (HMAC com o
 *   CAMPANHA_TELEFONE_SECRET: outra conta com o mesmo celular não pega de novo). Sem a exigência, o
 *   celular é o digitado no cadastro (sem celular, só a regra da conta). A linha do cupom é travada (FOR UPDATE) no resgate: com muita
 *   gente digitando ao mesmo tempo, nunca passa da quantidade.
 * - USA num pedido do app de qualquer loja (um cupom por pedido; não junta com o cupom de lançamento).
 *   O servidor recalcula e confere tudo (período, ativo, pedido mínimo). O resgate fica preso ao
 *   pedido; cancelado, recusado, sem resposta da loja ou expirado = volta para a carteira; no "cliente
 *   não atendeu" fica usado (decisão do dono, como o desconto no frete).
 * - Quem paga é o Taaki, fora do sistema (mensalidade da loja): nenhum lançamento no livro-razão; a
 *   taxa de entrega e o ganho do entregador não mudam. O relatório mostra onde cada desconto foi usado.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { hashTelefone } from './campanha.service.js';
import { segredoOk } from './cupomLancamento.service.js';
import {
  codigoValido,
  descontoDoCupom,
  errosDoCupom,
  motivoIndisponivel,
  nomeDoCupom,
  normalizarCodigo,
  situacaoDoCupom,
  textoDasRegras,
  textoDoValor,
} from '@restaurante/shared/cupons';

/** Pedidos que não contam como uso (o cupom voltou para a carteira). */
const STATUS_FORA = ['CANCELADO', 'EXPIRADO'];

const CAMPOS_REGRA = ['codigo', 'descricao', 'tipo', 'valorCentavos', 'percentual', 'tetoCentavos', 'minimoCentavos', 'inicio', 'fim'];

const regraDe = (c) => ({
  codigo: c.codigo,
  descricao: c.descricao ?? null,
  tipo: c.tipo,
  valorCentavos: c.valorCentavos ?? null,
  percentual: c.percentual ?? null,
  tetoCentavos: c.tetoCentavos ?? null,
  minimoCentavos: c.minimoCentavos ?? 0,
  inicio: c.inicio,
  fim: c.fim,
  ativo: c.ativo,
});

// ---------------------------------------------------------------- cliente

/** O cupom na carteira, como o app mostra. */
export function cupomDaCarteira(resgate, agora = new Date()) {
  const regra = regraDe(resgate.cupom);
  return {
    id: resgate.id,
    ...regra,
    pedidoId: resgate.pedidoId ?? null,
    resgatadoEm: resgate.resgatadoEm,
    usadoEm: resgate.usadoEm ?? null,
    situacao: situacaoDoCupom({ ...regra, pedidoId: resgate.pedidoId }, agora),
  };
}

const ORDEM_SITUACAO = { DISPONIVEL: 0, AINDA_NAO: 1, USADO: 2, VENCIDO: 3, DESATIVADO: 4 };

/** A carteira do cliente: disponíveis primeiro (o que vence antes no topo), depois o resto. */
export async function carteira(clienteId, { agora = new Date() } = {}) {
  const resgates = await prisma.cupomCliente.findMany({
    where: { clienteId },
    include: { cupom: true },
    orderBy: { resgatadoEm: 'desc' },
  });
  return resgates
    .map((r) => cupomDaCarteira(r, agora))
    .sort(
      (a, b) =>
        ORDEM_SITUACAO[a.situacao] - ORDEM_SITUACAO[b.situacao] ||
        (a.situacao === 'DISPONIVEL' ? new Date(a.fim) - new Date(b.fim) : new Date(b.resgatadoEm) - new Date(a.resgatadoEm)),
    );
}

const erro = (status, codigo, mensagem) => new ErroHttp(status, mensagem, { codigo });

/**
 * O cupom para a página pública do QR code (taakidelivery.com.br/cupom): só o que o cliente vê no
 * cartão (valor e regras) e a situação (DISPONIVEL | ESGOTADO | AINDA_NAO | VENCIDO | ENCERRADO).
 * Nada da descrição do ADMIN, de quantidade nem de quem pegou. null = não existe.
 */
export async function cupomPublico(texto, { agora = new Date() } = {}) {
  const codigo = normalizarCodigo(texto);
  if (!codigoValido(codigo)) return null;
  const cupom = await prisma.cupom.findUnique({ where: { codigo } });
  if (!cupom) return null;
  const regra = regraDe(cupom);
  let situacao = situacaoDoCupom(regra, agora);
  if (situacao === 'DESATIVADO') situacao = 'ENCERRADO';
  if (situacao === 'DISPONIVEL') {
    const resgatados = await prisma.cupomCliente.count({ where: { cupomId: cupom.id } });
    if (resgatados >= cupom.quantidade) situacao = 'ESGOTADO';
  }
  return { codigo, valor: textoDoValor(regra), regras: textoDasRegras(regra), inicio: cupom.inicio, situacao };
}

/**
 * Resgata o cupom pelo código. Logado e com o celular verificado. Os primeiros `quantidade` levam.
 */
export async function resgatar(cliente, texto, { agora = new Date(), env = process.env } = {}) {
  if (!segredoOk(env)) throw erro(503, 'CUPOM_INDISPONIVEL', 'Cupons indisponíveis no momento. Tente de novo mais tarde.');
  const codigo = normalizarCodigo(texto);
  if (!codigoValido(codigo)) throw erro(404, 'CUPOM_NAO_ENCONTRADO', 'Cupom não encontrado. Confira o código.');
  const verificado = Boolean(cliente.telefone && cliente.telefoneVerificado);
  // Celular do cadastro (confirmado ou, se o cupom não exige, o digitado); sem celular, só a conta.
  const telefoneHash = cliente.telefone ? hashTelefone(cliente.telefone, env) : null;

  try {
    return await prisma.$transaction(async (tx) => {
      const [linha] = await tx.$queryRaw`SELECT "id" FROM "Cupom" WHERE "codigo" = ${codigo} FOR UPDATE`;
      if (!linha) throw erro(404, 'CUPOM_NAO_ENCONTRADO', 'Cupom não encontrado. Confira o código.');
      const cupom = await tx.cupom.findUnique({ where: { id: linha.id } });
      if (cupom.exigirCelularVerificado && !verificado) {
        throw new ErroHttp(422, 'Confirme seu celular para pegar cupons.', {
          codigo: 'TELEFONE_NAO_VERIFICADO',
          detalhes: { telefone: cliente.telefone ?? null },
        });
      }
      // Quem já pegou vê isso primeiro (mesmo esgotado ou vencido).
      const jaTem = await tx.cupomCliente.findFirst({
        where: { cupomId: cupom.id, OR: [{ clienteId: cliente.id }, ...(telefoneHash ? [{ telefoneHash }] : [])] },
        include: { cupom: true },
      });
      if (jaTem) {
        throw erro(
          409,
          'CUPOM_JA_RESGATADO',
          jaTem.clienteId === cliente.id ? `Você já pegou o cupom ${codigo}.` : `O cupom ${codigo} já foi pego com este celular em outra conta.`,
        );
      }
      if (!cupom.ativo) throw erro(409, 'CUPOM_ENCERRADO', `O cupom ${codigo} foi encerrado.`);
      if (agora < cupom.inicio) {
        const m = motivoIndisponivel(regraDe(cupom), { agora });
        throw erro(409, 'CUPOM_AINDA_NAO', m?.mensagem ?? `O cupom ${codigo} ainda não começou.`);
      }
      if (agora >= cupom.fim) throw erro(409, 'CUPOM_VENCIDO', `O cupom ${codigo} venceu.`);
      const resgatados = await tx.cupomCliente.count({ where: { cupomId: cupom.id } });
      if (resgatados >= cupom.quantidade) {
        throw erro(409, 'CUPOM_ESGOTADO', `Os cupons ${codigo} acabaram. Fique de olho no próximo!`);
      }
      const resgate = await tx.cupomCliente.create({
        data: { cupomId: cupom.id, clienteId: cliente.id, telefoneHash, resgatadoEm: agora },
        include: { cupom: true },
      });
      return cupomDaCarteira(resgate, agora);
    });
  } catch (err) {
    // Duas abas da mesma pessoa ao mesmo tempo (a trava da linha já serializa; segunda defesa).
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw erro(409, 'CUPOM_JA_RESGATADO', `Você já pegou o cupom ${codigo}.`);
    }
    throw err;
  }
}

// ---------------------------------------------------------------- pedido

/**
 * O cupom escolhido para o pedido (só no app). Na criação (`travar`) a linha do resgate fica travada
 * até o commit e qualquer problema vira 422 com o código (o app recarrega a carteira); na prévia
 * devolve `{ recusado: { codigo, mensagem } }` para o app mostrar o motivo.
 * Devolve `{ resgateId, cupomId, codigo, nome, descontoCentavos }`.
 */
export async function cupomDoPedido(db, cliente, cupomId, subtotalCentavos, { agora = new Date(), travar = false } = {}) {
  const recusar = (codigo, mensagem) => {
    if (travar) throw new ErroHttp(422, mensagem, { codigo, detalhes: { cupomId } });
    return { recusado: { id: cupomId, codigo, mensagem } };
  };
  if (!cliente?.id) return recusar('CUPOM_INVALIDO', 'Entre na sua conta para usar cupons.');
  if (travar) await db.$queryRaw`SELECT "id" FROM "CupomCliente" WHERE "id" = ${cupomId} FOR UPDATE`;
  const resgate = await db.cupomCliente.findFirst({ where: { id: cupomId, clienteId: cliente.id }, include: { cupom: true } });
  if (!resgate) return recusar('CUPOM_INVALIDO', 'Este cupom não está na sua carteira.');
  const regra = regraDe(resgate.cupom);
  const motivo = motivoIndisponivel({ ...regra, pedidoId: resgate.pedidoId }, { subtotalCentavos, agora });
  if (motivo) return recusar(motivo.codigo, motivo.mensagem);
  const descontoCentavos = descontoDoCupom(subtotalCentavos, regra);
  if (descontoCentavos <= 0) return recusar('CUPOM_INVALIDO', `O cupom ${regra.codigo} não vale para este pedido.`);
  return { resgateId: resgate.id, cupomId: resgate.cupomId, codigo: regra.codigo, nome: nomeDoCupom(regra), descontoCentavos };
}

/** Prende o resgate ao pedido (na transação da criação, depois do pedido). */
export async function usarCupom(tx, resgateId, pedidoId, agora = new Date()) {
  const { count } = await tx.cupomCliente.updateMany({ where: { id: resgateId, pedidoId: null }, data: { pedidoId, usadoEm: agora } });
  if (count === 0) {
    throw new ErroHttp(422, 'Este cupom já foi usado em outro pedido.', { codigo: 'CUPOM_USADO', detalhes: { cupomId: resgateId } });
  }
}

/** Pedido cancelado, recusado, sem resposta ou expirado: o cupom volta para a carteira. */
export async function devolverCupom(tx, pedidoId) {
  const { count } = await tx.cupomCliente.updateMany({ where: { pedidoId }, data: { pedidoId: null, usadoEm: null } });
  return count > 0;
}

/** Cupom do pedido nas respostas (cliente, equipe, impressão): null sem cupom. */
export function cupomDoPedidoPublico(p) {
  if (p?.cupomCentavos == null) return null;
  return { codigo: p.cupomCodigo, nome: `Cupom ${p.cupomCodigo}`, descontoCentavos: p.cupomCentavos };
}

// ---------------------------------------------------------------- ADMIN

/** Situação para a lista do ADMIN. */
export function situacaoAdmin(c, resgatados, agora = new Date()) {
  if (!c.ativo) return 'DESATIVADO';
  if (agora >= c.fim) return 'ENCERRADO';
  if (agora < c.inicio) return 'AGENDADO';
  if (resgatados >= c.quantidade) return 'ESGOTADO';
  return 'NO_AR';
}

async function contagens(ids, db = prisma) {
  if (ids.length === 0) return new Map();
  const [resgates, usados, descontos] = await Promise.all([
    db.cupomCliente.groupBy({ by: ['cupomId'], where: { cupomId: { in: ids } }, _count: { _all: true } }),
    db.cupomCliente.groupBy({ by: ['cupomId'], where: { cupomId: { in: ids }, pedidoId: { not: null } }, _count: { _all: true } }),
    db.pedido.groupBy({
      by: ['cupomId'],
      where: { cupomId: { in: ids }, status: { notIn: [...STATUS_FORA, 'AGUARDANDO_PAGAMENTO'] } },
      _sum: { cupomCentavos: true },
    }),
  ]);
  const m = new Map(ids.map((id) => [id, { resgatados: 0, usados: 0, descontoCentavos: 0 }]));
  for (const r of resgates) m.get(r.cupomId).resgatados = r._count._all;
  for (const r of usados) m.get(r.cupomId).usados = r._count._all;
  for (const r of descontos) m.get(r.cupomId).descontoCentavos = r._sum.cupomCentavos ?? 0;
  return m;
}

const paraAdmin = (c, cont, agora) => ({
  id: c.id,
  ...regraDe(c),
  quantidade: c.quantidade,
  exigirCelularVerificado: c.exigirCelularVerificado,
  criadoEm: c.criadoEm,
  criadoPor: c.criadoPor ? { nome: c.criadoPor.nome } : null,
  ...cont,
  restantes: Math.max(0, c.quantidade - cont.resgatados),
  situacao: situacaoAdmin(c, cont.resgatados, agora),
});

export async function listarAdmin({ agora = new Date() } = {}) {
  const cupons = await prisma.cupom.findMany({ orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }], include: { criadoPor: { select: { nome: true } } } });
  const cont = await contagens(cupons.map((c) => c.id));
  return cupons.map((c) => paraAdmin(c, cont.get(c.id), agora));
}

const erroValidacao = (erros) => {
  const detalhes = Object.entries(erros).map(([campo, mensagem]) => ({ campo, mensagem }));
  return new ErroHttp(400, detalhes[0].mensagem, { codigo: 'VALIDACAO', detalhes });
};

/** Normaliza o corpo do ADMIN: código, valor/porcentagem conforme o tipo, datas. */
function montarDados(base, dados) {
  const novo = { ...base };
  for (const k of [...CAMPOS_REGRA, 'quantidade', 'ativo', 'exigirCelularVerificado']) if (dados[k] !== undefined) novo[k] = dados[k];
  novo.codigo = normalizarCodigo(novo.codigo);
  novo.descricao = typeof novo.descricao === 'string' && novo.descricao.trim() ? novo.descricao.trim() : null;
  if (novo.tipo === 'VALOR') {
    novo.percentual = null;
    novo.tetoCentavos = null;
  } else if (novo.tipo === 'PERCENTUAL') {
    novo.valorCentavos = null;
  }
  novo.minimoCentavos = novo.minimoCentavos ?? 0;
  novo.inicio = novo.inicio ? new Date(novo.inicio) : null;
  novo.fim = novo.fim ? new Date(novo.fim) : null;
  return novo;
}

const dadosDoBanco = (n) => ({
  codigo: n.codigo,
  descricao: n.descricao,
  tipo: n.tipo,
  valorCentavos: n.valorCentavos,
  percentual: n.percentual,
  tetoCentavos: n.tetoCentavos,
  minimoCentavos: n.minimoCentavos,
  quantidade: n.quantidade,
  inicio: n.inicio,
  fim: n.fim,
  ativo: n.ativo ?? true,
  exigirCelularVerificado: n.exigirCelularVerificado ?? true,
});

const codigoEmUso = () => new ErroHttp(409, 'Já existe um cupom com este código.', { codigo: 'CODIGO_EM_USO', detalhes: [{ campo: 'codigo', mensagem: 'Já existe um cupom com este código.' }] });

export async function criar(dados, usuarioId, { agora = new Date() } = {}) {
  const novo = montarDados({ ativo: true, exigirCelularVerificado: true }, dados);
  const erros = errosDoCupom(novo);
  if (Object.keys(erros).length) throw erroValidacao(erros);
  try {
    const c = await prisma.cupom.create({ data: { ...dadosDoBanco(novo), criadoPorId: usuarioId ?? null }, include: { criadoPor: { select: { nome: true } } } });
    return paraAdmin(c, { resgatados: 0, usados: 0, descontoCentavos: 0 }, agora);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw codigoEmUso();
    throw err;
  }
}

/**
 * Atualização parcial. Com resgates: o código não muda (quem pegou conhece por ele) e a quantidade
 * não fica abaixo de quantos já pegaram.
 */
export async function atualizar(id, dados, { agora = new Date() } = {}) {
  try {
    return await prisma.$transaction(async (tx) => {
      const [linha] = await tx.$queryRaw`SELECT "id" FROM "Cupom" WHERE "id" = ${id} FOR UPDATE`;
      if (!linha) throw new ErroHttp(404, 'Cupom não encontrado.', { codigo: 'NAO_ENCONTRADO' });
      const atual = await tx.cupom.findUnique({ where: { id } });
      const novo = montarDados({ ...atual }, dados);
      const erros = errosDoCupom(novo);
      if (Object.keys(erros).length) throw erroValidacao(erros);
      const resgatados = await tx.cupomCliente.count({ where: { cupomId: id } });
      if (resgatados > 0 && novo.codigo !== atual.codigo) {
        throw new ErroHttp(409, 'O código não muda depois que alguém pegou o cupom.', {
          codigo: 'CUPOM_COM_RESGATES',
          detalhes: [{ campo: 'codigo', mensagem: 'O código não muda depois que alguém pegou o cupom.' }],
        });
      }
      if (novo.quantidade < resgatados) {
        const m = `${resgatados} pessoas já pegaram este cupom: a quantidade não pode ser menor.`;
        throw new ErroHttp(422, m, { codigo: 'QUANTIDADE_MENOR', detalhes: [{ campo: 'quantidade', mensagem: m }] });
      }
      const c = await tx.cupom.update({ where: { id }, data: dadosDoBanco(novo), include: { criadoPor: { select: { nome: true } } } });
      const cont = await contagens([id], tx);
      return paraAdmin(c, cont.get(id), agora);
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw codigoEmUso();
    throw err;
  }
}

/** Detalhe: o cupom e quem pegou (com o pedido em que usou). */
export async function detalheAdmin(id, { agora = new Date() } = {}) {
  const c = await prisma.cupom.findUnique({ where: { id }, include: { criadoPor: { select: { nome: true } } } });
  if (!c) throw new ErroHttp(404, 'Cupom não encontrado.', { codigo: 'NAO_ENCONTRADO' });
  const resgates = await prisma.cupomCliente.findMany({
    where: { cupomId: id },
    orderBy: [{ resgatadoEm: 'asc' }, { id: 'asc' }],
    include: {
      cliente: { select: { nome: true, telefone: true } },
      pedido: { select: { id: true, numeroDia: true, status: true, cupomCentavos: true, criadoEm: true, loja: { select: { nome: true } } } },
    },
  });
  const cont = await contagens([id]);
  return {
    cupom: paraAdmin(c, cont.get(id), agora),
    resgates: resgates.map((r) => ({
      id: r.id,
      resgatadoEm: r.resgatadoEm,
      cliente: r.cliente ? { nome: r.cliente.nome || 'Sem nome', telefone: r.cliente.telefone } : { nome: 'Conta excluída', telefone: null },
      pedido: r.pedido
        ? { id: r.pedido.id, numeroDia: r.pedido.numeroDia, status: r.pedido.status, loja: r.pedido.loja.nome, descontoCentavos: r.pedido.cupomCentavos, criadoEm: r.pedido.criadoEm }
        : null,
    })),
  };
}

/**
 * Relatório: pedidos com cupom criados em [de, ate) (nem cancelados, nem expirados, nem esperando o
 * pagamento), por loja, com o detalhe de cada um. `cupomId` filtra um cupom.
 */
export async function relatorio({ de, ate, cupomId } = {}) {
  const pedidos = await prisma.pedido.findMany({
    where: {
      cupomId: cupomId ?? { not: null },
      status: { notIn: [...STATUS_FORA, 'AGUARDANDO_PAGAMENTO'] },
      ...(de || ate ? { criadoEm: { ...(de ? { gte: de } : {}), ...(ate ? { lt: ate } : {}) } } : {}),
    },
    orderBy: [{ criadoEm: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      numeroDia: true,
      criadoEm: true,
      status: true,
      nomeCliente: true,
      subtotalCentavos: true,
      totalCentavos: true,
      cupomCodigo: true,
      cupomCentavos: true,
      formaPagamento: true,
      meioOnline: true,
      loja: { select: { id: true, nome: true } },
    },
  });
  const porLoja = new Map();
  for (const p of pedidos) {
    const l = porLoja.get(p.loja.id) ?? { loja: p.loja, quantidade: 0, descontoCentavos: 0, produtosCentavos: 0, pedidos: [] };
    l.quantidade += 1;
    l.descontoCentavos += p.cupomCentavos;
    l.produtosCentavos += p.subtotalCentavos;
    l.pedidos.push({
      id: p.id,
      numeroDia: p.numeroDia,
      criadoEm: p.criadoEm,
      status: p.status,
      cliente: p.nomeCliente,
      codigo: p.cupomCodigo,
      produtosCentavos: p.subtotalCentavos,
      descontoCentavos: p.cupomCentavos,
      totalCentavos: p.totalCentavos,
      formaPagamento: p.formaPagamento,
      pagoOnline: Boolean(p.meioOnline),
    });
    porLoja.set(p.loja.id, l);
  }
  const lojas = [...porLoja.values()].sort((a, b) => b.descontoCentavos - a.descontoCentavos || a.loja.nome.localeCompare(b.loja.nome));
  return { lojas, quantidade: pedidos.length, descontoCentavos: lojas.reduce((s, l) => s + l.descontoCentavos, 0) };
}
