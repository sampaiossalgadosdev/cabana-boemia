/**
 * Tempo real da área da loja no app: o mesmo Socket.IO do PDV, na sala da loja (`equipe:<lojaId>`;
 * o ADMIN manda a loja escolhida em `auth.loja`). Só leitura: cada `pedido:novo`/`pedido:atualizado`
 * aumenta a `versao` e as telas recarregam (com a lista do servidor, nunca montada pelo evento).
 * Reserva: consulta a cada 60 s com o app na frente e ao voltar para ele.
 * Socket derrubado pelo servidor (sessão encerrada, senha trocada): confere a sessão na hora
 * (`logica/tempoReal.js`): recusada = sai da área; ainda vale = conecta de novo.
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import * as api from '../lib/api.js';
import { aoSocketCair } from '../logica/tempoReal.js';
import { useParceiro } from './Parceiro.js';

const Contexto = createContext({ versao: 0, conectado: false });
const EVENTOS = ['pedido:novo', 'pedido:atualizado', 'caixa:atualizado'];
const RESERVA_MS = 60_000;

export function TempoRealDaLojaProvider({ children }) {
  const { tokenValido, chamar, loja, papel } = useParceiro();
  const [versao, setVersao] = useState(0);
  const [conectado, setConectado] = useState(false);
  const slug = papel === 'ADMIN' ? loja?.slug ?? null : null;

  useEffect(() => {
    let vivo = true;
    let timer = null;
    // Vários eventos seguidos (lançamento, impressão) viram um recarregamento só.
    const avisar = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setVersao((v) => v + 1), 400);
    };
    const socket = io(api.BASE.replace(/\/api$/, ''), {
      path: '/api/socket.io',
      transports: ['websocket'],
      auth: async (cb) => {
        let token = '';
        try {
          token = (await tokenValido()) ?? '';
        } catch {
          // sem rede: tenta com o que tem
        }
        cb({ token, ...(slug ? { loja: slug } : {}) });
      },
    });
    socket.on('connect', () => {
      setConectado(true);
      avisar(); // pode ter perdido eventos enquanto estava fora
    });
    socket.on('disconnect', (motivo) => {
      setConectado(false);
      aoSocketCair(motivo, {
        conferirSessao: () => chamar((t, l) => api.buscarLojaDaEquipe(t, l)),
        reconectar: () => vivo && socket.connect(),
      });
    });
    socket.on('connect_error', async (err) => {
      setConectado(false);
      // Token recusado: renova pelo `chamar` (recusado de novo = sai da área) e tenta outra vez.
      if (err?.message === 'NAO_AUTENTICADO') {
        try {
          await chamar((t, l) => api.buscarLojaDaEquipe(t, l));
          socket.connect();
        } catch {
          // fora da área ou sem rede
        }
      }
    });
    for (const e of EVENTOS) socket.on(e, avisar);
    let reserva = setInterval(avisar, RESERVA_MS);
    const sub = AppState.addEventListener('change', (estado) => {
      clearInterval(reserva);
      if (estado === 'active') {
        avisar();
        reserva = setInterval(avisar, RESERVA_MS);
      }
    });
    return () => {
      vivo = false;
      clearTimeout(timer);
      clearInterval(reserva);
      sub.remove();
      socket.removeAllListeners();
      socket.disconnect();
      setConectado(false);
    };
  }, [tokenValido, chamar, slug]);

  const valor = useMemo(() => ({ versao, conectado }), [versao, conectado]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export const useTempoRealDaLoja = () => useContext(Contexto);
