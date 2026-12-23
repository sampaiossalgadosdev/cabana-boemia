import { useEffect, useRef, useState } from 'react';
import { chamar, pdv } from '../../lib/pdv.js';
import {
  FORMAS_PAGAMENTO,
  NOME_PAGAMENTO,
  formatarDataHora,
  formatarPreco,
  formatarTelefone,
} from '../../lib/formatar.js';
import {
  STATUS,
  aguardandoAceite,
  avisoDoPedido,
  botaoChamarTaaki,
  maquininhaPendente,
  textoEntregaHibrido,
  contatosDoPedido,
  descontosDoPedido,
  entregaEmAndamento,
  podeDevolver,
  podeFinalizar,
  podeMarcarRefacaoPronta,
  statusDoMenu,
  estaAberto,
  faixaPagoOnline,
  formatarChaveNfce,
  lojaPodeCancelar,
  pagoOnline,
  podeChamarEntregador,
  podeEntregarPelaLoja,
  precisaAceite,
  problemaNaChaveNfce,
  recebeDinheiro,
  rotuloFinalizar,
  seloEstorno,
  textoDoChamado,
  chaveDoChamado,
  textoDoAceite,
  tituloDoPedido,
} from '../../lib/painel.js';
import { MOTIVOS_RECUSA } from '@restaurante/shared/aceite';
import { avaliarAgendamento, dataHoraLocal } from '../../lib/novoPedido.js';
import { diaOperacional } from '../../lib/caixa.js';
import { rotuloDoCupom, textoDistancia } from '@restaurante/shared/cupom';
import { nomeDaOrigem } from '@restaurante/shared/origem';
import { textoDoDevido } from '@restaurante/shared/hibrido';
import { ListaAdicionais } from '../ListaAdicionais.jsx';

/**
 * Opções do pedido (diálogo): andamento (Em aberto / Em preparo / Saiu para
 * entrega), horário da encomenda, finalizar (forma de pagamento), reimprimir
 * e cancelar; registrar a chave da NFC-e emitida. Mostra os itens e os valores do pedido.
 * Pago online (Etapa 5): faixa "não cobrar na entrega", Aceitar/Recusar antes do aceite
 * (recusar estorna o cliente), sem cancelar depois do aceite e finalizar sem forma nem caixa.
 * Dinheiro com os entregadores do Taaki: o Finalizar vira "Recebi o dinheiro".
 * Entregadores do Taaki (Etapa 2): "Pronto (chamar entregador)", a situação do chamado e, depois
 * do aceite, o nome e o telefone do entregador; "Ligar" e "WhatsApp" do cliente e do entregador.
 * Etapa 3: situação da entrega (saiu, chegou, cliente não atendeu, refação, dinheiro pendente),
 * "Refação pronta", "Recebi o dinheiro do entregador", "Pedido devolvido: cliente não atendeu" e
 * os avisos "Não entregue" e "Cancelado pelo cliente". Sem Finalizar enquanto o entregador leva.
 * Modo HÍBRIDO (PDV 0.3.27): "Chamar entregador Taaki" com a confirmação (o que a loja deve no acerto
 * semanal, o aviso da maquininha no pedido não pago que não é em dinheiro, sem entregador online),
 * travado com o motivo (bairro fora da tabela, termo) e "Recebi a maquininha de volta".
 */
