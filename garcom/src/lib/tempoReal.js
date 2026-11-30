/**
 * Socket.IO do app do garçom: entra na sala do salão da loja (`auth.app = "garcom"`), que recebe
 * só `comanda:atualizada` (resumo da comanda, sem pagamentos), `cardapio:atualizado` e
 * `salao:configurado`. O token vai por função (renovado a cada tentativa). Recusa do servidor
 * (sessão, recurso desligado) não reconecta sozinha: o app confere o /inicio e tenta depois.
 */
import { io } from 'socket.io-client';
import { ORIGEM_SOCKET } from './api.js';

/**
 * @param {{ token: () => Promise<string>, aoEvento: (nome: string, dados: any) => void,
 *   aoStatus: (conectado: boolean, motivo?: string) => void }} opcoes
 */
export function conectarTempoReal({ token, aoEvento, aoStatus }) {
  const socket = io(ORIGEM_SOCKET, {
    path: '/api/socket.io',
    transports: ['websocket'],
    auth: (cb) => {
      token()
        .then((t) => cb({ token: t, app: 'garcom' }))
        .catch(() => cb({ token: '', app: 'garcom' }));
    },
    reconnectionDelay: 2000,
    reconnectionDelayMax: 30_000,
  });
  socket.on('connect', () => aoStatus(true));
  socket.on('disconnect', (motivo) => aoStatus(false, motivo));
  socket.on('connect_error', (err) => aoStatus(false, err?.message));
  for (const nome of ['comanda:atualizada', 'cardapio:atualizado', 'salao:configurado']) {
    socket.on(nome, (dados) => aoEvento(nome, dados));
  }
  return {
    /**
     * Internet de volta ou app de volta à frente: conecta já. No meio do backoff do socket.io
     * (até 30 s) o `connect()` sozinho esperaria; desligar e ligar zera a espera.
     */
    reconectar() {
      if (socket.connected) return;
      socket.disconnect();
      socket.connect();
    },
    fechar() {
      socket.removeAllListeners();
      socket.close();
    },
  };
}
