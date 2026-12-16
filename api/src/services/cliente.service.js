import { prisma } from '../lib/prisma.js';
import { ErroHttp, ehDuplicado } from '../lib/erros.js';
import { gerarTokenCliente, gerarRefreshTokenCliente, hashRefreshTokenCliente, revogadoPeloCorte } from '../lib/tokens.js';
import * as clienteRepo from '../repositories/cliente.repository.js';
import * as refreshRepo from '../repositories/refreshTokenCliente.repository.js';
import { DOCUMENTOS_APP, precisaAceite } from '../lib/controlador.js';
import { normalizarIp } from './registroAcesso.service.js';

const NOME_MAX = 100;

/**
 * Janela de "pedido em andamento" na exclusão da conta: pedido nem cancelado
 * nem finalizado
 * criado há menos que isto bloqueia (a loja ainda precisa do endereço e do
 * telefone). Não depende do PDV finalizar: passado o prazo, a exclusão vale.
 */
export const JANELA_PEDIDO_EM_ANDAMENTO_MS = 3 * 60 * 60 * 1000;

/** Dados do cliente devolvidos ao site e ao app. */
export function clientePublico(c) {
  return {
    id: c.id,
    nome: c.nome,
    email: c.email,
    telefone: c.telefone,
    precisaTelefone: !c.telefone,
    // Login com celular: telefone confirmado por código; quem entrou só pelo
    // celular ainda não tem nome (o app pede logo depois do login).
    telefoneVerificado: Boolean(c.telefoneVerificado),
    precisaNome: !c.nome?.trim(),
    // App: termos/política aceitos (versão atual?) e marketing (opcional). O site ignora.
    termosVersao: c.termosVersao ?? null,
    precisaAceite: precisaAceite(c.termosVersao ?? null),
    marketing: Boolean(c.marketing),
    // Entregadores, Etapa 3: "cliente não atendeu" = só pagamento online até o ADMIN desmarcar.
    somenteOnline: Boolean(c.somenteOnline),
  };
}

const versaoDesatualizada = () =>
  new ErroHttp(409, 'Os termos foram atualizados. Leia a versão nova e aceite de novo.', {
    codigo: 'VERSAO_DESATUALIZADA',
    detalhes: { versao: DOCUMENTOS_APP.versao },
  });

/**
 * Aceite dos termos de uso e da política de privacidade do app. Só vale a
 * versão atual (o app mostra a versão que leu: outra = 409 VERSAO_DESATUALIZADA).
 * Repetir o aceite da mesma versão não grava de novo.
 */
export async function aceitarTermos(clienteId, { versao, ip, agora = new Date() }) {
  if (versao !== DOCUMENTOS_APP.versao) throw versaoDesatualizada();
  const atual = await clienteRepo.buscarPorId(clienteId);
  if (!atual) throw new ErroHttp(404, 'Conta não encontrada', { codigo: 'NAO_ENCONTRADO' });
  if (atual.termosVersao === versao) return clientePublico(atual);
  return clientePublico(await clienteRepo.registrarAceite(clienteId, { versao, ip: normalizarIp(ip), agora }));
}

/** Marketing opcional (Perfil › Comunicações). Mesma escolha de antes = nada gravado. */
export async function definirMarketing(clienteId, { aceito, ip, agora = new Date() }) {
  const atual = await clienteRepo.buscarPorId(clienteId);
  if (!atual) throw new ErroHttp(404, 'Conta não encontrada', { codigo: 'NAO_ENCONTRADO' });
  if (atual.marketing === aceito) return clientePublico(atual);
  return clientePublico(await clienteRepo.registrarMarketing(clienteId, { aceito, ip: normalizarIp(ip), agora }));
}

/**
 * Login do app com o aceite marcado na tela de entrada (`aceite` = versão lida).
 * Versão antiga é ignorada aqui (o app pede o aceite de novo, `precisaAceite`).
 */
async function aceiteNoLogin(resposta, aceite, ip) {
  if (!aceite || aceite !== DOCUMENTOS_APP.versao || !resposta.cliente.precisaAceite) return resposta;
  return { ...resposta, cliente: await aceitarTermos(resposta.cliente.id, { versao: aceite, ip }) };
}

const nomeInicial = (nome, email) => (nome?.trim() || email?.split('@')[0] || 'Cliente').slice(0, NOME_MAX);

