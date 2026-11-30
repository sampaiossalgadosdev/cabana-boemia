import { useState } from 'react';
import { mudarAdicional, quantidadeDoAdicional, valorDaLinha } from '@restaurante/shared/adicionais';
import { QUANTIDADE_MAX, filtrarProdutos, formatarDinheiro } from '../lib/sacola.js';
import { FaixaPdv } from './FaixaPdv.jsx';

/**
 * Escolher itens: busca (nome ou código), categorias e os produtos do turno em botões grandes.
 * Prato por peso não aparece (só no balcão). Esgotado fica desabilitado.
 */
export function Catalogo({ app, aoFechar, aoAdicionar }) {
  const { cardapio, acoes } = app;
  const [busca, setBusca] = useState('');
  const [categoriaId, setCategoriaId] = useState(null);
  const [produto, setProduto] = useState(null);
  const [trocandoTurno, setTrocandoTurno] = useState(false);

  const categorias = cardapio?.categorias ?? [];
  const atual = categorias.find((c) => c.id === categoriaId) ?? categorias[0];
  const lista = busca.trim() ? filtrarProdutos(categorias, busca) : atual?.produtos ?? [];

  async function trocarTurno(id) {
    setTrocandoTurno(true);
    try {
      await acoes.carregarCardapio(id);
      setCategoriaId(null);
    } catch (err) {
      acoes.avisar(err.status == null ? 'Sem conexão para trocar o turno.' : err.message);
    } finally {
      setTrocandoTurno(false);
    }
  }

  return (
    <div className="catalogo" role="dialog" aria-modal="true" aria-label="Adicionar itens">
      <header className="catalogo__topo">
        <FaixaPdv mostrar={app.pdvDesconectado} />
        <button type="button" className="cabecalho__voltar" onClick={aoFechar} aria-label="Voltar à comanda">
          ←
        </button>
        <input
          className="entrada entrada--busca"
          type="search"
          placeholder="Buscar pelo nome ou código"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          aria-label="Buscar produto"
        />
      </header>
      {(cardapio?.turnos?.length ?? 0) > 1 && (
        <div className="abas" role="tablist" aria-label="Turno">
          {cardapio.turnos.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === cardapio.turno?.id}
              className="aba"
              disabled={trocandoTurno}
              onClick={() => trocarTurno(t.id)}
            >
              {t.nome}
            </button>
          ))}
        </div>
      )}
      {!busca.trim() && (
        <div className="abas" role="tablist" aria-label="Categoria">
          {categorias.map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={c.id === atual?.id} className="aba" onClick={() => setCategoriaId(c.id)}>
              {c.nome}
            </button>
          ))}
        </div>
      )}
      {!cardapio && <p className="vazio">Sem cardápio neste celular ainda. Conecte-se à internet uma vez para baixar.</p>}
      <ul className="produtos">
        {lista.map((p) => (
          <li key={p.id}>
            <button type="button" className="produto" disabled={p.esgotado} onClick={() => setProduto(p)}>
              <span className="produto__nome">{p.nome}</span>
              <span className="produto__preco">{p.esgotado ? 'Esgotado' : formatarDinheiro(p.precoCentavos)}</span>
              {!p.esgotado && p.saldo != null && p.saldo <= 5 && <span className="produto__saldo">restam {p.saldo}</span>}
            </button>
          </li>
        ))}
      </ul>
      {busca.trim() && !lista.length && <p className="vazio">Nenhum produto com essa busca.</p>}
      {produto && (
        <DialogoItem
          produto={produto}
          aoFechar={() => setProduto(null)}
          aoConfirmar={(item) => {
            aoAdicionar(item);
            setProduto(null);
            setBusca('');
          }}
        />
      )}
    </div>
  );
}

/** Quantidade, adicionais (− e +) e observação do item; o total é prévia (o oficial é o do servidor). */
function DialogoItem({ produto, aoFechar, aoConfirmar }) {
  const [quantidade, setQuantidade] = useState(1);
  const [adicionais, setAdicionais] = useState([]);
  const [observacao, setObservacao] = useState('');
  const limite = Math.min(QUANTIDADE_MAX, produto.saldo ?? QUANTIDADE_MAX);

  return (
    <div className="folha" role="dialog" aria-modal="true" aria-labelledby="titulo-item">
      <div className="folha__corpo">
        <h2 id="titulo-item" className="titulo">
          {produto.nome}
        </h2>
        {produto.descricao && <p className="texto-ajuda">{produto.descricao}</p>}
        <div className="linha-qtd">
          <span className="campo__rotulo">Quantidade</span>
          <span className="contador contador--grande">
            <button type="button" className="contador__botao" aria-label="Menos" disabled={quantidade <= 1} onClick={() => setQuantidade((q) => q - 1)}>
              −
            </button>
            <span className="contador__valor">{quantidade}</span>
            <button type="button" className="contador__botao" aria-label="Mais" disabled={quantidade >= limite} onClick={() => setQuantidade((q) => q + 1)}>
              +
            </button>
          </span>
        </div>
        {produto.adicionais?.length > 0 && (
          <div className="adicionais">
            <span className="campo__rotulo">Adicionais (por unidade)</span>
            {produto.adicionais.map((a) => {
              const q = quantidadeDoAdicional(adicionais, a.id);
              return (
                <div key={a.id} className="adicional">
                  <span className="adicional__nome">
                    {a.nome} <small>{a.precoCentavos ? `+ ${formatarDinheiro(a.precoCentavos)}` : 'Grátis'}</small>
                  </span>
                  <span className="contador">
                    <button type="button" className="contador__botao" aria-label={`Menos ${a.nome}`} disabled={!q} onClick={() => setAdicionais((l) => mudarAdicional(l, a, -1))}>
                      −
                    </button>
                    <span className="contador__valor">{q}</span>
                    <button type="button" className="contador__botao" aria-label={`Mais ${a.nome}`} onClick={() => setAdicionais((l) => mudarAdicional(l, a, 1))}>
                      +
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
        <label className="campo">
          <span className="campo__rotulo">Observação</span>
          <input className="entrada" maxLength={140} placeholder="Ex.: sem cebola" value={observacao} onChange={(e) => setObservacao(e.target.value)} />
        </label>
        <div className="folha__botoes">
          <button type="button" className="botao botao--grande" onClick={aoFechar}>
            Cancelar
          </button>
          <button
            type="button"
            className="botao botao--primario botao--grande"
            onClick={() =>
              aoConfirmar({
                produtoId: produto.id,
                nome: produto.nome,
                precoCentavos: produto.precoCentavos,
                quantidade,
                observacao,
                adicionais,
              })
            }
          >
            Pôr na sacola · {formatarDinheiro(valorDaLinha(produto.precoCentavos, quantidade, adicionais))}
          </button>
        </div>
      </div>
    </div>
  );
}
