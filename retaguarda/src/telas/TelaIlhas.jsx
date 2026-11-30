import { useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { errosPorCampo, paraBusca } from '../lib/formatar.js';
import { alternar, ilhaDoProduto, resumoDaImpressora, textoDaIlha } from '../lib/ilhas.js';
import { Campo, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';

async function carregarTudo() {
  const [{ ilhas }, { categorias }, { produtos }, opcoes] = await Promise.all([
    api.ilhas.listar(),
    api.categorias.listar(),
    api.produtos.listar(),
    api.ilhas.opcoes(),
  ]);
  return { ilhas, categorias, produtos, opcoes };
}

/**
 * Ilhas de impressão (cozinhas: "Pastel", "Lanche"…). O ticket de entrega sai na impressora
 * principal e cada ilha com impressora própria recebe a ordem de produção (só os itens dela).
 * "Imprimir ordem de produção" liga a OP também nas ilhas sem impressora própria (sai na
 * principal, junto do ticket). O salão sempre imprime a OP ao enviar à cozinha.
 * A impressora de cada ilha se escolhe no PDV (tela "Impressoras").
 */
export function TelaIlhas() {
  const carga = useCarregar(carregarTudo);
  const [editando, setEditando] = useState(null); // ilha | 'nova'
  const [ocupado, setOcupado] = useState(false);
  const avisar = useAvisar();

  async function executar(fn, mensagem) {
    setOcupado(true);
    try {
      await fn();
      if (mensagem) avisar(mensagem);
    } catch (err) {
      avisar(err.message, 'erro');
    } finally {
      await carga.recarregar();
      setOcupado(false);
    }
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Ilhas de impressão</h1>
          <p className="pagina__sub">
            O ticket de entrega sai na impressora principal. A ilha com impressora própria recebe a ordem de
            produção, só com os itens dela (ex.: pastéis na cozinha do pastel). A impressora de cada ilha se
            escolhe no PDV, em Impressoras.
          </p>
        </div>
        <button type="button" className="botao botao--primario" onClick={() => setEditando('nova')}>
          + Nova ilha
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {(dados) => (
          <>
            <OpcoesDeImpressao dados={dados} ocupado={ocupado} executar={executar} />
            <ListaIlhas dados={dados} ocupado={ocupado} executar={executar} aoEditar={setEditando} />
            <IlhasDasCategorias dados={dados} ocupado={ocupado} executar={executar} />
            <IlhasEmLote dados={dados} ocupado={ocupado} executar={executar} />
          </>
        )}
      </EstadoCarga>
      <FormIlha
        ilha={editando}
        proximaOrdem={(carga.dados?.ilhas.at(-1)?.ordem ?? 0) + 10}
        aoFechar={() => setEditando(null)}
        aoSalvar={async (mensagem) => {
          setEditando(null);
          avisar(mensagem);
          await carga.recarregar();
        }}
      />
    </>
  );
}

function ListaIlhas({ dados, ocupado, executar, aoEditar }) {
  return (
    <section className="cartao tabela-rolagem">
      <table className="tabela">
        <thead>
          <tr>
            <th>Ilha</th>
            <th>Impressora (no PDV)</th>
            <th className="num">Categorias</th>
            <th className="num">Produtos</th>
            <th>Ativa</th>
            <th className="fim">
              <span className="visualmente-oculto">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {dados.ilhas.map((i) => (
            <tr key={i.id} className={i.ativa ? undefined : 'linha--inativa'}>
              <td className="produto-nome">
                {i.nome}
                {i.padrao && <> <span className="etiqueta etiqueta--ouro">padrão</span></>}
              </td>
              <td>{resumoDaImpressora(i.impressora)}</td>
              <td className="num">{i.quantidadeCategorias}</td>
              <td className="num">{i.quantidadeProdutos}</td>
              <td>
                <Interruptor
                  ligado={i.ativa}
                  desabilitado={ocupado || i.padrao}
                  rotulo={i.padrao ? `${i.nome} é a padrão (escolha outra antes de desativar)` : `${i.nome} ativa`}
                  ocultarRotulo
                  aoMudar={(ativa) =>
                    executar(
                      () => api.ilhas.alterar(i.id, { ativa }),
                      ativa ? `Ilha ${i.nome} ativada.` : `Ilha ${i.nome} desativada: os itens dela vão para a da categoria ou a padrão.`,
                    )
                  }
                />
              </td>
              <td className="fim">
                <div className="acoes">
                  {!i.padrao && i.ativa && (
                    <button type="button" className="botao botao--pequeno" disabled={ocupado}
                      onClick={() => executar(() => api.ilhas.alterar(i.id, { padrao: true }), `${i.nome} agora é a ilha padrão.`)}>
                      Tornar padrão
                    </button>
                  )}
                  <button type="button" className="botao botao--pequeno" onClick={() => aoEditar(i)}>
                    Renomear
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="cartao__corpo">
        <p className="pagina__sub">
          A ilha padrão recebe os produtos sem ilha (e de categoria sem ilha). Ilha sem impressora própria recebe a
          ordem de produção na impressora principal só com "Imprimir ordem de produção" ligado (o salão, sempre).
        </p>
      </div>
    </section>
  );
}

/** Select de ilha: as ativas, mais a opção "vazia" (padrão ou seguir a categoria). */
function SelectIlha({ id, valor, ilhas, vazio, aoMudar, desabilitado, rotulo }) {
  return (
    <select id={id} className="entrada" aria-label={rotulo} value={valor ?? ''} disabled={desabilitado}
      onChange={(e) => aoMudar(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{vazio}</option>
      {ilhas.filter((i) => i.ativa).map((i) => (
        <option key={i.id} value={i.id}>{i.nome}</option>
      ))}
    </select>
  );
}

/** Opções do ticket da conta ao finalizar comanda do salão (o padrão é perguntar). */
export const OPCOES_TICKET_CONTA = [
  ['PERGUNTAR', 'Perguntar', 'O PDV pergunta ao finalizar.'],
  ['SEMPRE', 'Sempre', 'Imprime sempre, sem perguntar.'],
  ['NUNCA', 'Nunca', 'Não imprime.'],
];

/**
 * Cartão "Impressão": "Imprimir ordem de produção" (desligada, só as ilhas com impressora própria
 * recebem a OP; ligada, as outras também, na principal) e o ticket da conta ao finalizar comanda
 * do salão (sempre, nunca ou perguntar).
 */
function OpcoesDeImpressao({ dados, ocupado, executar }) {
  const ligado = Boolean(dados.opcoes?.imprimirOrdemProducao);
  const ticket = dados.opcoes?.ticketContaSalao ?? 'PERGUNTAR';
  return (
    <section className="cartao">
      <div className="cartao__topo">
        <div>
          <h2 className="cartao__titulo">Impressão</h2>
        </div>
      </div>
      <div className="cartao__topo">
        <div>
          <h3 className="cartao__titulo">Imprimir ordem de produção</h3>
          <p className="pagina__sub">
            Ligado: as ilhas sem impressora própria também recebem a ordem de produção, que sai na impressora
            principal junto do ticket de entrega (dois papéis). Desligado: na impressora principal sai só o
            ticket. As ilhas com impressora própria e o salão recebem a ordem de produção sempre.
          </p>
        </div>
        <Interruptor
          ligado={ligado}
          desabilitado={ocupado}
          rotulo="Imprimir ordem de produção"
          aoMudar={(v) =>
            executar(
              () => api.ilhas.definirOpcoes({ imprimirOrdemProducao: v }),
              v ? 'Ordem de produção ligada.' : 'Ordem de produção desligada.',
            )
          }
        />
      </div>
      <div className="campo cartao__corpo">
        <span className="campo__rotulo" id="rotulo-ticket-conta">Ticket da conta ao finalizar comanda do salão</span>
        <div className="opcoes" role="radiogroup" aria-labelledby="rotulo-ticket-conta">
          {OPCOES_TICKET_CONTA.map(([valor, rotulo, dica]) => (
            <label key={valor} className="opcao" title={dica}>
              <input type="radio" name="ticket-conta" value={valor} checked={ticket === valor} disabled={ocupado}
                onChange={() =>
                  executar(() => api.ilhas.definirOpcoes({ ticketContaSalao: valor }), `Ticket da conta: ${rotulo.toLowerCase()}.`)
                } />{' '}
              {rotulo}
            </label>
          ))}
        </div>
        <p className="pagina__sub">
          {OPCOES_TICKET_CONTA.find(([v]) => v === ticket)?.[2]} O ticket mostra os itens, os pagamentos por forma e o total.
        </p>
      </div>
    </section>
  );
}

function IlhasDasCategorias({ dados, ocupado, executar }) {
  const padrao = dados.ilhas.find((i) => i.padrao);
  return (
    <section className="cartao">
      <div className="cartao__topo">
        <div>
          <h2 className="cartao__titulo">Por categoria</h2>
          <p className="pagina__sub">Os produtos da categoria vão para esta ilha, a não ser os que têm ilha própria.</p>
        </div>
      </div>
      <div className="tabela-rolagem">
        <table className="tabela">
          <thead>
            <tr>
              <th>Categoria</th>
              <th className="num">Produtos</th>
              <th>Ilha</th>
            </tr>
          </thead>
          <tbody>
            {dados.categorias.map((c) => (
              <tr key={c.id} className={c.ativo ? undefined : 'linha--inativa'}>
                <td className="produto-nome">{c.nome}</td>
                <td className="num">{c.quantidadeProdutos}</td>
                <td>
                  <SelectIlha
                    valor={dados.ilhas.some((i) => i.id === c.ilhaId && i.ativa) ? c.ilhaId : null}
                    ilhas={dados.ilhas}
                    vazio={`Padrão (${padrao?.nome ?? '—'})`}
                    rotulo={`Ilha da categoria ${c.nome}`}
                    desabilitado={ocupado}
                    aoMudar={(ilhaId) => executar(() => api.ilhas.daCategoria(c.id, ilhaId), `Categoria ${c.nome}: ilha salva.`)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function IlhasEmLote({ dados, ocupado, executar }) {
  const [categoriaId, setCategoriaId] = useState('');
  const [busca, setBusca] = useState('');
  const [marcados, setMarcados] = useState([]);
  const [destino, setDestino] = useState('');

  const filtrados = useMemo(() => {
    const termo = paraBusca(busca);
    return dados.produtos.filter(
      (p) => (!categoriaId || p.categoria.id === Number(categoriaId)) && (!termo || paraBusca(p.nome).includes(termo)),
    );
  }, [dados.produtos, categoriaId, busca]);

  const todosMarcados = filtrados.length > 0 && filtrados.every((p) => marcados.includes(p.id));
  const marcarTodos = () =>
    setMarcados(todosMarcados ? marcados.filter((id) => !filtrados.some((p) => p.id === id)) : [...new Set([...marcados, ...filtrados.map((p) => p.id)])]);

  function aplicar() {
    const ilhaId = destino === 'categoria' ? null : Number(destino);
    const mensagem =
      ilhaId == null
        ? `${marcados.length} produto(s) passaram a seguir a categoria.`
        : `${marcados.length} produto(s) passaram para a ilha ${dados.ilhas.find((i) => i.id === ilhaId)?.nome}.`;
    executar(async () => {
      await api.ilhas.dosProdutos(marcados, ilhaId);
      setMarcados([]);
    }, mensagem);
  }

  return (
    <section className="cartao">
      <div className="cartao__topo">
        <div>
          <h2 className="cartao__titulo">Produtos (em lote)</h2>
          <p className="pagina__sub">Marque os produtos e escolha a ilha. Um produto só também se muda no cadastro dele, em Produtos.</p>
        </div>
      </div>
      <div className="filtros cartao__corpo">
        <input className="entrada" type="search" placeholder="Buscar produto" aria-label="Buscar produto" value={busca}
          onChange={(e) => setBusca(e.target.value)} />
        <select className="entrada" aria-label="Categoria" value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
          <option value="">Todas as categorias</option>
          {dados.categorias.map((c) => (
            <option key={c.id} value={c.id}>{c.nome}</option>
          ))}
        </select>
      </div>
      <div className="tabela-rolagem">
        <table className="tabela">
          <thead>
            <tr>
              <th>
                <input type="checkbox" aria-label="Marcar todos" checked={todosMarcados} onChange={marcarTodos} />
              </th>
              <th>Produto</th>
              <th>Categoria</th>
              <th>Ilha</th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map((p) => (
              <tr key={p.id} className={p.ativo ? undefined : 'linha--inativa'}>
                <td>
                  <input type="checkbox" aria-label={`Marcar ${p.nome}`} checked={marcados.includes(p.id)}
                    onChange={() => setMarcados((m) => alternar(m, p.id))} />
                </td>
                <td className="produto-nome">{p.nome}</td>
                <td>{p.categoria.nome}</td>
                <td>{textoDaIlha(ilhaDoProduto(p, dados.categorias, dados.ilhas))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filtrados.length && <div className="tabela-vazia">Nenhum produto encontrado.</div>}
      </div>
      <div className="filtros cartao__corpo">
        <span>{marcados.length} marcado(s)</span>
        <select className="entrada" aria-label="Mandar para a ilha" value={destino} onChange={(e) => setDestino(e.target.value)}>
          <option value="">Mandar para…</option>
          <option value="categoria">Seguir a categoria</option>
          {dados.ilhas.filter((i) => i.ativa).map((i) => (
            <option key={i.id} value={i.id}>{i.nome}</option>
          ))}
        </select>
        <button type="button" className="botao botao--primario" disabled={ocupado || !marcados.length || !destino} onClick={aplicar}>
          Aplicar aos marcados
        </button>
      </div>
    </section>
  );
}

function FormIlha({ ilha, proximaOrdem, aoFechar, aoSalvar }) {
  const nova = ilha === 'nova';
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberta, setAberta] = useState(null);
  if (ilha !== aberta) {
    setAberta(ilha);
    setNome(ilha && !nova ? ilha.nome : '');
    setErro('');
    setSalvando(false);
  }

  async function salvar() {
    if (!nome.trim()) return setErro('Informe o nome');
    setSalvando(true);
    try {
      if (nova) await api.ilhas.criar({ nome: nome.trim(), ordem: proximaOrdem });
      else await api.ilhas.alterar(ilha.id, { nome: nome.trim() });
      await aoSalvar(nova ? `Ilha ${nome.trim()} criada.` : 'Ilha salva.');
    } catch (err) {
      setErro(errosPorCampo(err).nome ?? err.message);
      setSalvando(false);
    }
    return undefined;
  }

  return (
    <Dialogo
      aberto={Boolean(ilha)}
      titulo={nova ? 'Nova ilha' : 'Renomear ilha'}
      aoFechar={aoFechar}
      aoEnviar={salvar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>Cancelar</button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      }
    >
      <Campo rotulo="Nome" erro={erro}>
        {(id, d) => (
          <input id={id} className="entrada" maxLength={40} autoFocus placeholder="Ex.: Pastel" value={nome}
            aria-invalid={Boolean(erro) || undefined} aria-describedby={d}
            onChange={(e) => { setNome(e.target.value); setErro(''); }} />
        )}
      </Campo>
    </Dialogo>
  );
}
