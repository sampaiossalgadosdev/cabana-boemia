import { useState } from 'react';
import { mudarAdicional, quantidadeDoAdicional, valorDaLinha } from '@restaurante/shared/adicionais';
import { textoDaFaixaDasOpcoes } from '@restaurante/shared/opcoes';
import { alternarEscolha, gruposPendentes, nomeComEscolhas, somaDasEscolhas, textoDaRegra } from '@restaurante/shared/escolhas';
import {
  QUANTIDADE_MAX,
  bloqueiosDaSacola,
  filtrarProdutos,
  formatarDinheiro,
  motivoDoBloqueio,
  textoEnviarCozinha,
  totalDaSacola,
  unidades,
} from '../lib/sacola.js';
import { ehMontar, ehPizza } from '@restaurante/shared/pizza';
import { faixaDaPizza } from '../lib/pizza.js';
import { DialogoPizza } from './DialogoPizza.jsx';
import { FaixaPdv } from './FaixaPdv.jsx';
import { ListaSacola } from './ListaSacola.jsx';

/**
 * Escolher itens: busca (nome ou código), categorias e os produtos do turno em botões grandes.
 * Prato por peso não aparece (só no balcão). Pizza abre a escolha de tamanho, sabores e borda (como no
 * PDV), com a faixa de preço dos tamanhos no botão. Esgotado fica desabilitado; bloqueado por insumo do dia
 * (o PDV ainda não informou o estoque) também, com o motivo, e volta sozinho com o cardápio novo.
 * Com a sacola cheia, rodapé fixo: o resumo (toque = revisar a sacola) e "Enviar à cozinha (N itens)",
 * que envia e volta para a comanda (lá aparece o resultado).
 */
