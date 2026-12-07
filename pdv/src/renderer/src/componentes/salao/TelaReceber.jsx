import { useEffect, useMemo, useRef, useState } from 'react';
import { NOME_PAGAMENTO, formatarHora, formatarPeso, formatarPreco } from '../../lib/formatar.js';
import {
  ajustarSelecao,
  alternarLinha,
  alternarParte,
  definirNaLinha,
  divisaoDesfazivel,
  linhasParaReceber,
  marcadasNaLinha,
  paraReceber,
  resumoDoPagamento,
  selecaoInicial,
  selecaoVazia,
  selecaoVaziaDe,
  textoDasUnidades,
  todosNaoPagos,
  valorDaSelecao,
} from '../../lib/receber.js';
import { idParaDividir } from '../../lib/salao.js';
import { DialogoDividir, DialogoFormaRecebimento, DialogoTicketConta } from './DialogosReceber.jsx';
import { ListaAdicionais } from '../ListaAdicionais.jsx';

/**
 * "Receber e finalizar": todos os itens da comanda com caixa de seleção (linha agrupada com o
 * contador de unidades; a unidade dividida com as partes), os pagamentos já recebidos (com
 * "Desfazer") e "Total", "Pago" e "Falta" sempre à vista. "Receber" grava na hora (a API confere
 * o valor); "Finalizar" só com tudo pago (e envia à cozinha o que faltava). Abre com tudo
 * marcado quando nada foi pago; depois de algum pagamento, sem nada marcado.
 *
 * @param {{ comanda: object, opcaoTicket: 'SEMPRE' | 'NUNCA' | 'PERGUNTAR', acoes: {
 *   receber: (dados) => Promise<void>, desfazer: (recebimentoId) => Promise<void>,
 *   dividir: (itemId, partes) => Promise<void>, desfazerDivisao: (itemId) => Promise<void>,
 *   preConta: () => Promise<void>, finalizar: (imprimirConta: boolean) => Promise<void> }, aoFechar: () => void }} props
 */