/**
 * Resposta de login. O site não pede refresh (`comRefresh` falso) e recebe
 * só `{ token, cliente }`, como sempre; o app pede e recebe também o
 * `refreshToken` (60 dias, rotativo).
 */
async function sessao(cliente, comRefresh, db = prisma) {
  const resposta = { token: gerarTokenCliente(cliente), cliente: clientePublico(cliente) };
  if (comRefresh) {
    const r = gerarRefreshTokenCliente();
    await refreshRepo.criar({ clienteId: cliente.id, hash: r.hash, expiraEm: r.expiraEm }, db);
    resposta.refreshToken = r.token;
  }
  return resposta;
}

/**
 * Login com Google. `identidade` vem do verificador (token já validado).
 * Cliente novo nasce com nome/email do Google; existente só tem o email
 * atualizado (o nome pode ter sido editado por ele e não é sobrescrito).
 */
export async function entrarComGoogle({ googleId, email, nome }, { comRefresh = false, aceite, ip } = {}) {
  const cliente = await clienteRepo.upsertPorGoogleId(googleId, {
    criar: { nome: nomeInicial(nome, email), email },
    atualizar: email ? { email } : {},
  });
  return aceiteNoLogin(await sessao(cliente, comRefresh), aceite, ip);
}

/**
 * Entrar com Apple (app iOS). A Apple só manda o nome no PRIMEIRO login, e
 * pelo app (não vem no token): `nome` vale só na criação. O e-mail pode ser o
 * de retransmissão da Apple (privaterelay.appleid.com). Conta separada da do
 * Google, mesmo com o mesmo e-mail (não há fusão de contas).
 */
export async function entrarComApple({ appleId, email }, { nome, comRefresh = false, aceite, ip } = {}) {
  const cliente = await clienteRepo.upsertPorAppleId(appleId, {
    criar: { nome: nomeInicial(nome, email), email },
    atualizar: email ? { email } : {},
  });
  return aceiteNoLogin(await sessao(cliente, comRefresh), aceite, ip);
}

/**
 * Login com celular (o código já foi conferido pelo verificador).
 * `telefone` = 11 dígitos, como o banco guarda. Só entra numa conta que já
 * tem ESTE telefone verificado (no máximo uma, pelo índice único parcial).
 * Se o telefone só existe em contas não verificadas (digitado no site, numa
 * conta Google, ou cadastrado no PDV), cria uma conta nova, sem nome (o app
 * pede), com o telefone verificado, e não toca nas antigas: o código do SMS
 * prova a posse do número, não a da conta de outra pessoa que o digitou.
 * Mesma sessão do Google/Apple (refresh rotativo no app) e o mesmo aceite no login.
 */
export async function entrarComTelefone(telefone, { comRefresh = false, aceite, ip, agora = new Date(), demonstracao = false } = {}) {
  let cliente = await clienteRepo.buscarVerificadoPorTelefone(telefone);
  // Código fixo do revisor das lojas: só entra na conta de demonstração, nunca numa conta que já
  // pediu numa loja da vitrine (número de uma pessoa de verdade). Auditoria de 14/12/2026.
  if (demonstracao && cliente && (await prisma.pedido.count({ where: { clienteId: cliente.id, loja: { oculta: false } } }))) {
    throw new ErroHttp(403, 'Este número não pode entrar com o código de revisão.', { codigo: 'CONTA_DEMONSTRACAO_INVALIDA' });
  }
  if (!cliente) {
    try {
      cliente = await clienteRepo.criarComTelefoneVerificado(telefone, agora);
    } catch (err) {
      // Dois logins do mesmo número novo ao mesmo tempo: o índice único deixou
      // só um criar; o outro entra na conta que venceu.
      if (!ehDuplicado(err)) throw err;
      cliente = await clienteRepo.buscarVerificadoPorTelefone(telefone);
      if (!cliente) throw err;
    }
  }
  return aceiteNoLogin(await sessao(cliente, comRefresh), aceite, ip);
}

/** Trocou o telefone: o novo ainda não foi confirmado por código. */
export const desfazVerificacaoSeMudou = (atual, telefoneNovo) =>
  telefoneNovo !== undefined && telefoneNovo !== atual?.telefone ? { telefoneVerificado: false, telefoneVerificadoEm: null } : {};

