/**
 * Entregadores do Taaki (Etapa 1: base).
 *
 * - Conta = `Usuario` de papel ENTREGADOR (sem loja), criada pelo ADMIN na retaguarda; perfil =
 *   `Entregador` (1:1). Ativo/inativo = `Usuario.ativo` (desativar revoga as sessões).
 * - Login no app com e-mail e senha (`/auth/login`); a área do entregador usa `/entregador/*`.
 * - Online/offline guardado no servidor, com o horário e o histórico. Offline sozinho: só o tempo
 *   com chamado disponível sem aceitar (quem está no meio de uma entrega não conta; auditoria de
 *   05/12/2026). Recusas: no máximo `recusasPorDiaMax` por dia dos entregadores (vira às 03:00);
 *   depois, 409 LIMITE_RECUSAS (recusar não deixa mais offline).
 */
import { prisma } from '../lib/prisma.js';
import { ErroHttp, ehDuplicado } from '../lib/erros.js';
import { gerarHashSenha } from '../lib/senha.js';
import { emitirInterno } from '../lib/eventos.js';
import { diaLocal, diaOperacional, paraCampoData } from '../lib/fuso.js';
import { aposRecusa, avisosDaLei, recusasDoDia, recusasRestantes, semAceiteVenceu, textoDoMotivoOffline, HORA_VIRADA_ENTREGADORES } from '@restaurante/shared/entregador';
import { normalizarEmail } from './auth.service.js';
import * as usuarioRepo from '../repositories/usuario.repository.js';
import * as refreshRepo from '../repositories/refreshToken.repository.js';
import * as repo from '../repositories/entregador.repository.js';
import * as configuracao from './configuracaoPlataforma.service.js';
import { redefinirSenha } from './sessaoEquipe.service.js';
import { comDinheiroPendente, ocupados as entregadoresOcupados } from '../repositories/chamado.repository.js';

/** Dia dos entregadores ("AAAA-MM-DD") de um instante: vira às 03:00 de Brasília. */
export const diaDosEntregadores = (instante) => diaOperacional(instante, HORA_VIRADA_ENTREGADORES);

const dataTexto = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

const naoEncontrado = () => new ErroHttp(404, 'Entregador não encontrado', { codigo: 'NAO_ENCONTRADO' });

/**
 * Entregadores elegíveis para um chamado agora: online, ativos e sem dinheiro pendente (Etapa 3:
 * quem entregou em dinheiro e ainda não levou o valor à loja não aceita pedido novo). O ÚNICO lugar
 * dessa regra: a contagem de disponíveis (config pública e 422 SEM_ENTREGADORES), o alarme do
 * chamado novo e o "todos recusaram" (reabertura) usam esta. Quem está no meio de uma entrega
 * continua elegível (vai ficar livre logo). O entregador de demonstração (revisores das lojas de
 * apps) nunca é elegível: não conta como disponível nem recebe o alarme de pedido real. Devolve os ids.
 */
export async function elegiveis(db = prisma) {
  const [online, pendentes] = await Promise.all([
    db.entregador.findMany({ where: { online: true, demonstracao: false, usuario: { ativo: true } }, select: { usuarioId: true } }),
    comDinheiroPendente(db),
  ]);
  return online.map((e) => e.usuarioId).filter((id) => !pendentes.has(id));
}

/** Quantos entregadores do Taaki estão disponíveis agora (= os elegíveis). */
export async function contarDisponiveis(db = prisma) {
  return (await elegiveis(db)).length;
}

const estadoDasRecusas = (e) => ({ recusasNoDia: e.recusasNoDia, recusasDia: dataTexto(e.recusasDia) });

