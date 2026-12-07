/**
 * Fila de impressão do agente do PDV (balcão), por loja. O agente reserva os pendentes da sua loja,
 * imprime em ordem de id e só confirma depois que a impressora aceitou.
 * Confirmar é idempotente (UPDATE condicionado): o mesmo id duas vezes não
 * muda nada. Falha só incrementa `tentativas`; o trabalho continua PENDENTE
 * e volta na próxima busca (nada se perde).
 */
import { ErroHttp } from '../lib/erros.js';
import { emitirParaEquipe } from '../lib/eventos.js';
import { HORA_VIRADA_PADRAO, diaOperacional, intervaloDoDia } from '../lib/fuso.js';
import { horaViradaDe } from './diaOperacional.service.js';
import { relatorioDoDia } from './relatorio.service.js';
import * as impressaoRepo from '../repositories/impressao.repository.js';
import * as pedidoRepo from '../repositories/pedido.repository.js';
import * as lojaService from './loja.service.js';
import { entregaNoMapa, pedidoPublico, ehDaLoja } from './pedido.service.js';
import { resumoParaCupom } from './caixa.service.js';
import { registrarAgente } from './presencaPdv.service.js';
import * as ilhaRepo from '../repositories/ilha.repository.js';
import { ilhasDasOrdens, itensDaIlha, outrasIlhas } from '@restaurante/shared/ilhas';

/** Quantos trabalhos por busca (o agente busca de novo enquanto vier cheio). */
export const LIMITE_PENDENTES = 50;
/**
 * Quanto vale a reserva de um agente. Imprimir um cupom leva segundos (o agente
 * desiste em 30 s); se o agente cair, depois disso o trabalho volta a ficar livre.
 */
export const RESERVA_MS = 2 * 60_000;
/** Além do dia local, pega as últimas horas (pedido de 23h50 impresso depois da meia-noite). */
const HORAS_ANTES_DO_DIA = 2;
const MAX_ERRO = 500;

/**
 * A partir de quando um pendente ainda vale: início do dia OPERACIONAL ou
 * `HORAS_ANTES_DO_DIA` atrás, o que vier antes. Evita que um PDV ligado pela
 * primeira vez (ou depois de dias sem impressora) despeje cupons antigos.
 */
export function inicioDaJanela(agora, horaVirada = HORA_VIRADA_PADRAO) {
  const inicioDoDia = intervaloDoDia(diaOperacional(agora, horaVirada), horaVirada).inicio;
  return new Date(Math.min(inicioDoDia.getTime(), agora.getTime() - HORAS_ANTES_DO_DIA * 3_600_000));
}

/**
 * Itens do documento: os vinculados (OP ou CANCELAMENTO_ITEM); sem vínculo (trabalho antigo ou
 * reimpressão) e com ilha, os itens ativos dela; da principal, o pedido inteiro.
 */
function itensDoTrabalho(t) {
  const vinculados = (t.itens ?? []).map((v) => v.itemPedido);
  if (vinculados.length) return vinculados;
  return t.ilhaId ? itensDaIlha(t.pedido.itens, t.ilhaId) : t.pedido.itens;
}

/**
 * Rodapé da OP: as outras ilhas com itens no pedido (no salão, no mesmo envio à cozinha: os
 * itens enviados no mesmo instante).
 */
function outrasIlhasDaOp(t, itens, nomes, padraoId) {
  if (t.tipo !== 'PEDIDO' || !t.ilhaId) return [];
  let base = t.pedido.itens;
  if (t.pedido.canal === 'SALAO') {
    const envios = new Set(itens.map((i) => i.enviadoCozinhaEm?.getTime?.() ?? null));
    base = base.filter((i) => envios.has(i.enviadoCozinhaEm?.getTime?.() ?? null));
  }
  return outrasIlhas(t.ilhaId, base, nomes, padraoId);
}

/** Quando os itens do documento foram para a cozinha (o primeiro; reimpressão mantém a hora do envio). */
function envioDoTrabalho(t) {
  const datas = (t.itens ?? []).map((v) => v.itemPedido?.enviadoCozinhaEm).filter(Boolean).map((d) => new Date(d).getTime());
  return datas.length ? new Date(Math.min(...datas)) : null;
}