const refreshInvalido = () =>
  new ErroHttp(401, 'Sessão expirada. Entre de novo.', { codigo: 'REFRESH_INVALIDO' });
const refreshReutilizado = () =>
  new ErroHttp(401, 'Sessão encerrada por segurança. Entre de novo.', { codigo: 'REFRESH_REUTILIZADO' });

/**
 * Troca o refresh do app por um token novo + refresh novo (o usado é revogado).
 * Refresh já revogado apresentado de novo = possível roubo: revoga todos do cliente.
 */
export async function renovarSessao(refreshToken, agora = new Date()) {
  const registro = await refreshRepo.buscarPorHash(hashRefreshTokenCliente(refreshToken));
  if (!registro) throw refreshInvalido();
  // Revogado pelo "sair de todos" (ou desvínculo do telefone): só sessão encerrada. Não revoga mais
  // nada (senão derrubaria a sessão nova aberta depois do corte) e não fala em "segurança".
  if (registro.revogadoEm && revogadoPeloCorte(registro, registro.cliente?.sessoesValidasDesde)) {
    throw new ErroHttp(401, 'Sessão encerrada. Entre de novo.', { codigo: 'SESSAO_ENCERRADA' });
  }
  if (registro.revogadoEm) {
    await refreshRepo.revogarTodosDoCliente(registro.clienteId);
    throw refreshReutilizado();
  }
  if (registro.expiraEm <= agora) throw refreshInvalido();

  const resultado = await prisma.$transaction(async (tx) => {
    if ((await refreshRepo.revogarSeAtivo(registro.id, tx)) === 0) return null; // outra requisição girou antes
    return sessao(registro.cliente, true, tx);
  });
  if (!resultado) {
    await refreshRepo.revogarTodosDoCliente(registro.clienteId);
    throw refreshReutilizado();
  }
  return resultado;
}

/** Sair no app: revoga o refresh. Idempotente (desconhecido ou já revogado = sucesso). */
export async function sair(refreshToken) {
  await refreshRepo.revogarPorHash(hashRefreshTokenCliente(refreshToken));
}

/** Mensagem do telefone que já é de outra conta (verificado lá). */
export const MENSAGEM_CELULAR_DE_OUTRA_CONTA = "Este celular já está em outra conta. Entre com ele pelo 'Entrar com celular'.";

/**
 * Nome e telefone (site, PassoTelefone do app, Perfil). Um telefone pertence a uma conta só:
 * telefone novo que já está VERIFICADO em outra conta = 409 TELEFONE_EM_USO, com a mensagem no
 * campo (o app 4 e o 5 e o site mostram embaixo do celular). Repetido só em contas não
 * verificadas continua aceito (PDV e site gravam assim). O "Verificar" do app 5 segue unindo as
 * contas (`verificarTelefoneDaConta`); este bloqueio é só o do campo livre.
 */
export async function atualizarPerfil(clienteId, { nome, telefone }) {
  const atual = await clienteRepo.buscarPorId(clienteId);
  if (!atual) throw new ErroHttp(404, 'Conta não encontrada', { codigo: 'NAO_ENCONTRADO' });
  if (telefone && telefone !== atual.telefone) {
    const dono = await clienteRepo.buscarVerificadoPorTelefone(telefone);
    if (dono && dono.id !== clienteId) {
      throw new ErroHttp(409, MENSAGEM_CELULAR_DE_OUTRA_CONTA, {
        codigo: 'TELEFONE_EM_USO',
        detalhes: [{ campo: 'telefone', mensagem: MENSAGEM_CELULAR_DE_OUTRA_CONTA }],
      });
    }
  }
  return clientePublico(
    await clienteRepo.atualizar(clienteId, { nome, telefone, ...desfazVerificacaoSeMudou(atual, telefone) }),
  );
}

/**
 * E-mail do pagador (Decisão 13): o app pede uma vez antes do Pix quando a conta não tem
 * e-mail (login por celular) e grava no cadastro. Nunca é inventado.
 */
export async function definirEmail(clienteId, email) {
  return clientePublico(await clienteRepo.atualizar(clienteId, { email: email.trim().toLowerCase() }));
}

/** Limite de endereços por cliente (o mesmo do endereco.service). */
const ENDERECOS_MAX = 10;

