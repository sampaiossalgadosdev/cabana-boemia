/**
 * Salão pelo celular (app Taaki Garçom): o garçom abre comandas e lança itens pelo celular, com
 * as mesmas regras do PDV (preço só do banco, baixa de estoque no lançamento, produto
 * indisponível recusado) e com o mesmo tempo real (`pedido:novo` / `pedido:atualizado`).
 *
 * - Cada envio leva um id gerado no celular (UUID). O id é travado na transação
 *   (`pg_advisory_xact_lock`) e gravado em `EnvioGarcom` junto com o resultado: o mesmo id de novo
 *   devolve o resultado guardado, sem lançar nem baixar estoque outra vez.
 * - Lançar itens: só insere itens (nunca regrava a comanda); cada unidade vira um `ItemPedido` de 1
 *   (como um toque no PDV: o balcão continua removendo e dividindo por unidade). Linha esgotada ou
 *   indisponível é recusada com o motivo e as outras entram (savepoint por linha); todas recusadas
 *   = o lote inteiro recusado (409 LOTE_RECUSADO, guardado também). Os aceitos vão à cozinha na hora:
 *   OP por ilha só com eles (rodapé "Garçom: <nome>").
 * - Prato por peso não é lançado pelo celular (só no balcão).
 * - Pizza (tamanho, sabores, borda) entra como no PDV: as mesmas regras (`calcularValores` com os
 *   tamanhos e as bordas da loja) e cada sabor conferido (ativo, de categoria ativa).
 * - O garçom não fecha, não recebe e não remove itens: isso fica no PDV.
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { emitirParaEquipe } from '../lib/eventos.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import * as comandaRepo from '../repositories/comanda.repository.js';
import * as envioRepo from '../repositories/envioGarcom.repository.js';
import * as lojaRepo from '../repositories/loja.repository.js';
import {
  OPCOES_TRANSACAO,
  baixarEstoque,
  calcularValores,
  carregarParaValores,
  gravarItens,
  motivoIndisponivel,
  necessidadesDeEstoque,
  pedidoPublico,
} from './pedido.service.js';
import { criarComanda, travarAberta } from './comanda.service.js';
import { cardapioDaEquipe } from './equipe.service.js';
import { identidadeDaLoja } from './identidade.service.js';
import * as ilhaService from './ilha.service.js';
import { saldoDisponivel } from './publico.service.js';
import { idsDosSabores } from '@restaurante/shared/pizza';
import { bloqueioDoProduto, situacaoDaLoja } from './insumoDiario.service.js';
import { NAO_IMPRIMIU_MS, naoImprimiu, situacaoDoPdv, usaImpressao } from './presencaPdv.service.js';

/** Papéis que entram no app do garçom (o ADMIN trabalha pela retaguarda). */
export const PAPEIS_DO_GARCOM = ['GARCOM', 'DONO', 'ATENDENTE'];

const desligado = () =>
  new ErroHttp(403, 'O salão pelo celular está desligado nesta loja. Fale com o dono.', {
    codigo: 'SALAO_CELULAR_DESLIGADO',
  });

export async function salaoCelularAtivo(lojaId) {
  return lojaRepo.salaoCelularAtivo(lojaId);
}

/** 403 SALAO_CELULAR_DESLIGADO com o recurso desligado na loja. */
export async function exigirLigado(lojaId) {
  if (!(await salaoCelularAtivo(lojaId))) throw desligado();
}

/**
 * Tela inicial do app: quem entrou, a loja (nome, cor, logo), se o recurso está ligado e a situação do
 * PDV (`pdv: { usaImpressao, conectado, vistoEm }`, para a faixa "PDV da loja desconectado").
 */
export async function inicio(lojaId, usuario, agora = new Date()) {
  const [loja, ativo, pdv] = await Promise.all([identidadeDaLoja(lojaId), salaoCelularAtivo(lojaId), situacaoDoPdv(lojaId, agora)]);
  return { usuario: { id: usuario.id, nome: usuario.nome, papel: usuario.papel }, loja, ativo, pdv };
}

