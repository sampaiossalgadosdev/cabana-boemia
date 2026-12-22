/**
 * Lojas da plataforma.
 * - Site atual (cabana.managerpix.com.br), rotas antigas (/publico/cardapio etc.)
 *   (cardápio, bairros, config, pedido sem `lojaSlug`): a LOJA PADRÃO (Cabana Boemia, slug `cabana-boemia`).
 * - App e rotas novas: a loja do slug (/publico/lojas/:slug/..., `lojaSlug` no pedido).
 * - Equipe: DONO e ATENDENTE, a loja do cadastro; ADMIN (sem loja) informa a loja
 *   (cabeçalho X-Loja / `auth.loja` no socket); sem informar = 400 LOJA_OBRIGATORIA.
 */
import { lojasComAgora } from './agora.service.js';
import { prisma } from '../lib/prisma.js';
import { ErroHttp, ehDuplicado, ehInexistente } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as lojaRepo from '../repositories/loja.repository.js';
import * as turnoRepo from '../repositories/turno.repository.js';
import { calcularTurnoAtivo, calcularProximaAbertura } from './turno.service.js';
import { identidade, limparImagensDaLoja } from './identidade.service.js';
import { pinoDoCorpo } from './endereco.service.js';
import { formatarDinheiro } from '@restaurante/shared/cupom';
import { minimoFreteGratisPlataforma } from '../lib/pagamentoOnline.js';
import { TERMO_HIBRIDO_VERSAO } from '@restaurante/shared/hibrido';
import { garantirIlhaPadrao } from './ilha.service.js';

/** Cidade da loja: existente e ativa (null = a sede). Senão 422 CIDADE_INVALIDA. */
async function conferirCidade(dados) {
  if (dados.cidadeId == null) return;
  const cidade = await prisma.cidade.findUnique({ where: { id: dados.cidadeId }, select: { ativo: true } });
  if (!cidade?.ativo) {
    throw new ErroHttp(422, 'Cidade não encontrada', { codigo: 'CIDADE_INVALIDA', detalhes: [{ campo: 'cidadeId', mensagem: 'Escolha uma cidade ativa' }] });
  }
}

/** Loja que o site atual atende (rotas sem slug). */
export const SLUG_LOJA_PADRAO = 'cabana-boemia';

// O id da loja padrão não muda (a migration cria a Cabana uma vez): guardado
// depois da primeira leitura. Só o id: a configuração é lida a cada uso.
let idPadrao = null;

const semLoja = () =>
  new ErroHttp(503, 'Loja não configurada. Rode as migrations do banco.', { codigo: 'LOJA_NAO_CONFIGURADA' });
const lojaObrigatoria = () =>
  new ErroHttp(400, 'Escolha a loja (cabeçalho X-Loja)', { codigo: 'LOJA_OBRIGATORIA' });
const lojaNaoEncontrada = () => new ErroHttp(404, 'Loja não encontrada', { codigo: 'LOJA_NAO_ENCONTRADA' });

/** Id da loja padrão (Cabana Boemia). Sem a loja no banco = 503. */
export async function lojaPadraoId() {
  if (idPadrao != null) return idPadrao;
  const loja = await lojaRepo.buscarPorSlug(SLUG_LOJA_PADRAO);
  if (!loja) throw semLoja();
  idPadrao = loja.id;
  return idPadrao;
}

/**
 * Loja em que o usuário da equipe trabalha: DONO e ATENDENTE, a do cadastro
 * (se informarem outra = 403 LOJA_PROIBIDA); ADMIN, a informada (slug ou id;
 * inexistente = 404; sem informar = 400 LOJA_OBRIGATORIA: o ADMIN não tem loja).
 * @param {{ lojaId: number | null, papel?: string }} usuario
 * @param {string | number | null} [informada] valor do X-Loja / auth.loja
 */