const trabalhoPublico = (t, { nomes = new Map(), padraoId = null } = {}) => {
  const itens = t.pedido ? itensDoTrabalho(t) : [];
  return {
    id: t.id,
    tipo: t.tipo,
    status: t.status,
    tentativas: t.tentativas,
    ultimoErro: t.ultimoErro,
    criadoEm: t.criadoEm,
    impressoEm: t.impressoEm,
    pedidoId: t.pedidoId,
    caixaId: t.caixaId,
    dataRelatorio: t.dataRelatorio ? t.dataRelatorio.toISOString().slice(0, 10) : null,
    reservadoPor: t.reservadoPor ?? null,
    reservadoAte: t.reservadoAte ?? null,
    // Destino: sem ilha = impressora principal (cupom completo); com ilha = documento da ilha.
    ilha: t.ilha ? { id: t.ilha.id, nome: t.ilha.nome } : null,
    naPrincipal: Boolean(t.naPrincipal),
    // OP do salão do segundo envio em diante ("ADICIONAL – Comanda <nome>").
    adicional: Boolean(t.adicional),
    // Comanda de refação (pedido perdido pelo entregador do Taaki): aviso grande no topo com o
    // nome do entregador. Só vai para o PDV 0.3.17+ (reserva com documentos >= 4).
    refacao: t.refacao ? { entregador: t.pedido?.chamado?.entregador?.usuario?.nome ?? null } : null,
    // Quem enviou à cozinha ou removeu o item.
    usuario: t.usuario ? { nome: t.usuario.nome } : null,
    // OP de um lote lançado pelo app do garçom: o rodapé diz "Garçom: <nome>".
    garcom: t.tipo === 'PEDIDO' && itens.length > 0 && itens.every((i) => i.origemLancamento === 'GARCOM'),
    // Hora do envio à cozinha (OP do salão; a reimpressão mostra a do envio, não a de agora).
    enviadoEm: envioDoTrabalho(t),
    outrasIlhas: t.pedido ? outrasIlhasDaOp(t, itens, nomes, padraoId) : [],
    ...(t.pedido
      ? {
          pedido: {
            ...pedidoPublico({ ...t.pedido, itens }),
            ...entregaNoMapa(t.pedido),
            // Atendente do PDV (ticket e OP); a fila só vai para a equipe.
            registradoPor: t.pedido.criadoPor?.nome ?? null,
          },
        }
      : {}),
  };
};

/**
 * FECHAMENTO não tem pedido: leva o resumo do caixa (sem esperado nem
 * diferença). RELATORIO_DIA leva o relatório do dia operacional, calculado agora.
 */
async function comResumo(lojaId, t, agora, contexto) {
  const publico = trabalhoPublico(t, contexto);
  if (t.caixaId) publico.caixa = await resumoParaCupom(t.caixaId);
  if (t.dataRelatorio) publico.relatorio = await relatorioDoDia(lojaId, publico.dataRelatorio, agora);
  return publico;
}

/**
 * Agente de impressão: reserva os pendentes livres da loja (atômico; ver
 * `reservarPendentes` no repository) e devolve só esses:
 * `{ restaurante: { nome }, limite, reservaMs, trabalhos }`.
 * Chamar de novo com o mesmo `agente` renova a reserva dos que ele ainda tem.
 * @param {string} agente identificador do PDV (estável por computador)
 * @param {{ limite?: number, ilhas?: boolean, documentos?: number }} [opcoes] `ilhas`: o agente entende
 *   documentos de ilha (PDV 0.3.8+). Sem isso, só os da principal: o PDV antigo nunca imprime um
 *   documento de ilha na impressora do balcão. `documentos` >= 2 (PDV 0.3.9+): entende o
 *   CANCELAMENTO_ITEM; sem isso, ele fica na fila esperando o PDV novo. `documentos` >= 3 (PDV 0.3.10+):
 *   entende a PRE_CONTA (pré-conta do salão). `documentos` >= 4 (PDV 0.3.17+): entende a comanda de
 *   refação (pedido perdido pelo entregador do Taaki). `documentos` >= 5 (PDV 0.3.20+): entende a
 *   pizza (tamanho, sabores e borda); pedido com pizza espera o PDV novo.
 */
