import { useEffect, useRef, useState } from 'react';
import { formatarPeso } from '../../lib/formatar.js';
import { QUANTIDADE_MAX_LINHA, idsDasUnidades, lerInteiro } from '../../lib/salao.js';

export const OBSERVACAO_MAX = 140;

const nomeDaLinha = (l) => `${l.pesoGramas ? formatarPeso(l.pesoGramas) : `${l.quantidade}×`} ${l.nome}`;

/**
 * `<dialog>` modal que abre ao montar; Esc fecha (o próprio dialog trata).
 * O foco vai para o campo marcado com `data-foco` (o autoFocus do React roda
 * antes do showModal e o dialog fechado não aceita foco).
 */
function useDialogo() {
  const dialogo = useRef(null);
  useEffect(() => {
    dialogo.current?.showModal();
    dialogo.current?.querySelector('[data-foco]')?.focus();
  }, []);
  return dialogo;
}

/** Campo numérico com − e + (sem tela touch: também aceita digitar e ↑ ↓). */
function CampoNumero({ id, rotulo, valor, aoMudar, min, max, disabled, dica, focar = false }) {
  const n = Number.parseInt(valor, 10);
  const mudar = (passo) => aoMudar(String(Math.min(max, Math.max(min, (Number.isInteger(n) ? n : min) + passo))));
  return (
    <div className="campo">
      <label htmlFor={id}>{rotulo}</label>
      <div className="campo-numero">
        <button type="button" className="botao botao--contorno botao--pequeno" aria-label="Menos"
          disabled={disabled || n <= min} onClick={() => mudar(-1)}>−</button>
        <input id={id} inputMode="numeric" value={valor} disabled={disabled} data-foco={focar || undefined}
          onFocus={(e) => e.target.select()}
          onChange={(e) => aoMudar(e.target.value.replace(/\D/g, '').slice(0, 3))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              mudar(e.key === 'ArrowUp' ? 1 : -1);
            }
          }} />
        <button type="button" className="botao botao--contorno botao--pequeno" aria-label="Mais"
          disabled={disabled || n >= max} onClick={() => mudar(1)}>+</button>
      </div>
      {dica && <span className="texto-suave">{dica}</span>}
    </div>
  );
}

/**
 * Observação de uma linha da comanda. Linha com várias unidades pergunta em
 * quantas aplicar (padrão: todas); menos que o total = essas unidades saem
 * da linha e formam outra com a observação ("4 X-Burger, 1 sem cebola").
 * Vazia apaga.
 */
export function DialogoObservacao({ linha, itens, aoSalvar, aoFechar }) {
  const dialogo = useDialogo();
  const [texto, setTexto] = useState(linha.observacao ?? '');
  const [unidades, setUnidades] = useState(String(linha.quantidade));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const varias = !linha.pesoGramas && linha.quantidade > 1;
  const lidas = lerInteiro(unidades, { min: 1, max: linha.quantidade });
  const resto = lidas.valor != null ? linha.quantidade - lidas.valor : 0;

  async function salvar(e) {
    e?.preventDefault();
    if (varias && lidas.erro) {
      setErro(`Unidades: ${lidas.erro}`);
      return;
    }
    const itemIds = varias ? idsDasUnidades(linha, lidas.valor, itens) : linha.ids;
    setEnviando(true);
    setErro('');
    try {
      await aoSalvar({ itemIds, observacao: texto.trim() });
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel dialogo-item" onClose={aoFechar} aria-labelledby="titulo-obs-item">
      <form className="painel__corpo" onSubmit={salvar}>
        <div className="painel__topo">
          <h2 id="titulo-obs-item">Observação · {nomeDaLinha(linha)}</h2>
        </div>

        <label className="campo">
          <span>Observação (sai em destaque na conta)</span>
          <textarea rows={2} maxLength={OBSERVACAO_MAX} data-foco value={texto} disabled={enviando}
            placeholder="Ex.: sem cebola" onChange={(e) => setTexto(e.target.value.replace(/\n/g, ' '))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') salvar(e);
            }} />
          <span className="texto-suave dialogo-item__contador">{texto.length}/{OBSERVACAO_MAX}{texto.trim() ? '' : ' · vazia apaga a observação'}</span>
        </label>

        {varias && (
          <CampoNumero id="unidades-obs" rotulo="Aplicar em quantas unidades" valor={unidades} aoMudar={setUnidades}
            min={1} max={linha.quantidade} disabled={enviando}
            dica={resto > 0 ? `As outras ${resto} continuam na linha como estão.` : 'Em todas as unidades da linha.'} />
        )}

        {erro && <p className="erro" role="alert">{erro}</p>}

        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
          <button type="submit" className="botao" disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </dialog>
  );
}

/** Quantidade de uma linha (só por unidade): mais baixa o estoque, menos devolve. */
export function DialogoQuantidade({ linha, aoSalvar, aoFechar }) {
  const dialogo = useDialogo();
  const [valor, setValor] = useState(String(linha.quantidade));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const lida = lerInteiro(valor, { min: 1, max: QUANTIDADE_MAX_LINHA });

  async function salvar(e) {
    e?.preventDefault();
    if (lida.erro) {
      setErro(`Quantidade: ${lida.erro}`);
      return;
    }
    if (lida.valor === linha.quantidade) {
      dialogo.current?.close();
      return;
    }
    setEnviando(true);
    setErro('');
    try {
      await aoSalvar({ itemIds: linha.ids, quantidade: lida.valor });
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  const diferenca = lida.valor != null ? lida.valor - linha.quantidade : 0;
  const dica = diferenca > 0 ? `Lança mais ${diferenca} (baixa o estoque).`
    : diferenca < 0 ? `Tira ${-diferenca} (devolve o estoque).` : 'Sem mudança.';

  return (
    <dialog ref={dialogo} className="painel dialogo-item" onClose={aoFechar} aria-labelledby="titulo-qtd-item">
      <form className="painel__corpo" onSubmit={salvar}>
        <div className="painel__topo">
          <h2 id="titulo-qtd-item">Quantidade · {linha.nome}</h2>
        </div>
        <CampoNumero id="quantidade-linha" rotulo={`Quantidade (agora ${linha.quantidade})`} valor={valor} aoMudar={setValor}
          min={1} max={QUANTIDADE_MAX_LINHA} disabled={enviando} dica={dica} focar />
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
          <button type="submit" className="botao" disabled={enviando}>{enviando ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </dialog>
  );
}
