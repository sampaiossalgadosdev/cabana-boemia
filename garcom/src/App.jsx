import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { variaveisDoTema } from '@restaurante/shared/cores';
import { criarSessaoDoApp } from './lib/api.js';
import { criarArmazemIndexedDB, criarArmazemMemoria } from './lib/armazem.js';
import { criarSincronizador } from './lib/sincronizador.js';
import { conectarTempoReal } from './lib/tempoReal.js';
import { gerarUuid } from './lib/uuid.js';
import { seguirTeclado } from './lib/teclado.js';
import { ABRIR, LANCAR, descartar, descartarDoAutor, descartarDoUsuario, novaEntrada, tentarDeNovo } from './lib/fila.js';
import { chaveDaSacola, juntarResumo, mostrarFaixaPdv } from './lib/sacola.js';
import { TelaLogin } from './telas/TelaLogin.jsx';
import { TelaComandas } from './telas/TelaComandas.jsx';
import { TelaComanda } from './telas/TelaComanda.jsx';

/** IndexedDB no aparelho; sem ele (navegador antigo ou privado), memória (vale enquanto a aba estiver aberta). */
const armazem = globalThis.indexedDB ? criarArmazemIndexedDB() : criarArmazemMemoria();
const RECARREGAR_MS = 30_000;
/** Situação do PDV da loja: o app pergunta de 30 em 30 s (a volta do PDV chega na hora pelo socket). */
const CONSULTAR_PDV_MS = 30_000;
/** Guardados por loja: trocar de loja apaga (os envios pendentes ficam). */
const GUARDADOS_DA_LOJA = ['inicio', 'comandas', 'cardapio'];