/** Só a situação do PDV (o app pergunta de tempos em tempos). */
export const pdv = (lojaId, agora = new Date()) => situacaoDoPdv(lojaId, agora);

/** Liga/desliga (retaguarda, DONO). Avisa o app do garçom na hora. */
export async function definirAtivo(lojaId, ativo) {
  await lojaRepo.definirSalaoCelular(lojaId, ativo);
  emitirParaEquipe(lojaId, 'salao:configurado', { ativo });
  return { ativo };
}

/**
 * Cardápio do PDV sem o prato por peso (só no balcão) e sem dados do delivery. Com as pizzas e a
 * `pizzaria` (tamanhos e bordas ativos; null = a loja não é pizzaria), como o PDV.
 */
export async function cardapio(lojaId, { turnoId } = {}, agora = new Date()) {
  const { turno, turnoAtivo, turnos, categorias, pizzaria } = await cardapioDaEquipe(lojaId, { turnoId }, agora);
  return { turno, turnoAtivo, turnos, pizzaria: pizzaria ?? null, categorias };
}

// ───────── O que o garçom vê ─────────

/** Linha da lista de comandas (também o que o socket do garçom recebe). Sem pagamentos. */
export function resumoDaComanda(c) {
  const itens = (c.itens ?? []).filter((i) => !i.canceladoEm);
  return {
    id: c.id,
    numeroDia: c.numeroDia,
    nomeCliente: c.nomeCliente,
    mesaRotulo: c.mesaRotulo ?? null,
    status: c.status,
    totalCentavos: c.totalCentavos,
    criadoEm: c.criadoEm,
    abertaPor: c.abertaPor ?? null,
    quantidadeItens: itens.reduce((s, i) => s + (i.pesoGramas ? 1 : i.quantidade), 0),
  };
}

/**
 * Situação de um item na cozinha: NAO_ENVIADO (lançado no balcão, ainda não enviado), ENVIADO (loja sem
 * impressão, ou item sem OP ligada), AGUARDANDO_IMPRESSAO (OP na fila do PDV), NAO_IMPRIMIU (OP pendente
 * há mais de 2 minutos) ou IMPRESSO.
 */
export function situacaoNaCozinha(item, op, { agora = new Date(), imprime = true } = {}) {
  if (!item.enviadoCozinha) return 'NAO_ENVIADO';
  if (!imprime || !op) return 'ENVIADO';
  if (op.status === 'IMPRESSO') return 'IMPRESSO';
  return naoImprimiu(op.desde, agora) ? 'NAO_IMPRIMIU' : 'AGUARDANDO_IMPRESSAO';
}

/** Comanda com os itens, quem lançou, de onde e a situação na cozinha. Sem pagamentos. */
export function comandaDoGarcom(c, impressao = new Map(), opcoes = {}) {
  return {
    ...resumoDaComanda(c),
    itens: c.itens.map((i) => ({
      id: i.id,
      produtoId: i.produtoId,
      nome: i.nome,
      quantidade: i.quantidade,
      pesoGramas: i.pesoGramas,
      precoUnitarioCentavos: i.precoUnitarioCentavos,
      totalCentavos: i.totalCentavos,
      observacao: i.observacao,
      adicionais: i.adicionais,
      opcao: i.opcao ?? null,
      escolhas: i.escolhas ?? [],
      // Pizza: tamanho, sabores (na ordem) e borda (null = não é pizza).
      pizza: i.pizza ?? null,
      origemLancamento: i.origemLancamento ?? 'PDV',
      lancadoPor: i.lancadoPor ?? null,
      cozinha: situacaoNaCozinha(i, impressao.get(i.id), opcoes),
    })),
  };
}

