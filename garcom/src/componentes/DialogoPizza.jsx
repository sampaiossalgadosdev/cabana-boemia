import { useMemo, useState } from 'react';
import { ehMontar, fracao, podeEscolherSabor, textoDosSabores, tipoTravado } from '@restaurante/shared/pizza';
import { QUANTIDADE_MAX, formatarDinheiro } from '../lib/sacola.js';
import { alternarSabor, filtrarSabores, pizzaDaEscolha, saboresDoCardapio, situacaoDaEscolha } from '../lib/pizza.js';

const NOME_ABA = { SALGADA: 'Salgadas', DOCE: 'Doces' };

/**
 * Pizza no site do garçom, com as regras do PDV: tamanho (obrigatório), sabores (no "Monte sua
 * pizza": de 1 até o máximo do tamanho, sem misturar doce com salgado; no sabor tocado, só ele),
 * borda (opcional, com o preço daquele tamanho), quantidade e observação. O preço é prévia: a API
 * cobra o do banco. Os sabores vêm do cardápio carregado (o turno na tela), como no PDV. No celular
 * os sabores ficam por último (a lista é comprida): tamanho, borda, quantidade e observação antes.
 * @param {{ produto: object, cardapio: { categorias: object[], pizzaria: object | null },
 *   aoConfirmar: (item: object) => void, aoFechar: () => void }} props
 */