const telefoneEmUso = () =>
  new ErroHttp(409, 'Este telefone já está confirmado em outra conta. Entre com o celular para usar aquela conta.', {
    codigo: 'TELEFONE_EM_USO',
  });

/**
 * Uma pessoa, uma conta: a conta A (Google ou Apple) acabou de provar o número que já está
 * verificado na conta B (criada pelo celular, ou outra). A é unida em B, numa transação com as
 * duas linhas travadas (em ordem de id): B recebe o Google/Apple de A (e o e-mail, o nome e o
 * aceite se faltarem), os endereços (até o limite), os pedidos, os consentimentos e os usos de
 * campanha/cupom; a marca "só pagamento online" vale se estiver em qualquer uma; A é apagada.
 * Recusa (409) quando B já tem OUTRO Google/Apple (não há como guardar dois) ou quando A não tem
 * Google nem Apple (nada a unir: é uma conta de celular trocando de número).
 * @returns {Promise<object | null>} o cadastro de B, ou null se B (já travada) não tem mais este
 *   número verificado (o ADMIN desvinculou no meio): quem chama verifica a conta A normalmente.
 */
async function unirContas(tx, origemId, destinoId, telefone) {
  const ids = [origemId, destinoId].sort((x, y) => x - y);
  await tx.$queryRaw`SELECT "id" FROM "Cliente" WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
  const [a, b] = await Promise.all([
    tx.cliente.findUnique({ where: { id: origemId } }),
    tx.cliente.findUnique({ where: { id: destinoId } }),
  ]);
  if (!a) throw telefoneEmUso();
  if (!b || !b.telefoneVerificado || b.telefone !== telefone) return null;
  if (!a.googleId && !a.appleId) throw telefoneEmUso();
  const conflito = (a.googleId && b.googleId && a.googleId !== b.googleId) || (a.appleId && b.appleId && a.appleId !== b.appleId);
  if (conflito) {
    throw new ErroHttp(
      409,
      `Este celular já está em outra conta ${a.googleId && b.googleId ? 'Google' : 'Apple'}. Entre com o celular para usar aquela conta.`,
      { codigo: 'TELEFONE_EM_OUTRA_CONTA' },
    );
  }

  // Os identificadores únicos saem de A antes de irem para B.
  await tx.cliente.update({ where: { id: a.id }, data: { googleId: null, appleId: null } });
  const marcaDeA = !b.somenteOnline && a.somenteOnline;
  await tx.cliente.update({
    where: { id: b.id },
    data: {
      googleId: b.googleId ?? a.googleId,
      appleId: b.appleId ?? a.appleId,
      email: b.email ?? a.email,
      ...(!b.nome?.trim() && a.nome?.trim() ? { nome: a.nome } : {}),
      ...(!b.termosVersao && a.termosVersao ? { termosVersao: a.termosVersao, termosAceitosEm: a.termosAceitosEm } : {}),
      ...(!b.marketingEm && a.marketingEm ? { marketing: a.marketing, marketingEm: a.marketingEm } : {}),
      ...(marcaDeA
        ? { somenteOnline: true, somenteOnlineEm: a.somenteOnlineEm, somenteOnlinePedidoId: a.somenteOnlinePedidoId }
        : {}),
    },
  });

  // Endereços de A (mais novos primeiro) até o limite de B; os de B continuam como estão.
  const deB = await tx.endereco.count({ where: { clienteId: b.id, lojaId: null } });
  const vagas = Math.max(0, ENDERECOS_MAX - deB);
  const deA = await tx.endereco.findMany({ where: { clienteId: a.id, lojaId: null }, orderBy: { criadoEm: 'desc' }, select: { id: true } });
  const levar = deA.slice(0, vagas).map((e) => e.id);
  if (levar.length) {
    await tx.endereco.updateMany({
      where: { id: { in: levar } },
      data: { clienteId: b.id, ...(deB > 0 ? { principal: false } : {}) },
    });
  }

  // Endereços digitados pelas lojas e os vínculos com as lojas vão juntos (auditoria de 14/12/2026).
  await tx.endereco.updateMany({ where: { clienteId: a.id, lojaId: { not: null } }, data: { clienteId: b.id, principal: false } });
  await tx.$executeRaw`
    INSERT INTO "ClienteLoja" ("clienteId", "lojaId", "observacao", "criadoEm")
    SELECT ${b.id}, "lojaId", "observacao", "criadoEm" FROM "ClienteLoja" WHERE "clienteId" = ${a.id}
    ON CONFLICT DO NOTHING`;
  await tx.pedido.updateMany({ where: { clienteId: a.id }, data: { clienteId: b.id } });
  await tx.consentimento.updateMany({ where: { clienteId: a.id }, data: { clienteId: b.id } });
  await tx.usoCampanhaFreteGratis.updateMany({ where: { clienteId: a.id }, data: { clienteId: b.id } });
  if (!(await tx.usoCupomLancamento.count({ where: { clienteId: b.id } }))) {
    await tx.usoCupomLancamento.updateMany({ where: { clienteId: a.id }, data: { clienteId: b.id } });
  }
  // A sai (endereços que não couberam e os refresh dela vão juntos, por CASCADE).
  await tx.cliente.delete({ where: { id: a.id } });
  return tx.cliente.findUnique({ where: { id: b.id } });
}

/**
 * Verifica o telefone da conta logada (código já conferido pelo controller): grava o número e
 * marca verificado. Se outra conta já tem este número verificado, une a conta logada nela (ver
 * `unirContas`): a resposta traz então a SESSÃO NOVA da outra conta (a logada deixa de existir).
 * @param {string} telefone 11 dígitos
 * @returns {Promise<{ cliente: object, sessao?: object, unificada: boolean }>}
 */
export async function verificarTelefoneDaConta(clienteId, telefone, agora = new Date(), { comRefresh = false } = {}) {
  const dono = await clienteRepo.buscarVerificadoPorTelefone(telefone);
  if (dono && dono.id !== clienteId) {
    const b = await prisma.$transaction((tx) => unirContas(tx, clienteId, dono.id, telefone), { maxWait: 10000, timeout: 15000 });
    if (b) {
      const sessaoNova = await sessao(b, comRefresh);
      return { cliente: sessaoNova.cliente, sessao: sessaoNova, unificada: true };
    }
  }
  try {
    const cliente = clientePublico(
      await clienteRepo.atualizar(clienteId, { telefone, telefoneVerificado: true, telefoneVerificadoEm: agora }),
    );
    return { cliente, unificada: false };
  } catch (err) {
    if (ehDuplicado(err)) throw telefoneEmUso();
    throw err;
  }
}

/**
 * Token de acesso ainda vale? Emitido antes de `sessoesValidasDesde` (sair de todos, telefone
 * desvinculado) = não. `iat` é em segundos.
 */
export function tokenAindaValido(payload, cliente) {
  if (!cliente?.sessoesValidasDesde) return true;
  return Number(payload?.iat) * 1000 >= cliente.sessoesValidasDesde.getTime();
}

/** Corte das sessões: o próximo segundo cheio (token do mesmo segundo, emitido antes, cai junto). */
const corteDasSessoes = (agora) => new Date(Math.floor(agora.getTime() / 1000) * 1000 + 1000);

/**
 * Derruba todas as sessões do cliente (app e site): refresh revogados e tokens antigos recusados.
 * O corte usa o relógio REAL (o mesmo que assina o `iat` dos tokens), nunca um relógio injetado.
 */
async function derrubarSessoes(clienteId, db = prisma) {
  await db.cliente.update({ where: { id: clienteId }, data: { sessoesValidasDesde: corteDasSessoes(new Date()) } });
  await refreshRepo.revogarTodosDoCliente(clienteId, db);
}

/** "Sair de todos os aparelhos" (Perfil do app): inclusive este e o site. */
export async function sairDeTodos(clienteId) {
  await prisma.$transaction((tx) => derrubarSessoes(clienteId, tx));
}

/**
 * ADMIN desvincula o telefone de uma conta (número reciclado pela operadora): tira o telefone e a
 * verificação, derruba as sessões dela e registra o telefone, quem fez e o motivo. Uso de cupom e
 * campanha daquele número continua gasto; a marca "só pagamento online" do número continua.
 */
export async function desvincularTelefone(clienteId, { usuarioId, motivo, agora = new Date() }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Cliente" WHERE "id" = ${clienteId} FOR UPDATE`;
    const c = await tx.cliente.findUnique({ where: { id: clienteId } });
    if (!c) throw new ErroHttp(404, 'Cliente não encontrado', { codigo: 'NAO_ENCONTRADO' });
    if (!c.telefone) throw new ErroHttp(409, 'Esta conta não tem telefone.', { codigo: 'SEM_TELEFONE' });
    await tx.cliente.update({ where: { id: clienteId }, data: { telefone: null, telefoneVerificado: false, telefoneVerificadoEm: null } });
    await derrubarSessoes(clienteId, tx);
    return tx.desvinculoTelefone.create({ data: { clienteId, telefone: c.telefone, usuarioId, motivo: motivo.trim(), criadoEm: agora } });
  });
}