export async function lojaDoUsuario(usuario, informada = null) {
  const ref = informada == null ? '' : String(informada).trim();
  if (usuario.lojaId != null) {
    if (ref && ref !== String(usuario.lojaId) && (await lojaRepo.buscarPorSlug(ref))?.id !== usuario.lojaId) {
      throw new ErroHttp(403, 'Sem acesso a esta loja', { codigo: 'LOJA_PROIBIDA' });
    }
    return usuario.lojaId;
  }
  // Sem loja no cadastro só o ADMIN escolhe a loja pelo X-Loja (o entregador, também sem loja, não
  // passa por aqui hoje; se um dia passar, não vira dono de loja nenhuma). Auditoria de 14/12/2026.
  if (usuario.papel !== 'ADMIN') throw new ErroHttp(403, 'Sem acesso a esta loja', { codigo: 'LOJA_PROIBIDA' });
  if (!ref) throw lojaObrigatoria();
  const loja = /^\d+$/.test(ref) ? await lojaRepo.buscarPorId(Number(ref)) : await lojaRepo.buscarPorSlug(ref);
  if (!loja) throw lojaNaoEncontrada();
  return loja.id;
}

/** Loja com a configuração; inexistente = 404. */
export async function buscar(lojaId, db) {
  const loja = await lojaRepo.buscarPorId(lojaId, db);
  if (!loja) throw new ErroHttp(404, 'Loja não encontrada', { codigo: 'NAO_ENCONTRADO' });
  return loja;
}

/** Loja ATIVA pelo slug (rotas públicas e pedido do cliente); inexistente ou inativa = 404. */
export async function buscarAtivaPorSlug(slug) {
  const loja = await lojaRepo.buscarPorSlug(String(slug ?? '').trim().toLowerCase());
  if (!loja?.ativa) throw lojaNaoEncontrada();
  return loja;
}

// ───────── Vitrine (público) ─────────

/** O que o cliente vê de uma loja (sem configuração interna). */
export const lojaResumo = (l) => ({ nome: l.nome, slug: l.slug, logoUrl: l.logoUrl ?? null });

/**
 * Lojas ativas para a escolha no app: identidade, se está aberta agora e a
 * próxima abertura (mesmo formato do cardápio: `{ turno, em, diaSemana, inicio }`).
 */
export async function listarPublicas(agora = new Date(), { comEscondidas = false } = {}) {
  const lojas = await lojaRepo.listarAtivas({ comEscondidas });
  // Anel na logo: a loja tem foto no Agora (story) no ar.
  const comAgora = await lojasComAgora(lojas.map((l) => l.id), agora);
  return Promise.all(
    lojas.map(async (l) => {
      const turnos = await turnoRepo.listarAtivosComHorarios(l.id);
      const turno = calcularTurnoAtivo(turnos, agora, l);
      return {
        slug: l.slug,
        nome: l.nome,
        descricao: l.descricao ?? null,
        logoUrl: l.logoUrl ?? null,
        corPrimaria: identidade(l).corPrimaria,
        corTexto: identidade(l).corTexto,
        corFundo: l.corFundo ?? null,
        aberta: turno !== null,
        proximaAbertura: turno ? null : calcularProximaAbertura(turnos, agora, l),
        temAgora: comAgora.has(l.id),
      };
    }),
  );
}

// ───────── Plataforma (ADMIN) ─────────

const CAMPOS_EDITAVEIS = [
  'slug',
  'nome',
  'razaoSocial',
  'documento',
  'endereco',
  'whatsapp',
  'whatsappDono',
  'logoUrl',
  'corPrimaria',
  'corFundo',
  'corPrimariaPadrao',
  'logoUrlPadrao',
  'descricao',
  'ativa',
  'oculta',
  'ordem',
  'latitude',
  'longitude',
  'modoEntrega',
  'aceitaRetirada',
  'freteGratisOutraCidade',
  // Cidade da loja (null = a sede).
  'cidadeId',
  // Aceite dos pedidos do app e do site: AUTOMATICO (padrão) ou MANUAL (a loja aceita no PDV).
  'aceitePedidos',
];

