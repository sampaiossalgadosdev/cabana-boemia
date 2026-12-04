import { Server } from 'socket.io';
import { verificarAccessToken } from './tokens.js';
import { aoEmitirParaEquipe, aoEmitirParaEntregadores, aoEventoInterno } from './eventos.js';
import { buscarPorId } from '../repositories/usuario.repository.js';
import { tokenAindaValido } from '../services/sessaoEquipe.service.js';
import { lojaDoUsuario } from '../services/loja.service.js';
import { PAPEIS_DO_GARCOM, resumoDaComanda, salaoCelularAtivo } from '../services/garcom.service.js';

export const CAMINHO_SOCKET = '/api/socket.io';
/** Sala da equipe de uma loja: recebe só os pedidos, impressões, caixa e cardápio dela. */
export const salaDaLoja = (lojaId) => `equipe:${lojaId}`;
/**
 * Sala do app do garçom de uma loja: recebe só as comandas do salão (resumo, sem pagamentos),
 * `cardapio:atualizado`, `salao:configurado` e `salao:pdv` (o PDV voltou). Nunca delivery, caixa nem impressão.
 */
export const salaDoSalao = (lojaId) => `salao:${lojaId}`;
/** Eventos repassados à sala do salão (o de pedido só com comanda do salão, como resumo). */
const PARA_O_SALAO = new Set(['pedido:novo', 'pedido:atualizado', 'cardapio:atualizado', 'salao:configurado', 'salao:pdv']);
/** Sala só com as conexões de um usuário (para derrubá-las ao desativar). */
export const salaDoUsuario = (id) => `usuario:${id}`;
/** Sala do app do entregador do Taaki (sem loja): recebe só `chamados:mudou` (Etapa 2). */
export const SALA_ENTREGADORES = 'entregadores';

/**
 * Socket.IO no mesmo servidor HTTP da API. Só entra quem manda o access
 * token da EQUIPE em `auth.token` (token de cliente é recusado); cada
 * conectado entra na sala da SUA loja, `equipe:<lojaId>` (DONO/ATENDENTE: a do
 * cadastro; ADMIN: a de `auth.loja`, slug ou id, obrigatória), que recebe
 * "pedido:novo", "impressao:nova" etc.
 * @param {import('node:http').Server} servidorHttp
 * @param {{ corsOrigins?: string[] }} [opcoes]
 */
export function criarTempoReal(servidorHttp, { corsOrigins = [] } = {}) {
  const io = new Server(servidorHttp, {
    // Tudo da API fica sob /api (o site ocupa /). O PDV conecta com o mesmo path.
    path: CAMINHO_SOCKET,
    cors: {
      // Mesma regra da API: sem Origin (PDV Electron) passa; do navegador, só as listadas.
      origin(origin, callback) {
        callback(null, !origin || corsOrigins.includes(origin));
      },
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const payload = verificarAccessToken(socket.handshake.auth?.token ?? '');
      const usuario = await buscarPorId(Number(payload.sub));
      if (!usuario?.ativo || !tokenAindaValido(payload, usuario)) return next(new Error('NAO_AUTENTICADO'));
      socket.data.usuario = { id: usuario.id, papel: usuario.papel };
      // Entregador do Taaki (sem loja): só a sala dos entregadores e a dele.
      if (usuario.papel === 'ENTREGADOR') {
        socket.data.entregador = true;
        return next();
      }
      socket.data.lojaId = await lojaDoUsuario(usuario, socket.handshake.auth?.loja ?? null);
      // App do garçom (auth.app = "garcom"; o papel GARCOM sempre): só a sala do salão, com o
      // recurso ligado na loja. O GARCOM nunca entra na sala da equipe.
      socket.data.salao = usuario.papel === 'GARCOM' || socket.handshake.auth?.app === 'garcom';
      if (socket.data.salao) {
        if (!PAPEIS_DO_GARCOM.includes(usuario.papel)) return next(new Error('SEM_PERMISSAO'));
        if (!(await salaoCelularAtivo(socket.data.lojaId))) return next(new Error('SALAO_CELULAR_DESLIGADO'));
      }
      next();
    } catch (err) {
      // Loja proibida/inexistente: o PDV mostra o motivo (o token em si era válido).
      const motivo = ['LOJA_PROIBIDA', 'LOJA_NAO_ENCONTRADA', 'LOJA_OBRIGATORIA'].includes(err?.codigo) ? err.codigo : 'NAO_AUTENTICADO';
      next(new Error(motivo));
    }
  });

  io.on('connection', (socket) => {
    if (socket.data.entregador) {
      socket.join([SALA_ENTREGADORES, salaDoUsuario(socket.data.usuario.id)]);
      return;
    }
    const sala = socket.data.salao ? salaDoSalao(socket.data.lojaId) : salaDaLoja(socket.data.lojaId);
    socket.join([sala, salaDoUsuario(socket.data.usuario.id)]);
  });

  const pararEquipe = aoEmitirParaEquipe((evento, dados, lojaId) => {
    io.to(salaDaLoja(lojaId)).emit(evento, dados);
    if (!PARA_O_SALAO.has(evento)) return;
    if (evento === 'pedido:novo' || evento === 'pedido:atualizado') {
      if (dados?.canal === 'SALAO') io.to(salaDoSalao(lojaId)).emit('comanda:atualizada', resumoDaComanda(dados));
      return;
    }
    io.to(salaDoSalao(lojaId)).emit(evento, dados);
    // Desligado: avisa e derruba as conexões do app do garçom (a reconexão é recusada).
    if (evento === 'salao:configurado' && !dados?.ativo) io.in(salaDoSalao(lojaId)).disconnectSockets(true);
  });
  const pararEntregadores = aoEmitirParaEntregadores((evento, dados, usuarioId) => {
    io.to(usuarioId == null ? SALA_ENTREGADORES : salaDoUsuario(usuarioId)).emit(evento, dados);
  });
  // Desativado (ou com as sessões encerradas: sair de todos, senha trocada) perde o acesso na hora
  // também no tempo real (a reconexão é recusada pelo middleware, que lê o usuário do banco).
  const pararDesativado = aoEventoInterno('usuario:desativado', ({ usuarioId }) => {
    io.in(salaDoUsuario(usuarioId)).disconnectSockets(true);
  });
  servidorHttp.on('close', () => {
    pararEquipe();
    pararEntregadores();
    pararDesativado();
  });

  return io;
}