/**
 * Regra do checkout: sem telefone (ou sem nome, de quem entrou só pelo
 * celular) não faz pedido: a loja precisa dos dois. Usar antes de criar pedido do site.
 */
export function garantirTelefone(cliente) {
  if (!cliente?.telefone) {
    throw new ErroHttp(422, 'Informe seu telefone para continuar', { codigo: 'TELEFONE_OBRIGATORIO' });
  }
  if (!cliente.nome?.trim()) {
    throw new ErroHttp(422, 'Informe seu nome para continuar', { codigo: 'NOME_OBRIGATORIO' });
  }
}

/**
 * Exclusão da conta (Google Play e App Store exigem dentro do app).
 * Com pedido em andamento (nem cancelado nem finalizado, criado nas últimas 3
 * horas; depois disso libera mesmo que o PDV não finalize), recusa: o restaurante ainda precisa do endereço e
 * do telefone para entregar. Apaga cliente, endereços e refresh tokens;
 * pedidos ficam anonimizados. Conta da Apple: revoga o login na Apple quando
 * as credenciais existem (APPLE_TEAM_ID/KEY_ID/PRIVATE_KEY) e o app mandou o
 * authorization code; falha na Apple não impede a exclusão.
 * @param {{ appleAuthorizationCode?: string, revogarApple?: (code: string) => Promise<{ revogado: boolean, motivo?: string }>, agora?: Date }} [opcoes]
 */
