import { useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { formatarReais } from '../lib/dinheiro.js';
import { alternar } from '../lib/ilhas.js';
import {
  CAMPOS_LOTE,
  alternarVisiveis,
  conferencia,
  corpoDoLote,
  descricaoDaEscolha,
  escolhaVazia,
  filtrarProdutos,
  problemaDaEscolha,
  todosVisiveisMarcados,
} from '../lib/lote.js';
import { Campo, CampoDinheiro, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';

async function carregarTudo() {
  const [{ produtos }, { categorias }, { ilhas }, { adicionais }] = await Promise.all([
    api.produtos.listar(),
    api.categorias.listar(),
    api.ilhas.listar(),
    api.adicionais.listar(),
  ]);
  return { produtos, categorias, ilhas, adicionais };
}

const PASSOS = ['O que alterar', 'Produtos', 'Conferência'];

/**
 * Alterar em lote: 1) o campo e o novo valor; 2) os produtos; 3) a conferência com o valor
 * atual e o novo de cada um. Nada é gravado antes do "Confirmar" (a API grava tudo ou nada).
 */
export function TelaLote({ ir }) {
  const carga = useCarregar(carregarTudo);
  const [passo, setPasso] = useState(0);
  const [escolha, setEscolha] = useState(escolhaVazia);
  const [marcados, setMarcados] = useState([]);

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Alterar em lote</h1>
          <p className="pagina__sub">
            Muda um campo de vários produtos de uma vez. Nada é gravado antes da conferência.
          </p>
        </div>
      </div>
      <div className="abas" aria-label="Passos">
        {PASSOS.map((titulo, i) => (
          <button
            key={titulo}
            type="button"
            className="aba"
            aria-selected={i === passo}
            aria-current={i === passo ? 'step' : undefined}
            disabled={i > passo}
            onClick={() => setPasso(i)}
          >
            {i + 1}. {titulo}
          </button>
        ))}
      </div>
      <EstadoCarga carga={carga}>
        {(dados) =>
          passo === 0 ? (
            <PassoEscolha dados={dados} escolha={escolha} aoMudar={setEscolha} aoSeguir={() => setPasso(1)} ir={ir} />
          ) : passo === 1 ? (
            <PassoProdutos
              dados={dados}
              marcados={marcados}
              aoMarcar={setMarcados}
              aoVoltar={() => setPasso(0)}
              aoSeguir={() => setPasso(2)}
            />
          ) : (
            <PassoConferencia
              dados={dados}
              escolha={escolha}
              marcados={marcados}
              recarregar={carga.recarregar}
              aoVoltar={() => setPasso(1)}
              aoConcluir={async () => {
                setEscolha(escolhaVazia());
                setMarcados([]);
                setPasso(0);
                await carga.recarregar();
              }}
            />
          )
        }
      </EstadoCarga>
    </>
  );
}

/** Grupo de pílulas de escolha única. */
function Escolhas({ nome, rotulo, opcoes, valor, aoMudar }) {
  return (
    <div className="campo">
      <span className="campo__rotulo" id={`rotulo-${nome}`}>
        {rotulo}
      </span>
      <div className="opcoes" role="radiogroup" aria-labelledby={`rotulo-${nome}`}>
        {opcoes.map(([v, texto]) => (
          <label key={String(v)} className="opcao">
            <input type="radio" name={nome} checked={valor === v} onChange={() => aoMudar(v)} />
            {texto}
          </label>
        ))}
      </div>
    </div>
  );
}

const inativa = (ativa) => (ativa ? '' : ' (inativa)');

function PassoEscolha({ dados, escolha: e, aoMudar, aoSeguir, ir }) {
  const [tentou, setTentou] = useState(false);
  const mudar = (campo, valor) => aoMudar((x) => ({ ...x, [campo]: valor }));
  const problema = problemaDaEscolha(e);

  return (
    <section className="cartao">
      <div className="cartao__corpo">
        <Escolhas
          nome="campo-lote"
          rotulo="O que alterar"
          opcoes={CAMPOS_LOTE.map((c) => [c.campo, c.rotulo])}
          valor={e.campo}
          aoMudar={(campo) => {
            setTentou(false);
            mudar('campo', campo);
          }}
        />

        {e.campo === 'CATEGORIA' && (
          <Campo rotulo="Nova categoria">
            {(id) => (
              <select id={id} className="entrada" value={e.categoriaId} onChange={(ev) => mudar('categoriaId', ev.target.value)}>
                <option value="">Escolha…</option>
                {dados.categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}
                    {inativa(c.ativo)}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        )}

        {e.campo === 'ATIVO' && (
          <Escolhas
            nome="valor-ativo"
            rotulo="Novo valor"
            opcoes={[
              [true, 'Ativo'],
              [false, 'Inativo'],
            ]}
            valor={e.valor}
            aoMudar={(v) => mudar('valor', v)}
          />
        )}

        {e.campo === 'DISPONIVEL_HOJE' && (
          <Escolhas
            nome="valor-hoje"
            rotulo="Novo valor"
            opcoes={[
              [true, 'Disponível hoje'],
              [false, 'Fora de hoje'],
            ]}
            valor={e.valor}
            aoMudar={(v) => mudar('valor', v)}
          />
        )}

        {e.campo === 'ILHA' && (
          <Campo rotulo="Nova ilha de impressão">
            {(id) => (
              <select id={id} className="entrada" value={e.ilha} onChange={(ev) => mudar('ilha', ev.target.value)}>
                <option value="">Escolha…</option>
                <option value="categoria">Seguir a categoria</option>
                {dados.ilhas.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.nome}
                    {inativa(i.ativa)}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        )}

        {e.campo === 'ADICIONAIS' &&
          (dados.adicionais.length ? (
            <>
              <Escolhas
                nome="acao-adicionais"
                rotulo="Ação"
                opcoes={[
                  ['INCLUIR', 'Incluir nos produtos'],
                  ['TIRAR', 'Tirar dos produtos'],
                ]}
                valor={e.acao}
                aoMudar={(v) => mudar('acao', v)}
              />
              <div className="campo">
                <span className="campo__rotulo" id="rotulo-adicionais-lote">
                  Adicionais
                </span>
                <div className="opcoes" role="group" aria-labelledby="rotulo-adicionais-lote">
                  {dados.adicionais.map((a) => (
                    <label key={a.id} className="opcao">
                      <input
                        type="checkbox"
                        checked={e.adicionalIds.includes(a.id)}
                        onChange={() => mudar('adicionalIds', alternar(e.adicionalIds, a.id))}
                      />
                      {a.nome} · {a.precoCentavos ? formatarReais(a.precoCentavos) : 'grátis'}
                      {a.ativo ? '' : ' (inativo)'}
                    </label>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <p className="suave">
              Nenhum adicional cadastrado.{' '}
              <button type="button" className="botao botao--texto" onClick={() => ir('adicionais')}>
                Cadastrar em Adicionais
              </button>
            </p>
          ))}

        {e.campo === 'PRECO' && (
          <>
            <p className="pagina__sub">
              O preço de cada produto aumenta ou diminui a partir do preço dele (nos produtos por quilo, o preço do quilo).
              Cada um fica com 2 casas, arredondado no centavo.
            </p>
            <Escolhas
              nome="direcao-preco"
              rotulo="Reajuste"
              opcoes={[
                ['AUMENTAR', 'Aumentar'],
                ['DIMINUIR', 'Diminuir'],
              ]}
              valor={e.direcao}
              aoMudar={(v) => mudar('direcao', v)}
            />
            <Escolhas
              nome="modo-preco"
              rotulo="Em"
              opcoes={[
                ['PERCENTUAL', 'Percentual (%)'],
                ['VALOR', 'Valor fixo (R$)'],
              ]}
              valor={e.modo}
              aoMudar={(v) => mudar('modo', v)}
            />
            {e.modo === 'PERCENTUAL' ? (
              <Campo rotulo="Percentual (%)" ajuda="Ex.: 10 ou 7,5">
                {(id, d) => (
                  <input
                    id={id}
                    className="entrada entrada--curta"
                    inputMode="decimal"
                    placeholder="0"
                    aria-describedby={d}
                    value={e.percentual}
                    onChange={(ev) => mudar('percentual', ev.target.value)}
                  />
                )}
              </Campo>
            ) : (
              <Campo rotulo="Valor (R$)">
                {(id, d) => (
                  <CampoDinheiro id={id} valor={e.valorCentavos} descritoPor={d} aoMudar={(c) => mudar('valorCentavos', c)} />
                )}
              </Campo>
            )}
          </>
        )}

        {tentou && problema && <div className="alerta">{problema}</div>}
        <div className="acoes">
          <button
            type="button"
            className="botao botao--primario"
            onClick={() => {
              setTentou(true);
              if (!problema) aoSeguir();
            }}
          >
            Continuar: escolher os produtos
          </button>
        </div>
      </div>
    </section>
  );
}

function PassoProdutos({ dados, marcados, aoMarcar, aoVoltar, aoSeguir }) {
  const [busca, setBusca] = useState('');
  const [categoriaId, setCategoriaId] = useState('');
  const [situacao, setSituacao] = useState('ativos');
  const visiveis = useMemo(
    () => filtrarProdutos(dados.produtos, { busca, categoriaId, situacao }),
    [dados.produtos, busca, categoriaId, situacao],
  );
  const foraDoFiltro = marcados.filter((id) => !visiveis.some((p) => p.id === id)).length;

  return (
    <>
      <div className="filtros">
        <input
          className="entrada"
          type="search"
          placeholder="Buscar produto"
          aria-label="Buscar produto"
          value={busca}
          onChange={(ev) => setBusca(ev.target.value)}
        />
        <select className="entrada" aria-label="Categoria" value={categoriaId} onChange={(ev) => setCategoriaId(ev.target.value)}>
          <option value="">Todas as categorias</option>
          {dados.categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
              {inativa(c.ativo)}
            </option>
          ))}
        </select>
        <select className="entrada" aria-label="Situação" value={situacao} onChange={(ev) => setSituacao(ev.target.value)}>
          <option value="ativos">Ativos</option>
          <option value="inativos">Inativos</option>
          <option value="todos">Todos</option>
        </select>
      </div>
      <section className="cartao">
        <div className="cartao__topo">
          <label className="opcao">
            <input
              type="checkbox"
              checked={todosVisiveisMarcados(marcados, visiveis)}
              disabled={!visiveis.length}
              onChange={() => aoMarcar(alternarVisiveis(marcados, visiveis))}
            />
            Selecionar todos ({visiveis.length} na lista)
          </label>
          <span aria-live="polite">
            <strong>{marcados.length}</strong> selecionado(s)
            {foraDoFiltro > 0 && <span className="suave"> · {foraDoFiltro} fora deste filtro</span>}
          </span>
        </div>
        <div className="tabela-rolagem">
          <table className="tabela">
            <thead>
              <tr>
                <th>
                  <span className="visualmente-oculto">Selecionar</span>
                </th>
                <th>Produto</th>
                <th>Categoria</th>
                <th className="num">Preço</th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((p) => (
                <tr key={p.id} className={p.ativo ? undefined : 'linha--inativa'}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${p.nome}`}
                      checked={marcados.includes(p.id)}
                      onChange={() => aoMarcar(alternar(marcados, p.id))}
                    />
                  </td>
                  <td className="produto-nome">
                    {p.nome}
                    {!p.ativo && <> <span className="etiqueta">Inativo</span></>}
                  </td>
                  <td>
                    {p.categoria.nome}
                    {inativa(p.categoria.ativo)}
                  </td>
                  <td className="num">
                    {formatarReais(p.precoCentavos)}
                    {p.tipoPreco === 'POR_KG' && <span className="suave">/kg</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!visiveis.length && <div className="tabela-vazia">Nenhum produto encontrado.</div>}
        </div>
        <div className="cartao__corpo acoes">
          <button type="button" className="botao" onClick={aoVoltar}>
            Voltar
          </button>
          <button type="button" className="botao botao--primario" disabled={!marcados.length} onClick={aoSeguir}>
            Conferir {marcados.length} produto(s)
          </button>
        </div>
      </section>
    </>
  );
}

function PassoConferencia({ dados, escolha, marcados, recarregar, aoVoltar, aoConcluir }) {
  const avisar = useAvisar();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const escolhidos = useMemo(() => dados.produtos.filter((p) => marcados.includes(p.id)), [dados.produtos, marcados]);
  const c = useMemo(() => conferencia(escolhidos, escolha, dados), [escolhidos, escolha, dados]);

  async function confirmar() {
    setEnviando(true);
    setErro('');
    try {
      const { alterados } = await api.produtos.emLote(corpoDoLote(escolhidos.map((p) => p.id), escolha, c));
      avisar(`${alterados} produto(s) alterado(s).`);
      await aoConcluir();
    } catch (err) {
      if (err.codigo === 'PRECO_ALTERADO') {
        await recarregar();
        setErro(`${err.message} A conferência abaixo foi refeita com os preços de agora.`);
      } else {
        setErro(err.message);
      }
      setEnviando(false);
    }
  }

  return (
    <section className="cartao">
      <div className="cartao__topo">
        <div>
          <h2 className="cartao__titulo">{descricaoDaEscolha(escolha, dados)}</h2>
          <span className="suave">
            {c.alterados} de {c.linhas.length} produto(s) vão mudar
          </span>
        </div>
      </div>
      {(erro || c.bloqueio || c.avisos.length > 0) && (
        <div className="cartao__corpo">
          {erro && <div className="alerta">{erro}</div>}
          {c.bloqueio && <div className="alerta">{c.bloqueio}</div>}
          {c.avisos.map((a) => (
            <div key={a} className="nota">
              {a}
            </div>
          ))}
        </div>
      )}
      <div className="tabela-rolagem">
        <table className="tabela">
          <thead>
            <tr>
              <th>Produto</th>
              <th>Valor atual</th>
              <th>Valor novo</th>
            </tr>
          </thead>
          <tbody>
            {c.linhas.map((l) => (
              <tr key={l.id} className={l.invalido ? 'linha--alerta' : l.muda ? undefined : 'linha--inativa'}>
                <td className="produto-nome">{l.nome}</td>
                <td>{l.atual}</td>
                <td>
                  {l.muda ? <strong>{l.novo}</strong> : l.novo}
                  {!l.muda && <span className="suave"> · sem mudança</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="cartao__corpo acoes">
        <button type="button" className="botao" onClick={aoVoltar} disabled={enviando}>
          Voltar
        </button>
        <button
          type="button"
          className="botao botao--primario"
          disabled={enviando || Boolean(c.bloqueio) || !c.alterados}
          onClick={confirmar}
        >
          {enviando ? 'Gravando…' : `Confirmar (${c.alterados})`}
        </button>
        {!c.bloqueio && !c.alterados && <span className="suave">Nenhum produto muda com esta alteração.</span>}
      </div>
    </section>
  );
}