/** Loja como o ADMIN vê (cadastro completo, sem a configuração do dia). */
function lojaDaPlataforma(l) {
  const saida = { id: l.id };
  for (const c of CAMPOS_EDITAVEIS) saida[c] = l[c] ?? null;
  saida.whatsapp = l.whatsapp ?? '';
  saida.whatsappDono = l.whatsappDono ?? '';
  saida.aceitaRetirada = Boolean(l.aceitaRetirada);
  saida.freteGratisOutraCidade = Boolean(l.freteGratisOutraCidade);
  saida.oculta = Boolean(l.oculta);
  if (l._count) Object.assign(saida, { usuarios: l._count.usuarios, pedidos: l._count.pedidos });
  // Frete grátis (para o aviso do piso ao mudar o modo de entrega) e o pagamento online.
  saida.freteGratisAtivo = Boolean(l.freteGratisAtivo);
  saida.freteGratisMinimoCentavos = l.freteGratisMinimoCentavos ?? null;
  saida.pagamentoOnlineAtivo = Boolean(l.pagamentoOnlineAtivo);
  if ('conexaoMercadoPago' in l) {
    const mp = l.conexaoMercadoPago;
    saida.mercadoPago = mp && mp.status !== 'DESCONECTADA' ? { status: mp.status, conta: mp.mpUserId } : null;
  }
  // Modo HÍBRIDO: o termo que o dono aceitou na retaguarda (a versão atual libera a chamada do Taaki).
  saida.termoHibrido = l.termoHibridoAceitoEm
    ? { versao: l.termoHibridoVersao, aceitoEm: l.termoHibridoAceitoEm, atual: l.termoHibridoVersao === TERMO_HIBRIDO_VERSAO }
    : null;
  saida.criadoEm = l.criadoEm;
  return saida;
}

const slugEmUso = () => new ErroHttp(409, 'Já existe uma loja com este endereço (slug)', { codigo: 'SLUG_EM_USO' });

export async function listarParaPlataforma() {
  return (await lojaRepo.listarTodas()).map(lojaDaPlataforma);
}

/**
 * Cria a loja (sem cardápio; o dono cadastra na retaguarda) e, se vierem, os
 * turnos iniciais (sem horários: o dono define em Turnos e horários).
 * @param {object} dados já validados
 * @param {string[]} [turnos] nomes
 */
export async function criarLoja(dados, turnos = []) {
  dados = comPinoConferido(dados);
  await conferirCidade(dados);
  // O que o ADMIN escolhe na criação é o padrão da loja (o dono personaliza depois).
  dados = {
    ...dados,
    corPrimariaPadrao: dados.corPrimariaPadrao ?? dados.corPrimaria ?? null,
    logoUrlPadrao: dados.logoUrlPadrao ?? dados.logoUrl ?? null,
  };
  dados.corPrimaria ??= dados.corPrimariaPadrao;
  dados.logoUrl ??= dados.logoUrlPadrao;
  try {
    const loja = await prisma.$transaction(async (tx) => {
      const criada = await lojaRepo.criar(dados, tx);
      for (const nome of [...new Set(turnos)]) await tx.turno.create({ data: { lojaId: criada.id, nome } });
      // Ilha de impressão padrão ("Cozinha", sem impressora própria: tudo sai na principal).
      await garantirIlhaPadrao(criada.id, tx);
      return criada;
    });
    return lojaDaPlataforma(loja);
  } catch (err) {
    if (ehDuplicado(err)) throw slugEmUso();
    throw err;
  }
}

/** Pino da loja com a mesma regra do endereço (os dois juntos, no raio da cidade); ausente = não mexe. */
function comPinoConferido({ latitude, longitude, ...resto }) {
  const pin = pinoDoCorpo({ latitude, longitude });
  return pin === undefined ? resto : { ...resto, latitude: pin?.latitude ?? null, longitude: pin?.longitude ?? null };
}