export async function excluirConta(clienteId, { appleAuthorizationCode, revogarApple, agora = new Date() } = {}) {
  const cliente = await clienteRepo.buscarPorId(clienteId);
  if (!cliente) throw new ErroHttp(404, 'Conta não encontrada', { codigo: 'NAO_ENCONTRADO' });

  const desde = new Date(agora.getTime() - JANELA_PEDIDO_EM_ANDAMENTO_MS);
  if ((await clienteRepo.contarPedidosRecentes(clienteId, desde)) > 0) {
    throw new ErroHttp(
      409,
      'Você tem um pedido em andamento. A exclusão da conta fica liberada quando ele for entregue ou 3 horas depois do pedido.',
      { codigo: 'PEDIDO_EM_ANDAMENTO' },
    );
  }

  const { pedidosAnonimizados } = await clienteRepo.excluirComAnonimizacao(clienteId);

  let apple = null;
  if (cliente.appleId && revogarApple) {
    apple = await revogarApple(appleAuthorizationCode);
    if (!apple.revogado) console.warn(`Exclusão de conta: login da Apple não revogado (${apple.motivo}).`);
  }
  return { pedidosAnonimizados, apple };
}

/**
 * É a conta de demonstração? O telefone confirmado é um dos números do PHONE_REVISOR
 * (`numerosDoRevisor` em +55…; lista vazia = não há revisor). Ela pede só em loja escondida e, na
 * vitrine, vê as escondidas.
 */
export const ehContaDeDemonstracao = (cliente, numerosDoRevisor = []) =>
  Boolean(
    numerosDoRevisor?.length && cliente?.telefoneVerificado && cliente.telefone && numerosDoRevisor.includes(`+55${cliente.telefone}`),
  );

/** Conta de demonstração (revisor das lojas de apps): pedidos só na loja escondida dos revisores. */
export async function garantirLojaDeDemonstracao(lojaId) {
  const loja = await prisma.loja.findUnique({ where: { id: lojaId }, select: { oculta: true } });
  if (!loja?.oculta) {
    throw new ErroHttp(422, 'Conta de demonstração: pedidos só na loja de demonstração.', { codigo: 'CONTA_DEMONSTRACAO' });
  }
}
