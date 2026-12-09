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
 *
 * Login de parceiro: a sessão (cofre, renovação, login e saída) mora em `estado/Parceiro.js`; esta
 * área abre quando o parceiro logado é ENTREGADOR. A sessão antiga do entregador é migrada lá.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import * as api from '../lib/api.js';
import { MOTIVOS_QUE_TRAZEM, semOPedido } from '../logica/chamados.js';
import {
  apagarNotificacoesDoPedido,
  conciliarNotificacoes,
  aoReceberNotificacao,
  configurarNotificacoes,
  obterTokenPush,
  plataformaDoPush,
} from '../lib/notificacoes.js';
import { INTERVALO_CONSULTA_MS } from '../logica/entregador.js';
import { aoSocketCair } from '../logica/tempoReal.js';
import { useParceiro } from './Parceiro.js';

const Contexto = createContext(null);

export function EntregadorProvider({ children }) {
  const parceiro = useParceiro();
  const { chamar, tokenValido, aoSair } = parceiro;
  // A área abre com o parceiro logado como ENTREGADOR (a sessão é do Parceiro).
  const status =
    parceiro.status === 'carregando' ? 'carregando' : parceiro.status === 'dentro' && parceiro.papel === 'ENTREGADOR' ? 'dentro' : 'fora';
  const [entregador, setEntregador] = useState(null);
  const [lista, setLista] = useState(null); // { online, chamados, aceitos, bairrosEmAndamento, recebidoEm }
  const [conectado, setConectado] = useState(false);
  const [alarme, setAlarme] = useState(null); // { pedidoId, numeroDia, loja } do pedido refeito pronto
  const [aviso, setAviso] = useState(null); // { pedidoId, mensagem } do pedido cancelado
  const tokenPush = useRef(null);

  // Saiu (botão, sessão recusada, outra conta): limpa o estado desta área.
  const limpar = useCallback(() => {
    tokenPush.current = null;
    setEntregador(null);
    setLista(null);
  }, []);
  useEffect(() => aoSair(limpar), [aoSair, limpar]);

  /** Chamados disponíveis e os pedidos aceitos. Sem rede: fica com a última lista. */
  const atualizarChamados = useCallback(async () => {
    try {
      const inicio = Date.now();
      const r = await chamar((t) => api.buscarChamados(t));
      setLista({ ...r, recebidoEm: Date.now() });
      // A cortina acompanha a lista: some a notificação do chamado que não está mais para ele.
      conciliarNotificacoes((r?.chamados ?? []).map((c) => c.pedidoId), inicio);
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

  // Entrou (ou abriu o app já logado como entregador): estado e chamados.
  useEffect(() => {
    if (status === 'dentro') atualizar();
  }, [status, atualizar]);

  // Tempo real: socket da API com o access da sessão (renovado antes de cada tentativa).
  useEffect(() => {
    if (status !== 'dentro') return undefined;
    let vivo = true;
    const socket = io(api.BASE.replace(/\/api$/, ''), {
      path: '/api/socket.io',
      transports: ['websocket'],
      auth: async (cb) => {
        let token = '';
        try {
          token = (await tokenValido()) ?? '';
        } catch {
          // sem rede: tenta com o que tem (a recusa renova pelo `chamar`)
        }
        cb({ token });
      },
    });
    socket.on('connect', () => {
      setConectado(true);
      atualizarChamados(); // pode ter perdido eventos enquanto estava fora
    });
    socket.on('disconnect', (motivo) => {
      setConectado(false);
      // Derrubado pelo servidor (sessão encerrada, senha redefinida): confere a sessão na hora.
      aoSocketCair(motivo, {
        conferirSessao: () => chamar((t) => api.buscarEntregador(t)),
        reconectar: () => vivo && socket.connect(),
      });
    });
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
      // Novo ou reaberto (recusado por todos, volta com bônus): só recarrega (o alarme fica).
      if (motivo && !MOTIVOS_QUE_TRAZEM.includes(motivo)) {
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
      vivo = false;
      socket.removeAllListeners();
      socket.disconnect();
      setConectado(false);
    };
  }, [status, tokenValido, chamar, atualizarChamados]);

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

  /** Recusar: some só para ele; conta nas recusas do dia (no limite, a API responde 409 LIMITE_RECUSAS). */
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
    const t = tokenPush.current;
    // Para de receber o chamado neste aparelho antes de encerrar a sessão.
    if (t) await chamar((at) => api.removerAparelho(at, t)).catch(() => {});
    // A API deixa offline no logout; as notificações de chamado saem daqui mesmo (sem o aparelho
    // registrado, a remoção pelo push não chegaria).
    conciliarNotificacoes([], Date.now());
    await parceiro.sair();
  }, [chamar, parceiro]);

  const valor = useMemo(
    () => ({
      status,
      entregador,
      lista,
      conectado,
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
    [status, entregador, lista, conectado, sair, atualizar, atualizarChamados, definirOnline, aceitar, recusar, passo, alarme, abrirAlarme, fecharAlarme, aviso, fecharAviso, buscarExtrato],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useEntregador() {
  const c = useContext(Contexto);
  if (!c) throw new Error('useEntregador fora do EntregadorProvider');
  return c;
}