async function comandaComImpressao(pedido, agora = new Date()) {
  const publica = pedidoPublico(pedido);
  const [ops, imprime] = await Promise.all([envioRepo.impressaoDosItens(publica.itens.map((i) => i.id)), usaImpressao(pedido.lojaId)]);
  return comandaDoGarcom(publica, ops, { agora, imprime });
}

const naoEncontrada = () => new ErroHttp(404, 'Comanda não encontrada', { codigo: 'NAO_ENCONTRADO' });

/** Comandas abertas; `naoImprimiu` = alguma OP pendente há mais de 2 min (só em loja que imprime). */
export async function listarAbertas(lojaId, agora = new Date()) {
  const abertas = await comandaRepo.listarAbertas(lojaId);
  const atrasadas = (await usaImpressao(lojaId))
    ? await envioRepo.comandasComOpAtrasada(lojaId, abertas.map((p) => p.id), new Date(agora.getTime() - NAO_IMPRIMIU_MS))
    : new Set();
  return abertas.map((p) => ({ ...resumoDaComanda(pedidoPublico(p)), naoImprimiu: atrasadas.has(p.id) }));
}

export async function buscarComanda(lojaId, id, agora = new Date()) {
  const p = await pedidoRepo.buscarPorId(id);
  if (!p || p.lojaId !== lojaId || p.canal !== 'SALAO') throw naoEncontrada();
  return comandaComImpressao(p, agora);
}

/** "Esgotado" (0), "Só 1 disponível", "Só 2 disponíveis". */
export const textoDisponivel = (n) => (n <= 0 ? 'Esgotado' : n === 1 ? 'Só 1 disponível' : `Só ${n} disponíveis`);

// ───────── Envios (idempotentes) ─────────

/** Envio já processado com este id: confere que é da mesma loja e do mesmo tipo. */
function conferirRepetido(envio, lojaId, tipo) {
  if (envio.lojaId !== lojaId || envio.tipo !== tipo) {
    throw new ErroHttp(409, 'Este envio já foi usado para outra coisa', { codigo: 'CHAVE_EM_USO' });
  }
}

/**
 * Abrir comanda pelo celular. Repetido (mesmo `idEnvio`) = a mesma comanda, sem abrir outra.
 * @returns {Promise<{ comanda: object, repetido: boolean }>}
 */
export async function abrirComanda(lojaId, usuario, { idEnvio, nomeCliente, mesaRotulo = null }, agora = new Date()) {
  const r = await prisma.$transaction(async (tx) => {
    await envioRepo.travarId(idEnvio, tx);
    const envio = await envioRepo.buscar(idEnvio, tx);
    if (envio) {
      conferirRepetido(envio, lojaId, 'ABRIR_COMANDA');
      return { pedido: await pedidoRepo.buscarPorId(envio.pedidoId, tx), repetido: true };
    }
    const pedido = await criarComanda(tx, lojaId, { nomeCliente, mesaRotulo }, { usuarioId: usuario.id, agora });
    await envioRepo.criar(
      { id: idEnvio, lojaId, usuarioId: usuario.id, tipo: 'ABRIR_COMANDA', pedidoId: pedido.id, criadoEm: agora },
      tx,
    );
    return { pedido, repetido: false };
  }, OPCOES_TRANSACAO);
  if (!r.repetido) emitirParaEquipe(lojaId, 'pedido:novo', pedidoPublico(r.pedido));
  return { comanda: await comandaComImpressao(r.pedido, agora), repetido: r.repetido };
}

/**
 * Motivo para recusar a linha antes da baixa (produto, sabores da pizza, insumo do dia, adicionais,
 * tamanho e borda), ou null. `produtos` = os produtos do lote e os sabores das pizzas.
 */
