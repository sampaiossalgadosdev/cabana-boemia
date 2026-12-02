/**
 * Sessão do entregador do Taaki no app (Etapa 1). Separada da sessão do cliente: com o entregador
 * logado e ATIVO, o layout raiz mostra a área do entregador no lugar das lojas.
 *
 * status: 'carregando' (lendo o cofre) | 'fora' (sem sessão) | 'dentro' (área aberta).
 * Sem rede ao abrir: fica 'dentro' com o último estado conhecido (a próxima consulta acerta).
 * Desativado ou sessão recusada (401): sai da área e volta às lojas.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as api from '../lib/api.js';
import {
  INTERVALO_CONSULTA_MS,
  apagarSessaoEntregador,
  carregarSessaoEntregador,
  ehEntregador,
  precisaRenovarAcesso,
  salvarSessaoEntregador,
} from '../logica/entregador.js';

const Contexto = createContext(null);

export function EntregadorProvider({ children }) {
  const [status, setStatus] = useState('carregando');
  const [entregador, setEntregador] = useState(null);
  const sessao = useRef(null);
  const renovando = useRef(null);

  const esquecer = useCallback(async () => {
    sessao.current = null;
    setEntregador(null);
    setStatus('fora');
    await apagarSessaoEntregador();
  }, []);

  const guardar = useCallback(async ({ accessToken, refreshToken }) => {
    sessao.current = { accessToken, refreshToken };
    await salvarSessaoEntregador(sessao.current);
  }, []);

  /** Renova o access (uma renovação por vez: o refresh gira e não pode ser usado duas vezes). */
  const renovar = useCallback(() => {
    if (!renovando.current) {
      renovando.current = (async () => {
        try {
          const r = await api.renovarEntregador(sessao.current.refreshToken);
          await guardar(r);
        } finally {
          renovando.current = null;
        }
      })();
    }
    return renovando.current;
  }, [guardar]);

  /** Chama a API com um access válido; 401 renova uma vez e repete; recusado de novo = sai. */
  const chamar = useCallback(
    async (fn) => {
      if (!sessao.current) throw Object.assign(new Error('Entre de novo'), { status: 401 });
      try {
        if (precisaRenovarAcesso(sessao.current.accessToken)) await renovar();
        try {
          return await fn(sessao.current.accessToken);
        } catch (err) {
          if (err?.status !== 401) throw err;
          await renovar();
          return await fn(sessao.current.accessToken);
        }
      } catch (err) {
        // Sessão recusada (desativado, senha redefinida, refresh vencido): volta às lojas.
        if (err?.status === 401 || err?.status === 403) await esquecer();
        throw err;
      }
    },
    [renovar, esquecer],
  );

  const atualizar = useCallback(async () => {
    try {
      const { entregador: e } = await chamar((t) => api.buscarEntregador(t));
      setEntregador(e);
      return e;
    } catch {
      return null; // sem rede: fica com o último estado
    }
  }, [chamar]);

  // Abre com a sessão do cofre.
  useEffect(() => {
    let vivo = true;
    (async () => {
      const s = await carregarSessaoEntregador();
      if (!vivo) return;
      if (!s) return setStatus('fora');
      sessao.current = s;
      setStatus('dentro');
      atualizar();
    })();
    return () => {
      vivo = false;
    };
  }, [atualizar]);

  // Consulta a cada 30 s com o app na frente e ao voltar para ele (sem socket nesta etapa).
  useEffect(() => {
    if (status !== 'dentro') return undefined;
    let timer = setInterval(atualizar, INTERVALO_CONSULTA_MS);
    const sub = AppState.addEventListener('change', (estado) => {
      clearInterval(timer);
      if (estado === 'active') {
        atualizar();
        timer = setInterval(atualizar, INTERVALO_CONSULTA_MS);
      }
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [status, atualizar]);

  /** Login com e-mail e senha. Conta que não é de entregador não abre a área. */
  const entrar = useCallback(
    async ({ email, senha }) => {
      const r = await api.entrarComoEntregador({ email, senha });
      if (!ehEntregador(r.usuario)) {
        api.sairEntregador(r.refreshToken).catch(() => {});
        throw new Error('Esta conta não é de entregador do Taaki.');
      }
      await guardar(r);
      setStatus('dentro');
      await atualizar();
    },
    [guardar, atualizar],
  );

  const definirOnline = useCallback(
    async (online) => {
      const { entregador: e } = await chamar((t) => api.definirOnlineEntregador(t, online));
      setEntregador(e);
      return e;
    },
    [chamar],
  );

  const sair = useCallback(async () => {
    const refresh = sessao.current?.refreshToken;
    if (refresh) api.sairEntregador(refresh).catch(() => {});
    await esquecer();
  }, [esquecer]);

  const valor = useMemo(
    () => ({ status, entregador, entrar, sair, atualizar, definirOnline }),
    [status, entregador, entrar, sair, atualizar, definirOnline],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useEntregador() {
  const c = useContext(Contexto);
  if (!c) throw new Error('useEntregador fora do EntregadorProvider');
  return c;
}