/** Rota pelo endereço (#/c/12 = comanda do servidor; #/e/<id> = aberta no celular, ainda sem id). */
function lerRota() {
  const m = window.location.hash.match(/^#\/([ce])\/([\w-]+)$/);
  return m ? `${m[1]}:${m[2]}` : null;
}

export function App() {
  const [usuario, setUsuario] = useState(undefined); // undefined = carregando
  const [inicio, setInicio] = useState(null); // { loja, ativo }
  const [comandas, setComandas] = useState([]);
  const [cardapio, setCardapio] = useState(null);
  const [fila, setFila] = useState([]);
  const [mapa, setMapa] = useState({}); // id do envio de abertura → id da comanda
  const [online, setOnline] = useState(navigator.onLine);
  const [conectado, setConectado] = useState(false);
  const [rota, setRota] = useState(lerRota);
  const [versao, setVersao] = useState(0); // muda a cada evento de comanda (a tela da comanda recarrega)
  const [aviso, setAviso] = useState('');
  const [pdv, setPdv] = useState(null); // { usaImpressao, conectado, vistoEm }
  const [emailSugerido, setEmailSugerido] = useState('');

  const sessao = useMemo(() => criarSessaoDoApp(() => setUsuario(null)), []);
  const chamar = sessao.chamar;
  const tempoReal = useRef(null);

  const avisar = useCallback((t) => {
    setAviso(t);
    setTimeout(() => setAviso((a) => (a === t ? '' : a)), 4000);
  }, []);

  const sincronizador = useMemo(
    () =>
      criarSincronizador({
        armazem,
        enviar: (metodo, rota, corpo) => sessao.chamar(metodo, rota, corpo),
        gerarId: () => gerarUuid(),
        usuarioAtual: () => sessao.usuario?.id ?? null,
        aoMudar: setFila,
        aoEnviado: async (entrada, resposta) => {
          if (entrada.tipo === ABRIR) setMapa((await armazem.ler('comandasDoCelular')) ?? {});
          if (resposta?.comanda) setComandas((l) => juntarComanda(l, resumoDe(resposta.comanda)));
          setVersao((v) => v + 1);
        },
        aoSessaoPerdida: () => {},
      }),
    [sessao],
  );

  // ───── Dados do servidor (com o último salvo no aparelho para abrir sem internet) ─────

  const carregarInicio = useCallback(async () => {
    const r = await chamar('GET', '/garcom/inicio');
    setInicio(r);
    setPdv(r.pdv ?? null);
    armazem.gravar('inicio', r);
    return r;
  }, [chamar]);

  const carregarPdv = useCallback(async () => {
    setPdv(await chamar('GET', '/garcom/pdv'));
  }, [chamar]);

  const carregarComandas = useCallback(async () => {
    const { comandas: lista } = await chamar('GET', '/garcom/comandas');
    setComandas(lista);
    armazem.gravar('comandas', lista);
  }, [chamar]);

  const carregarCardapio = useCallback(
    async (turnoId) => {
      const r = await chamar('GET', `/garcom/cardapio${turnoId ? `?turnoId=${turnoId}` : ''}`);
      setCardapio(r);
      armazem.gravar('cardapio', r);
      return r;
    },
    [chamar],
  );

  /** Tudo de novo (ao entrar, reconectar, voltar ao app): erros de rede ficam no que estava. */
  const recarregarTudo = useCallback(async () => {
    try {
      const r = await carregarInicio();
      if (!r.ativo) return;
      await Promise.all([carregarComandas(), carregarCardapio(cardapio?.turno?.id)]);
      setVersao((v) => v + 1);
    } catch {
      // sem rede: continua com o salvo
    }
  }, [carregarInicio, carregarComandas, carregarCardapio, cardapio?.turno?.id]);

  // ───── Sessão ─────

  useEffect(() => {
    (async () => {
      const [f, m, i, c, cd] = await Promise.all([
        armazem.listarFila(),
        armazem.ler('comandasDoCelular'),
        armazem.ler('inicio'),
        armazem.ler('comandas'),
        armazem.ler('cardapio'),
      ]);
      setFila(f);
      setMapa(m ?? {});
      if (i) setInicio(i);
      if (c) setComandas(c);
      if (cd) setCardapio(cd);
      try {
        setUsuario(await entrouNaLoja(await sessao.restaurar()));
      } catch {
        setUsuario(null);
      }
    })();
  }, [sessao]);

  /**
   * Quem entrou é de outra loja que o último usuário deste celular: apaga o cardápio e as comandas
   * guardados (os envios pendentes ficam, com o dono deles).
   */
  async function entrouNaLoja(u) {
    if (!u) return u;
    const ultimo = await armazem.ler('ultimoUsuario');
    if (ultimo && u.lojaId != null && ultimo.lojaId != null && ultimo.lojaId !== u.lojaId) {
      await armazem.esquecer(GUARDADOS_DA_LOJA);
      setInicio(null);
      setComandas([]);
      setCardapio(null);
    }
    await armazem.gravar('ultimoUsuario', u);
    return u;
  }

  useEffect(() => {
    if (!usuario) return undefined;
    recarregarTudo();
    sincronizador.processar();
    const rt = conectarTempoReal({
      token: () => sessao.tokenValido(),
      aoStatus: (ok, motivo) => {
        setConectado(ok);
        if (ok) {
          recarregarTudo();
          sincronizador.agoraMesmo();
        } else if (motivo === 'io server disconnect' || motivo === 'SALAO_CELULAR_DESLIGADO') {
          carregarInicio().catch(() => {});
        }
      },
      aoEvento: (nome, dados) => {
        if (nome === 'comanda:atualizada') {
          setComandas((l) => juntarComanda(l, dados));
          setVersao((v) => v + 1);
        } else if (nome === 'cardapio:atualizado') {
          carregarCardapio().catch(() => {});
        } else if (nome === 'salao:configurado') {
          carregarInicio().catch(() => {});
        } else if (nome === 'salao:pdv') {
          setPdv((p) => ({ usaImpressao: true, ...p, ...dados }));
        }
      },
    });
    tempoReal.current = rt;
    const intervalo = setInterval(() => {
      if (document.visibilityState === 'visible') carregarComandas().catch(() => {});
    }, RECARREGAR_MS);
    const consultaPdv = setInterval(() => {
      if (document.visibilityState === 'visible') carregarPdv().catch(() => {});
    }, CONSULTAR_PDV_MS);
    return () => {
      clearInterval(intervalo);
      clearInterval(consultaPdv);
      rt.fechar();
      tempoReal.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usuario]);

  // Internet de volta ou app de volta à frente: envia já e recarrega.
  useEffect(() => {
    const voltou = () => {
      setOnline(navigator.onLine);
      if (!navigator.onLine || !usuario) return;
      sincronizador.agoraMesmo();
      tempoReal.current?.reconectar();
      recarregarTudo();
    };
    const visivel = () => document.visibilityState === 'visible' && voltou();
    window.addEventListener('online', voltou);
    window.addEventListener('offline', voltou);
    document.addEventListener('visibilitychange', visivel);
    return () => {
      window.removeEventListener('online', voltou);
      window.removeEventListener('offline', voltou);
      document.removeEventListener('visibilitychange', visivel);
    };
  }, [usuario, sincronizador, recarregarTudo]);

  // Teclado aberto (campo de texto em foco): os rodapés fixos somem (ver lib/teclado.js).
  useEffect(() => seguirTeclado(), []);

  useEffect(() => {
    const aoMudar = () => setRota(lerRota());
    window.addEventListener('hashchange', aoMudar);
    return () => window.removeEventListener('hashchange', aoMudar);
  }, []);

  // Tema da loja (cor nos destaques); sem loja, o padrão.
  useEffect(() => {
    const vars = variaveisDoTema(inicio?.loja?.corPrimaria);
    for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
    if (inicio?.loja?.nome) document.title = `${inicio.loja.nome} · Taaki Garçom`;
  }, [inicio?.loja?.corPrimaria, inicio?.loja?.nome]);

  // ───── Ações da tela (todas passam pela fila: funciona com ou sem internet) ─────

  const acoes = useMemo(
    () => ({
      ir: (chave) => {
        window.location.hash = chave ? `#/${chave.replace(':', '/')}` : '#/';
      },
      /** Abre a comanda: entra na fila e já aparece na lista (pendente até a API confirmar). */
      async abrirComanda({ nomeCliente, mesaRotulo }) {
        const id = gerarUuid();
        const dados = { nomeCliente, mesaRotulo: mesaRotulo || null };
        await armazem.enfileirar(novaEntrada({ id, tipo: ABRIR, dados, agora: Date.now(), autor: sessao.usuario }));
        setFila(await armazem.listarFila());
        sincronizador.processar();
        return `e:${id}`;
      },
      /** Envia a sacola: um envio só (id novo), a sacola sai do aparelho na mesma transação. */
      async enviarSacola(chave, itens, { comandaId, idAbertura, nomeComanda }) {
        const dados = { ...(comandaId ? { comandaId } : { comandaIdEnvio: idAbertura }), nomeComanda, itens };
        await armazem.enfileirar(novaEntrada({ id: gerarUuid(), tipo: LANCAR, dados, agora: Date.now(), autor: sessao.usuario }), {
          chaveSacola: chaveDaSacola(sessao.usuario.id, chave),
        });
        setFila(await armazem.listarFila());
        sincronizador.processar();
      },
      async tentarDeNovo(id) {
        setFila(await armazem.atualizarFila((f) => tentarDeNovo(f, id, { gerarId: gerarUuid, agora: Date.now() })));
        sincronizador.agoraMesmo();
      },
      async descartar(id) {
        setFila(await armazem.atualizarFila((f) => descartar(f, id)));
      },
      // A sacola é de cada usuário (a da Ana fica guardada até ela voltar ou descartar).
      lerSacola: (chave) => armazem.lerSacola(chaveDaSacola(sessao.usuario.id, chave)),
      gravarSacola: (chave, itens) => armazem.gravarSacola(chaveDaSacola(sessao.usuario.id, chave), itens),
      buscarComanda: (id) => chamar('GET', `/garcom/comandas/${id}`),
      carregarCardapio,
      /**
       * Sair. A tela só chama sem envios pendentes de quem está logado (ou depois de "Descartar e
       * sair"): apaga os envios e as sacolas DESTE usuário; os de outros usuários ficam no celular.
       */
      async sair({ descartar: descartarTudo = false } = {}) {
        const eu = sessao.usuario?.id;
        if (descartarTudo && eu != null) await armazem.atualizarFila((f) => descartarDoUsuario(f, eu));
        if (eu != null) await armazem.apagarSacolas(`${eu}|`);
        sincronizador.parar();
        await sessao.sair();
        window.location.hash = '#/';
        window.location.reload();
      },
      /** "Entrar como Ana para enviar": sai (sem apagar os envios da Ana) e abre o login com o email dela. */
      async entrarComo(autor) {
        sincronizador.parar();
        await sessao.sair();
        setEmailSugerido(autor.email ?? '');
        setUsuario(null);
        window.location.hash = '#/';
      },
      /** "Descartar" os envios pendentes de outro usuário (a sessão anterior neste celular). */
      async descartarDe(autor) {
        setFila(await armazem.atualizarFila((f) => descartarDoAutor(f, autor.id)));
        await armazem.apagarSacolas(`${autor.id}|`);
      },
      avisar,
      enviarAgora: () => sincronizador.agoraMesmo(),
    }),
    [sincronizador, sessao, chamar, carregarCardapio, avisar],
  );

  if (usuario === undefined) return <div className="carregando">Carregando…</div>;
  if (!usuario) {
    return (
      <TelaLogin
        emailInicial={emailSugerido}
        aoEntrar={async (email, senha) => {
          const u = await sessao.entrar(email, senha);
          setUsuario(await entrouNaLoja(u));
          sincronizador.retomar();
        }}
      />
    );
  }

  if (inicio && !inicio.ativo) {
    return (
      <main className="tela tela--centro">
        <h1 className="titulo">Salão pelo celular desligado</h1>
        <p className="texto-ajuda">
          O dono ainda não ligou o salão pelo celular nesta loja (retaguarda › Configurações). Enquanto isso, lance os
          pedidos no PDV.
        </p>
        {fila.length > 0 && <p className="texto-ajuda">Os envios guardados neste celular continuam aqui.</p>}
        <button type="button" className="botao botao--primario botao--grande" onClick={() => recarregarTudo()}>
          Tentar de novo
        </button>
        <button type="button" className="botao botao--grande" onClick={acoes.sair}>
          Sair
        </button>
      </main>
    );
  }

  const pdvDesconectado = mostrarFaixaPdv(pdv, online && conectado);
  const app = { usuario, inicio, comandas, cardapio, fila, mapa, online: online && conectado, versao, acoes, pdvDesconectado };
  return (
    <>
      {rota ? <TelaComanda app={app} chave={rota} /> : <TelaComandas app={app} />}
      {aviso && (
        <div className="aviso" role="status">
          {aviso}
        </div>
      )}
    </>
  );
}

/** Resumo de uma comanda que veio com os itens (resposta do envio). */
function resumoDe(c) {
  return {
    id: c.id,
    numeroDia: c.numeroDia,
    nomeCliente: c.nomeCliente,
    mesaRotulo: c.mesaRotulo ?? null,
    status: c.status,
    totalCentavos: c.totalCentavos,
    criadoEm: c.criadoEm,
    abertaPor: c.abertaPor ?? null,
    quantidadeItens: c.quantidadeItens ?? (c.itens ?? []).reduce((s, i) => s + i.quantidade, 0),
  };
}

/**
 * Põe (ou atualiza) a comanda na lista; fechada ou cancelada sai. O "Não imprimiu" vem da lista do
 * servidor (de 30 em 30 s) e não se perde com o resumo do socket.
 */
function juntarComanda(lista, c) {
  const anterior = lista.find((x) => x.id === c.id);
  const sem = lista.filter((x) => x.id !== c.id);
  if (c.status && c.status !== 'ABERTO') return sem;
  return [...sem, juntarResumo(anterior, c)].sort((a, b) => new Date(a.criadoEm) - new Date(b.criadoEm) || a.id - b.id);
}