/** Como o ADMIN vê: cadastro, situação e os avisos da lei (não bloqueiam). */
export function paraAdmin(e, agora = new Date()) {
  const dados = {
    dataNascimento: dataTexto(e.dataNascimento),
    cnhCategoria: e.cnhCategoria,
    cnhPrimeiraHabilitacao: dataTexto(e.cnhPrimeiraHabilitacao),
    cursoMotofrete: e.cursoMotofrete,
    colete: e.colete,
  };
  return {
    demonstracao: e.demonstracao,
    id: e.usuarioId,
    nome: e.usuario.nome,
    email: e.usuario.email,
    ativo: e.usuario.ativo,
    telefone: e.telefone,
    chavePix: e.chavePix,
    ...dados,
    online: e.online,
    estadoEm: e.estadoEm,
    motivoOffline: e.motivoOffline,
    avisos: avisosDaLei(dados, diaLocal(agora)),
    criadoEm: e.usuario.criadoEm,
  };
}

/** Como o próprio entregador vê no app. */
export function paraApp(e, config, agora = new Date()) {
  return {
    id: e.usuarioId,
    nome: e.usuario.nome,
    online: e.online,
    estadoEm: e.estadoEm,
    motivoOffline: e.online ? null : e.motivoOffline,
    textoMotivo: e.online ? null : textoDoMotivoOffline(e.motivoOffline, config),
    // Recusas do dia (o app mostra quantas restam e tira o "Recusar" no limite).
    recusasHoje: recusasDoDia(estadoDasRecusas(e), diaDosEntregadores(agora)),
    recusasMax: config.recusasPorDiaMax,
    recusasRestantes: recusasRestantes(estadoDasRecusas(e), diaDosEntregadores(agora), config.recusasPorDiaMax),
    // Compatibilidade com o app anterior (era "recusas seguidas").
    recusasSeguidas: recusasDoDia(estadoDasRecusas(e), diaDosEntregadores(agora)),
  };
}

const camposDoPerfil = (d) => {
  const out = {};
  if (d.telefone !== undefined) out.telefone = d.telefone;
  if (d.chavePix !== undefined) out.chavePix = d.chavePix;
  if (d.dataNascimento !== undefined) out.dataNascimento = paraCampoData(d.dataNascimento);
  if (d.cnhCategoria !== undefined) out.cnhCategoria = d.cnhCategoria;
  if (d.cnhPrimeiraHabilitacao !== undefined) out.cnhPrimeiraHabilitacao = paraCampoData(d.cnhPrimeiraHabilitacao);
  if (d.cursoMotofrete !== undefined) out.cursoMotofrete = d.cursoMotofrete;
  if (d.colete !== undefined) out.colete = d.colete;
  if (d.demonstracao !== undefined) out.demonstracao = d.demonstracao;
  return out;
};

const emailEmUso = () => new ErroHttp(409, 'Já existe um usuário com este email', { codigo: 'EMAIL_EM_USO' });

// ───────── ADMIN ─────────

export async function listar(agora = new Date()) {
  return (await repo.listar()).map((e) => paraAdmin(e, agora));
}

/** @param {{ nome, email, senha, telefone, chavePix, dataNascimento, cnhCategoria, cnhPrimeiraHabilitacao, cursoMotofrete, colete }} d */
export async function criar(d, agora = new Date()) {
  const email = normalizarEmail(d.email);
  if (await usuarioRepo.buscarPorEmail(email)) throw emailEmUso();
  const senhaHash = await gerarHashSenha(d.senha);
  try {
    const e = await prisma.$transaction(async (tx) => {
      const u = await tx.usuario.create({ data: { nome: d.nome.trim(), email, senhaHash, papel: 'ENTREGADOR', lojaId: null } });
      return repo.criar({ usuarioId: u.id, ...camposDoPerfil(d) }, tx);
    });
    return paraAdmin(e, agora);
  } catch (err) {
    if (ehDuplicado(err)) throw emailEmUso();
    throw err;
  }
}