export function TelaReceber({ comanda, opcaoTicket, acoes, aoFechar }) {
  const dialogo = useRef(null);
  const botaoFinalizar = useRef(null);
  const botaoReceber = useRef(null);
  const linhas = useMemo(() => linhasParaReceber(comanda), [comanda]);
  const [sel, setSel] = useState(() => selecaoInicial(comanda, linhas));
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [receber, setReceber] = useState(false);
  const [dividindo, setDividindo] = useState(null); // linha
  const [perguntarTicket, setPerguntarTicket] = useState(false);
  const [desfazendo, setDesfazendo] = useState(null); // id do recebimento a confirmar
  const resumo = resumoDoPagamento(comanda);
  const valor = valorDaSelecao(comanda, sel);
  const recebimentos = (comanda.recebimentos ?? []).filter((r) => !r.desfeitoEm);

  useEffect(() => {
    dialogo.current?.showModal();
    (selecaoVaziaDe(sel) ? botaoFinalizar.current : botaoReceber.current)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A comanda mudou (este ou outro PDV): só fica marcado o que ainda está em aberto.
  useEffect(() => setSel((s) => ajustarSelecao(s, linhas)), [linhas]);

  // Tudo pago: o foco vai para o "Finalizar" (Enter finaliza).
  useEffect(() => {
    if (resumo.quitada) botaoFinalizar.current?.focus();
  }, [resumo.quitada]);

  /** Executa uma ação da API; erro aparece no topo (a comanda é relida por quem chamou). */
  async function executar(fn, mensagem = '') {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      await fn();
      if (mensagem) setAviso(mensagem);
      return true;
    } catch (err) {
      setErro(err.message);
      return false;
    } finally {
      setOcupado(false);
    }
  }

  async function confirmarRecebimento({ formaPagamento, trocoParaCentavos }) {
    // Erro sobe para o diálogo da forma (ele mostra e continua aberto).
    await acoes.receber({ ...paraReceber(sel), formaPagamento, trocoParaCentavos, valorEsperadoCentavos: valor });
    setSel(selecaoVazia());
    setAviso(`Recebido ${formatarPreco(valor)} em ${NOME_PAGAMENTO[formaPagamento]}.`);
  }

  async function finalizar() {
    if (opcaoTicket === 'PERGUNTAR') {
      setPerguntarTicket(true);
      return;
    }
    await executar(() => acoes.finalizar(opcaoTicket === 'SEMPRE'));
  }

  return (
    <dialog ref={dialogo} className="painel painel--receber" aria-labelledby="titulo-receber"
      // O `close` dos diálogos de dentro (forma, dividir, ticket) sobe pela árvore do React: só o dela fecha a tela.
      onClose={(e) => e.target === e.currentTarget && aoFechar()}>
      <div className="painel__corpo receber">
        <div className="painel__topo">
          <h2 id="titulo-receber">Receber · {comanda.nomeCliente}</h2>
          <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado} onClick={() => dialogo.current?.close()}>
            Voltar à comanda
          </button>
        </div>

        <div className="receber__ferramentas">
          <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado} onClick={() => setSel(todosNaoPagos(linhas))}>
            Selecionar todos os não pagos
          </button>
          <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado || selecaoVaziaDe(sel)}
            onClick={() => setSel(selecaoVazia())}>
            Limpar seleção
          </button>
          <button type="button" className="botao botao--contorno botao--pequeno receber__pre-conta" disabled={ocupado}
            onClick={() => executar(acoes.preConta, 'Pré-conta enviada para a impressora.')}>
            Imprimir pré-conta
          </button>
        </div>

        {erro && <p className="erro" role="alert">{erro}</p>}
        {aviso && <p className="aviso-comanda" role="status">{aviso}</p>}

        <ul className="receber__lista" aria-label="Itens da comanda">
          {linhas.map((l) => (
            <LinhaReceber key={l.chave} linha={l} sel={sel} ocupado={ocupado} setSel={setSel}
              aoDividir={() => setDividindo(l)}
              aoDesfazerDivisao={() => executar(() => acoes.desfazerDivisao(l.ids[0]), `Divisão de ${l.nome} desfeita.`)} />
          ))}
        </ul>

        {recebimentos.length > 0 && (
          <section className="receber__recebimentos" aria-label="Pagamentos recebidos">
            <h3>Pagamentos recebidos</h3>
            <ul>
              {recebimentos.map((r) => (
                <li key={r.id}>
                  <span className="texto-suave">{formatarHora(r.criadoEm)}</span>
                  <span>{NOME_PAGAMENTO[r.formaPagamento]}{r.usuario?.nome ? ` · ${r.usuario.nome}` : ''}</span>
                  <strong>{formatarPreco(r.valorCentavos)}</strong>
                  {desfazendo === r.id ? (
                    <span className="receber__confirmar">
                      Desfazer?
                      <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado}
                        onClick={() => setDesfazendo(null)} autoFocus>Não</button>
                      <button type="button" className="botao botao--perigo botao--pequeno" disabled={ocupado}
                        onClick={async () => {
                          if (await executar(() => acoes.desfazer(r.id), 'Recebimento desfeito: os itens voltaram a não pagos.')) setDesfazendo(null);
                        }}>Desfazer</button>
                    </span>
                  ) : (
                    <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado}
                      onClick={() => setDesfazendo(r.id)}>Desfazer</button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="receber__rodape">
          <dl className="receber__totais">
            <div><dt>Total</dt><dd>{formatarPreco(resumo.totalCentavos)}</dd></div>
            <div><dt>Pago</dt><dd>{formatarPreco(resumo.pagoCentavos)}</dd></div>
            <div className={resumo.faltaCentavos ? 'receber__falta' : 'receber__quitada'}>
              <dt>Falta</dt><dd>{formatarPreco(resumo.faltaCentavos)}</dd>
            </div>
          </dl>
          <div className="receber__acoes">
            <button ref={botaoReceber} type="button" className="botao botao--grande" disabled={ocupado || valor <= 0}
              onClick={() => setReceber(true)}>
              {valor > 0 ? `Receber ${formatarPreco(valor)}` : 'Receber'}
            </button>
            <button ref={botaoFinalizar} type="button" className="botao botao--grande botao--finalizar"
              disabled={ocupado || !resumo.quitada} onClick={finalizar}
              title={resumo.quitada ? 'Envia à cozinha o que faltava e finaliza' : 'Receba tudo antes de finalizar'}>
              Finalizar
            </button>
          </div>
        </div>
      </div>

      {receber && (
        <DialogoFormaRecebimento valorCentavos={valor} aoConfirmar={confirmarRecebimento}
          aoFechar={() => {
            setReceber(false);
            // Ao fechar, o navegador devolve o foco ao "Receber" (já desabilitado): tudo pago vai para o "Finalizar".
            requestAnimationFrame(() => {
              if (botaoFinalizar.current && !botaoFinalizar.current.disabled) botaoFinalizar.current.focus();
            });
          }} />
      )}
      {dividindo && (
        <DialogoDividir nome={dividindo.nome}
          valorCentavos={comanda.itens.find((i) => i.id === idParaDividir(dividindo))?.totalCentavos ?? 0}
          aoConfirmar={async (partes) => {
            await acoes.dividir(idParaDividir(dividindo), partes);
            setAviso(`${dividindo.nome} dividido em ${partes} partes.`);
          }}
          aoFechar={() => setDividindo(null)} />
      )}
      {perguntarTicket && (
        <DialogoTicketConta aoResponder={(imprimir) => acoes.finalizar(imprimir)} aoFechar={() => setPerguntarTicket(false)} />
      )}
    </dialog>
  );
}

const nomeDaLinha = (l) => `${l.pesoGramas ? formatarPeso(l.pesoGramas) : `${l.quantidade}×`} ${l.nome}`;

/** Uma linha da lista: em aberto (caixa + unidades), paga, grátis ou dividida (com as partes). */
function LinhaReceber({ linha: l, sel, ocupado, setSel, aoDividir, aoDesfazerDivisao }) {
  const detalhes = (
    <>
      <ListaAdicionais adicionais={l.adicionais} pizza={l.pizza} />
      {l.observacao && <p className="item__obs">{l.observacao}</p>}
    </>
  );

  if (l.tipo === 'dividido') {
    return (
      <li className="receber__linha receber__linha--dividida">
        <div className="receber__topo">
          <span className="receber__nome">{nomeDaLinha(l)} <span className="selo selo--dividida">Dividida em {l.partes.length}</span></span>
          <span className="receber__valor">{formatarPreco(l.totalCentavos)}</span>
          {divisaoDesfazivel(l) && (
            <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado} onClick={aoDesfazerDivisao}>
              Desfazer divisão
            </button>
          )}
        </div>
        {detalhes}
        <ul className="receber__partes">
          {l.partes.map((pt) => (
            <li key={pt.id}>
              {pt.pago ? (
                <span className="receber__parte receber__parte--paga">
                  Parte {pt.numero}/{pt.partes} <span className="selo selo--pago">Pago · {NOME_PAGAMENTO[pt.forma] ?? '—'}</span>
                </span>
              ) : (
                <label className="receber__parte">
                  <input type="checkbox" checked={sel.partes.has(pt.id)} disabled={ocupado}
                    onChange={() => setSel((s) => alternarParte(s, pt.id))} />
                  Parte {pt.numero}/{pt.partes}
                </label>
              )}
              <span className="receber__valor">{formatarPreco(pt.valorCentavos)}</span>
            </li>
          ))}
        </ul>
      </li>
    );
  }

  if (l.tipo === 'pago' || l.tipo === 'gratis') {
    return (
      <li className="receber__linha receber__linha--paga">
        <div className="receber__topo">
          <span className="receber__nome">
            {nomeDaLinha(l)}{' '}
            <span className="selo selo--pago">{l.tipo === 'gratis' ? 'Grátis' : `Pago · ${NOME_PAGAMENTO[l.forma] ?? '—'}`}</span>
          </span>
          <span className="receber__valor">{formatarPreco(l.totalCentavos)}</span>
        </div>
        {detalhes}
      </li>
    );
  }

  return <LinhaAberta linha={l} sel={sel} ocupado={ocupado} setSel={setSel} aoDividir={aoDividir} detalhes={detalhes} />;
}

/** Linha em aberto: caixa (marca todas ou nenhuma) e, com mais de uma unidade, o contador "2 de 4". */
function LinhaAberta({ linha: l, sel, ocupado, setSel, aoDividir, detalhes }) {
  const marcadas = marcadasNaLinha(l, sel);
  const total = l.ids.length;
  const caixa = useRef(null);
  useEffect(() => {
    if (caixa.current) caixa.current.indeterminate = marcadas > 0 && marcadas < total;
  }, [marcadas, total]);
  return (
    <li className={`receber__linha ${marcadas ? 'receber__linha--marcada' : ''}`}>
      <div className="receber__topo">
        <label className="receber__nome">
          <input ref={caixa} type="checkbox" checked={marcadas > 0} disabled={ocupado}
            onChange={() => setSel((s) => alternarLinha(s, l))} />
          {nomeDaLinha(l)}
        </label>
        {total > 1 && (
          <span className="contador contador--pequeno" role="group" aria-label={`Unidades de ${l.nome} a receber`}>
            <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado || marcadas === 0}
              aria-label="Uma unidade a menos" onClick={() => setSel((s) => definirNaLinha(s, l, marcadas - 1))}>−</button>
            <span>{textoDasUnidades(marcadas, total)}</span>
            <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado || marcadas === total}
              aria-label="Uma unidade a mais" onClick={() => setSel((s) => definirNaLinha(s, l, marcadas + 1))}>+</button>
          </span>
        )}
        <span className="receber__valor">{formatarPreco(l.totalCentavos)}</span>
        <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado} onClick={aoDividir}
          title="Divide uma unidade em partes, para receber cada parte separada">
          Dividir
        </button>
      </div>
      {detalhes}
    </li>
  );
}