export function DetalhePedido({ pedido, aoFechar, aoAtualizado }) {
  const dialogo = useRef(null);
  const [acao, setAcao] = useState(null); // null | 'finalizar' | 'cancelar' | 'horario' | 'nfce' | 'imprimir' | 'devolver' | 'recusar'
  const [motivo, setMotivo] = useState(''); // aceite manual: motivo da recusa
  const [destinos, setDestinos] = useState([]); // reimprimir: principal e ilhas com impressora e itens
  const [chave, setChave] = useState(() => formatarChaveNfce(pedido.chaveNfce ?? ''));
  const [forma, setForma] = useState(pedido.formaPagamento ?? '');
  const [horario, setHorario] = useState(() => (pedido.agendadoPara ? dataHoraLocal(pedido.agendadoPara) : { data: '', hora: '' }));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  // Aviso de sucesso com a situação do chamado de depois da ação: some quando o chamado muda (ex.: o
  // "Chamando os entregadores do Taaki." quando um entregador aceita).
  const [avisoBruto, setAvisoBruto] = useState({ texto: '', chave: '' });
  const setAviso = (texto, depois = pedido) => setAvisoBruto({ texto, chave: chaveDoChamado(depois) });
  const aviso = avisoBruto.texto && avisoBruto.chave === chaveDoChamado(pedido) ? avisoBruto.texto : '';

  useEffect(() => {
    dialogo.current?.showModal();
  }, []);

  const aberto = estaAberto(pedido);
  const status = STATUS[pedido.status] ?? { rotulo: pedido.status, classe: 'aberto' };
  const online = pagoOnline(pedido);
  const aceite = precisaAceite(pedido);
  const dinheiro = recebeDinheiro(pedido);
  const faixa = faixaPagoOnline(pedido);
  const estorno = seloEstorno(pedido);
  const chamado = textoDoChamado(pedido);
  const contatos = contatosDoPedido(pedido);
  const podeCancelar = lojaPodeCancelar(pedido);
  const avisoFinal = avisoDoPedido(pedido);
  const comEntregador = entregaEmAndamento(pedido);
  // Aceite manual: só "Aceitar pedido" e "Recusar pedido" (o resto aparece depois do aceite).
  const esperando = aguardandoAceite(pedido);
  // Modo HÍBRIDO: a prévia da chamada do Taaki (API antiga ou loja não híbrida = sem o botão).
  const maquininha = maquininhaPendente(pedido);
  const [previaTaaki, setPreviaTaaki] = useState(null);
  const comEntrega = pedido.canal !== 'SALAO' && !pedido.retirarNoBalcao && Boolean(pedido.enderecoTexto);
  const chaveTaaki = `${pedido.status}|${chaveDoChamado(pedido)}|${pedido.taakiChamadoEm ?? ''}`;
  useEffect(() => {
    if (!comEntrega || !aberto) {
      setPreviaTaaki(null);
      return undefined;
    }
    let vivo = true;
    chamar(pdv.pedidos.previaChamarTaaki(pedido.id))
      .then((r) => vivo && setPreviaTaaki(r?.chamada ?? null))
      .catch(() => vivo && setPreviaTaaki(null));
    return () => {
      vivo = false;
    };
  }, [pedido.id, chaveTaaki, comEntrega, aberto]);
  const botaoTaaki = aberto ? botaoChamarTaaki(previaTaaki) : null;
  const entregaHibrido = textoEntregaHibrido(pedido, previaTaaki);

  async function executar(promessa, { fechar = false, mensagem = '' } = {}) {
    setEnviando(true);
    setErro('');
    setAviso('');
    try {
      const r = await chamar(promessa);
      if (r?.pedido) aoAtualizado(r.pedido);
      setAcao(null);
      if (mensagem) setAviso(mensagem, r?.pedido ?? pedido);
      if (fechar) dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
    } finally {
      setEnviando(false);
    }
  }

  /** "Imprimir": só a principal = reimprime direto; com ilhas = pergunta onde. */
  async function imprimir() {
    setEnviando(true);
    setErro('');
    setAviso('');
    let lista = [];
    try {
      lista = (await chamar(pdv.pedidos.destinosImpressao(pedido.id))).destinos ?? [];
    } catch {
      lista = []; // servidor antigo ou sem rede: reimprime na principal, como antes
    } finally {
      setEnviando(false);
    }
    if (lista.length > 1) {
      setDestinos(lista);
      setAcao('imprimir');
      return;
    }
    executar(pdv.pedidos.reimprimir(pedido.id), { mensagem: 'Enviado para a impressora.' });
  }

  function salvarHorario() {
    const { instante, erro: e } = avaliarAgendamento(horario.data, horario.hora, new Date(), diaOperacional);
    if (e) {
      setErro(e);
      return;
    }
    executar(pdv.pedidos.alterarAgendamento(pedido.id, instante.toISOString()), { mensagem: 'Horário alterado.' });
  }

  function finalizar() {
    if (online) {
      executar(pdv.pedidos.finalizarOnline(pedido.id), { fechar: true });
      return;
    }
    if (maquininha) {
      // A baixa da maquininha: a forma do pedido (a API também confere; nunca vira dinheiro no caixa).
      executar(pdv.pedidos.finalizar(pedido.id, pedido.formaPagamento), { fechar: true });
      return;
    }
    if (dinheiro) {
      executar(pdv.pedidos.finalizar(pedido.id, 'DINHEIRO'), { fechar: true });
      return;
    }
    if (!forma) {
      setErro('Escolha a forma de pagamento');
      return;
    }
    executar(pdv.pedidos.finalizar(pedido.id, forma), { fechar: true });
  }

  function salvarNfce(apagar = false) {
    const problema = apagar ? null : problemaNaChaveNfce(chave);
    if (problema) {
      setErro(problema);
      return;
    }
    executar(pdv.pedidos.nfce(pedido.id, apagar ? null : chave), { mensagem: apagar ? 'Chave da NFC-e apagada.' : 'Chave da NFC-e registrada.' });
    if (apagar) setChave('');
  }

  const troco =
    pedido.formaPagamento === 'DINHEIRO' && pedido.trocoParaCentavos && !pedido.pagoEm
      ? pedido.trocoParaCentavos - pedido.totalCentavos
      : null;

  return (
    <dialog ref={dialogo} className="painel detalhe-pedido" onClose={aoFechar} aria-labelledby="titulo-detalhe">
      <div className="painel__corpo">
        <div className="painel__topo">
          <h2 id="titulo-detalhe">{tituloDoPedido(pedido)}</h2>
          <button type="button" className="botao botao--contorno botao--pequeno" onClick={() => dialogo.current?.close()}>
            Fechar <kbd>Esc</kbd>
          </button>
        </div>

        <p className={`status-pedido status-pedido--${status.classe}`}>
          {status.rotulo} · {nomeDaOrigem(pedido)}
          {pedido.encomenda && ` · para ${formatarDataHora(pedido.agendadoPara)}`}
          {estorno && <span className="selo selo--estorno">{estorno}</span>}
        </p>
        {faixa && <p className="faixa-online" role="note">{faixa}</p>}
        {pedido.temBebidaAlcoolica && (
          <p className="faixa-alcool" role="note">
            Bebida alcoólica (+18): conferir documento na entrega
          </p>
        )}
        {avisoFinal && <p className={`chamado-entregador chamado-entregador--${avisoFinal.classe}`} role="note">{avisoFinal.texto}</p>}
        {aceite && <p className="aviso-aceite">Aguardando o aceite da loja. Depois de aceito, só o Taaki cancela.</p>}
        {esperando && (
          <p className="aviso-aceite aviso-aceite--manual" role="note">
            {textoDoAceite(pedido)}. Sem resposta no prazo, o pedido é cancelado sozinho.
          </p>
        )}
        <div className="detalhe-pedido__cliente">
          {pedido.telefone && <span>{formatarTelefone(pedido.telefone)}</span>}
          {pedido.retirarNoBalcao ? (
            <strong>Retirar no balcão</strong>
          ) : (
            pedido.enderecoTexto && (
              <span>
                {pedido.enderecoTexto}
                {pedido.bairroNome && ` · ${pedido.bairroNome}`}
              </span>
            )
          )}
          {!pedido.retirarNoBalcao && pedido.enderecoTexto && (
            <span className="detalhe-pedido__mapa">
              {textoDistancia(pedido) ? <span>Distância: {textoDistancia(pedido)}</span> : null}
              {pedido.linkMapa ? (
                <button
                  type="button"
                  className="botao botao--contorno botao--pequeno"
                  disabled={enviando}
                  onClick={() => chamar(pdv.mapa.abrir(pedido.linkMapa)).catch((err) => setErro(err.message))}
                >
                  Abrir no mapa
                </button>
              ) : (
                <span className="detalhe-pedido__sem-pino">Sem pino no mapa</span>
              )}
            </span>
          )}
        </div>

        {(pedido.entregaPlataforma && !pedido.retirarNoBalcao) || contatos.length || botaoTaaki || entregaHibrido ? (
          <div className="detalhe-pedido__entregador">
            {entregaHibrido && <p className="texto-suave">{entregaHibrido}</p>}
            {chamado && <p className={`chamado-entregador chamado-entregador--${chamado.classe}`}>{chamado.texto}</p>}
            {botaoTaaki && !acao && (
              <>
                <button
                  type="button"
                  className="botao"
                  disabled={enviando || botaoTaaki.bloqueado}
                  title={botaoTaaki.motivo || undefined}
                  onClick={() => { setErro(''); setAcao('chamarTaaki'); }}
                >
                  Chamar entregador Taaki
                </button>
                {botaoTaaki.bloqueado && <p className="texto-suave">{botaoTaaki.motivo}</p>}
              </>
            )}
            {aberto && podeChamarEntregador(pedido) && (
              <button
                type="button"
                className="botao"
                disabled={enviando}
                onClick={() => executar(pdv.pedidos.pronto(pedido.id), { mensagem: 'Chamando os entregadores do Taaki.' })}
              >
                Pronto (chamar entregador)
              </button>
            )}
            {podeEntregarPelaLoja(pedido) && !acao && (
              <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => { setErro(''); setAcao('entregaLoja'); }}>
                Entregar com motoboy da loja
              </button>
            )}
            {podeMarcarRefacaoPronta(pedido) && (
              <button
                type="button"
                className="botao"
                disabled={enviando}
                onClick={() => executar(pdv.pedidos.pronto(pedido.id), { mensagem: 'O entregador foi avisado de que a refação está pronta.' })}
              >
                Refação pronta (avisar o entregador)
              </button>
            )}
            {contatos.length > 0 && (
              <div className="detalhe-pedido__contatos">
                {contatos.map((c) => (
                  <button
                    key={c.chave}
                    type="button"
                    className="botao botao--contorno botao--pequeno"
                    disabled={enviando}
                    onClick={() => chamar(pdv.contato.abrir(c.link)).catch((err) => setErro(err.message))}
                  >
                    {c.rotulo}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : null}

        <ul className="pedido__itens">
          {pedido.itens.map((i) => (
            <li key={i.id}>
              <div className="item">
                <span className="item__qtd">{i.quantidade}×</span>
                <span className="item__nome">{i.nome}</span>
                <span className="item__total">{formatarPreco(i.totalCentavos)}</span>
              </div>
              <ListaAdicionais adicionais={i.adicionais} pizza={i.pizza} />
              {i.observacao && <p className="item__obs">{i.observacao}</p>}
            </li>
          ))}
        </ul>
        {pedido.observacao && <p className="item__obs">Obs. do pedido: {pedido.observacao}</p>}

        <dl className="pedido__valores">
          <dt>Subtotal</dt>
          <dd>{formatarPreco(pedido.subtotalCentavos)}</dd>
          {!pedido.retirarNoBalcao && (
            <>
              <dt>Entrega</dt>
              <dd>{pedido.taxaEntregaCentavos === 0 ? 'Grátis' : formatarPreco(pedido.taxaEntregaCentavos)}</dd>
            </>
          )}
          {descontosDoPedido(pedido).lojaCentavos > 0 && (
            <>
              <dt>Desconto</dt>
              <dd>− {formatarPreco(descontosDoPedido(pedido).lojaCentavos)}</dd>
            </>
          )}
          {descontosDoPedido(pedido).cupomCentavos > 0 && (
            <>
              <dt>{rotuloDoCupom(pedido)}</dt>
              <dd title={pedido.cupomLancamento.nome}>− {formatarPreco(descontosDoPedido(pedido).cupomCentavos)} (pago pelo Taaki)</dd>
            </>
          )}
          <dt className="pedido__total">Total</dt>
          <dd className="pedido__total">{formatarPreco(pedido.totalCentavos)}</dd>
          <dt>Pagamento</dt>
          <dd>
            {NOME_PAGAMENTO[pedido.formaPagamento] ?? '—'}
            {online ? ' · pago online' : pedido.pagoEm ? ' · já pago' : ' · na entrega'}
            {online && pedido.pagamentoOnline.valorEstornadoCentavos > 0 && ` · estornado ${formatarPreco(pedido.pagamentoOnline.valorEstornadoCentavos)}`}
            {troco != null && ` · troco p/ ${formatarPreco(pedido.trocoParaCentavos)} (levar ${formatarPreco(troco)})`}
          </dd>
          {pedido.chaveNfce && (
            <>
              <dt>NFC-e</dt>
              <dd className="detalhe-pedido__nfce">{formatarChaveNfce(pedido.chaveNfce)}</dd>
            </>
          )}
        </dl>

        {aberto && statusDoMenu(pedido).length > 0 && (
          <fieldset className="painel__grupo">
            <legend>Alterar status</legend>
            <div className="segmentado" role="group" aria-label="Status do pedido">
              {statusDoMenu(pedido).map((s) => {
                const ativo = STATUS[pedido.status]?.classe === STATUS[s].classe;
                return (
                  <button key={s} type="button" disabled={enviando || ativo} aria-pressed={ativo}
                    className={`segmentado__opcao ${ativo ? 'segmentado__opcao--ativa' : ''}`}
                    onClick={() => executar(pdv.pedidos.alterarStatus(pedido.id, s))}>
                    {STATUS[s].rotulo}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}

        {acao === 'horario' && (
          <div className="detalhe-pedido__acao">
            <div className="painel__linha">
              <label className="campo">
                <span>Data</span>
                <input type="date" value={horario.data} onChange={(e) => setHorario({ ...horario, data: e.target.value })} />
              </label>
              <label className="campo">
                <span>Horário</span>
                <input type="time" value={horario.hora} onChange={(e) => setHorario({ ...horario, hora: e.target.value })} />
              </label>
            </div>
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando}>Voltar</button>
              <button type="button" className="botao" onClick={salvarHorario} disabled={enviando}>Salvar horário</button>
            </div>
          </div>
        )}

        {acao === 'finalizar' && (
          <div className="detalhe-pedido__acao">
            {online ? (
              <p className="texto-suave">Pago online pelo app. Finalizar marca como entregue (não cobrar nada na entrega).</p>
            ) : maquininha ? (
              <p className="texto-suave">
                Confirme que recebeu a maquininha da loja de volta e que o entregador cobrou {formatarPreco(pedido.totalCentavos)} em{' '}
                {NOME_PAGAMENTO[pedido.formaPagamento] ?? pedido.formaPagamento}.
              </p>
            ) : dinheiro ? (
              <p className="texto-suave">Confirme que recebeu {formatarPreco(pedido.totalCentavos)} em dinheiro do entregador.</p>
            ) : pedido.pagoEm ? (
              <p className="texto-suave">Já pago em {NOME_PAGAMENTO[pedido.formaPagamento]}. Finalizar marca como entregue.</p>
            ) : (
              <fieldset className="finalizar__formas" disabled={enviando}>
                <legend>Forma de pagamento</legend>
                {FORMAS_PAGAMENTO.map((f) => (
                  <label key={f} className={`opcao ${forma === f ? 'opcao--marcada' : ''}`}>
                    <input type="radio" name="forma-detalhe" value={f} checked={forma === f} onChange={() => setForma(f)} />
                    {NOME_PAGAMENTO[f]}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando}>Voltar</button>
              <button type="button" className="botao" onClick={finalizar} disabled={enviando}>
                {enviando ? 'Finalizando…' : 'Confirmar'}
              </button>
            </div>
          </div>
        )}

        {acao === 'imprimir' && (
          <div className="detalhe-pedido__acao">
            <p className="cancelar__pergunta">Imprimir em qual impressora?</p>
            <div className="finalizar__acoes">
              {destinos.map((d) => (
                <button key={d.ilhaId ?? 'principal'} type="button" className="botao botao--contorno" disabled={enviando}
                  autoFocus={d.ilhaId == null}
                  onClick={() => executar(pdv.pedidos.reimprimir(pedido.id, d.ilhaId), {
                    mensagem: d.ilhaId == null ? 'Enviado para a impressora principal.' : `Enviado para a ilha ${d.nome}.`,
                  })}>
                  {d.ilhaId == null ? 'Principal (cupom completo)' : `Ilha ${d.nome}`}
                </button>
              ))}
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando}>Voltar</button>
            </div>
          </div>
        )}

        {acao === 'nfce' && (
          <div className="detalhe-pedido__acao">
            <label className="campo">
              <span>Chave da NFC-e (44 números)</span>
              <input
                className="detalhe-pedido__nfce"
                inputMode="numeric"
                autoFocus
                value={chave}
                placeholder="Digite ou leia o código de barras da nota"
                onChange={(e) => setChave(formatarChaveNfce(e.target.value))}
                onKeyDown={(e) => e.key === 'Enter' && salvarNfce()}
              />
            </label>
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando}>Voltar</button>
              {pedido.chaveNfce && (
                <button type="button" className="botao botao--contorno" onClick={() => salvarNfce(true)} disabled={enviando}>Apagar chave</button>
              )}
              <button type="button" className="botao" onClick={() => salvarNfce()} disabled={enviando}>
                {enviando ? 'Salvando…' : 'Salvar chave'}
              </button>
            </div>
          </div>
        )}

        {acao === 'chamarTaaki' && previaTaaki && (
          <div className="detalhe-pedido__acao cancelar">
            {previaTaaki.precisaCiencia && (
              <p className="faixa-maquininha" role="alert">
                {previaTaaki.aviso}
              </p>
            )}
            <p className="cancelar__pergunta">
              {`Chamar um entregador do Taaki para o pedido #${pedido.numeroDia}? ${textoDoDevido(previaTaaki.taxaTaakiCentavos)}`}
            </p>
            {!previaTaaki.entregadoresDisponiveis && (
              <p className="texto-suave">
                Nenhum entregador do Taaki disponível agora: o pedido fica chamando até alguém aceitar. Para desistir, use "Entregar com motoboy da loja".
              </p>
            )}
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando} autoFocus>Não</button>
              <button type="button" className="botao" disabled={enviando}
                onClick={() => executar(pdv.pedidos.chamarTaaki(pedido.id, previaTaaki.precisaCiencia), { mensagem: 'Chamando os entregadores do Taaki.' })}>
                {enviando ? 'Chamando…' : previaTaaki.precisaCiencia ? 'Confirmo: chamar o entregador Taaki' : 'Sim, chamar o entregador Taaki'}
              </button>
            </div>
          </div>
        )}

        {acao === 'entregaLoja' && (
          <div className="detalhe-pedido__acao cancelar">
            <p className="cancelar__pergunta">
              {`Entregar o pedido #${pedido.numeroDia} com o motoboy da loja? O chamado sai dos entregadores do Taaki, a taxa de entrega fica com a loja e vocês finalizam o pedido normalmente.`}
            </p>
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando} autoFocus>Não</button>
              <button type="button" className="botao" disabled={enviando}
                onClick={() => executar(pdv.pedidos.entregaLoja(pedido.id), { mensagem: 'Pedido com o motoboy da loja. Os entregadores do Taaki foram avisados.' })}>
                {enviando ? 'Registrando…' : 'Sim, motoboy da loja'}
              </button>
            </div>
          </div>
        )}

        {acao === 'devolver' && (
          <div className="detalhe-pedido__acao cancelar">
            <p className="cancelar__pergunta">
              {online || pedido.pagoEm
                ? `Confirmar que o pedido #${pedido.numeroDia} voltou porque o cliente não atendeu? Ele já foi pago: fica finalizado, sem estorno.`
                : `Confirmar que o pedido #${pedido.numeroDia} voltou porque o cliente não atendeu? Ele é cancelado (o estoque volta) e o cliente passa a pagar só online.`}
            </p>
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando} autoFocus>Não</button>
              <button type="button" className="botao botao--perigo" disabled={enviando}
                onClick={() => executar(pdv.pedidos.devolvido(pedido.id), { mensagem: 'Pedido devolvido. Entre em contato com o cliente.' })}>
                {enviando ? 'Registrando…' : 'Sim, pedido devolvido'}
              </button>
            </div>
          </div>
        )}

        {acao === 'cancelar' && (
          <div className="detalhe-pedido__acao cancelar">
            <p className="cancelar__pergunta">
              {online
                ? `Recusar o pedido #${pedido.numeroDia}? O valor volta ao cliente pelo Mercado Pago, o estoque volta e sai um cupom de cancelamento.`
                : `Cancelar o pedido #${pedido.numeroDia}? O estoque volta e sai um cupom de cancelamento.`}
              {!online && pedido.pagoEm && ' Ele já foi pago: devolva o valor ao cliente.'}
            </p>
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando} autoFocus>Não</button>
              <button type="button" className="botao botao--perigo" disabled={enviando}
                onClick={() => executar(pdv.pedidos.cancelar(pedido.id), { fechar: true })}>
                {enviando ? (online ? 'Recusando…' : 'Cancelando…') : online ? 'Sim, recusar' : 'Sim, cancelar'}
              </button>
            </div>
          </div>
        )}

        {aberto && !podeCancelar && !acao && <p className="texto-suave">Para cancelar, fale com o Taaki.</p>}
        {aberto && comEntregador && !acao && <p className="texto-suave">Quem finaliza a entrega é o entregador do Taaki.</p>}
        {erro && <p className="erro" role="alert">{erro}</p>}
        {aviso && <p className="pedido__reimpressao" role="status">{aviso}</p>}

        {acao === 'recusar' && (
          <div className="detalhe-pedido__acao cancelar">
            <fieldset className="painel__grupo">
              <legend>Motivo da recusa (o cliente vê)</legend>
              <div className="segmentado" role="radiogroup" aria-label="Motivo da recusa">
                {MOTIVOS_RECUSA.map((m) => (
                  <button key={m.valor} type="button" role="radio" aria-checked={motivo === m.valor}
                    className={`segmentado__opcao ${motivo === m.valor ? 'segmentado__opcao--ativa' : ''}`}
                    onClick={() => { setErro(''); setMotivo(m.valor); }}>
                    {m.rotulo}
                  </button>
                ))}
              </div>
            </fieldset>
            <p className="cancelar__pergunta">
              {online
                ? `Recusar o pedido #${pedido.numeroDia}? O valor volta ao cliente pelo Mercado Pago e o estoque volta.`
                : `Recusar o pedido #${pedido.numeroDia}? O estoque volta.`}
            </p>
            <div className="finalizar__acoes">
              <button type="button" className="botao botao--contorno" onClick={() => setAcao(null)} disabled={enviando} autoFocus>Não</button>
              <button type="button" className="botao botao--perigo" disabled={enviando}
                onClick={() => {
                  if (!motivo) {
                    setErro('Escolha o motivo da recusa');
                    return;
                  }
                  executar(pdv.pedidos.recusar(pedido.id, motivo), { fechar: true });
                }}>
                {enviando ? 'Recusando…' : 'Sim, recusar'}
              </button>
            </div>
          </div>
        )}

        {!acao && esperando && (
          <div className="detalhe-pedido__botoes">
            <button type="button" className="botao botao--contorno" disabled={enviando}
              onClick={() => { setErro(''); setMotivo(''); setAcao('recusar'); }}>
              Recusar pedido
            </button>
            <button type="button" className="botao" disabled={enviando}
              onClick={() => executar(pdv.pedidos.aceitar(pedido.id), { mensagem: 'Pedido aceito. A comanda foi para a impressora.' })}>
              Aceitar pedido
            </button>
          </div>
        )}

        {!acao && !esperando && (
          <div className="detalhe-pedido__botoes">
            <button type="button" className="botao botao--contorno" disabled={enviando}
              onClick={imprimir}>
              Imprimir
            </button>
            {pedido.status !== 'CANCELADO' && (
              <button type="button" className="botao botao--contorno" onClick={() => { setErro(''); setAcao('nfce'); }}>
                {pedido.chaveNfce ? 'NFC-e registrada' : 'Registrar NFC-e'}
              </button>
            )}
            {aberto && pedido.encomenda && (
              <button type="button" className="botao botao--contorno" onClick={() => setAcao('horario')}>Alterar horário</button>
            )}
            {aceite && (
              <button type="button" className="botao botao--contorno" onClick={() => setAcao('cancelar')}>
                Recusar (o cliente recebe o valor de volta)
              </button>
            )}
            {aberto && !aceite && podeCancelar && (
              <button type="button" className="botao botao--contorno" onClick={() => setAcao('cancelar')}>Cancelar pedido</button>
            )}
            {aberto && aceite && (
              <button type="button" className="botao" disabled={enviando}
                onClick={() => executar(pdv.pedidos.aceitar(pedido.id), { mensagem: 'Pedido aceito.' })}>
                Aceitar
              </button>
            )}
            {podeDevolver(pedido) && (
              <button type="button" className="botao botao--contorno" onClick={() => { setErro(''); setAcao('devolver'); }}>
                Pedido devolvido: cliente não atendeu
              </button>
            )}
            {aberto && !aceite && podeFinalizar(pedido) && (
              <button type="button" className="botao" onClick={() => setAcao('finalizar')}>{rotuloFinalizar(pedido)}</button>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