function recusaDaLinha(produto, linha, produtos, pizzaria, pendentes = []) {
  const motivo = motivoIndisponivel(produto, { canal: 'SALAO' });
  if (motivo) return { codigo: 'PRODUTO_INDISPONIVEL', motivo: `Indisponível: ${motivo}` };
  if (produto.tipoPreco === 'POR_KG') return { codigo: 'POR_KG_SO_NO_BALCAO', motivo: 'Vendido por peso: só no balcão' };
  // Cada sabor da pizza também precisa estar à venda (como no PDV).
  for (const id of idsDosSabores(linha.pizza)) {
    if (id === produto.id) continue;
    const sabor = produtos.get(id);
    const doSabor = motivoIndisponivel(sabor, { canal: 'SALAO' });
    if (doSabor) return { codigo: 'PRODUTO_INDISPONIVEL', motivo: `Indisponível: ${sabor?.nome ?? 'sabor'} (${doSabor})` };
  }
  const insumos = bloqueioDoProduto(produto, pendentes);
  if (insumos.length) {
    return {
      codigo: 'INSUMO_PENDENTE',
      motivo: `Bloqueado: falta informar o estoque de hoje de ${insumos.map((i) => i.nome).join(', ')}`,
      insumos,
    };
  }
  try {
    calcularValores([linha], produtos, 0, pizzaria);
  } catch (err) {
    if (err instanceof ErroHttp) return { codigo: err.codigo, motivo: err.message };
    throw err;
  }
  return null;
}

/** Comanda do envio: pelo id do servidor ou pelo id do envio que a abriu (comanda aberta offline). */
async function idDaComanda(tx, lojaId, { comandaId, comandaIdEnvio }) {
  if (comandaId) return comandaId;
  const envio = await envioRepo.comandaDoEnvio(lojaId, comandaIdEnvio, tx);
  if (!envio) throw naoEncontrada();
  return envio.pedidoId;
}

/**
 * Lança um lote de itens numa comanda aberta. Aceitos e recusados vão na resposta e ficam
 * guardados para a idempotência. Nenhum aceito = 409 LOTE_RECUSADO (também guardado).
 * @param {{ idEnvio: string, comandaId?: number, comandaIdEnvio?: string,
 *   itens: { produtoId: number, quantidade: number, observacao?: string | null,
 *            adicionais?: { adicionalId: number, quantidade: number }[] }[] }} dados
 * @returns {Promise<{ comanda: object, envio: { aceitos: object[], recusados: object[] }, repetido: boolean }>}
 */