export function DialogoPizza({ produto, cardapio, aoConfirmar, aoFechar }) {
  const montar = ehMontar(produto);
  const tamanhos = cardapio?.pizzaria?.tamanhos ?? [];
  const bordas = cardapio?.pizzaria?.bordas ?? [];
  const todos = useMemo(() => saboresDoCardapio(cardapio?.categorias ?? []), [cardapio]);
  const [tamanho, setTamanho] = useState(null);
  const [sabores, setSabores] = useState(montar ? [] : [produto]);
  const [borda, setBorda] = useState(null);
  const [aba, setAba] = useState(todos.SALGADA.length || !todos.DOCE.length ? 'SALGADA' : 'DOCE');
  const [busca, setBusca] = useState('');
  const [quantidade, setQuantidade] = useState(1);
  const [observacao, setObservacao] = useState('');

  const travado = tipoTravado(sabores);
  const situacao = situacaoDaEscolha({ tamanho, sabores, borda });
  const lista = montar ? filtrarSabores(todos[aba], busca) : [];
  const f = fracao(sabores.length);

  function confirmar() {
    if (!situacao.pronta) return;
    aoConfirmar({ ...pizzaDaEscolha(produto, { tamanho, sabores, borda }), quantidade, observacao });
  }

  return (
    <div className="folha" role="dialog" aria-modal="true" aria-labelledby="titulo-pizza">
      <div className="folha__corpo folha__corpo--pizza">
        <h2 id="titulo-pizza" className="titulo">
          {montar ? 'Monte a pizza' : `Pizza · ${produto.nome}`}
        </h2>
        {!montar && produto.descricao && <p className="texto-ajuda">{produto.descricao}</p>}
        {!tamanhos.length && <p className="erro">A loja está sem tamanho de pizza ativo. Fale com o balcão.</p>}

        <fieldset className="grupo-pizza">
          <legend className="campo__rotulo">Tamanho (obrigatório)</legend>
          <div className="opcoes-pizza opcoes-pizza--tamanhos">
            {tamanhos.map((t) => {
              const cabe = sabores.length <= t.maxSabores;
              const marcado = tamanho?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`opcao-pizza${marcado ? ' opcao-pizza--marcada' : ''}`}
                  aria-pressed={marcado}
                  disabled={!cabe}
                  title={cabe ? undefined : 'Tire sabores para escolher este tamanho'}
                  onClick={() => setTamanho(t)}
                >
                  <span className="opcao-pizza__nome">{t.nome}</span>
                  <span className="opcao-pizza__detalhe">
                    {t.fatias} {t.fatias === 1 ? 'fatia' : 'fatias'}
                    {montar ? ` · ${textoDosSabores(t.maxSabores).toLowerCase()}` : ''}
                  </span>
                  <span className="opcao-pizza__preco">{formatarDinheiro(t.precoCentavos)}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {bordas.length > 0 && (
          <fieldset className="grupo-pizza">
            <legend className="campo__rotulo">
              Borda (opcional)
              {tamanho ? ` · ${tamanho.bordaPrecoCentavos ? `+ ${formatarDinheiro(tamanho.bordaPrecoCentavos)}` : 'grátis'}` : ''}
            </legend>
            {!tamanho && <p className="texto-ajuda">Escolha o tamanho para ver o preço da borda.</p>}
            <div className="opcoes-pizza opcoes-pizza--bordas">
              <button
                type="button"
                className={`opcao-pizza opcao-pizza--curta${borda == null ? ' opcao-pizza--marcada' : ''}`}
                aria-pressed={borda == null}
                disabled={!tamanho}
                onClick={() => setBorda(null)}
              >
                Sem borda
              </button>
              {bordas.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className={`opcao-pizza opcao-pizza--curta${borda?.id === b.id ? ' opcao-pizza--marcada' : ''}`}
                  aria-pressed={borda?.id === b.id}
                  disabled={!tamanho}
                  onClick={() => setBorda(b)}
                >
                  {b.nome}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        <div className="linha-qtd">
          <span className="campo__rotulo">Quantidade</span>
          <span className="contador contador--grande">
            <button type="button" className="contador__botao" aria-label="Menos" disabled={quantidade <= 1} onClick={() => setQuantidade((q) => q - 1)}>
              −
            </button>
            <span className="contador__valor">{quantidade}</span>
            <button type="button" className="contador__botao" aria-label="Mais" disabled={quantidade >= QUANTIDADE_MAX} onClick={() => setQuantidade((q) => q + 1)}>
              +
            </button>
          </span>
        </div>
        <label className="campo">
          <span className="campo__rotulo">Observação</span>
          <input className="entrada" maxLength={140} placeholder="Ex.: sem cebola" value={observacao} onChange={(e) => setObservacao(e.target.value)} />
        </label>

        {montar && (
          <fieldset className="grupo-pizza">
            <legend className="campo__rotulo">
              Sabores {tamanho ? `(${sabores.length} de ${tamanho.maxSabores})` : '· escolha o tamanho primeiro'}
            </legend>
            {sabores.length > 0 && (
              <ul className="chips-pizza" aria-label="Sabores escolhidos">
                {sabores.map((s) => (
                  <li key={s.id}>
                    <button type="button" className="chip-pizza" aria-label={`Tirar ${s.nome}`} onClick={() => setSabores((l) => l.filter((x) => x.id !== s.id))}>
                      {f ? `${f} ` : ''}
                      {s.nome} ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="abas" role="tablist" aria-label="Tipo de sabor">
              {['SALGADA', 'DOCE'].map((tipo) => {
                const bloqueada = travado != null && travado !== tipo;
                return (
                  <button
                    key={tipo}
                    type="button"
                    role="tab"
                    aria-selected={aba === tipo}
                    className="aba"
                    disabled={bloqueada || !todos[tipo].length}
                    onClick={() => setAba(tipo)}
                  >
                    {NOME_ABA[tipo]} ({todos[tipo].length})
                  </button>
                );
              })}
            </div>
            {travado && (
              <p className="texto-ajuda">
                Não dá para misturar doce com salgado: tire os sabores {travado === 'DOCE' ? 'doces' : 'salgados'} para trocar.
              </p>
            )}
            <input
              className="entrada"
              type="search"
              placeholder="Buscar sabor pelo nome ou número"
              value={busca}
              aria-label="Buscar sabor"
              onChange={(e) => setBusca(e.target.value)}
            />
            <div className="opcoes-pizza opcoes-pizza--sabores">
              {lista.map((s) => {
                const marcado = sabores.some((x) => x.id === s.id);
                const pode = marcado || podeEscolherSabor(sabores, s, tamanho?.maxSabores ?? null).ok;
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={`opcao-pizza opcao-pizza--sabor${marcado ? ' opcao-pizza--marcada' : ''}`}
                    aria-pressed={marcado}
                    disabled={!tamanho || !pode}
                    onClick={() => setSabores((l) => alternarSabor(l, s, tamanho?.maxSabores ?? null))}
                  >
                    <span className="opcao-pizza__nome">{s.nome}</span>
                    {s.descricao && <span className="opcao-pizza__detalhe">{s.descricao}</span>}
                  </button>
                );
              })}
              {!lista.length && <p className="vazio">Nenhum sabor encontrado.</p>}
            </div>
          </fieldset>
        )}

        <div className="folha__botoes folha__botoes--fixos">
          {situacao.falta && (
            <p className="folha__falta" role="status">
              {situacao.falta}
            </p>
          )}
          <button type="button" className="botao botao--grande" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="button" className="botao botao--primario botao--grande" disabled={!situacao.pronta} onClick={confirmar}>
            {situacao.pronta ? `Pôr na sacola · ${formatarDinheiro(situacao.precoCentavos * quantidade)}` : 'Pôr na sacola'}
          </button>
        </div>
      </div>
    </div>
  );
}