/**
 * Loja passando a (ou sendo) entregador da plataforma com frete grátis ligado abaixo do piso
 * (Decisão 9 da Etapa 3): o ADMIN escolhe `freteGratisPiso` = 'SUBIR' (mínimo vai ao piso) ou
 * 'DESLIGAR' (frete grátis da loja desligado). Sem escolha = 409 FRETE_GRATIS_ABAIXO_DO_PISO
 * (com o mínimo e o piso): a loja nunca fica gravada violando o piso.
 */
function comPisoDoFreteGratis(atual, { freteGratisPiso, ...dados }) {
  if (dados.modoEntrega !== 'PLATAFORMA') return dados;
  const piso = minimoFreteGratisPlataforma();
  const minimo = atual.freteGratisMinimoCentavos;
  if (!atual.freteGratisAtivo || minimo == null || minimo >= piso) return dados;
  if (freteGratisPiso === 'SUBIR') return { ...dados, freteGratisMinimoCentavos: piso };
  if (freteGratisPiso === 'DESLIGAR') return { ...dados, freteGratisAtivo: false };
  throw new ErroHttp(
    409,
    `O frete grátis desta loja começa em ${formatarDinheiro(minimo)}. Com os entregadores do Taaki a loja paga a taxa no frete grátis, ` +
      `e o mínimo precisa ser de pelo menos ${formatarDinheiro(piso)}. Suba o mínimo ou desligue o frete grátis da loja.`,
    { codigo: 'FRETE_GRATIS_ABAIXO_DO_PISO', detalhes: { minimoCentavos: minimo, pisoCentavos: piso } },
  );
}

// A exigência do pino da loja PLATAFORMA (422 LOJA_SEM_LOCALIZACAO) saiu nos entregadores
// (Etapa 1): a taxa é a da tabela de bairros do Taaki, não mais por km. Volta junto com a taxa
// por km (janeiro/2027); ver CLAUDE.md › Entregadores do Taaki.

/** O slug da loja padrão é fixo: é por ele que o site atual acha a Cabana. */
export async function editarLoja(id, dados) {
  if (dados.slug !== undefined && dados.slug !== SLUG_LOJA_PADRAO && id === (await lojaPadraoId())) {
    throw new ErroHttp(422, 'O endereço (slug) da loja padrão não muda: o site atual depende dele', {
      codigo: 'SLUG_FIXO',
      detalhes: [{ campo: 'slug', mensagem: 'Não muda na loja padrão' }],
    });
  }
  // Padrão novo: a loja que ainda usa o padrão antigo (o dono não personalizou) acompanha.
  const atual = await lojaRepo.buscarPorId(id);
  if (!atual) throw lojaNaoEncontrada();
  dados = comPisoDoFreteGratis(atual, comPinoConferido(dados));
  await conferirCidade(dados);
  if (dados.corPrimariaPadrao !== undefined && dados.corPrimaria === undefined && (atual.corPrimaria ?? null) === (atual.corPrimariaPadrao ?? null)) {
    dados.corPrimaria = dados.corPrimariaPadrao;
  }
  if (dados.logoUrlPadrao !== undefined && dados.logoUrl === undefined && (atual.logoUrl ?? null) === (atual.logoUrlPadrao ?? null)) {
    dados.logoUrl = dados.logoUrlPadrao;
  }
  try {
    const loja = await lojaRepo.atualizar(id, dados);
    await limparImagensDaLoja(loja);
    // Nome, logo ou cor podem ter mudado: o PDV da loja troca o tema na hora.
    avisarCardapioAtualizado(id, 'loja');
    // Outra cidade: outros bairros (o PDV recarrega).
    if (dados.cidadeId !== undefined) avisarCardapioAtualizado(id, 'bairros');
    return lojaDaPlataforma(loja);
  } catch (err) {
    if (ehDuplicado(err)) throw slugEmUso();
    if (ehInexistente(err)) throw lojaNaoEncontrada();
    throw err;
  }
}
