import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { chamar, pdv } from '../lib/pdv.js';
import {
  TIPOS,
  avaliarInformes,
  conferirNovasPendencias,
  estoquePrevisto,
  lerQuantidade,
  linhasDaJanela,
  listaDeNomes,
  textosDaFaixa,
} from '../lib/insumos.js';

/** Segurança além dos eventos (o começo de turno chega pelo `cardapio:atualizado` da rotina da API). */
const RECARREGAR_MS = 5 * 60_000;

/**
 * Insumos do dia (pão de lanche, massa de pizza…) na tela principal: consulta as pendências ao
 * entrar, a cada (re)conexão, a cada `cardapio:atualizado` (informe de outro computador, da
 * retaguarda ou começo de turno) e a cada 5 minutos. A janela abre sozinha quando aparece um
 * insumo pendente que não estava na lista anterior; fechada, fica só a faixa.
 */
export function useInsumosDoDia(statusConexao) {
  const [situacao, setSituacao] = useState(null);
  const [janela, setJanela] = useState(null); // 'pendencia' | 'atualizar' | null
  const vistos = useRef(new Set());
  const seq = useRef(0);

  const aplicar = useCallback((s) => {
    setSituacao(s);
    const r = conferirNovasPendencias(vistos.current, s?.pendentes);
    vistos.current = r.vistos;
    if (r.abrir) setJanela((j) => j ?? 'pendencia');
    // Tudo informado (aqui ou em outro lugar): a janela da pendência não tem mais o que pedir.
    else if (!s?.pendentes?.length) setJanela((j) => (j === 'pendencia' ? null : j));
  }, []);

  const carregar = useCallback(async () => {
    const minha = ++seq.current;
    try {
      const s = await chamar(pdv.insumos.pendentes());
      if (minha === seq.current) aplicar(s);
    } catch {
      // Sem rede: mantém o que sabia (a API continua recusando o lançamento bloqueado).
    }
  }, [aplicar]);

  useEffect(() => {
    carregar();
    const parar = pdv.aoEvento('cardapio:atualizado', () => carregar());
    const id = setInterval(carregar, RECARREGAR_MS);
    return () => {
      parar();
      clearInterval(id);
    };
  }, [carregar]);

  useEffect(() => {
    if (statusConexao === 'conectado') carregar();
  }, [statusConexao, carregar]);

  /** Resposta do informe (já traz as pendências e os marcados de agora). */
  const informado = useCallback(
    (resposta) => {
      seq.current += 1; // uma consulta em andamento não desfaz o que acabou de ser informado
      aplicar(resposta);
      setJanela(null);
    },
    [aplicar],
  );

  return {
    situacao,
    pendentes: situacao?.pendentes ?? [],
    janela,
    abrirPendencia: () => setJanela('pendencia'),
    abrirAtualizar: () => setJanela('atualizar'),
    fechar: () => setJanela(null),
    informado,
    recarregar: carregar,
  };
}

/** Texto do aviso depois do informe ("Estoque informado: Pão de lanche 30 e Massa de pizza 12."). */
export function avisoDoInforme(resposta) {
  const partes = (resposta?.informes ?? []).map((i) => `${i.nome} ${i.estoqueDepois}`);
  return partes.length ? `Estoque informado: ${listaDeNomes(partes)}.` : 'Estoque informado.';
}

/**
 * Faixa fixa abaixo da barra enquanto houver insumo pendente, com o botão para a janela. A altura
 * vai para `--altura-faixa` (as telas de altura cheia descontam).
 */
export function FaixaInsumos({ pendentes, aoAbrir }) {
  const ref = useRef(null);
  const textos = textosDaFaixa(pendentes);

  useLayoutEffect(() => {
    const raiz = document.documentElement;
    const el = ref.current;
    if (!el) {
      raiz.style.setProperty('--altura-faixa', '0px');
      return undefined;
    }
    const medir = () => raiz.style.setProperty('--altura-faixa', `${el.offsetHeight}px`);
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    return () => {
      obs.disconnect();
      raiz.style.setProperty('--altura-faixa', '0px');
    };
  }, [textos.length]);

  if (!textos.length) return null;
  return (
    <div ref={ref} className="faixa-insumos" role="alert">
      <span className="conexao__ponto" aria-hidden="true" />
      <div className="faixa-insumos__textos">
        {textos.map((t) => (
          <strong key={t}>{t}</strong>
        ))}
      </div>
      <button type="button" className="botao botao--pequeno" onClick={aoAbrir}>
        Informar estoque
      </button>
    </div>
  );
}

/**
 * Janela do informe. Pendência: só os pendentes, todos obrigatórios. Atualizar: todos os
 * marcados (pendentes primeiro); linha em branco é ignorada; linha pela metade trava e destaca.
 * Nenhum tipo vem marcado: o operador escolhe "Substituir" (contagem) ou "Somar" (chegou mais).
 */
