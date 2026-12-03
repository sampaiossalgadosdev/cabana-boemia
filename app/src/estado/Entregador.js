/**
 * Sessão do entregador do Taaki no app (Etapa 1). Separada da sessão do cliente: com o entregador
 * logado e ATIVO, o layout raiz mostra a área do entregador no lugar das lojas.
 *
 * status: 'carregando' (lendo o cofre) | 'fora' (sem sessão) | 'dentro' (área aberta).
 * Sem rede ao abrir: fica 'dentro' com o último estado conhecido (a próxima consulta acerta).
 * Desativado ou sessão recusada (401): sai da área e volta às lojas.
 *
 * Etapa 2 (chamado): a lista de chamados e os pedidos aceitos (`lista`), em tempo real pelo
 * Socket.IO da API (`chamados:mudou`, `entregador:estado`) com consulta a cada 30 s de reserva;
 * o push do aparelho é registrado ao entrar e apagado ao sair.
 *
 * Etapa 3 (entrega e exceções): os passos de cada pedido aceito (`passo`), o alarme do pedido
 * refeito (`alarme`, socket `entrega:refacao-pronta` ou a notificação) e o aviso de pedido
 * cancelado com ele a caminho (`aviso`, socket `entrega:cancelada` ou a notificação).
 *
 * Etapa 4: o extrato (`buscarExtrato`).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import * as api from '../lib/api.js';
import { semOPedido } from '../logica/chamados.js';
import {
  apagarNotificacoesDoPedido,
  aoReceberNotificacao,
  configurarNotificacoes,
  obterTokenPush,
  plataformaDoPush,
} from '../lib/notificacoes.js';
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
  const [lista, setLista] = useState(null); // { online, chamados, aceitos, bairrosEmAndamento, recebidoEm }
  const [conectado, setConectado] = useState(false);
  const [alarme, setAlarme] = useState(null); // { pedidoId, numeroDia, loja } do pedido refeito pronto
  const [aviso, setAviso] = useState(null); // { pedidoId, mensagem } do pedido cancelado
  const sessao = useRef(null);
  const renovando = useRef(null);
  const tokenPush = useRef(null);

  const esquecer = useCallback(async () => {
    sessao.current = null;
    tokenPush.current = null;
    setEntregador(null);
    setLista(null);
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

  /** Chamados disponíveis e os pedidos aceitos. Sem rede: fica com a última lista. */
  const atualizarChamados = useCallback(async () => {
    try {
      const r = await chamar((t) => api.buscarChamados(t));
      setLista({ ...r, recebidoEm: Date.now() });
      return r;
    } catch {
      return null;
    }
  }, [chamar]);

  const atualizar = useCallback(async () => {
    try {
      const { entregador: e } = await chamar((t) => api.buscarEntregador(t));
      setEntregador(e);
      await atualizarChamados();
      return e;
    } catch {
      return null; // sem rede: fica com o último estado
    }
  }, [chamar, atualizarChamados]);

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

  // Tempo real: socket da API com o access da sessão (renovado antes de cada tentativa).
  useEffect(() => {
    if (status !== 'dentro') return undefined;
    const socket = io(api.BASE.replace(/\/api$/, ''), {
      path: '/api/socket.io',
      transports: ['websocket'],
      auth: async (cb) => {
        try {
          if (sessao.current && precisaRenovarAcesso(sessao.current.accessToken)) await renovar();
        } catch {
          // sem rede: tenta com o que tem
        }
        cb({ token: sessao.current?.accessToken ?? '' });
      },
    });
    socket.on('connect', () => {
      setConectado(true);
      atualizarChamados(); // pode ter perdido eventos enquanto estava fora
    });
    socket.on('disconnect', () => setConectado(false));
    socket.on('connect_error', async (err) => {
      setConectado(false);
      // Token recusado: renova (o refresh recusado tira da área pelo `chamar`) e tenta de novo.
      if (err?.message === 'NAO_AUTENTICADO') {
        try {
          await chamar((t) => api.buscarEntregador(t));
          socket.connect();
        } catch {
          // fora da área ou sem rede
        }
      }
    });
    socket.on('chamados:mudou', ({ pedidoId, motivo } = {}) => {
      // Aceito por outro, encerrado ou recusado: some na hora; depois a lista certa do servidor.
      if (motivo && motivo !== 'novo') {
        setLista((l) => semOPedido(l, pedidoId));
        apagarNotificacoesDoPedido(pedidoId);
      }
      atualizarChamados();
    });
    socket.on('entregador:estado', (e) => {
      if (e) setEntregador(e);
      atualizarChamados();
    });
    // Etapa 3: só para ele (a API manda na sala do usuário).
    socket.on('entrega:refacao-pronta', (d) => {
      if (d?.pedidoId) setAlarme(d);
      atualizarChamados();
    });
    socket.on('entrega:cancelada', (d) => {
      if (d?.mensagem) setAviso(d);
      atualizarChamados();
    });
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      setConectado(false);
    };
  }, [status, renovar, chamar, atualizarChamados]);

  // Push: canal do alarme, permissão e o token deste aparelho no servidor (uma vez por sessão).
  useEffect(() => {
    if (status !== 'dentro') return undefined;
    let vivo = true;
    (async () => {
      if (!(await configurarNotificacoes())) return;
      const t = await obterTokenPush();
      if (!vivo || !t) return;
      try {
        await chamar((at) => api.registrarAparelho(at, { tokenPush: t, plataforma: plataformaDoPush() }));
        tokenPush.current = t;
      } catch {
        // tenta de novo na próxima abertura
      }
    })();
    const parar = aoReceberNotificacao((d) => {
      if (d?.tipo === 'refacao-pronta') setAlarme((a) => a ?? { pedidoId: d.pedidoId });
      atualizarChamados();
    });
    return () => {
      vivo = false;
      parar();
    };
  }, [status, chamar, atualizarChamados]);

  // Consulta a cada 30 s com o app na frente e ao voltar para ele (reserva do socket).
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
      await atualizarChamados();
      return e;
    },
    [chamar, atualizarChamados],
  );

  /** Aceitar: devolve o pedido aceito. Perdeu a corrida (ou outro erro): lança; a lista recarrega. */
  const aceitar = useCallback(
    async (pedidoId) => {
      try {
        const r = await chamar((t) => api.aceitarChamado(t, pedidoId));
        apagarNotificacoesDoPedido(pedidoId);
        return r.pedido;
      } finally {
        await atualizarChamados();
      }
    },
    [chamar, atualizarChamados],
  );

  /** Recusar: some só para ele; pode deixá-lo offline (recusas seguidas). */
  const recusar = useCallback(
    async (pedidoId) => {
      setLista((l) => semOPedido(l, pedidoId));
      apagarNotificacoesDoPedido(pedidoId);
      try {
        const r = await chamar((t) => api.recusarChamado(t, pedidoId));
        if (r?.entregador) setEntregador(r.entregador);
        return r;
      } finally {
        await atualizarChamados();
      }
    },
    [chamar, atualizarChamados],
  );

  /** Um passo da entrega (Retirei, Cheguei, Entregue, Cliente não atendeu, Perdi): devolve o pedido. */
  const passo = useCallback(
    async (pedidoId, acao) => {
      try {
        const r = await chamar((t) => api.passoDaEntrega(t, pedidoId, acao));
        if (acao === 'retirei') setAlarme((a) => (a?.pedidoId === Number(pedidoId) ? null : a));
        return r.pedido;
      } finally {
        await atualizarChamados();
      }
    },
    [chamar, atualizarChamados],
  );

  /** Extrato (Etapa 4): o dia em andamento, o último fechamento e os descontos. */
  const buscarExtrato = useCallback(() => chamar((t) => api.buscarExtrato(t)), [chamar]);

  const fecharAlarme = useCallback(() => setAlarme(null), []);
  const fecharAviso = useCallback(() => setAviso(null), []);
  const abrirAlarme = useCallback((d) => setAlarme(d), []);

  const sair = useCallback(async () => {
    const refresh = sessao.current?.refreshToken;
    const t = tokenPush.current;
    // Para de receber o chamado neste aparelho antes de encerrar a sessão.
    if (t && sessao.current) await chamar((at) => api.removerAparelho(at, t)).catch(() => {});
    if (refresh) api.sairEntregador(refresh).catch(() => {});
    await esquecer();
  }, [esquecer, chamar]);

  const valor = useMemo(
    () => ({
      status,
      entregador,
      lista,
      conectado,
      entrar,
      sair,
      atualizar,
      atualizarChamados,
      definirOnline,
      aceitar,
      recusar,
      passo,
      alarme,
      abrirAlarme,
      fecharAlarme,
      aviso,
      fecharAviso,
      buscarExtrato,
    }),
    [status, entregador, lista, conectado, entrar, sair, atualizar, atualizarChamados, definirOnline, aceitar, recusar, passo, alarme, abrirAlarme, fecharAlarme, aviso, fecharAviso, buscarExtrato],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useEntregador() {
  const c = useContext(Contexto);
  if (!c) throw new Error('useEntregador fora do EntregadorProvider');
  return c;
}