/** Parcial (nome, e-mail e os campos do perfil). A senha muda só em `redefinirAcesso`. */
export async function editar(id, d, agora = new Date()) {
  if (!(await repo.buscar(id))) throw naoEncontrado();
  const dadosUsuario = {};
  if (d.nome !== undefined) dadosUsuario.nome = d.nome.trim();
  if (d.email !== undefined) dadosUsuario.email = normalizarEmail(d.email);
  try {
    const e = await prisma.$transaction(async (tx) => {
      if (Object.keys(dadosUsuario).length) await tx.usuario.update({ where: { id }, data: dadosUsuario });
      return repo.atualizar(id, camposDoPerfil(d), tx);
    });
    return paraAdmin(e, agora);
  } catch (err) {
    if (ehDuplicado(err)) throw emailEmUso();
    throw err;
  }
}

/** Desativa: sessões revogadas, fica offline (sem motivo) e os sockets dele caem. */
export async function desativar(id, agora = new Date()) {
  if (!(await repo.buscar(id))) throw naoEncontrado();
  const e = await prisma.$transaction(async (tx) => {
    await repo.travar(id, tx);
    await refreshRepo.revogarTodosDoUsuario(id, tx);
    await tx.usuario.update({ where: { id }, data: { ativo: false } });
    const atual = await repo.buscar(id, tx);
    if (atual.online) {
      await repo.registrarHistorico(id, false, null, tx);
      return repo.atualizar(id, { online: false, motivoOffline: null, estadoEm: agora, chamadoDisponivelDesde: null }, tx);
    }
    return atual;
  });
  emitirInterno('usuario:desativado', { usuarioId: id });
  return paraAdmin(e, agora);
}

export async function reativar(id, agora = new Date()) {
  if (!(await repo.buscar(id))) throw naoEncontrado();
  await usuarioRepo.atualizar(id, { ativo: true });
  return paraAdmin(await repo.buscar(id), agora);
}

/**
 * "Redefinir acesso": senha nova definida pelo ADMIN; todas as sessões caem e ele fica offline
 * (sem motivo, como na desativação): sem sessão ele não atende, e a loja não pode contar com ele.
 * Quem chama avisa os chamados (`chamadoService.aoFicarOffline`).
 */
export async function redefinirAcesso(id, senha, agora = new Date()) {
  if (!(await repo.buscar(id))) throw naoEncontrado();
  await redefinirSenha(id, senha);
  await deixarOffline(id, agora);
}

/**
 * Sem sessão (acesso redefinido, saiu do app, saiu de todos os aparelhos): offline sem motivo, com
 * o histórico. Já offline = nada muda. @returns {Promise<boolean>} se estava online.
 */
export async function deixarOffline(usuarioId, agora = new Date()) {
  let estava = false;
  await comTrava(usuarioId, async (tx, atual) => {
    if (!atual.online) return atual;
    estava = true;
    return mudarEstado(tx, atual, false, null, agora);
  });
  return estava;
}

// ───────── Online/offline ─────────

/** Muda o estado (com a linha já travada) e grava o histórico. Mesmo estado = nada muda. */
async function mudarEstado(tx, atual, online, motivo, agora) {
  if (atual.online === online && (online || atual.motivoOffline === motivo)) return atual;
  await repo.registrarHistorico(atual.usuarioId, online, motivo, tx);
  return repo.atualizar(
    atual.usuarioId,
    { online, motivoOffline: online ? null : motivo, estadoEm: agora, chamadoDisponivelDesde: null },
    tx,
  );
}

/** Roda `fn` com a linha do entregador travada (404 se não existe). */
async function comTrava(usuarioId, fn) {
  return prisma.$transaction(async (tx) => {
    if (!(await repo.travar(usuarioId, tx))) throw naoEncontrado();
    return fn(tx, await repo.buscar(usuarioId, tx));
  });
}

/** O entregador logado (app). */
export async function meuEstado(usuarioId, agora = new Date()) {
  const e = await repo.buscar(usuarioId);
  if (!e) throw naoEncontrado();
  return paraApp(e, await configuracao.obter(), agora);
}

/** Botão do app: online ou offline (offline pelo botão = motivo MANUAL). */
export async function definirOnline(usuarioId, online, agora = new Date()) {
  const e = await comTrava(usuarioId, (tx, atual) => mudarEstado(tx, atual, online, online ? null : 'MANUAL', agora));
  return paraApp(e, await configuracao.obter(), agora);
}