export async function reservarPendentes(lojaId, agente, agora = new Date(), { limite = LIMITE_PENDENTES, ilhas = false, documentos = 1 } = {}) {
  const loja = await lojaService.buscar(lojaId);
  // Presença do PDV (aviso "PDV da loja desconectado" no app do garçom).
  await registrarAgente(lojaId, agora);
  const ids = await impressaoRepo.reservarPendentes({
    lojaId,
    agente,
    desde: inicioDaJanela(agora, horaViradaDe(loja)),
    agora,
    ate: new Date(agora.getTime() + RESERVA_MS),
    limite: Math.min(limite, LIMITE_PENDENTES),
    ilhas,
    documentos,
  });
  const trabalhos = ids.length ? await impressaoRepo.buscarVarios(lojaId, ids) : [];
  const contexto = trabalhos.some((t) => t.ilhaId) ? await contextoDasIlhas(lojaId) : undefined;
  return {
    restaurante: { nome: loja.nome },
    limite: LIMITE_PENDENTES,
    reservaMs: RESERVA_MS,
    trabalhos: await Promise.all(trabalhos.map((t) => comResumo(lojaId, t, agora, contexto))),
  };
}

/** Nomes das ilhas (todas, inclusive desativadas) e a padrão, para o rodapé da OP. */
async function contextoDasIlhas(lojaId) {
  const ilhas = await ilhaRepo.listar(lojaId);
  return { nomes: new Map(ilhas.map((i) => [i.id, i.nome])), padraoId: ilhas.find((i) => i.padrao)?.id ?? null };
}

/** Reservado por OUTRO agente, com a reserva valendo: este não pode confirmar nem falhar. */
function conferirReserva(trabalho, agente, agora) {
  if (!trabalho?.reservadoPor) return;
  if (trabalho.reservadoPor !== agente && trabalho.reservadoAte > agora && trabalho.status === 'PENDENTE') {
    throw new ErroHttp(409, 'Este cupom está com outro computador', { codigo: 'TRABALHO_RESERVADO' });
  }
}

/**
 * Idempotente: a primeira chamada marca IMPRESSO; as seguintes devolvem o
 * mesmo trabalho com `jaConfirmado: true` (200, sem mudar `impressoEm`).
 * Reservado por outro agente (reserva valendo) = 409 TRABALHO_RESERVADO.
 */
export async function confirmar(lojaId, id, agora = new Date(), { agente }) {
  conferirReserva(await impressaoRepo.buscar(lojaId, id), agente, agora);
  const mudou = await impressaoRepo.confirmarSeNaoImpresso(lojaId, id, agora);
  const trabalho = await impressaoRepo.buscar(lojaId, id);
  if (!trabalho) throw new ErroHttp(404, 'Trabalho de impressão não encontrado', { codigo: 'NAO_ENCONTRADO' });
  return { trabalho: trabalhoPublico(trabalho), jaConfirmado: mudou === 0 };
}

/**
 * Incrementa `tentativas`, guarda o erro e libera a reserva. Já impresso = 409
 * (não volta a pendente). Reservado por outro agente = 409 TRABALHO_RESERVADO.
 */
export async function registrarFalha(lojaId, id, erro, { agente, agora = new Date() }) {
  conferirReserva(await impressaoRepo.buscar(lojaId, id), agente, agora);
  const mensagem = String(erro ?? '').trim().slice(0, MAX_ERRO) || 'Falha na impressão';
  const mudou = await impressaoRepo.registrarFalhaSePendente(lojaId, id, mensagem);
  const trabalho = await impressaoRepo.buscar(lojaId, id);
  if (!trabalho) throw new ErroHttp(404, 'Trabalho de impressão não encontrado', { codigo: 'NAO_ENCONTRADO' });
  if (mudou === 0) {
    throw new ErroHttp(409, 'Trabalho já foi impresso', { codigo: 'TRABALHO_IMPRESSO' });
  }
  return { trabalho: trabalhoPublico(trabalho) };
}

/**
 * Para onde o "Reimprimir" do PDV pode mandar: a principal (ticket) e cada ilha que recebe a
 * ordem de produção e tem itens no pedido (com impressora própria; com a opção da loja ligada,
 * todas). `[{ ilhaId: null | number, nome }]`.
 */