export async function lancarItens(lojaId, usuario, dados, agora = new Date()) {
  const r = await prisma.$transaction(async (tx) => {
    await envioRepo.travarId(dados.idEnvio, tx);
    const envio = await envioRepo.buscar(dados.idEnvio, tx);
    if (envio) {
      conferirRepetido(envio, lojaId, 'LANCAR_ITENS');
      return { pedidoId: envio.pedidoId, resultado: envio.resultado, repetido: true, trabalhos: [] };
    }

    const pedidoId = await idDaComanda(tx, lojaId, dados);
    await travarAberta(tx, lojaId, pedidoId);

    // Produtos do lote e os sabores das pizzas; com pizza, os tamanhos e as bordas da loja.
    const { produtosPorId: produtos, pizzaria } = await carregarParaValores(tx, lojaId, dados.itens);
    const insumoIds = [...new Set([...produtos.values()].flatMap((p) => p.insumos.map((pi) => pi.insumoId)))];
    await envioRepo.travarEstoque(
      [...produtos.values()].filter((p) => p.controlaEstoque).map((p) => p.id),
      insumoIds,
      tx,
    );
    // Insumos do dia ainda não informados (lidos na hora, com o estoque já travado).
    const { pendentes } = insumoIds.length ? await situacaoDaLoja(lojaId, agora, tx) : { pendentes: [] };
    // O envio entra antes dos itens (os itens apontam para ele); o resultado vai no fim.
    await envioRepo.criar({ id: dados.idEnvio, lojaId, usuarioId: usuario.id, tipo: 'LANCAR_ITENS', pedidoId, criadoEm: agora }, tx);

    const aceitos = [];
    const recusados = [];
    for (const [indice, item] of dados.itens.entries()) {
      const produto = produtos.get(item.produtoId);
      const base = { indice, produtoId: item.produtoId, nome: produto?.nome ?? null, quantidade: item.quantidade };
      // Uma unidade por item (como o toque no PDV): o balcão remove e divide por unidade.
      const unidades = Array.from({ length: item.quantidade }, () => ({
        produtoId: item.produtoId,
        quantidade: 1,
        observacao: item.observacao ?? null,
        adicionais: item.adicionais,
        // Opção escolhida (ex.: Jarra); sem ela, num produto com opções, a linha volta recusada.
        opcaoId: item.opcaoId ?? null,
        escolhas: item.escolhas ?? [],
        // Pizza: tamanho, sabores e borda (preço do tamanho e da borda nele, do banco).
        ...(item.pizza && { pizza: item.pizza }),
      }));
      const recusa = produto ? recusaDaLinha(produto, unidades[0], produtos, pizzaria, pendentes) : { codigo: 'PRODUTO_INDISPONIVEL', motivo: 'Indisponível: não existe mais' };
      if (recusa) {
        recusados.push({ ...base, ...recusa });
        continue;
      }
      const { linhas } = calcularValores(unidades, produtos, 0, pizzaria);
      // Savepoint: linha sem estoque volta sozinha (a baixa de um produto e de um insumo da mesma
      // linha ou é toda feita ou nada), sem desfazer as linhas já aceitas.
      await tx.$executeRaw`SAVEPOINT linha_garcom`;
      try {
        await baixarEstoque(tx, necessidadesDeEstoque(linhas));
      } catch (err) {
        if (!(err instanceof ErroHttp)) throw err;
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT linha_garcom`;
        if (err.codigo !== 'ESTOQUE_INSUFICIENTE') {
          recusados.push({ ...base, codigo: err.codigo, motivo: err.message });
          continue;
        }
        // Quanto há agora (os registros já estão travados): "Só 2 disponíveis" / "Esgotado".
        const disponivel = saldoDisponivel(await envioRepo.estoqueDoProduto(produto.id, tx)) ?? 0;
        recusados.push({ ...base, codigo: err.codigo, motivo: textoDisponivel(disponivel), disponivel });
        continue;
      }
      await tx.$executeRaw`RELEASE SAVEPOINT linha_garcom`;
      const itemIds = await gravarItens(tx, pedidoId, linhas, usuario.id, { origem: 'GARCOM', envioGarcomId: dados.idEnvio });
      aceitos.push({ ...base, itemIds });
    }

    let trabalhos = [];
    if (aceitos.length) {
      await comandaRepo.recalcularTotais(pedidoId, tx);
      trabalhos = await ilhaService.enviarItensACozinha(tx, {
        lojaId,
        pedidoId,
        usuarioId: usuario.id,
        agora,
        itemIds: aceitos.flatMap((a) => a.itemIds),
      });
    }
    const resultado = { aceitos, recusados };
    await tx.envioGarcom.update({ where: { id: dados.idEnvio }, data: { resultado } });
    return { pedidoId, resultado, repetido: false, trabalhos };
  }, OPCOES_TRANSACAO);

  const pedido = await pedidoRepo.buscarPorId(r.pedidoId);
  if (!r.repetido && r.resultado.aceitos.length) {
    emitirParaEquipe(lojaId, 'pedido:atualizado', pedidoPublico(pedido));
    if (r.trabalhos.length) emitirParaEquipe(lojaId, 'impressao:nova', r.trabalhos[0]);
  }
  const comanda = await comandaComImpressao(pedido, agora);
  if (!r.resultado.aceitos.length) {
    throw new ErroHttp(409, 'Nenhum item foi lançado: todos foram recusados.', {
      codigo: 'LOTE_RECUSADO',
      detalhes: { envio: r.resultado, comanda },
    });
  }
  return { comanda, envio: r.resultado, repetido: r.repetido };
}
