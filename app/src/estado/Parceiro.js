/**
 * Sessão de parceiro (loja ou entregador) no app: e-mail e senha da conta da equipe, o mesmo
 * `POST /auth/login` da retaguarda. Uma sessão só no cofre, separada da do cliente; o papel decide
 * a área (`logica/parceiro.js`): ENTREGADOR → área do entregador (estado/Entregador.js usa esta
 * sessão), DONO e ADMIN → área da loja.
 *
 * status: 'carregando' (lendo o cofre) | 'fora' (sem sessão) | 'dentro' (área aberta).
 * Abrir já logado vai direto para a área (sem esperar a rede); a próxima chamada acerta.
 * Sessão recusada (401/403: desativado, senha trocada, "sair de todos"): volta às lojas.
 * Entrar como parceiro apaga a sessão de cliente guardada no aparelho (decisão do dono).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../lib/api.js';
import { precisaRenovarAcesso } from '../logica/entregador.js';
import { apagarSessaoParceiro, carregarSessaoParceiro, recusaDoPapel, salvarSessaoParceiro } from '../logica/parceiro.js';
import { criarTravaDeRenovacao } from '../logica/tempoReal.js';
import { useCliente } from './Cliente.js';

const Contexto = createContext(null);

export function ParceiroProvider({ children }) {
  const cliente = useCliente();
  const [status, setStatus] = useState('carregando');
  const [papel, setPapel] = useState(null);
  const [loja, setLoja] = useState(null); // ADMIN: a loja escolhida { slug, nome }
  const [usuario, setUsuario] = useState(null); // { id, nome, email, papel, loja } do login ou do /auth/me
  const sessao = useRef(null);
  const trava = useRef(null);
  if (!trava.current) trava.current = criarTravaDeRenovacao();
  const ouvintesSaida = useRef(new Set());

  const esquecer = useCallback(async () => {
    sessao.current = null;
    setUsuario(null);
    setPapel(null);
    setLoja(null);
    setStatus('fora');
    ouvintesSaida.current.forEach((f) => f());
    await apagarSessaoParceiro();
  }, []);

  const guardar = useCallback(async (dados) => {
    sessao.current = { ...sessao.current, ...dados };
    await salvarSessaoParceiro(sessao.current);
  }, []);

  /**
   * Renova o access (uma renovação por vez: o refresh gira e não pode ser usado duas vezes;
   * durante a troca de senha deste aparelho, espera a sessão nova em vez de renovar).
   */
  const renovar = useCallback(
    () =>
      trava.current.renovar(async () => {
        if (!sessao.current) throw Object.assign(new Error('Entre de novo'), { status: 401 });
        const r = await api.renovarParceiro(sessao.current.refreshToken);
        await guardar({ accessToken: r.accessToken, refreshToken: r.refreshToken });
      }),
    [guardar],
  );

  /** Access válido agora (renova antes se estiver vencendo); sem sessão = null. */
  const tokenValido = useCallback(async () => {
    if (!sessao.current) return null;
    if (precisaRenovarAcesso(sessao.current.accessToken)) await renovar();
    return sessao.current?.accessToken ?? null;
  }, [renovar]);

  /**
   * Chama a API com um access válido: `fn(token, lojaSlug)` (`lojaSlug` = a escolhida pelo ADMIN,
   * vai no `X-Loja`). 401 renova uma vez e repete; recusado de novo (ou 403) = sai da área.
   */
  const chamar = useCallback(
    async (fn) => {
      if (!sessao.current) throw Object.assign(new Error('Entre de novo'), { status: 401 });
      const slug = () => (sessao.current?.papel === 'ADMIN' ? sessao.current.loja?.slug ?? null : null);
      try {
        if (precisaRenovarAcesso(sessao.current.accessToken)) await renovar();
        try {
          return await fn(sessao.current.accessToken, slug());
        } catch (err) {
          if (err?.status !== 401) throw err;
          await renovar();
          return await fn(sessao.current.accessToken, slug());
        }
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) await esquecer();
        throw err;
      }
    },
    [renovar, esquecer],
  );

  // Abre com a sessão do cofre (a antiga do entregador é migrada sem deslogar).
  useEffect(() => {
    let vivo = true;
    (async () => {
      const s = await carregarSessaoParceiro();
      if (!vivo) return;
      if (!s) return setStatus('fora');
      sessao.current = s;
      setPapel(s.papel);
      setLoja(s.loja);
      setStatus('dentro');
    })();
    return () => {
      vivo = false;
    };
  }, []);

  // Dados da conta (nome, e-mail, loja) a cada abertura; sem rede fica sem eles.
  useEffect(() => {
    if (status !== 'dentro' || usuario) return;
    chamar((t) => api.buscarConta(t))
      .then((r) => setUsuario(r.usuario))
      .catch(() => {});
  }, [status, usuario, chamar]);

  /**
   * Login com e-mail e senha. Atendente e garçom são recusados (o login é desfeito na API).
   * Entrou: a sessão de cliente guardada no aparelho é apagada.
   */
  const entrar = useCallback(
    async ({ email, senha }) => {
      const r = await api.entrarParceiro({ email, senha });
      const recusa = recusaDoPapel(r.usuario?.papel);
      if (recusa) {
        api.sairParceiro(r.refreshToken).catch(() => {});
        throw Object.assign(new Error(recusa), { recusaDoPapel: true });
      }
      if (cliente.status === 'logado') await cliente.sair().catch(() => {});
      sessao.current = null;
      await guardar({ accessToken: r.accessToken, refreshToken: r.refreshToken, papel: r.usuario.papel, loja: null });
      setUsuario(r.usuario);
      setPapel(r.usuario.papel);
      setLoja(null);
      setStatus('dentro');
      return r.usuario;
    },
    [cliente, guardar],
  );

  /** ADMIN: escolhe a loja (null = voltar ao "Em qual loja?"). */
  const escolherLoja = useCallback(
    async (nova) => {
      if (sessao.current?.papel !== 'ADMIN') return;
      const l = nova ? { slug: nova.slug, nome: nova.nome } : null;
      await guardar({ loja: l });
      setLoja(l);
    },
    [guardar],
  );

  /** Sai da área (encerra o refresh na API); a área de quem saiu limpa o que é dela antes. */
  const sair = useCallback(async () => {
    const refresh = sessao.current?.refreshToken;
    if (refresh) api.sairParceiro(refresh).catch(() => {});
    await esquecer();
  }, [esquecer]);

  /** "Sair de todos os aparelhos" da conta (retaguarda, PDV e app, inclusive aqui). */
  const sairDeTodos = useCallback(async () => {
    await chamar((t) => api.sairDeTodosParceiro(t));
    await esquecer();
  }, [chamar, esquecer]);

  /**
   * Trocar a própria senha: os outros aparelhos saem; este recebe a sessão nova. A API derruba
   * também o socket deste aparelho: a trava faz a conferência da sessão (logica/tempoReal.js)
   * esperar a sessão nova em vez de renovar com o refresh antigo.
   */
  const trocarSenha = useCallback(
    async (senhaAtual, senhaNova) => {
      const token = await tokenValido();
      if (!token) throw Object.assign(new Error('Entre de novo'), { status: 401 });
      let r;
      try {
        r = await trava.current.segurar(async () => {
          const resposta = await api.trocarSenhaParceiro(token, { senhaAtual, senhaNova });
          await guardar({ accessToken: resposta.accessToken, refreshToken: resposta.refreshToken });
          return resposta;
        });
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) await esquecer();
        throw err;
      }
      if (r.usuario) setUsuario(r.usuario);
    },
    [tokenValido, guardar, esquecer],
  );

  /** Avisa quando a sessão acaba (sair, recusada): a área do entregador limpa o estado dela. */
  const aoSair = useCallback((f) => {
    ouvintesSaida.current.add(f);
    return () => ouvintesSaida.current.delete(f);
  }, []);

  const valor = useMemo(
    () => ({ status, papel, loja, usuario, entrar, sair, sairDeTodos, trocarSenha, chamar, tokenValido, escolherLoja, aoSair }),
    [status, papel, loja, usuario, entrar, sair, sairDeTodos, trocarSenha, chamar, tokenValido, escolherLoja, aoSair],
  );
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useParceiro() {
  const c = useContext(Contexto);
  if (!c) throw new Error('useParceiro fora do ParceiroProvider');
  return c;
}