export async function destinosDeReimpressao(lojaId, pedidoId) {
  const pedido = await pedidoRepo.buscarStatus(pedidoId);
  if (!ehDaLoja(pedido, lojaId)) throw new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });
  const [itens, ctx, ilhas, todas] = await Promise.all([
    ilhaRepo.ilhasDosItens(pedidoId),
    ilhaRepo.contexto(lojaId),
    ilhaRepo.listar(lojaId),
    ilhaRepo.imprimeOrdemProducao(lojaId),
  ]);
  const nomes = new Map(ilhas.map((i) => [i.id, i.nome]));
  const salao = pedido.canal === 'SALAO';
  const ordens = ilhasDasOrdens(itens, { comImpressora: ctx.comImpressora, todas: todas || salao, padraoId: ctx.padraoId });
  return [
    { ilhaId: null, nome: 'Impressora principal' },
    ...ordens.filter((id) => nomes.has(id)).map((id) => ({ ilhaId: id, nome: nomes.get(id) })),
  ];
}

/**
 * "Reimprimir" do PDV: um trabalho NOVO (outro id), nunca reabre o antigo.
 * Pedido cancelado reimprime o cupom de cancelamento; senão, o do pedido.
 * `ilhaId`: o documento daquela ilha (só os itens dela); ausente = principal, como antes.
 * Ilha sem itens no pedido = 422 ILHA_SEM_ITENS.
 */
export async function reimprimir(lojaId, pedidoId, { ilhaId = null } = {}) {
  const pedido = await pedidoRepo.buscarStatus(pedidoId);
  if (!ehDaLoja(pedido, lojaId)) throw new ErroHttp(404, 'Pedido não encontrado', { codigo: 'NAO_ENCONTRADO' });
  if (ilhaId != null) {
    const itens = await ilhaRepo.ilhasDosItens(pedidoId);
    if (!itens.some((i) => i.ilhaId === ilhaId) || !(await ilhaRepo.buscar(lojaId, ilhaId))) {
      throw new ErroHttp(422, 'Este pedido não tem itens desta ilha', { codigo: 'ILHA_SEM_ITENS' });
    }
  }
  const tipo = pedido.status === 'CANCELADO' ? 'CANCELAMENTO' : 'PEDIDO';
  const trabalho = await pedidoRepo.criarTrabalhoImpressao({ lojaId, pedidoId, tipo, status: 'PENDENTE', ...(ilhaId != null && { ilhaId }) });
  emitirParaEquipe(lojaId, 'impressao:nova', trabalho);
  return trabalho;
}

/**
 * Botão "Imprimir na principal" do aviso de ilha offline: os documentos pendentes daquela ilha
 * passam a sair na principal com o destaque "ILHA: <nome>" e saem da fila da ilha (não
 * imprimem de novo quando ela voltar). Nunca automático. Devolve os ids.
 */
export async function imprimirIlhaNaPrincipal(lojaId, ilhaId, agente, agora = new Date()) {
  if (!(await ilhaRepo.buscar(lojaId, ilhaId))) throw new ErroHttp(404, 'Ilha não encontrada', { codigo: 'NAO_ENCONTRADO' });
  const ids = await impressaoRepo.mandarIlhaParaPrincipal({
    lojaId,
    ilhaId,
    agente,
    agora,
    ate: new Date(agora.getTime() + RESERVA_MS),
  });
  if (ids.length) emitirParaEquipe(lojaId, 'impressao:nova', { ilhaId, naPrincipal: true });
  return { ids };
}

// ───────── Reimprimir na comanda do salão ─────────

const unidades = (itens) => itens.reduce((s, i) => s + (i.pesoGramas ? 1 : i.quantidade), 0);

/**
 * Documentos da comanda que dá para reimprimir (puro): uma linha por ordem de produção ORIGINAL
 * (envio × ilha; a reimpressão tem os mesmos itens e o mesmo envio e não aparece de novo), com o
 * número do envio (1º, 2º…) e as unidades ainda na comanda (envio sem nenhuma = fora da lista),
 * e a conta e a pré-conta (a mais recente de cada), quando existirem. Ordem: envios, ilhas por nome, conta no fim.
 * @param {Awaited<ReturnType<typeof impressaoRepo.documentosDoPedido>>} trabalhos
 */