export function Catalogo({ app, sacola = [], enviando = false, aoMudarSacola, aoFechar, aoAdicionar, aoEnviar }) {
  const { cardapio, acoes } = app;
  const [busca, setBusca] = useState('');
  const [categoriaId, setCategoriaId] = useState(null);
  const [produto, setProduto] = useState(null);
  const [trocandoTurno, setTrocandoTurno] = useState(false);
  const [revisando, setRevisando] = useState(false);
  const enviar = () => {
    document.activeElement?.blur?.();
    setRevisando(false);
    aoEnviar();
  };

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
    <div className={`catalogo${sacola.length ? ' catalogo--com-rodape' : ''}`} role="dialog" aria-modal="true" aria-label="Adicionar itens">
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
            <BotaoProduto produto={p} pizzaria={cardapio?.pizzaria} aoEscolher={() => setProduto(p)} />
          </li>
        ))}
      </ul>
      {busca.trim() && !lista.length && <p className="vazio">Nenhum produto com essa busca.</p>}
      {sacola.length > 0 && (
        <div className="rodape-fixo catalogo__rodape">
          <button type="button" className="catalogo__resumo" onClick={() => setRevisando(true)}>
            {unidades(sacola)} {unidades(sacola) === 1 ? 'item' : 'itens'} na sacola · {formatarDinheiro(totalDaSacola(sacola))} · <u>Revisar</u>
          </button>
          <button type="button" className="botao botao--primario botao--grande botao--largo" disabled={enviando} onClick={enviar}>
            {enviando ? 'Enviando…' : textoEnviarCozinha(unidades(sacola))}
          </button>
        </div>
      )}
      {revisando && sacola.length > 0 && (
        <div className="folha" role="dialog" aria-modal="true" aria-labelledby="titulo-revisar">
          <div className="folha__corpo">
            <h2 id="titulo-revisar" className="titulo">
              Sacola · {formatarDinheiro(totalDaSacola(sacola))}
            </h2>
            <ListaSacola
              sacola={sacola}
              comRemover
              bloqueios={bloqueiosDaSacola(sacola, cardapio)}
              aoMudar={(nova) => {
                aoMudarSacola(nova);
                if (!nova.length) setRevisando(false);
              }}
            />
            <div className="folha__botoes">
              <button type="button" className="botao botao--grande" onClick={() => setRevisando(false)}>
                Continuar escolhendo
              </button>
              <button type="button" className="botao botao--primario botao--grande" disabled={enviando} onClick={enviar}>
                {textoEnviarCozinha(unidades(sacola))}
              </button>
            </div>
          </div>
        </div>
      )}
      {produto && ehPizza(produto) && (
        <DialogoPizza
          produto={produto}
          cardapio={cardapio}
          aoFechar={() => setProduto(null)}
          aoConfirmar={(item) => {
            aoAdicionar(item);
            setProduto(null);
            setBusca('');
          }}
        />
      )}
      {produto && !ehPizza(produto) && (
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

/**
 * Produto do catálogo: esgotado ou bloqueado (com o motivo) desabilitado; "restam N" com pouco saldo.
 * Pizza: a faixa dos tamanhos ("R$ 35,00 a R$ 100,00"); o "Monte sua pizza" com o selo "Meio a meio".
 */
function BotaoProduto({ produto: p, pizzaria, aoEscolher }) {
  const bloqueio = motivoDoBloqueio(p);
  const desabilitado = Boolean(bloqueio) || p.esgotado;
  const preco = ehPizza(p)
    ? (faixaDaPizza(pizzaria) ?? '')
    : p.opcoes?.itens?.length
      ? textoDaFaixaDasOpcoes(p.opcoes.itens)
      : formatarDinheiro(p.precoCentavos);
  return (
    <button
      type="button"
      className={`produto${bloqueio ? ' produto--bloqueado' : ''}${ehMontar(p) ? ' produto--montar' : ''}`}
      disabled={desabilitado}
      onClick={aoEscolher}
    >
      {ehMontar(p) && <span className="selo selo--meio">Meio a meio</span>}
      <span className="produto__nome">{p.nome}</span>
      <span className="produto__preco">{bloqueio ? 'Bloqueado' : p.esgotado ? 'Esgotado' : preco}</span>
      {bloqueio && <span className="produto__bloqueio">{bloqueio}</span>}
      {!desabilitado && p.saldo != null && p.saldo <= 5 && <span className="produto__saldo">restam {p.saldo}</span>}
    </button>
  );
}

/**
 * Quantidade, escolha obrigatória (ex.: Copo/Jarra), adicionais (− e +) e observação do item; o
 * total é prévia (o oficial é o do servidor).
 */
function DialogoItem({ produto, aoFechar, aoConfirmar }) {
  const [quantidade, setQuantidade] = useState(1);
  const [adicionais, setAdicionais] = useState([]);
  const [observacao, setObservacao] = useState('');
  const [opcaoId, setOpcaoId] = useState(null);
  const limite = Math.min(QUANTIDADE_MAX, produto.saldo ?? QUANTIDADE_MAX);
  const opcoes = produto.opcoes?.itens ?? [];
  const opcao = opcoes.find((o) => o.id === opcaoId) ?? null;
  // Outras escolhas (ex.: Açúcar): o botão trava até o mínimo de cada grupo; o acréscimo soma.
  const grupos = produto.escolhas ?? [];
  const [marcadas, setMarcadas] = useState([]);
  const pendentes = gruposPendentes(grupos, marcadas);
  const faltaOpcao = opcoes.length > 0 && !opcao;
  const faltaEscolher = faltaOpcao || pendentes.length > 0;
  const escolhas = grupos.flatMap((g) => g.itens.filter((o) => marcadas.includes(o.id)).map((o) => ({ opcaoId: o.id, grupo: g.titulo, nome: o.nome, precoCentavos: o.precoCentavos })));
  const preco = (opcao ? opcao.precoCentavos : produto.precoCentavos) + somaDasEscolhas(escolhas);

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
        {opcoes.length > 0 && (
          <div className="adicionais" role="radiogroup" aria-label={produto.opcoes.titulo}>
            <span className="campo__rotulo">{produto.opcoes.titulo} (obrigatório)</span>
            {opcoes.map((o) => (
              <label key={o.id} className="adicional">
                <span className="adicional__nome">
                  <input type="radio" name="opcao" checked={o.id === opcaoId} onChange={() => setOpcaoId(o.id)} /> {o.nome}
                </span>
                <small>{formatarDinheiro(o.precoCentavos)}</small>
              </label>
            ))}
          </div>
        )}
        {grupos.map((g) => {
          const noGrupo = g.itens.filter((o) => marcadas.includes(o.id)).length;
          return (
            <div key={g.id} className="adicionais" role={g.maximo === 1 ? 'radiogroup' : 'group'} aria-label={g.titulo}>
              <span className="campo__rotulo">
                {g.titulo} ({g.minimo > 0 ? 'obrigatório' : 'opcional'}, {textoDaRegra(g).toLowerCase()})
              </span>
              {g.itens.map((o) => {
                const marcada = marcadas.includes(o.id);
                return (
                  <label key={o.id} className="adicional">
                    <span className="adicional__nome">
                      <input
                        type={g.maximo === 1 ? 'radio' : 'checkbox'}
                        name={`escolha-${g.id}`}
                        checked={marcada}
                        disabled={g.maximo > 1 && noGrupo >= g.maximo && !marcada}
                        onChange={() => setMarcadas((m) => alternarEscolha(m, g, o.id))}
                      />{' '}
                      {o.nome}
                    </span>
                    <small>{o.precoCentavos ? `+ ${formatarDinheiro(o.precoCentavos)}` : ''}</small>
                  </label>
                );
              })}
            </div>
          );
        })}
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
            disabled={faltaEscolher}
            onClick={() =>
              aoConfirmar({
                produtoId: produto.id,
                nome: nomeComEscolhas(produto.nome, opcao?.nome, escolhas.map((e) => e.nome)),
                precoCentavos: preco,
                quantidade,
                observacao,
                adicionais,
                ...(opcao && { opcao: { opcaoId: opcao.id, nome: opcao.nome } }),
                ...(escolhas.length && { escolhas }),
              })
            }
          >
            {faltaOpcao
              ? `Escolha ${produto.opcoes.titulo.toLowerCase()}`
              : pendentes.length
                ? `Escolha ${pendentes[0].titulo.toLowerCase()}`
              : `Pôr na sacola · ${formatarDinheiro(valorDaLinha(preco, quantidade, adicionais))}`}
          </button>
        </div>
      </div>
    </div>
  );
}
