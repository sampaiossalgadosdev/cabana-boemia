import { useState } from 'react';
import { api } from '../lib/api.js';
import { hojeEmBrasilia } from '../lib/entregadores.js';
import { formatarDia, SITUACOES_ANUNCIO } from '../lib/formatar.js';
import { formatarNumero, periodoPadrao, problemaDoPeriodo, taxaDeCliques, totalDosAnuncios } from '../lib/anuncios.js';
import { Campo, Dialogo, EstadoCarga, useCarregar } from '../componentes/comuns.jsx';

/** Exibições, cliques e a taxa num lugar só ("1.234 exibições / 12 cliques · 1,0%"). */
function Numeros({ m, rotulo }) {
  return (
    <>
      {rotulo && <span className="rotulo-celular">{rotulo}: </span>}
      {formatarNumero(m.exibicoes)} {m.exibicoes === 1 ? 'exibição' : 'exibições'}
      <div className="suave">
        {formatarNumero(m.cliques)} {m.cliques === 1 ? 'clique' : 'cliques'} · {taxaDeCliques(m)}
      </div>
    </>
  );
}

/**
 * Resultados dos anúncios (ADMIN): exibições (visível por 1 s ou mais) e
 * cliques por anúncio, no carrossel e na tela cheia depois do pedido, no
 * período escolhido; "Por dia" abre o detalhe de um anúncio (para mostrar ao
 * anunciante). Só contagens: nada de quem viu.
 */
export function ResultadosAnuncios() {
  const [periodo, setPeriodo] = useState(() => periodoPadrao(hojeEmBrasilia()));
  const [detalhe, setDetalhe] = useState(null); // { anuncioId, anunciante }
  const problema = problemaDoPeriodo(periodo);
  const carga = useCarregar(() => (problema ? Promise.resolve(null) : api.plataforma.anuncios.metricas(periodo)), [periodo.de, periodo.ate, problema]);
  const mudar = (campo) => (e) => setPeriodo((p) => ({ ...p, [campo]: e.target.value }));

  return (
    <section className="cartao" style={{ marginTop: 16 }}>
      <div className="cartao__topo">
        <h2 className="cartao__titulo">Resultados</h2>
      </div>
      <div className="cartao__corpo">
        <div className="grade-form">
          <Campo rotulo="De" erro={problema || undefined}>
            {(id, d) => <input id={id} type="date" className="entrada" max={periodo.ate} value={periodo.de} aria-describedby={d} onChange={mudar('de')} />}
          </Campo>
          <Campo rotulo="Até (inclui o dia)">
            {(id) => <input id={id} type="date" className="entrada" min={periodo.de} value={periodo.ate} onChange={mudar('ate')} />}
          </Campo>
        </div>
        <p className="suave">
          Exibição = anúncio visível na tela por pelo menos 1 segundo. Só contagens somadas, sem nenhum dado de quem viu ou tocou. Os números do app chegam em
          lote (cerca de 1 minuto).
        </p>
        {!problema && (
          <EstadoCarga carga={carga}>
            {(r) =>
              !r || r.anuncios.length === 0 ? (
                <p className="estado">Nenhum anúncio programado neste período.</p>
              ) : (
                <TabelaResultados anuncios={r.anuncios} aoDetalhar={setDetalhe} />
              )
            }
          </EstadoCarga>
        )}
      </div>
      <PorDia detalhe={detalhe} periodo={periodo} aoFechar={() => setDetalhe(null)} />
    </section>
  );
}

function TabelaResultados({ anuncios, aoDetalhar }) {
  const total = totalDosAnuncios(anuncios);
  return (
    <div className="tabela-rolagem">
      <table className="tabela tabela--empilhada">
        <thead>
          <tr>
            <th>Anúncio</th>
            <th>Carrossel</th>
            <th>Tela cheia</th>
            <th>Total</th>
            <th className="fim">
              <span className="visualmente-oculto">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {anuncios.map((a) => {
            const sit = SITUACOES_ANUNCIO[a.situacao];
            return (
              <tr key={a.anuncioId}>
                <td className="produto-nome">
                  {a.anunciante}
                  <div>
                    <span className={`etiqueta ${sit.classe}`}>{sit.texto}</span>
                  </div>
                </td>
                <td>
                  <Numeros m={a.carrossel} rotulo="Carrossel" />
                </td>
                <td>
                  <Numeros m={a.telaCheia} rotulo="Tela cheia" />
                </td>
                <td>
                  <strong>
                    <Numeros m={a.total} rotulo="Total" />
                  </strong>
                </td>
                <td className="fim">
                  <button type="button" className="botao botao--pequeno" onClick={() => aoDetalhar({ anuncioId: a.anuncioId, anunciante: a.anunciante })}>
                    Por dia
                  </button>
                </td>
              </tr>
            );
          })}
          {anuncios.length > 1 && (
            <tr>
              <td className="produto-nome">
                <strong>Todos os anúncios</strong>
              </td>
              <td>
                <Numeros m={total.carrossel} rotulo="Carrossel" />
              </td>
              <td>
                <Numeros m={total.telaCheia} rotulo="Tela cheia" />
              </td>
              <td>
                <strong>
                  <Numeros m={total.total} rotulo="Total" />
                </strong>
              </td>
              <td className="fim" />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function PorDia({ detalhe, periodo, aoFechar }) {
  const carga = useCarregar(
    () => (detalhe ? api.plataforma.anuncios.metricas({ ...periodo, anuncioId: detalhe.anuncioId }) : Promise.resolve(null)),
    [detalhe?.anuncioId, periodo.de, periodo.ate],
  );
  return (
    <Dialogo
      aberto={Boolean(detalhe)}
      largo
      titulo={`Resultados por dia: ${detalhe?.anunciante ?? ''}`}
      aoFechar={aoFechar}
      rodape={
        <button type="button" className="botao" onClick={aoFechar}>
          Fechar
        </button>
      }
    >
      <p className="suave" style={{ marginTop: 0 }}>
        De {periodo.de && formatarDia(periodo.de)} a {periodo.ate && formatarDia(periodo.ate)}. Só os dias com algum número.
      </p>
      {detalhe && (
        <EstadoCarga carga={carga}>
          {(r) =>
            !r || !r.dias?.length ? (
              <p className="estado">Nenhuma exibição neste período.</p>
            ) : (
              <div className="tabela-rolagem">
                <table className="tabela tabela--empilhada">
                  <thead>
                    <tr>
                      <th>Dia</th>
                      <th>Carrossel</th>
                      <th>Tela cheia</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.dias.map((d) => (
                      <tr key={d.dia}>
                        <td className="produto-nome">{formatarDia(d.dia)}</td>
                        <td>
                          <Numeros m={d.carrossel} rotulo="Carrossel" />
                        </td>
                        <td>
                          <Numeros m={d.telaCheia} rotulo="Tela cheia" />
                        </td>
                        <td>
                          <strong>
                            <Numeros m={d.total} rotulo="Total" />
                          </strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </EstadoCarga>
      )}
    </Dialogo>
  );
}