export function documentosDaComanda(trabalhos) {
  const ops = [];
  const vistos = new Set();
  for (const t of trabalhos) {
    if (t.tipo !== 'PEDIDO' || !t.ilhaId) continue;
    const itens = (t.itens ?? []).map((v) => v.itemPedido);
    const datas = itens.map((i) => i.enviadoCozinhaEm).filter(Boolean).map((d) => new Date(d).getTime());
    if (!datas.length) continue;
    const envio = Math.min(...datas);
    const chave = `${envio}:${t.ilhaId}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    ops.push({ t, envio, ativos: itens.filter((i) => !i.canceladoEm) });
  }
  const envios = [...new Set(ops.map((o) => o.envio))].sort((a, b) => a - b);
  const documentos = ops
    .filter((o) => o.ativos.length)
    .map((o) => ({
      trabalhoId: o.t.id,
      tipo: 'ORDEM_PRODUCAO',
      ilha: o.t.ilha ? { id: o.t.ilha.id, nome: o.t.ilha.nome } : null,
      envio: envios.indexOf(o.envio) + 1,
      adicional: Boolean(o.t.adicional),
      enviadoEm: new Date(o.envio),
      quantidade: unidades(o.ativos),
    }))
    .sort((a, b) => a.envio - b.envio || String(a.ilha?.nome).localeCompare(String(b.ilha?.nome), 'pt-BR'));
  // Conta e pré-conta: a mais recente de cada (reimprimir mostra o estado de agora da comanda).
  for (const tipo of ['CONTA', 'PRE_CONTA']) {
    const doc = trabalhos.filter((t) => t.tipo === tipo).at(-1);
    if (doc) documentos.push({ trabalhoId: doc.id, tipo, ilha: null, envio: null, adicional: false, enviadoEm: null, quantidade: null });
  }
  return documentos;
}

async function comandaDaLoja(lojaId, pedidoId) {
  const pedido = await pedidoRepo.buscarStatus(pedidoId);
  if (!ehDaLoja(pedido, lojaId) || pedido.canal !== 'SALAO') throw new ErroHttp(404, 'Comanda não encontrada', { codigo: 'NAO_ENCONTRADO' });
  return pedido;
}

/** `GET /equipe/comandas/:id/documentos`: o que o "Reimprimir" da comanda oferece. */
export async function documentosParaReimprimir(lojaId, pedidoId) {
  await comandaDaLoja(lojaId, pedidoId);
  return documentosDaComanda(await impressaoRepo.documentosDoPedido(lojaId, pedidoId));
}

/**
 * "Reimprimir" da comanda: um trabalho NOVO igual ao escolhido. Ordem de produção = a mesma ilha,
 * o mesmo envio ("ADICIONAL" e quem enviou) e só os itens dela que continuam na comanda; conta =
 * a conta de novo. Documento que não é da lista (outra comanda, cancelamento…) = 404; envio sem
 * itens na comanda = 422 NADA_A_REIMPRIMIR.
 */
export async function reimprimirDaComanda(lojaId, pedidoId, trabalhoId) {
  await comandaDaLoja(lojaId, pedidoId);
  const original = (await impressaoRepo.documentosDoPedido(lojaId, pedidoId)).find((t) => t.id === trabalhoId);
  if (!original) throw new ErroHttp(404, 'Documento não encontrado nesta comanda', { codigo: 'NAO_ENCONTRADO' });
  let dados = { lojaId, pedidoId, tipo: original.tipo, status: 'PENDENTE' };
  if (original.tipo === 'PEDIDO') {
    const itemIds = original.itens.map((v) => v.itemPedido).filter((i) => !i.canceladoEm).map((i) => i.id);
    if (!itemIds.length) {
      throw new ErroHttp(422, 'Os itens deste envio já saíram da comanda', { codigo: 'NADA_A_REIMPRIMIR' });
    }
    dados = { ...dados, ilhaId: original.ilhaId, adicional: original.adicional, usuarioId: original.usuarioId, itemIds };
  }
  const trabalho = await pedidoRepo.criarTrabalhoImpressao(dados);
  emitirParaEquipe(lojaId, 'impressao:nova', trabalho);
  return trabalho;
}