/**
 * Recusa de um chamado: grava a recusa e soma às do dia, com a linha do entregador travada. No
 * limite do dia = 409 LIMITE_RECUSAS e nada muda. Recusar de novo o mesmo chamado não conta.
 * @returns {Promise<{ entregador: object, nova: boolean }>}
 */
export async function registrarRecusa(usuarioId, pedidoId, agora = new Date()) {
  const config = await configuracao.obter();
  const dia = diaDosEntregadores(agora);
  let nova = false;
  const e = await comTrava(usuarioId, async (tx, atual) => {
    const ja = await tx.recusaChamado.findUnique({ where: { pedidoId_entregadorId: { pedidoId, entregadorId: usuarioId } } });
    if (ja) return atual;
    const r = aposRecusa(estadoDasRecusas(atual), dia, config.recusasPorDiaMax);
    if (!r.permitida) {
      throw new ErroHttp(409, `Você já usou as ${config.recusasPorDiaMax} recusas de hoje. Deixe o pedido tocar ou fique offline.`, {
        codigo: 'LIMITE_RECUSAS',
      });
    }
    await tx.recusaChamado.create({ data: { pedidoId, entregadorId: usuarioId, criadoEm: agora } });
    nova = true;
    return repo.atualizar(usuarioId, { recusasNoDia: r.recusasNoDia, recusasDia: paraCampoData(r.recusasDia) }, tx);
  });
  return { entregador: paraApp(e, config, agora), nova };
}

/** Aceite de um chamado: zera o "chamado disponível" (as recusas do dia continuam). */
export async function registrarAceite(usuarioId, agora = new Date()) {
  const e = await comTrava(usuarioId, (tx) => repo.atualizar(usuarioId, { chamadoDisponivelDesde: null }, tx));
  return paraApp(e, await configuracao.obter(), agora);
}

/**
 * Há chamado disponível para ele (gatilho da Etapa 2): começa a contar o tempo sem aceite, se
 * ainda não estava contando. `null` = não há mais chamado (para de contar).
 */
export async function marcarChamadoDisponivel(usuarioId, desde) {
  await comTrava(usuarioId, (tx, atual) => {
    if (desde && (!atual.online || atual.chamadoDisponivelDesde)) return atual;
    return repo.atualizar(usuarioId, { chamadoDisponivelDesde: desde ?? null }, tx);
  });
}

/**
 * Rotina: quem está online com chamado disponível há mais que `offlineSemAceiteMin` fica
 * offline com o motivo SEM_ACEITE. Quem está no meio de uma entrega nunca cai (auditoria).
 * Devolve os ids que ficaram offline.
 */
export async function verificarSemAceite(agora = new Date()) {
  const { offlineSemAceiteMin } = await configuracao.obter();
  const derrubados = [];
  for (const c of await repo.listarComChamado()) {
    if (!semAceiteVenceu(c.chamadoDisponivelDesde, agora, offlineSemAceiteMin)) continue;
    await comTrava(c.usuarioId, async (tx, atual) => {
      // Reconfere com a linha travada (pode ter aceitado ou saído no meio).
      if (!atual.online || !semAceiteVenceu(atual.chamadoDisponivelDesde, agora, offlineSemAceiteMin)) return atual;
      if ((await entregadoresOcupados(tx)).has(c.usuarioId)) {
        return repo.atualizar(c.usuarioId, { chamadoDisponivelDesde: null }, tx);
      }
      derrubados.push(c.usuarioId);
      return mudarEstado(tx, atual, false, 'SEM_ACEITE', agora);
    });
  }
  return derrubados;
}

/** Rotina de 1 minuto do offline por falta de aceite (no `server.js`). Devolve a função de parar. */
export function iniciarRotinaEntregadores({ intervaloMs = 60_000 } = {}) {
  const rodar = () =>
    verificarSemAceite().catch((err) => console.warn(`[entregadores] rotina falhou: ${err.message}`));
  const timer = setInterval(rodar, intervaloMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
