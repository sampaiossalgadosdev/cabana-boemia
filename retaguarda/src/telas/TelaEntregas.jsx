import { useState } from 'react';
import { api } from '../lib/api.js';
import { formatarDataHora } from '../lib/formatar.js';
import { formatarReais } from '../lib/dinheiro.js';
import { formatarCelular } from '../lib/entregadores.js';
import { Confirmar, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';
import {
  NOME_OCORRENCIA,
  NOME_SITUACAO,
  podeFinalizarPeloEntregador,
  podeLiberar,
  textoEsperando,
  textoFinalizar,
  textoFinalizarPelaLoja,
  textoLiberar,
  textoReabrir,
} from '../lib/entregas.js';

/**
 * Plataforma (só ADMIN), entregadores do Taaki, Etapa 3: entregas em andamento (com o dinheiro
 * pendente: "Liberar entregador"; celular sem bateria: "Finalizar pelo entregador"), as
 * ocorrências (cliente não atendeu, cancelado depois do aceite, pedido perdido) e os clientes
 * marcados (só pagamento online; "Desmarcar"). Tudo que o ADMIN faz fica registrado no nome dele.
 * Auditoria: chamados esperando entregador, com "Reabrir chamado" (sem bônus) e "Finalizar (entrega
 * pela loja)" (a taxa fica com a loja).
 */
export function TelaEntregas() {
  const [tipo, setTipo] = useState('');
  const entregas = useCarregar(() => api.plataforma.entregas.emAndamento());
  const esperando = useCarregar(() => api.plataforma.entregas.esperando());
  const ocorrencias = useCarregar(() => api.plataforma.entregas.ocorrencias(tipo || undefined), [tipo]);
  const clientes = useCarregar(() => api.plataforma.entregas.clientesMarcados());
  const [confirmar, setConfirmar] = useState(null);
  const avisar = useAvisar();

  const recarregar = async () => {
    await Promise.all([entregas.recarregar(), esperando.recarregar(), ocorrencias.recarregar(), clientes.recarregar()]);
  };

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Entregas</h1>
          <p className="pagina__sub">Entregas dos entregadores do Taaki em andamento, dinheiro pendente, ocorrências e clientes marcados.</p>
        </div>
      </div>

      <section className="cartao tabela-rolagem">
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Esperando entregador</h2>
        </div>
        <EstadoCarga carga={esperando}>
          {({ chamados }) =>
            chamados.length === 0 ? (
              <p className="estado">Nenhum chamado esperando entregador.</p>
            ) : (
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Loja</th>
                    <th>Desde</th>
                    <th>Situação</th>
                    <th className="fim">
                      <span className="visualmente-oculto">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {chamados.map((c) => (
                    <tr key={c.pedidoId}>
                      <td>
                        nº {c.numeroDia ?? '—'} <span className="suave">· {c.cliente} · {c.bairroNome}</span>
                      </td>
                      <td>{c.loja.nome}</td>
                      <td>{formatarDataHora(c.disponivelDesde)}</td>
                      <td style={{ whiteSpace: 'normal' }}>
                        Entregador recebe {formatarReais(c.valorEntregadorCentavos)}
                        {textoEsperando(c, formatarReais) && <span className="suave"> · {textoEsperando(c, formatarReais)}</span>}
                      </td>
                      <td className="fim">
                        <div className="acoes">
                          <button
                            type="button"
                            className="botao botao--pequeno"
                            onClick={() =>
                              setConfirmar({
                                titulo: 'Reabrir o chamado?',
                                texto: textoReabrir(c),
                                confirmar: 'Reabrir chamado',
                                acao: async () => {
                                  await api.plataforma.entregas.reabrir(c.pedidoId);
                                  avisar('Chamado reaberto.');
                                  await recarregar();
                                },
                              })
                            }
                          >
                            Reabrir chamado
                          </button>
                          <button
                            type="button"
                            className="botao botao--pequeno"
                            onClick={() =>
                              setConfirmar({
                                titulo: 'Finalizar como entrega da loja?',
                                texto: textoFinalizarPelaLoja(c),
                                confirmar: 'Finalizar',
                                acao: async () => {
                                  await api.plataforma.entregas.finalizar(c.pedidoId);
                                  avisar('Pedido finalizado: entregue pela loja.');
                                  await recarregar();
                                },
                              })
                            }
                          >
                            Finalizar (entrega da loja)
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </EstadoCarga>
      </section>

      <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Em andamento</h2>
        </div>
        <EstadoCarga carga={entregas}>
          {({ entregas: lista }) =>
            lista.length === 0 ? (
              <p className="estado">Nenhuma entrega em andamento.</p>
            ) : (
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Pedido</th>
                    <th>Loja</th>
                    <th>Entregador</th>
                    <th>Situação</th>
                    <th className="fim">
                      <span className="visualmente-oculto">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map((e) => (
                    <tr key={e.pedidoId}>
                      <td>
                        nº {e.numeroDia ?? '—'} <span className="suave">· {e.cliente} · {e.bairroNome}</span>
                      </td>
                      <td>{e.loja.nome}</td>
                      <td>
                        {e.entregador.nome ?? '—'}
                        {e.entregador.telefone && <span className="suave"> · {formatarCelular(e.entregador.telefone)}</span>}
                      </td>
                      <td>
                        {e.dinheiroPendente ? (
                          <strong style={{ color: 'var(--cor-vermelho)' }}>Dinheiro pendente: {formatarReais(e.dinheiroCentavos)}</strong>
                        ) : (
                          NOME_SITUACAO[e.situacao] ?? e.situacao
                        )}
                      </td>
                      <td className="fim">
                        <div className="acoes">
                          {podeLiberar(e) && (
                            <button
                              type="button"
                              className="botao botao--pequeno"
                              onClick={() =>
                                setConfirmar({
                                  titulo: 'Liberar o entregador?',
                                  texto: textoLiberar(e),
                                  confirmar: 'Liberar entregador',
                                  acao: async () => {
                                    await api.plataforma.entregas.liberarDinheiro(e.pedidoId);
                                    avisar('Entregador liberado.');
                                    await recarregar();
                                  },
                                })
                              }
                            >
                              Liberar entregador
                            </button>
                          )}
                          {podeFinalizarPeloEntregador(e) && (
                            <button
                              type="button"
                              className="botao botao--pequeno botao--primario"
                              onClick={() =>
                                setConfirmar({
                                  titulo: 'Finalizar pelo entregador?',
                                  texto: textoFinalizar(e),
                                  confirmar: 'Finalizar',
                                  acao: async () => {
                                    await api.plataforma.entregas.finalizar(e.pedidoId);
                                    avisar('Pedido finalizado.');
                                    await recarregar();
                                  },
                                })
                              }
                            >
                              Finalizar pelo entregador
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </EstadoCarga>
      </section>

      <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Ocorrências</h2>
          <select className="entrada" aria-label="Mostrar ocorrências" value={tipo} onChange={(ev) => setTipo(ev.target.value)} style={{ width: 'auto' }}>
            <option value="">Todas (últimas 200)</option>
            {Object.entries(NOME_OCORRENCIA).map(([valor, nome]) => (
              <option key={valor} value={valor}>
                {nome}
              </option>
            ))}
          </select>
        </div>
        <EstadoCarga carga={ocorrencias}>
          {({ ocorrencias: lista }) =>
            lista.length === 0 ? (
              <p className="estado">Nenhuma ocorrência.</p>
            ) : (
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Quando</th>
                    <th>Tipo</th>
                    <th>Loja</th>
                    <th>Entregador</th>
                    <th>Cliente</th>
                    <th>Detalhe</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map((o) => (
                    <tr key={o.id}>
                      <td>{formatarDataHora(o.criadoEm)}</td>
                      <td>{NOME_OCORRENCIA[o.tipo] ?? o.tipo}</td>
                      <td>
                        {o.loja.nome} <span className="suave">· nº {o.numeroDia ?? '—'}</span>
                      </td>
                      <td>{o.entregador ?? <span className="suave">motoboy da loja</span>}</td>
                      <td>
                        {o.cliente.nome}
                        {o.cliente.telefone && <span className="suave"> · {formatarCelular(o.cliente.telefone)}</span>}
                      </td>
                      <td style={{ maxWidth: 320, whiteSpace: 'normal' }}>
                        {o.valorCentavos != null && <strong>{formatarReais(o.valorCentavos)} </strong>}
                        {o.detalhe}
                        {o.registradoPor && <span className="suave"> · por {o.registradoPor}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </EstadoCarga>
      </section>

      <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Clientes marcados (só pagamento online)</h2>
        </div>
        <EstadoCarga carga={clientes}>
          {({ clientes: lista }) =>
            lista.length === 0 ? (
              <p className="estado">Nenhum cliente marcado.</p>
            ) : (
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>Desde</th>
                    <th className="fim">
                      <span className="visualmente-oculto">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lista.map((c) => (
                    <tr key={c.id}>
                      <td>
                        {c.nome || <span className="suave">sem nome</span>}
                        {c.telefone && <span className="suave"> · {formatarCelular(c.telefone)}</span>}
                        {c.email && <span className="suave"> · {c.email}</span>}
                      </td>
                      <td>
                        {formatarDataHora(c.somenteOnlineEm)}
                        {c.somenteOnlinePedidoId && <span className="suave"> · pedido {c.somenteOnlinePedidoId}</span>}
                      </td>
                      <td className="fim">
                        <button
                          type="button"
                          className="botao botao--pequeno"
                          onClick={() =>
                            setConfirmar({
                              titulo: 'Desmarcar o cliente?',
                              texto: `${c.nome || 'O cliente'} volta a poder pagar na entrega e no balcão.`,
                              confirmar: 'Desmarcar',
                              acao: async () => {
                                await api.plataforma.entregas.desmarcarCliente(c.id);
                                avisar('Cliente desmarcado.');
                                await clientes.recarregar();
                              },
                            })
                          }
                        >
                          Desmarcar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </EstadoCarga>
      </section>
      <Confirmar pedido={confirmar} aoFechar={() => setConfirmar(null)} />
    </>
  );
}