export function JanelaInsumos({ situacao, modo, aoFechar, aoInformado, aoRecarregar }) {
  const dialogo = useRef(null);
  const [valores, setValores] = useState({});
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    dialogo.current?.showModal();
    dialogo.current?.querySelector('[data-foco]')?.focus();
  }, []);

  const linhas = linhasDaJanela(situacao, modo);
  const avaliacao = avaliarInformes(linhas, valores, modo);
  // Destaque só na linha começada pela metade (a vazia obrigatória só trava o botão).
  const destacadas = new Set(
    avaliacao.incompletas.filter((id) => valores[id]?.tipo || String(valores[id]?.quantidade ?? '').trim()),
  );

  const mudar = (id, campo, valor) => setValores((v) => ({ ...v, [id]: { ...v[id], [campo]: valor } }));

  async function confirmar() {
    if (!avaliacao.pode || enviando) return;
    setEnviando(true);
    setErro('');
    try {
      const r = await chamar(pdv.insumos.informar(avaliacao.informes));
      aoInformado(r);
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
      if (err.codigo === 'INSUMO_INVALIDO') aoRecarregar();
    }
  }

  const titulo = modo === 'pendencia' ? 'Informe o estoque de hoje' : 'Atualizar estoque';
  return (
    <dialog ref={dialogo} className="painel painel--insumos" onClose={aoFechar} aria-labelledby="titulo-insumos">
      <form
        className="painel__corpo"
        onSubmit={(e) => {
          e.preventDefault();
          confirmar();
        }}
      >
        <div className="painel__topo">
          <h2 id="titulo-insumos">{titulo}</h2>
          {situacao?.turno && <span className="texto-suave">Turno: {situacao.turno.nome}</span>}
        </div>
        <p className="texto-suave">
          {modo === 'pendencia'
            ? 'Enquanto o estoque não for informado, os produtos que usam estes insumos ficam bloqueados no app, no site, no PDV e no garçom.'
            : 'Preencha só o que mudou. Linhas em branco ficam como estão.'}
        </p>

        {!linhas.length ? (
          <p className="texto-suave">
            {modo === 'pendencia'
              ? 'Nenhum insumo pendente agora.'
              : 'Nenhum insumo marcado para informar todo dia. Marque na retaguarda (Estoque › Insumos).'}
          </p>
        ) : (
          <ul className="insumos-lista">
            {linhas.map((l, i) => {
              const v = valores[l.id] ?? {};
              const quantidade = lerQuantidade(v.quantidade);
              const depois = estoquePrevisto(l.estoque, v.tipo, quantidade);
              const invalida = Number.isNaN(quantidade);
              return (
                <li key={l.id} className={`insumo-linha ${destacadas.has(l.id) ? 'insumo-linha--incompleta' : ''}`}>
                  <div className="insumo-linha__nome">
                    <strong>{l.nome}</strong>
                    {l.pendente && <span className="selo selo--bloqueado">Não informado hoje</span>}
                    {l.produtos.length > 0 && (
                      <small className="texto-suave">Bloqueia: {listaDeNomes(l.produtos.map((p) => p.nome))}</small>
                    )}
                  </div>
                  <div className="segmentado" role="group" aria-label={`Tipo do informe de ${l.nome}`}>
                    {TIPOS.map((t, j) => (
                      <button key={t.valor} type="button" aria-pressed={v.tipo === t.valor}
                        className={`segmentado__opcao ${v.tipo === t.valor ? 'segmentado__opcao--ativa' : ''}`}
                        data-foco={i === 0 && j === 0 ? '' : undefined}
                        onClick={() => mudar(l.id, 'tipo', v.tipo === t.valor ? undefined : t.valor)}>
                        {t.rotulo}
                      </button>
                    ))}
                  </div>
                  <label className="campo insumo-linha__quantidade">
                    Quantidade
                    <input type="text" inputMode="numeric" autoComplete="off" value={v.quantidade ?? ''}
                      aria-invalid={invalida || undefined}
                      onChange={(e) => mudar(l.id, 'quantidade', e.target.value.replace(/[^\d]/g, '').slice(0, 7))} />
                  </label>
                  <p className="insumo-linha__previa">
                    Estoque atual: <strong>{l.estoque}</strong>
                    {depois != null && (
                      <>
                        {' '}→ vai ficar <strong>{depois}</strong>
                      </>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        )}

        {erro && <p className="erro" role="alert">{erro}</p>}
        {!avaliacao.pode && linhas.length > 0 && <p className="texto-suave" role="status">{avaliacao.motivo}</p>}
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            {modo === 'pendencia' ? 'Fechar (informar depois)' : 'Cancelar'}
          </button>
          <button type="submit" className="botao botao--grande" disabled={!avaliacao.pode || enviando}>
            {enviando ? 'Enviando…' : 'Confirmar'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
