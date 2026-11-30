import { useEffect, useRef, useState } from 'react';
import { formatarPeso, formatarPreco } from '../../lib/formatar.js';
import {
  ADICIONAIS_POR_ITEM_MAX,
  QUANTIDADE_ADICIONAL_MAX,
  mudarAdicional,
  quantidadeDoAdicional,
  valorDaUnidade,
} from '@restaurante/shared/adicionais';
import { QUANTIDADE_MAX_LINHA, idsDasUnidades, lerInteiro, perguntaDoEnvio, rotuloDoDocumento } from '../../lib/salao.js';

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

/**
 * Sair da comanda (Esc) com itens que ainda não foram para a cozinha. "Enviar" já vem
 * selecionado (Enter confirma); Esc fecha o diálogo e continua na comanda.
 */
export function DialogoEnviarCozinha({ quantidade, aoEnviar, aoSairSemEnviar, aoFechar }) {
  const dialogo = useDialogo();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  async function enviar() {
    setEnviando(true);
    setErro('');
    try {
      await aoEnviar();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel" onClose={aoFechar} aria-labelledby="titulo-enviar-cozinha">
      <div className="painel__corpo">
        <h2 id="titulo-enviar-cozinha">{perguntaDoEnvio(quantidade)}</h2>
        <p className="texto-suave">Eles ainda não foram impressos na cozinha.</p>
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Continuar na comanda
          </button>
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={aoSairSemEnviar}>
            Sair sem enviar
          </button>
          <button type="button" className="botao botao--grande" disabled={enviando} onClick={enviar} data-foco>
            {enviando ? 'Enviando…' : 'Enviar'}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * "Reimprimir" da comanda com mais de um documento: escolhe qual (as ordens de produção de cada
 * envio e ilha e, quando existir, a conta). O primeiro já vem focado; Esc ou "Voltar" fecha.
 */
export function DialogoReimprimir({ documentos, aoEscolher, aoFechar }) {
  const dialogo = useDialogo();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  async function escolher(doc) {
    setEnviando(true);
    setErro('');
    try {
      await aoEscolher(doc);
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel" onClose={aoFechar} aria-labelledby="titulo-reimprimir">
      <div className="painel__corpo">
        <h2 id="titulo-reimprimir">Reimprimir qual documento?</h2>
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="reimprimir__lista">
          {documentos.map((d, i) => (
            <button key={d.trabalhoId} type="button" className="botao botao--contorno botao--largo" disabled={enviando}
              data-foco={i === 0 || undefined} onClick={() => escolher(d)}>
              {rotuloDoDocumento(d)}
            </button>
          ))}
        </div>
        <div className="painel__acoes">
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
        </div>
      </div>
    </dialog>
  );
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

/**
 * Adicionais de uma linha (salão e delivery): − e + em cada adicional do
 * produto (0 a 10 por unidade; até 20 diferentes), com a prévia do valor de
 * cada unidade. No salão (`itens` da comanda), linha com várias unidades
 * pergunta em quantas aplicar: menos que o total separa essas unidades numa
 * linha própria. O preço oficial é o da API.
 * @param {{ linha: object, opcoes: { id: number, nome: string, precoCentavos: number }[],
 *   itens?: object[] | null, aoSalvar: (dados: { itemIds?: number[], adicionais: object[] }) => Promise<void>, aoFechar: () => void }} props
 */
export function DialogoAdicionais({ linha, opcoes, itens = null, aoSalvar, aoFechar }) {
  const dialogo = useDialogo();
  const ofertas = new Set(opcoes.map((a) => a.id));
  const atuais = (linha.adicionais ?? []).map((a) => ({
    adicionalId: a.adicionalId,
    nome: a.nome,
    precoCentavos: a.precoCentavos ?? a.precoUnitarioCentavos ?? 0,
    quantidade: a.quantidade,
  }));
  const saiu = atuais.filter((a) => !ofertas.has(a.adicionalId));
  const [escolhidos, setEscolhidos] = useState(() => atuais.filter((a) => ofertas.has(a.adicionalId)));
  const [unidades, setUnidades] = useState(String(linha.quantidade));
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const varias = Boolean(itens) && linha.quantidade > 1;
  const lidas = lerInteiro(unidades, { min: 1, max: linha.quantidade });
  const resto = lidas.valor != null ? linha.quantidade - lidas.valor : 0;
  const cheio = escolhidos.length >= ADICIONAIS_POR_ITEM_MAX;
  const precoProduto = linha.precoUnitarioCentavos ?? linha.precoCentavos ?? 0;

  async function salvar(e) {
    e?.preventDefault();
    if (varias && lidas.erro) {
      setErro(`Unidades: ${lidas.erro}`);
      return;
    }
    setEnviando(true);
    setErro('');
    try {
      const itemIds = itens ? (varias ? idsDasUnidades(linha, lidas.valor, itens) : linha.ids) : undefined;
      await aoSalvar({ itemIds, adicionais: escolhidos });
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel dialogo-item" onClose={aoFechar} aria-labelledby="titulo-adicionais-item">
      <form className="painel__corpo" onSubmit={salvar}>
        <div className="painel__topo">
          <h2 id="titulo-adicionais-item">Adicionais · {nomeDaLinha(linha)}</h2>
        </div>
        <p className="texto-suave dialogo-item__dica">Quantidade de cada adicional em CADA unidade do item.</p>

        {opcoes.length === 0 && <p className="texto-suave">Este produto não tem adicionais disponíveis agora.</p>}
        <ul className="lista-adicionais">
          {opcoes.map((a, i) => {
            const q = quantidadeDoAdicional(escolhidos, a.id);
            return (
              <li key={a.id} className="lista-adicionais__linha">
                <span className="lista-adicionais__nome">{a.nome}</span>
                <span className="lista-adicionais__preco">{a.precoCentavos ? `+ ${formatarPreco(a.precoCentavos)}` : 'grátis'}</span>
                <div className="campo-numero" role="group" aria-label={`Quantidade de ${a.nome}`}>
                  <button type="button" className="botao botao--contorno botao--pequeno" aria-label={`Menos ${a.nome}`}
                    disabled={enviando || q === 0} onClick={() => setEscolhidos((l) => mudarAdicional(l, a, -1))}>−</button>
                  <output className="lista-adicionais__qtd" aria-live="polite">{q}</output>
                  <button type="button" className="botao botao--contorno botao--pequeno" aria-label={`Mais ${a.nome}`}
                    data-foco={i === 0 || undefined}
                    disabled={enviando || q >= QUANTIDADE_ADICIONAL_MAX || (cheio && q === 0)}
                    onClick={() => setEscolhidos((l) => mudarAdicional(l, a, +1))}>+</button>
                </div>
              </li>
            );
          })}
        </ul>
        {saiu.length > 0 && (
          <p className="aviso">Não está mais disponível e sai ao salvar: {saiu.map((a) => a.nome).join(', ')}.</p>
        )}

        {varias && (
          <CampoNumero id="unidades-adicionais" rotulo="Aplicar em quantas unidades" valor={unidades} aoMudar={setUnidades}
            min={1} max={linha.quantidade} disabled={enviando}
            dica={resto > 0 ? `As outras ${resto} continuam na linha como estão.` : 'Em todas as unidades da linha.'} />
        )}

        <p className="dialogo-item__previa">
          Cada unidade: <strong>{formatarPreco(valorDaUnidade(precoProduto, escolhidos))}</strong>
        </p>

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
