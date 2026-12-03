import { useState } from 'react';
import { api } from '../lib/api.js';
import { errosPorCampo, formatarDataHora } from '../lib/formatar.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Campo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';
import {
  cupomParaApi,
  formularioDoCupom,
  periodoParaApi,
  situacaoDoCupom,
  textoDaForma,
  textoDaRegra,
  textoDoGasto,
} from '../lib/cupomLancamento.js';

/**
 * Plataforma (só ADMIN), Etapa 5 dos entregadores: o cupom de lançamento (desconto sobre os
 * produtos, só na primeira compra pelo app). Em cima, ligar e configurar; embaixo, o desconto por
 * loja no período (pedidos nem cancelados nem expirados), para descontar da mensalidade de cada
 * loja (fora do sistema).
 */
export function TelaCupomLancamento() {
  const carga = useCarregar(() => api.plataforma.cupomLancamento.obter());
  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Cupom de lançamento</h1>
          <p className="pagina__sub">
            Desconto sobre os produtos na primeira compra pelo app, em qualquer loja. Quem paga é o Taaki: o total de cada loja sai da
            mensalidade dela (fora do sistema).
          </p>
        </div>
      </div>
      <EstadoCarga carga={carga}>
        {(d) => (
          <>
            <FormCupom dados={d} aoSalvar={carga.recarregar} />
            <Relatorio configuracao={d.configuracao} />
          </>
        )}
      </EstadoCarga>
    </>
  );
}

function FormCupom({ dados, aoSalvar }) {
  const avisar = useAvisar();
  const [f, setF] = useState(() => formularioDoCupom(dados.configuracao));
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);
  const situacao = situacaoDoCupom(dados.configuracao, new Date(), { segredoOk: dados.segredoOk });
  const mudar = (campo, valor) => {
    setF((x) => ({ ...x, [campo]: valor }));
    setErros((x) => ({ ...x, [campo]: undefined }));
  };

  async function salvar(evento) {
    evento.preventDefault();
    const { corpo, erros: e } = cupomParaApi(f);
    setErros(e);
    if (Object.keys(e).length) return;
    setSalvando(true);
    try {
      const r = await api.plataforma.cupomLancamento.salvar(corpo);
      setF(formularioDoCupom(r.configuracao));
      avisar('Cupom de lançamento salvo.');
      await aoSalvar();
    } catch (err) {
      const porCampo = errosPorCampo(err);
      setErros({ ...porCampo, teto: porCampo.tetoCentavos, orcamento: porCampo.orcamentoCentavos });
      avisar(err.message, 'erro');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="cartao" onSubmit={salvar} noValidate>
      <div className="cartao__topo">
        <h2 className="cartao__titulo">Configuração</h2>
        <span className={situacao.classe}>{situacao.texto}</span>
      </div>
      <div className="cartao__corpo">
        {!dados.segredoOk && (
          <div className="alerta" role="alert">
            O servidor está sem o CAMPANHA_TELEFONE_SECRET (variável do Railway): o cupom não é oferecido e não pode ser ligado.
          </div>
        )}
        <p className="suave">
          Gasto até agora: <strong>{textoDoGasto(dados.gastoTotalCentavos, dados.configuracao.orcamentoCentavos)}</strong> · O cliente vê
          “{textoDaRegra(dados.configuracao)}”.
        </p>
        <div className="grade-form">
          <div className="campo">
            <Interruptor ligado={f.ativo} aoMudar={(v) => mudar('ativo', v)} rotulo="Cupom ligado" />
            <span className="campo__ajuda">Vale só dentro do período abaixo.</span>
          </div>
          <div className="campo">
            <Interruptor ligado={f.exigirVerificado} aoMudar={(v) => mudar('exigirVerificado', v)} rotulo="Exigir telefone verificado" />
            <span className="campo__ajuda">Desligado: uma vez por telefone informado pelo cliente e uma vez por conta, sem o código por SMS.</span>
          </div>
          <Campo rotulo="Início (horário de Brasília)" erro={erros.inicio}>
            {(id, d) => (
              <input
                id={id}
                type="datetime-local"
                className="entrada"
                value={f.inicio}
                aria-invalid={Boolean(erros.inicio) || undefined}
                aria-describedby={d}
                onChange={(e) => mudar('inicio', e.target.value)}
              />
            )}
          </Campo>
          <Campo rotulo="Fim (horário de Brasília)" ajuda="O cupom vale até este instante (não inclui)." erro={erros.fim}>
            {(id, d) => (
              <input
                id={id}
                type="datetime-local"
                className="entrada"
                value={f.fim}
                aria-invalid={Boolean(erros.fim) || undefined}
                aria-describedby={d}
                onChange={(e) => mudar('fim', e.target.value)}
              />
            )}
          </Campo>
          <Campo rotulo="Percentual sobre os produtos (%)" ajuda="De 1 a 50. A taxa de entrega nunca tem desconto." erro={erros.percentual}>
            {(id, d) => (
              <input
                id={id}
                className="entrada entrada--curta"
                inputMode="numeric"
                value={f.percentual}
                aria-invalid={Boolean(erros.percentual) || undefined}
                aria-describedby={d}
                onChange={(e) => mudar('percentual', e.target.value)}
              />
            )}
          </Campo>
          <Campo rotulo="Teto por pedido (R$)" ajuda="De R$ 0,01 a R$ 50,00." erro={erros.teto}>
            {(id, d) => (
              <input
                id={id}
                className="entrada entrada--dinheiro entrada--curta"
                inputMode="decimal"
                value={f.teto}
                aria-invalid={Boolean(erros.teto) || undefined}
                aria-describedby={d}
                onChange={(e) => mudar('teto', e.target.value)}
              />
            )}
          </Campo>
          <Campo rotulo="Teto total do cupom (R$, opcional)" ajuda="Atingido, o cupom para de ser oferecido. Vazio = sem teto." erro={erros.orcamento}>
            {(id, d) => (
              <input
                id={id}
                className="entrada entrada--dinheiro entrada--curta"
                inputMode="decimal"
                placeholder="Sem teto"
                value={f.orcamento}
                aria-invalid={Boolean(erros.orcamento) || undefined}
                aria-describedby={d}
                onChange={(e) => mudar('orcamento', e.target.value)}
              />
            )}
          </Campo>
        </div>
        <button type="submit" className="botao botao--primario" disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
    </form>
  );
}

