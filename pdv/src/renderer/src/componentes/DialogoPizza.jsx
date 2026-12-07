import { useEffect, useMemo, useRef, useState } from 'react';
import { ehMontar, fracao, podeEscolherSabor, textoDosSabores, tipoTravado } from '@restaurante/shared/pizza';
import { formatarPreco } from '../lib/formatar.js';
import { alternarSabor, filtrarSabores, pizzaDaEscolha, saboresDoCardapio, situacaoDaEscolha } from '../lib/pizza.js';

const NOME_ABA = { SALGADA: 'Salgadas', DOCE: 'Doces' };
const QTD_MAX = 20;

/**
 * Pizza no PDV (novo pedido e comanda do salão): tamanho (obrigatório), sabores (no "Monte sua
 * pizza": de 1 até o máximo do tamanho, sem misturar doce com salgado; no sabor tocado, só ele),
 * borda (opcional, com o preço do tamanho), quantidade e observação. O preço é prévia: a API
 * cobra o do banco. Enter confirma quando a pizza está pronta; Esc fecha.
 * @param {{ produto: object, cardapio: { categorias: object[], pizzaria: object | null },
 *   aoConfirmar: (dados: { escolha: object, quantidade: number, observacao: string }) => Promise<void> | void,
 *   aoFechar: () => void }} props
 */
