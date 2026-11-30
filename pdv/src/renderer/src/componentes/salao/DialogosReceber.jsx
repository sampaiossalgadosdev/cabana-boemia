import { useEffect, useRef, useState } from 'react';
import { FORMAS_PAGAMENTO, NOME_PAGAMENTO, formatarPreco } from '../../lib/formatar.js';
import { avaliarRecebido } from '../../lib/receber.js';
import { PARTES_MAX, PARTES_MIN, dividirValor } from '@restaurante/shared/recebimento';

/** `<dialog>` modal que abre ao montar; o foco vai para o `[data-foco]`; Esc fecha (o dialog trata). */
function useDialogo() {
  const dialogo = useRef(null);
  useEffect(() => {
    dialogo.current?.showModal();
    dialogo.current?.querySelector('[data-foco]')?.focus();
  }, []);
  return dialogo;
}

/**
 * "Receber R$ X": a forma (Dinheiro já marcado) e, no dinheiro, o valor recebido para o troco
 * (opcional). Enter confirma.
 */
export function DialogoFormaRecebimento({ valorCentavos, aoConfirmar, aoFechar }) {
  const dialogo = useDialogo();
  const [forma, setForma] = useState('DINHEIRO');
  const [recebido, setRecebido] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const troco = avaliarRecebido(forma, recebido, valorCentavos);

  async function confirmar(e) {
    e?.preventDefault();
    if (troco.erro) {
      setErro(troco.erro);
      return;
    }
    setEnviando(true);
    setErro('');
    try {
      await aoConfirmar({ formaPagamento: forma, trocoParaCentavos: troco.trocoParaCentavos });
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel" onClose={(e) => e.target === e.currentTarget && aoFechar()} aria-labelledby="titulo-forma-recebimento">
      <form className="painel__corpo" onSubmit={confirmar}>
        <div className="painel__topo">
          <h2 id="titulo-forma-recebimento">Receber</h2>
          <strong className="fechar-conta__total">{formatarPreco(valorCentavos)}</strong>
        </div>
        <fieldset className="finalizar__formas" disabled={enviando}>
          <legend>Forma de pagamento</legend>
          {FORMAS_PAGAMENTO.map((f) => (
            <label key={f} className={`opcao ${forma === f ? 'opcao--marcada' : ''}`}>
              <input type="radio" name="forma-recebimento" value={f} checked={forma === f}
                onChange={() => {
                  setForma(f);
                  setErro('');
                }} />
              {NOME_PAGAMENTO[f]}
            </label>
          ))}
        </fieldset>
        {forma === 'DINHEIRO' && (
          <label className="campo">
            Valor recebido (para o troco)
            <input type="text" inputMode="decimal" value={recebido} disabled={enviando} placeholder="Opcional" data-foco
              onChange={(e) => {
                setRecebido(e.target.value);
                setErro('');
              }} />
            {troco.trocoCentavos != null && !troco.erro && (
              <span className="receber__troco">Troco: {formatarPreco(troco.trocoCentavos)}</span>
            )}
          </label>
        )}
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
          <button type="submit" className="botao botao--grande" disabled={enviando} {...(forma !== 'DINHEIRO' && { 'data-foco': true })}>
            {enviando ? 'Recebendo…' : 'Confirmar recebimento'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/**
 * "Dividir em N partes" (2 a 20) uma unidade: mostra a prévia dos valores (a última fica com a
 * diferença). Não mexe no estoque nem imprime nada. Enter confirma.
 */
export function DialogoDividir({ nome, valorCentavos, aoConfirmar, aoFechar }) {
  const dialogo = useDialogo();
  const [partes, setPartes] = useState(2);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const valores = dividirValor(valorCentavos, partes);
  const mudar = (n) => {
    setPartes(Math.max(PARTES_MIN, Math.min(PARTES_MAX, n)));
    setErro('');
  };

  async function confirmar(e) {
    e?.preventDefault();
    if (!valores) {
      setErro(`${formatarPreco(valorCentavos)} não dá para dividir em ${partes} partes`);
      return;
    }
    setEnviando(true);
    setErro('');
    try {
      await aoConfirmar(partes);
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel" onClose={(e) => e.target === e.currentTarget && aoFechar()} aria-labelledby="titulo-dividir">
      <form className="painel__corpo" onSubmit={confirmar}>
        <div className="painel__topo">
          <h2 id="titulo-dividir">Dividir {nome}</h2>
          <strong className="fechar-conta__total">{formatarPreco(valorCentavos)}</strong>
        </div>
        <div className="campo">
          <span id="rotulo-partes">Em quantas partes</span>
          <div className="contador" role="group" aria-labelledby="rotulo-partes">
            <button type="button" className="botao botao--contorno" disabled={enviando || partes <= PARTES_MIN}
              aria-label="Menos uma parte" onClick={() => mudar(partes - 1)}>−</button>
            <input type="number" min={PARTES_MIN} max={PARTES_MAX} value={partes} disabled={enviando} aria-labelledby="rotulo-partes"
              data-foco onChange={(e) => mudar(Number.parseInt(e.target.value, 10) || PARTES_MIN)} />
            <button type="button" className="botao botao--contorno" disabled={enviando || partes >= PARTES_MAX}
              aria-label="Mais uma parte" onClick={() => mudar(partes + 1)}>+</button>
          </div>
        </div>
        <p className="texto-suave">
          {valores ? `Cada parte: ${valores.map(formatarPreco).join(' + ')}` : 'Valor pequeno demais para tantas partes.'}
        </p>
        <p className="texto-suave">Não muda o estoque nem imprime nada na cozinha. Cada parte pode ser recebida separada.</p>
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
          <button type="submit" className="botao botao--grande" disabled={enviando}>
            {enviando ? 'Dividindo…' : `Dividir em ${partes}`}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** Opção da loja "perguntar": imprime o ticket da conta ao finalizar? "Imprimir" já vem focado. */
export function DialogoTicketConta({ aoResponder, aoFechar }) {
  const dialogo = useDialogo();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  async function responder(imprimir) {
    setEnviando(true);
    setErro('');
    try {
      await aoResponder(imprimir);
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel" onClose={(e) => e.target === e.currentTarget && aoFechar()} aria-labelledby="titulo-ticket-conta">
      <div className="painel__corpo">
        <h2 id="titulo-ticket-conta">Imprimir o ticket da conta?</h2>
        <p className="texto-suave">Com os itens, os pagamentos por forma e o total.</p>
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => responder(false)}>
            Não imprimir
          </button>
          <button type="button" className="botao botao--grande" disabled={enviando} onClick={() => responder(true)} data-foco>
            {enviando ? 'Finalizando…' : 'Imprimir'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