function Relatorio({ configuracao }) {
  const [periodo, setPeriodo] = useState(() => ({
    de: formularioDoCupom(configuracao).inicio,
    ate: formularioDoCupom(configuracao).fim,
  }));
  const [aberta, setAberta] = useState(null);
  const filtro = periodoParaApi(periodo);
  const carga = useCarregar(() => api.plataforma.cupomLancamento.relatorio(filtro), [filtro.de, filtro.ate]);

  return (
    <section className="cartao" style={{ marginTop: 16 }}>
      <div className="cartao__topo">
        <h2 className="cartao__titulo">Desconto por loja</h2>
      </div>
      <div className="cartao__corpo">
        <div className="grade-form">
          <Campo rotulo="De (Brasília)">
            {(id) => (
              <input id={id} type="datetime-local" className="entrada" value={periodo.de} onChange={(e) => setPeriodo((p) => ({ ...p, de: e.target.value }))} />
            )}
          </Campo>
          <Campo rotulo="Até (Brasília, não inclui)">
            {(id) => (
              <input id={id} type="datetime-local" className="entrada" value={periodo.ate} onChange={(e) => setPeriodo((p) => ({ ...p, ate: e.target.value }))} />
            )}
          </Campo>
        </div>
        <p className="suave">Só pedidos pagos ou em andamento: cancelados, expirados e Pix/cartão ainda sem pagamento ficam de fora.</p>
        <EstadoCarga carga={carga}>
          {({ relatorio }) =>
            relatorio.lojas.length === 0 ? (
              <p className="estado">Nenhum pedido com o cupom neste período.</p>
            ) : (
              <>
                <p>
                  <strong>{formatarReais(relatorio.descontoCentavos)}</strong> de desconto em {relatorio.quantidade}{' '}
                  {relatorio.quantidade === 1 ? 'pedido' : 'pedidos'}.
                </p>
                <div className="tabela-rolagem">
                  <table className="tabela tabela--empilhada">
                    <thead>
                      <tr>
                        <th>Loja</th>
                        <th className="num">Pedidos</th>
                        <th className="num">Produtos</th>
                        <th className="num">Desconto</th>
                        <th className="fim">
                          <span className="visualmente-oculto">Ações</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {relatorio.lojas.map((l) => (
                        <tr key={l.loja.id}>
                          <td>
                            <strong>{l.loja.nome}</strong>
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Pedidos: </span>
                            {l.quantidade}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Produtos: </span>
                            {formatarReais(l.produtosCentavos)}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Desconto: </span>
                            <strong>{formatarReais(l.descontoCentavos)}</strong>
                          </td>
                          <td className="fim">
                            <button
                              type="button"
                              className="botao botao--texto botao--pequeno"
                              aria-expanded={aberta === l.loja.id}
                              onClick={() => setAberta((a) => (a === l.loja.id ? null : l.loja.id))}
                            >
                              {aberta === l.loja.id ? 'Esconder pedidos' : 'Ver pedidos'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {relatorio.lojas
                  .filter((l) => l.loja.id === aberta)
                  .map((l) => (
                    <div key={l.loja.id} style={{ marginTop: 16 }}>
                      <h3 className="cartao__titulo">Pedidos de {l.loja.nome}</h3>
                      <div className="tabela-rolagem">
                        <table className="tabela tabela--empilhada">
                          <thead>
                            <tr>
                              <th>Data</th>
                              <th>Pedido</th>
                              <th>Cliente</th>
                              <th className="num">Produtos</th>
                              <th className="num">Desconto</th>
                              <th>Pagamento</th>
                            </tr>
                          </thead>
                          <tbody>
                            {l.pedidos.map((p) => (
                              <tr key={p.id}>
                                <td>{formatarDataHora(p.criadoEm)}</td>
                                <td>
                                  <span className="rotulo-celular">Pedido: </span>
                                  {p.numeroDia != null ? `#${p.numeroDia}` : '—'} <span className="suave">(id {p.id})</span>
                                  {p.status !== 'FINALIZADO' && <span className="suave"> · em andamento</span>}
                                </td>
                                <td>
                                  <span className="rotulo-celular">Cliente: </span>
                                  {p.cliente}
                                </td>
                                <td className="num">
                                  <span className="rotulo-celular">Produtos: </span>
                                  {formatarReais(p.produtosCentavos)}
                                </td>
                                <td className="num">
                                  <span className="rotulo-celular">Desconto: </span>
                                  {formatarReais(p.descontoCentavos)}{' '}
                                  <span className="suave">({p.percentual}%, até {formatarReais(p.tetoCentavos)})</span>
                                </td>
                                <td>
                                  <span className="rotulo-celular">Pagamento: </span>
                                  {textoDaForma(p)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
              </>
            )
          }
        </EstadoCarga>
      </div>
    </section>
  );
}