export function DialogoPizza({ produto, cardapio, aoConfirmar, aoFechar }) {
  const dialogo = useRef(null);
  useEffect(() => {
    dialogo.current?.showModal();
    dialogo.current?.querySelector('[data-foco]')?.focus();
  }, []);

  const montar = ehMontar(produto);
  const tamanhos = cardapio?.pizzaria?.tamanhos ?? [];
  const bordas = cardapio?.pizzaria?.bordas ?? [];
  const todos = useMemo(() => saboresDoCardapio(cardapio?.categorias ?? []), [cardapio]);
  const [tamanho, setTamanho] = useState(null);
  const [sabores, setSabores] = useState(montar ? [] : [produto]);
  const [borda, setBorda] = useState(null);
  const [aba, setAba] = useState('SALGADA');
  const [busca, setBusca] = useState('');
  const [quantidade, setQuantidade] = useState(1);
  const [observacao, setObservacao] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  const travado = tipoTravado(sabores);
  const situacao = situacaoDaEscolha({ tamanho, sabores, borda });
  const lista = montar ? filtrarSabores(todos[aba], busca) : [];
  const f = fracao(sabores.length);

  async function confirmar(e) {
    e?.preventDefault();
    if (!situacao.pronta || enviando) return;
    setEnviando(true);
    setErro('');
    try {
      await aoConfirmar({ escolha: pizzaDaEscolha({ tamanho, sabores, borda }), quantidade, observacao: observacao.trim() });
      dialogo.current?.close();
    } catch (err) {
      setErro(err.message);
      setEnviando(false);
    }
  }

  return (
    <dialog ref={dialogo} className="painel dialogo-pizza" onClose={aoFechar} aria-labelledby="titulo-pizza">
      <form className="painel__corpo" onSubmit={confirmar}>
        <div className="painel__topo">
          <h2 id="titulo-pizza">{montar ? 'Monte a pizza' : `Pizza · ${produto.nome}`}</h2>
        </div>

        {/* Tamanho: faixa com a largura toda (cabe na tela do balcão, 1366×768, sem rolar). */}
        <fieldset className="dialogo-pizza__grupo">
          <legend>Tamanho (obrigatório)</legend>
          <div className="dialogo-pizza__tamanhos">
            {tamanhos.map((t, i) => {
              const cabe = sabores.length <= t.maxSabores;
              return (
                <button key={t.id} type="button" className={`opcao-pizza ${tamanho?.id === t.id ? 'opcao-pizza--marcada' : ''}`}
                  aria-pressed={tamanho?.id === t.id} disabled={enviando || !cabe} data-foco={i === 0 || undefined}
                  title={cabe ? undefined : 'Tire sabores para escolher este tamanho'}
                  onClick={() => setTamanho(t)}>
                  <span className="opcao-pizza__nome">{t.nome}</span>
                  <span className="opcao-pizza__detalhe">
                    {t.fatias} fatias{montar ? ` · ${textoDosSabores(t.maxSabores).toLowerCase()}` : ''}
                  </span>
                  <span className="opcao-pizza__preco">{formatarPreco(t.precoCentavos)}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className={`dialogo-pizza__colunas ${montar ? '' : 'dialogo-pizza__colunas--uma'}`}>
          <div className="dialogo-pizza__coluna">
            {bordas.length > 0 && (
              <fieldset className="dialogo-pizza__grupo">
                <legend>Borda (opcional){tamanho ? ` · ${tamanho.bordaPrecoCentavos ? `+ ${formatarPreco(tamanho.bordaPrecoCentavos)}` : 'grátis'}` : ''}</legend>
                {!tamanho && <p className="texto-suave">Escolha o tamanho para ver o preço da borda.</p>}
                <div className="dialogo-pizza__opcoes dialogo-pizza__opcoes--bordas">
                  <button type="button" className={`opcao-pizza opcao-pizza--curta ${borda == null ? 'opcao-pizza--marcada' : ''}`}
                    aria-pressed={borda == null} disabled={enviando || !tamanho} onClick={() => setBorda(null)}>
                    Sem borda
                  </button>
                  {bordas.map((b) => (
                    <button key={b.id} type="button" className={`opcao-pizza opcao-pizza--curta ${borda?.id === b.id ? 'opcao-pizza--marcada' : ''}`}
                      aria-pressed={borda?.id === b.id} disabled={enviando || !tamanho} onClick={() => setBorda(b)}>
                      {b.nome}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}
          </div>

          {montar && (
            <div className="dialogo-pizza__coluna">
              <fieldset className="dialogo-pizza__grupo">
                <legend>
                  Sabores {tamanho ? `(${sabores.length} de ${tamanho.maxSabores})` : '· escolha o tamanho primeiro'}
                </legend>
                {sabores.length > 0 && (
                  <ul className="dialogo-pizza__escolhidos" aria-label="Sabores escolhidos">
                    {sabores.map((s) => (
                      <li key={s.id}>
                        <button type="button" className="selo dialogo-pizza__chip" disabled={enviando}
                          onClick={() => setSabores((l) => l.filter((x) => x.id !== s.id))} aria-label={`Tirar ${s.nome}`}>
                          {f ? `${f} ` : ''}{s.nome} ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="dialogo-pizza__abas" role="tablist">
                  {['SALGADA', 'DOCE'].map((tipo) => {
                    const bloqueada = travado != null && travado !== tipo;
                    return (
                      <button key={tipo} type="button" role="tab" aria-selected={aba === tipo}
                        className={`aba ${aba === tipo ? 'aba--ativa' : ''}`} disabled={bloqueada || !todos[tipo].length}
                        onClick={() => setAba(tipo)}>
                        {NOME_ABA[tipo]} ({todos[tipo].length})
                      </button>
                    );
                  })}
                </div>
                {travado && (
                  <p className="texto-suave">Não dá para misturar doce com salgado: tire os sabores {travado === 'DOCE' ? 'doces' : 'salgados'} para trocar.</p>
                )}
                <input className="dialogo-pizza__entrada dialogo-pizza__busca" placeholder="Buscar sabor pelo nome ou número" value={busca}
                  aria-label="Buscar sabor" onChange={(e) => setBusca(e.target.value)} />
                <div className="dialogo-pizza__sabores">
                  {lista.map((s) => {
                    const marcado = sabores.some((x) => x.id === s.id);
                    const pode = marcado || podeEscolherSabor(sabores, s, tamanho?.maxSabores ?? null).ok;
                    return (
                      <button key={s.id} type="button" className={`opcao-pizza opcao-pizza--sabor ${marcado ? 'opcao-pizza--marcada' : ''}`}
                        aria-pressed={marcado} disabled={enviando || !tamanho || !pode} title={s.descricao || undefined}
                        onClick={() => setSabores((l) => alternarSabor(l, s, tamanho?.maxSabores ?? null))}>
                        {s.nome}
                      </button>
                    );
                  })}
                  {!lista.length && <p className="texto-suave">Nenhum sabor encontrado.</p>}
                </div>
              </fieldset>
            </div>
          )}
        </div>

        {(situacao.falta || erro) && (
          <p className={erro ? 'erro' : 'texto-suave'} role={erro ? 'alert' : 'status'}>
            {erro || situacao.falta}
          </p>
        )}
        {/* Rodapé numa linha só (quantidade, observação, preço e os botões): cabe em 1366×768. */}
        <div className="dialogo-pizza__rodape">
          <div className="campo-numero" role="group" aria-label="Quantidade">
            <button type="button" className="botao botao--contorno botao--pequeno" aria-label="Menos uma"
              disabled={enviando || quantidade <= 1} onClick={() => setQuantidade((q) => Math.max(1, q - 1))}>−</button>
            <output className="lista-adicionais__qtd" aria-live="polite">{quantidade}</output>
            <button type="button" className="botao botao--contorno botao--pequeno" aria-label="Mais uma"
              disabled={enviando || quantidade >= QTD_MAX} onClick={() => setQuantidade((q) => Math.min(QTD_MAX, q + 1))}>+</button>
          </div>
          <input className="dialogo-pizza__entrada dialogo-pizza__obs" placeholder="Observação (ex.: sem cebola)" maxLength={140}
            value={observacao} aria-label="Observação" onChange={(e) => setObservacao(e.target.value)} />
          <span className="dialogo-pizza__preco">
            {situacao.precoCentavos != null ? formatarPreco(situacao.precoCentavos * quantidade) : '—'}
          </span>
          <button type="button" className="botao botao--contorno" disabled={enviando} onClick={() => dialogo.current?.close()}>
            Voltar
          </button>
          <button type="submit" className="botao" disabled={!situacao.pronta || enviando}>
            {enviando ? 'Lançando…' : 'Confirmar pizza'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
