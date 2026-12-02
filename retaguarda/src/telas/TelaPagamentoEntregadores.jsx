import { useState } from 'react';
import { api } from '../lib/api.js';
import { formatarDataHora, formatarDia, somarDias } from '../lib/formatar.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Campo, Dialogo, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';
import {
  CLASSE_STATUS,
  NOME_STATUS,
  linhasDaVisao,
  periodoDoDia,
  podeMarcarPago,
  textoConfirmarPago,
  textoDoResultado,
  textoDoSaldo,
} from '../lib/pagamentoEntregadores.js';

/**
 * Plataforma (só ADMIN), entregadores do Taaki, Etapa 4: o fechamento diário (03:00 a 03:00) de
 * cada entregador, com a chave Pix para copiar, o detalhe por pedido e "Marcar como pago" (o Pix é
 * feito à mão). Saldo zero ou negativo não gera pagamento e passa para o próximo fechamento. Em
 * cima, a visão do Taaki do dia.
 */
export function TelaPagamentoEntregadores() {
  const [dia, setDia] = useState(null); // null = o último dia terminado (a API escolhe)
  const [soAguardando, setSoAguardando] = useState(false);
  const carga = useCarregar(
    () => api.plataforma.pagamentosEntregadores.listar(soAguardando ? { status: 'AGUARDANDO_PAGAMENTO' } : { dia: dia ?? undefined }),
    [dia, soAguardando],
  );
  const [detalhe, setDetalhe] = useState(null);
  const [pagar, setPagar] = useState(null);
  const avisar = useAvisar();
  const atual = carga.dados?.dia ?? null;
  const hoje = carga.dados?.hoje ?? null;

  async function copiar(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      avisar('Chave Pix copiada.');
    } catch {
      avisar('Não foi possível copiar. Selecione a chave e copie à mão.');
    }
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Pagamento dos entregadores</h1>
          <p className="pagina__sub">
            Fechamento diário dos entregadores do Taaki (das 03:00 às 03:00). O Pix é feito por você: aqui você confere, copia a chave e marca como pago.
          </p>
        </div>
      </div>

      <div className="seletor-dia">
        <button
          type="button"
          className="botao botao--icone"
          aria-label="Dia anterior"
          disabled={soAguardando || !atual || carga.carregando}
          onClick={() => setDia(somarDias(atual, -1))}
        >
          ‹
        </button>
        <input
          type="date"
          className="entrada"
          aria-label="Dia"
          value={soAguardando ? '' : (atual ?? '')}
          max={hoje ?? undefined}
          disabled={soAguardando}
          onChange={(e) => e.target.value && setDia(e.target.value)}
        />
        <button
          type="button"
          className="botao botao--icone"
          aria-label="Próximo dia"
          disabled={soAguardando || !atual || !hoje || atual >= hoje || carga.carregando}
          onClick={() => setDia(somarDias(atual, 1))}
        >
          ›
        </button>
        {!soAguardando && atual && <span className="suave">{periodoDoDia(atual)}</span>}
        <label className="suave" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={soAguardando} onChange={(e) => setSoAguardando(e.target.checked)} />
          Só os aguardando pagamento (todos os dias)
        </label>
      </div>

      <EstadoCarga carga={carga}>
        {(d) => (
          <>
            {d.visaoTaaki && <VisaoTaaki v={d.visaoTaaki} />}

            <section className="cartao" style={{ marginTop: 16 }}>
              <div className="cartao__topo">
                <h2 className="cartao__titulo">{soAguardando ? 'Aguardando pagamento' : `Fechamento de ${formatarDia(d.dia)}`}</h2>
              </div>
              {d.fechamentos.length === 0 ? (
                <p className="estado">
                  {soAguardando
                    ? 'Nenhum fechamento aguardando pagamento.'
                    : d.dia >= d.hoje
                      ? 'Este dia ainda não terminou: o fechamento sai depois das 03:00.'
                      : 'Nenhum entregador com entregas neste dia.'}
                </p>
              ) : (
                <div className="tabela-rolagem">
                  <table className="tabela tabela--empilhada">
                    <thead>
                      <tr>
                        <th>Entregador</th>
                        {soAguardando && <th>Dia</th>}
                        <th>Chave Pix</th>
                        <th className="num">Entregas</th>
                        <th className="num">Bruto</th>
                        <th className="num">Descontos</th>
                        <th className="num">Saldo anterior</th>
                        <th className="num">A pagar</th>
                        <th>Situação</th>
                        <th className="fim">
                          <span className="visualmente-oculto">Ações</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.fechamentos.map((f) => (
                        <tr key={f.id}>
                          <td>
                            <button type="button" className="botao botao--texto botao--pequeno" onClick={() => setDetalhe(f.id)} title="Ver os pedidos">
                              {f.entregador.nome}
                            </button>
                          </td>
                          {soAguardando && <td>{formatarDia(f.dia)}</td>}
                          <td style={{ whiteSpace: 'normal' }}>
                            <span className="rotulo-celular">Pix: </span>
                            <span style={{ wordBreak: 'break-all' }}>{f.entregador.chavePix}</span>{' '}
                            <button type="button" className="botao botao--pequeno" onClick={() => copiar(f.entregador.chavePix)}>
                              Copiar
                            </button>
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Entregas: </span>
                            {f.quantidadeEntregas}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Bruto: </span>
                            {formatarReais(f.brutoCentavos)}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Descontos: </span>
                            {f.descontosCentavos ? `−${formatarReais(f.descontosCentavos)}` : '—'}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Saldo anterior: </span>
                            {f.saldoAnteriorCentavos ? `−${formatarReais(-f.saldoAnteriorCentavos)}` : '—'}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">A pagar: </span>
                            <strong>{formatarReais(f.aPagarCentavos)}</strong>
                            {f.saldoCentavos < 0 && <span className="suave"> (negativo {formatarReais(-f.saldoCentavos)} passa)</span>}
                          </td>
                          <td>
                            <span className={CLASSE_STATUS[f.status]}>{NOME_STATUS[f.status]}</span>
                            {f.status === 'PAGO' && (
                              <span className="suave">
                                {' '}
                                {formatarDataHora(f.pagoEm)} · {f.pagoPor}
                              </span>
                            )}
                          </td>
                          <td className="fim">
                            <div className="acoes">
                              <button type="button" className="botao botao--pequeno" onClick={() => setDetalhe(f.id)}>
                                Pedidos
                              </button>
                              {podeMarcarPago(f) && (
                                <button type="button" className="botao botao--pequeno botao--primario" onClick={() => setPagar(f)}>
                                  Marcar como pago
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {!soAguardando && d.emAberto.length > 0 && (
              <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
                <div className="cartao__topo">
                  <h2 className="cartao__titulo">{d.dia >= d.hoje ? 'Dia em andamento' : 'Ainda sem fechamento'}</h2>
                </div>
                <p className="suave cartao__corpo" style={{ marginTop: 0 }}>
                  Valores parciais: o fechamento deste dia sai depois das 03:00.
                </p>
                <table className="tabela tabela--empilhada">
                  <thead>
                    <tr>
                      <th>Entregador</th>
                      <th className="num">Entregas</th>
                      <th className="num">Bruto</th>
                      <th className="num">Descontos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.emAberto.map((e) => (
                      <tr key={e.entregador.id}>
                        <td>{e.entregador.nome}</td>
                        <td className="num">
                          <span className="rotulo-celular">Entregas: </span>
                          {e.quantidadeEntregas}
                        </td>
                        <td className="num">
                          <span className="rotulo-celular">Bruto: </span>
                          {formatarReais(e.brutoCentavos)}
                        </td>
                        <td className="num">
                          <span className="rotulo-celular">Descontos: </span>
                          {e.descontosCentavos ? `−${formatarReais(e.descontosCentavos)}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </>
        )}
      </EstadoCarga>

      <DialogoDetalhe id={detalhe} aoFechar={() => setDetalhe(null)} copiar={copiar} />
      <DialogoPagar
        fechamento={pagar}
        aoFechar={() => setPagar(null)}
        aoPagar={async () => {
          avisar('Pagamento registrado.');
          setPagar(null);
          await carga.recarregar();
        }}
      />
    </>
  );
}

function VisaoTaaki({ v }) {
  return (
    <section className="cartao" aria-label="Visão do Taaki">
      <div className="cartao__topo">
        <h2 className="cartao__titulo">Visão do Taaki</h2>
        <span className="suave">{v.entregas} entrega(s)</span>
      </div>
      <div className="numeros cartao__corpo" style={{ marginTop: 0 }}>
        {linhasDaVisao(v).map((l) => (
          <div className="numero" key={l.rotulo} title={l.ajuda}>
            <span className="numero__rotulo">{l.rotulo}</span>
            <span className="numero__valor">{formatarReais(l.valor)}</span>
          </div>
        ))}
        <div className="numero numero--destaque">
          <span className="numero__rotulo">Resultado</span>
          <span className="numero__valor" style={v.resultadoCentavos < 0 ? { color: 'var(--cor-vermelho)' } : undefined}>
            {textoDoResultado(v.resultadoCentavos)}
          </span>
        </div>
      </div>
      <p className="suave cartao__corpo" style={{ marginTop: 0 }}>
        Resultado = taxas recebidas − repassado aos entregadores. As taxas bancadas já estão dentro do repassado.
      </p>
    </section>
  );
}

function DialogoDetalhe({ id, aoFechar, copiar }) {
  const carga = useCarregar(() => (id ? api.plataforma.pagamentosEntregadores.detalhe(id) : Promise.resolve(null)), [id]);
  const f = carga.dados?.fechamento;
  return (
    <Dialogo
      aberto={Boolean(id)}
      largo
      titulo={f ? `${f.entregador.nome} · ${formatarDia(f.dia)}` : 'Fechamento'}
      aoFechar={aoFechar}
      rodape={
        <button type="button" className="botao" onClick={aoFechar}>
          Fechar
        </button>
      }
    >
      <EstadoCarga carga={carga}>
        {() =>
          f && (
            <>
              <p style={{ marginTop: 0 }}>
                {periodoDoDia(f.dia)}. <strong>{textoDoSaldo(f)}</strong>
                {' · '}
                <span className={CLASSE_STATUS[f.status]}>{NOME_STATUS[f.status]}</span>
                {f.status === 'PAGO' && <span className="suave"> em {formatarDataHora(f.pagoEm)} por {f.pagoPor}{f.observacao ? ` (${f.observacao})` : ''}</span>}
              </p>
              <p className="suave">
                Pix: <span style={{ wordBreak: 'break-all' }}>{f.entregador.chavePix}</span>{' '}
                <button type="button" className="botao botao--pequeno" onClick={() => copiar(f.entregador.chavePix)}>
                  Copiar
                </button>
              </p>
              <div className="tabela-rolagem">
                <table className="tabela tabela--empilhada">
                  <thead>
                    <tr>
                      <th>Quando</th>
                      <th>Pedido</th>
                      <th>Motivo</th>
                      <th className="num">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {f.lancamentos.map((l) => (
                      <tr key={l.id}>
                        <td>{formatarDataHora(l.criadoEm)}</td>
                        <td>
                          nº {l.pedido.numeroDia ?? '—'} <span className="suave">· {l.pedido.loja.nome}{l.pedido.bairroNome ? ` · ${l.pedido.bairroNome}` : ''}</span>
                          {l.pedido.percentualEntregador != null && l.tipo === 'GANHO' && <span className="suave"> · {l.pedido.percentualEntregador}% da taxa</span>}
                        </td>
                        <td style={{ whiteSpace: 'normal' }}>{l.motivo}</td>
                        <td className="num" style={l.valorCentavos < 0 ? { color: 'var(--cor-vermelho)' } : undefined}>
                          {l.valorCentavos < 0 ? `−${formatarReais(-l.valorCentavos)}` : formatarReais(l.valorCentavos)}
                        </td>
                      </tr>
                    ))}
                    {f.saldoAnteriorCentavos < 0 && (
                      <tr>
                        <td>—</td>
                        <td>—</td>
                        <td>Saldo negativo do fechamento anterior</td>
                        <td className="num" style={{ color: 'var(--cor-vermelho)' }}>
                          −{formatarReais(-f.saldoAnteriorCentavos)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )
        }
      </EstadoCarga>
    </Dialogo>
  );
}

function DialogoPagar({ fechamento: f, aoFechar, aoPagar }) {
  const [observacao, setObservacao] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  return (
    <Dialogo
      aberto={Boolean(f)}
      titulo="Marcar como pago?"
      aoFechar={() => {
        setErro('');
        setObservacao('');
        aoFechar();
      }}
      aoEnviar={async () => {
        setOcupado(true);
        setErro('');
        try {
          await api.plataforma.pagamentosEntregadores.pagar(f.id, { observacao: observacao || null });
          setObservacao('');
          await aoPagar();
        } catch (err) {
          setErro(err.message);
        } finally {
          setOcupado(false);
        }
      }}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Voltar
          </button>
          <button type="submit" className="botao botao--primario" disabled={ocupado}>
            {ocupado ? 'Aguarde…' : 'Marcar como pago'}
          </button>
        </>
      }
    >
      {f && (
        <>
          {erro && <div className="alerta">{erro}</div>}
          <p style={{ marginTop: 0 }}>{textoConfirmarPago(f)}</p>
          <Campo rotulo="Observação (opcional)">
            {(id) => <input id={id} className="entrada" maxLength={300} value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Ex.: Pix das 10:15" />}
          </Campo>
        </>
      )}
    </Dialogo>
  );
}
