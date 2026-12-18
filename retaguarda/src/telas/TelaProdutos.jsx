import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { formatarReais } from '../lib/dinheiro.js';
import { errosPorCampo, paraBusca } from '../lib/formatar.js';
import { ilhaDoProduto } from '../lib/ilhas.js';
import { adicionaisEscolhidos, adicionaisFora, incluirAdicional, tirarAdicional, todosOsAdicionais } from '../lib/adicionais.js';
import { NOME_TIPO_PIZZA, TIPOS_PIZZA, fotoValida, precoDaPizzaNaLista } from '../lib/pizza.js';
import { prepararFoto, problemaDaFoto } from '../lib/fotoProduto.js';
import {
  erroDasOpcoes,
  faixaDoProduto,
  ligarOpcoes,
  linhaDeOpcao,
  moverOpcao,
  opcoesDoProduto,
  opcoesParaApi,
  precoDoProdutoComOpcoes,
  tirarOpcao,
} from '../lib/opcoes.js';
import {
  GRUPOS_MAX,
  OPCOES_POR_GRUPO_MAX,
  erroDasEscolhas,
  escolhasDoProduto,
  escolhasParaApi,
  grupoNovo,
  mudarGrupo,
  mudarOpcaoDoGrupo,
  opcaoNova,
  resumoDaRegra,
} from '../lib/escolhas.js';
import { Campo, CampoDinheiro, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';

async function carregarTudo() {
  const [{ produtos }, { categorias }, { turnos }, { insumos }, { adicionais }, { ilhas }, pizza] = await Promise.all([
    api.produtos.listar(),
    api.categorias.listar(),
    api.turnos.listar(),
    api.estoque.obter(),
    api.adicionais.listar(),
    api.ilhas.listar(),
    api.pizza.listar(),
  ]);
  return { produtos, categorias, turnos, insumos, adicionais, ilhas, pizza };
}

export function TelaProdutos({ ir }) {
  const carga = useCarregar(carregarTudo);
  const [editando, setEditando] = useState(null); // produto | 'novo'

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Produtos</h1>
          <p className="pagina__sub">Preço, turnos, estoque, receita e adicionais. Produto não é excluído: desative.</p>
        </div>
        <button type="button" className="botao botao--primario" onClick={() => setEditando('novo')} disabled={!carga.dados}>
          + Novo produto
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {(dados) => (
          <>
            <ListaProdutos dados={dados} aoEditar={setEditando} />
            <FormProduto
              aberto={editando != null}
              produto={editando === 'novo' ? null : editando}
              dados={dados}
              aoFechar={() => setEditando(null)}
              aoSalvar={async () => {
                setEditando(null);
                await carga.recarregar();
              }}
              irParaEstoque={() => ir('estoque')}
              irParaAdicionais={() => ir('adicionais')}
            />
          </>
        )}
      </EstadoCarga>
    </>
  );
}

function ListaProdutos({ dados, aoEditar }) {
  const [busca, setBusca] = useState('');
  const [categoriaId, setCategoriaId] = useState('');
  const [situacao, setSituacao] = useState('ativos');

  const filtrados = useMemo(() => {
    const termo = paraBusca(busca);
    return dados.produtos.filter(
      (p) =>
        (!termo || paraBusca(p.nome).includes(termo)) &&
        (!categoriaId || p.categoria.id === Number(categoriaId)) &&
        (situacao === 'todos' || (situacao === 'ativos' ? p.ativo : !p.ativo)),
    );
  }, [dados.produtos, busca, categoriaId, situacao]);

  return (
    <>
      <div className="filtros">
        <input
          className="entrada"
          type="search"
          placeholder="Buscar produto"
          aria-label="Buscar produto"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <select className="entrada" aria-label="Categoria" value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
          <option value="">Todas as categorias</option>
          {dados.categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
              {c.ativo ? '' : ' (inativa)'}
            </option>
          ))}
        </select>
        <select className="entrada" aria-label="Situação" value={situacao} onChange={(e) => setSituacao(e.target.value)}>
          <option value="ativos">Ativos</option>
          <option value="inativos">Inativos</option>
          <option value="todos">Todos</option>
        </select>
      </div>

      <section className="cartao tabela-rolagem">
        <table className="tabela">
          <thead>
            <tr>
              <th>Produto</th>
              <th>Categoria</th>
              <th className="num">Preço</th>
              <th>Turnos</th>
              <th>Estoque</th>
              <th className="fim">
                <span className="visualmente-oculto">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map((p) => (
              <tr key={p.id} className={p.ativo ? undefined : 'linha--inativa'}>
                <td className="produto-nome">
                  {p.nome}
                  <div className="etiquetas" style={{ marginTop: 4 }}>
                    {!p.ativo && <span className="etiqueta">Inativo</span>}
                    {!p.vendidoNoSite && <span className="etiqueta">Só no PDV</span>}
                    {p.sugerirNaSacola && <span className="etiqueta">Sugerido na sacola</span>}
                    {p.pizza && <span className="etiqueta etiqueta--ouro">{NOME_TIPO_PIZZA[p.pizza]}</span>}
                    {p.opcoes && <span className="etiqueta">Escolha: {p.opcoes.titulo}</span>}
                    {(p.escolhas ?? []).filter((g) => g.ativo).map((g) => (
                      <span key={g.id} className="etiqueta">
                        {g.titulo}
                      </span>
                    ))}
                    {!p.categoria.ativo && <span className="etiqueta etiqueta--aviso">Categoria inativa</span>}
                  </div>
                </td>
                <td>{p.categoria.nome}</td>
                <td className="num">
                  {p.pizza ? (
                    <span className="suave">{precoDaPizzaNaLista(dados.pizza.tamanhos)}</span>
                  ) : p.opcoes ? (
                    <span className="suave">{faixaDoProduto(p.opcoes.itens)}</span>
                  ) : (
                    <>
                      {formatarReais(p.precoCentavos)}
                      {p.tipoPreco === 'POR_KG' && <span className="suave">/kg</span>}
                    </>
                  )}
                </td>
                <td>
                  <div className="etiquetas">
                    {p.turnos.map((t) => (
                      <span key={t.id} className="etiqueta etiqueta--ouro">
                        {t.nome}
                      </span>
                    ))}
                    {!p.turnos.length && <span className="etiqueta etiqueta--aviso">Nenhum</span>}
                  </div>
                </td>
                <td>
                  {p.controlaEstoque ? (
                    <span className={p.estoqueMinimo != null && p.estoque < p.estoqueMinimo ? 'etiqueta etiqueta--alerta' : ''}>
                      {p.estoque} un.
                    </span>
                  ) : p.insumos.length ? (
                    <span className="suave">{p.insumos.map((i) => i.nome).join(', ')}</span>
                  ) : (
                    <span className="suave">—</span>
                  )}
                </td>
                <td className="fim">
                  <button type="button" className="botao botao--pequeno" onClick={() => aoEditar(p)}>
                    Editar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filtrados.length && <div className="tabela-vazia">Nenhum produto encontrado.</div>}
      </section>
    </>
  );
}

const vazio = (dados) => ({
  nome: '',
  descricao: '',
  categoriaId: dados.categorias.find((c) => c.ativo)?.id ?? '',
  tipoPreco: 'UNIDADE',
  precoCentavos: null,
  ativo: true,
  vendidoNoSite: true,
  sugerirNaSacola: false,
  imagemUrl: '',
  controlaEstoque: false,
  estoqueMinimo: '',
  ordem: 0,
  turnoIds: [],
  insumos: [],
  adicionalIds: [],
  ilhaId: '',
  pizza: '',
  ...opcoesDoProduto(null),
  escolhas: [],
});

const doProduto = (p) => ({
  nome: p.nome,
  descricao: p.descricao,
  categoriaId: p.categoria.id,
  tipoPreco: p.tipoPreco,
  precoCentavos: p.precoCentavos,
  ativo: p.ativo,
  vendidoNoSite: p.vendidoNoSite,
  sugerirNaSacola: Boolean(p.sugerirNaSacola),
  imagemUrl: p.imagemUrl ?? '',
  controlaEstoque: p.controlaEstoque,
  estoqueMinimo: p.estoqueMinimo ?? '',
  ordem: p.ordem,
  turnoIds: p.turnos.map((t) => t.id),
  insumos: p.insumos.map((i) => ({ insumoId: i.insumoId, quantidade: i.quantidade })),
  adicionalIds: (p.adicionais ?? []).map((a) => a.id),
  ilhaId: p.ilhaId ?? '',
  pizza: p.pizza ?? '',
  // Escolha obrigatória (ex.: Tamanho: Copo / Jarra): título e opções com preço.
  ...opcoesDoProduto(p),
  // Outras escolhas (ex.: Açúcar: Com / Sem / Adoçante + R$ 0,50).
  escolhas: escolhasDoProduto(p),
});

/** "Segue a categoria (Pastel)" ou "Segue a categoria (Cozinha, a padrão)". */
function textoSegueCategoria(f, dados) {
  const { ilha, origem } = ilhaDoProduto({ ilhaId: null, categoria: { id: Number(f.categoriaId) } }, dados.categorias, dados.ilhas);
  if (!ilha) return 'Segue a categoria';
  return origem === 'categoria' ? `Segue a categoria (${ilha.nome})` : `Segue a categoria (${ilha.nome}, a padrão)`;
}

function FormProduto({ aberto, produto, dados, aoFechar, aoSalvar, irParaEstoque, irParaAdicionais }) {
  const avisar = useAvisar();
  const [f, setF] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [enviandoFoto, setEnviandoFoto] = useState(false);
  const [chave, setChave] = useState(null);

  // Reinicia o formulário a cada abertura.
  const chaveAtual = aberto ? (produto?.id ?? 'novo') : null;
  if (chaveAtual !== chave) {
    setChave(chaveAtual);
    setF(aberto ? (produto ? doProduto(produto) : vazio(dados)) : null);
    setErros({});
    setErroGeral('');
    setSalvando(false);
    setEnviandoFoto(false);
  }

  const mudar = (campo, valor) => {
    setF((x) => ({ ...x, [campo]: valor }));
    setErros((e) => (e[campo] ? { ...e, [campo]: undefined } : e));
  };

  // Foto do computador: reduzida aqui (até 1600 px e 500 KB) e guardada no banco da loja; o campo
  // da foto recebe o caminho dela e só vale quando o produto é salvo.
  async function enviarFoto(arquivo) {
    const problema = problemaDaFoto(arquivo);
    if (problema) {
      setErros((e) => ({ ...e, imagemUrl: problema }));
      return;
    }
    setEnviandoFoto(true);
    setErros((e) => ({ ...e, imagemUrl: undefined }));
    try {
      const pronta = await prepararFoto(arquivo);
      const { imagemUrl } = await api.produtos.enviarFoto(pronta);
      mudar('imagemUrl', imagemUrl);
    } catch (err) {
      setErros((e) => ({ ...e, imagemUrl: err.message }));
    } finally {
      setEnviandoFoto(false);
    }
  }

  // Banco de imagens da plataforma: foto sugerida pelo nome (ex.: "Coca-Cola 2L"),
  // meio segundo depois de parar de digitar. O dono escolhe usar ou não.
  const [sugestao, setSugestao] = useState(null);
  const nomeDigitado = f?.nome?.trim() ?? '';
  useEffect(() => {
    if (!nomeDigitado) {
      setSugestao(null);
      return undefined;
    }
    let vivo = true;
    const espera = setTimeout(() => {
      api.produtos
        .sugestaoDeImagem(nomeDigitado)
        .then((r) => vivo && setSugestao(r.sugestao))
        .catch(() => vivo && setSugestao(null));
    }, 500);
    return () => {
      vivo = false;
      clearTimeout(espera);
    };
  }, [nomeDigitado]);
  const mostrarSugestao = sugestao && f && f.imagemUrl.trim() !== sugestao.imagemUrl;
  // Pizza: o preço é o do tamanho (Tamanhos de pizza); sem estoque, insumos nem adicionais.
  const pizza = Boolean(f?.pizza);
  const porKg = !pizza && f?.tipoPreco === 'POR_KG';
  // Com escolha obrigatória o preço é o da opção (o do produto vira o menor, só para mostrar).
  const comOpcoes = Boolean(f?.temOpcoes) && !pizza && !porKg;

  function validar() {
    const e = {};
    if (!f.nome.trim()) e.nome = 'Informe o nome';
    if (!f.categoriaId) e.categoriaId = 'Escolha a categoria';
    if (pizza) {
      // sem preço próprio
    } else if (comOpcoes) {
      const erro = erroDasOpcoes(f);
      if (erro) e.opcoes = erro;
    } else if (f.precoCentavos == null) e.precoCentavos = 'Preço inválido';
    if (!pizza && !porKg) {
      const erroEscolhas = erroDasEscolhas(f.escolhas);
      if (erroEscolhas) e.escolhas = erroEscolhas;
    }
    else if (f.ativo && f.precoCentavos <= 0) e.precoCentavos = 'Defina o preço antes de ativar';
    if (f.estoqueMinimo !== '' && !/^\d+$/.test(String(f.estoqueMinimo))) e.estoqueMinimo = 'Use um número inteiro';
    if (!/^\d+$/.test(String(f.ordem))) e.ordem = 'Use um número inteiro';
    if (!fotoValida(f.imagemUrl)) e.imagemUrl = 'Use um link que comece com https://';
    if (f.insumos.some((i) => !i.insumoId || !(i.quantidade >= 1))) e.insumos = 'Escolha o insumo e a quantidade';
    if (new Set(f.insumos.map((i) => i.insumoId)).size !== f.insumos.length) e.insumos = 'Insumo repetido';
    return e;
  }

  async function salvar() {
    const e = validar();
    setErros(e);
    if (Object.keys(e).length) return;
    const corpo = {
      nome: f.nome.trim(),
      descricao: f.descricao.trim(),
      categoriaId: Number(f.categoriaId),
      tipoPreco: pizza ? 'UNIDADE' : f.tipoPreco,
      precoCentavos: pizza ? 0 : comOpcoes ? precoDoProdutoComOpcoes(f) : f.precoCentavos,
      ativo: f.ativo,
      vendidoNoSite: f.vendidoNoSite,
      sugerirNaSacola: f.sugerirNaSacola,
      imagemUrl: f.imagemUrl.trim(),
      controlaEstoque: porKg || pizza ? false : f.controlaEstoque,
      estoqueMinimo: !porKg && !pizza && f.controlaEstoque && f.estoqueMinimo !== '' ? Number(f.estoqueMinimo) : null,
      ordem: Number(f.ordem),
      turnoIds: f.turnoIds,
      insumos: porKg || pizza ? [] : f.insumos.map((i) => ({ insumoId: Number(i.insumoId), quantidade: Number(i.quantidade) })),
      adicionalIds: porKg || pizza ? [] : f.adicionalIds,
      pizza: f.pizza || null,
      // Escolha obrigatória (null = sem opções; pizza e quilo nunca têm).
      opcoes: comOpcoes ? opcoesParaApi(f) : null,
      // Outras escolhas ([] = nenhuma; pizza e quilo nunca têm).
      escolhas: pizza || porKg ? [] : escolhasParaApi(f.escolhas),
      // Vazio = segue a ilha da categoria (ou a padrão).
      ilhaId: f.ilhaId ? Number(f.ilhaId) : null,
    };
    setSalvando(true);
    setErroGeral('');
    try {
      if (produto) await api.produtos.alterar(produto.id, corpo);
      else await api.produtos.criar(corpo);
      avisar(produto ? `${corpo.nome} salvo.` : `${corpo.nome} criado.`);
      await aoSalvar();
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={aberto}
      largo
      titulo={produto ? `Editar ${produto.nome}` : 'Novo produto'}
      aoFechar={aoFechar}
      aoEnviar={salvar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      }
    >
      {f && (
        <>
          {erroGeral && <div className="alerta">{erroGeral}</div>}
          <div className="grade-form">
            <Campo rotulo="Nome" erro={erros.nome} className="inteiro">
              {(id, d) => (
                <input
                  id={id}
                  className="entrada"
                  maxLength={80}
                  value={f.nome}
                  aria-invalid={Boolean(erros.nome) || undefined}
                  aria-describedby={d}
                  onChange={(e) => mudar('nome', e.target.value)}
                />
              )}
            </Campo>
            <Campo rotulo="Descrição" erro={erros.descricao} className="inteiro">
              {(id) => (
                <textarea
                  id={id}
                  className="entrada"
                  rows={2}
                  maxLength={500}
                  value={f.descricao}
                  onChange={(e) => mudar('descricao', e.target.value)}
                />
              )}
            </Campo>
            {mostrarSugestao && (
              <div className="sugestao-imagem inteiro" role="group" aria-label="Foto do banco de imagens">
                <img src={sugestao.imagemUrl} alt="" className="sugestao-imagem__foto" />
                <div className="sugestao-imagem__texto">
                  <strong>Foto do banco do Taaki: {sugestao.nome}</strong>
                  <div className="acoes">
                    <button type="button" className="botao botao--pequeno" onClick={() => mudar('imagemUrl', sugestao.imagemUrl)}>
                      Usar a foto
                    </button>
                  </div>
                </div>
              </div>
            )}
            <Campo
              rotulo="Foto"
              erro={erros.imagemUrl}
              className="inteiro"
              ajuda="Envie uma foto do computador (ela é reduzida sozinha) ou cole o link https:// de uma imagem. Vazio: o talher no lugar da foto."
            >
              {(id, d) => (
                <input
                  id={id}
                  className="entrada"
                  type="url"
                  inputMode="url"
                  maxLength={500}
                  placeholder="https://…"
                  value={f.imagemUrl}
                  aria-invalid={Boolean(erros.imagemUrl)}
                  aria-describedby={d}
                  onChange={(e) => mudar('imagemUrl', e.target.value)}
                />
              )}
            </Campo>
            <div className="foto-produto inteiro">
              {fotoValida(f.imagemUrl) && f.imagemUrl.trim() !== '' && (
                <img src={f.imagemUrl.trim()} alt="Foto do produto" className="foto-produto__previa" />
              )}
              <div className="acoes">
                <label className={`botao botao--pequeno${enviandoFoto || salvando ? ' botao--desabilitado' : ''}`}>
                  {enviandoFoto ? 'Enviando a foto…' : f.imagemUrl.trim() ? 'Trocar por foto do computador…' : 'Enviar foto do computador…'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="visualmente-oculto"
                    disabled={enviandoFoto || salvando}
                    onChange={(e) => {
                      const a = e.target.files?.[0];
                      e.target.value = '';
                      if (a) enviarFoto(a);
                    }}
                  />
                </label>
                {f.imagemUrl.trim() !== '' && !enviandoFoto && (
                  <button type="button" className="botao botao--pequeno" onClick={() => mudar('imagemUrl', '')}>
                    Tirar a foto
                  </button>
                )}
              </div>
            </div>
            <Campo rotulo="Categoria" erro={erros.categoriaId}>
              {(id, d) => (
                <select
                  id={id}
                  className="entrada"
                  value={f.categoriaId}
                  aria-describedby={d}
                  onChange={(e) => mudar('categoriaId', e.target.value)}
                >
                  <option value="">Escolha…</option>
                  {dados.categorias.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                      {c.ativo ? '' : ' (inativa)'}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
            <Campo rotulo="Ilha de impressão" ajuda="Cozinha onde sai o papel deste produto (Ilhas de impressão)">
              {(id, d) => (
                <select id={id} className="entrada" value={f.ilhaId} aria-describedby={d} onChange={(e) => mudar('ilhaId', e.target.value)}>
                  <option value="">{textoSegueCategoria(f, dados)}</option>
                  {dados.ilhas.filter((i) => i.ativa || i.id === Number(f.ilhaId)).map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.nome}
                      {i.ativa ? '' : ' (desativada)'}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
            <Campo
              rotulo="Pizza"
              erro={erros.pizza}
              className="inteiro"
              ajuda="Sabor de pizza: o preço é o do tamanho escolhido (Tamanhos de pizza). “Monte sua pizza”: o cliente escolhe o tamanho e os sabores (só um por loja)."
            >
              {(id, d) => (
                <select id={id} className="entrada" value={f.pizza} aria-describedby={d} onChange={(e) => mudar('pizza', e.target.value)}>
                  {TIPOS_PIZZA.map(([valor, rotulo]) => (
                    <option key={valor} value={valor}>
                      {rotulo}
                    </option>
                  ))}
                </select>
              )}
            </Campo>
            {pizza ? (
              <div className="campo">
                <span className="campo__rotulo">Preço</span>
                <span>{precoDaPizzaNaLista(dados.pizza.tamanhos)} · pelo tamanho</span>
              </div>
            ) : (
              <>
              <div className="campo">
                <span className="campo__rotulo">Tipo de preço</span>
                <div className="opcoes" role="radiogroup" aria-label="Tipo de preço">
                  {[
                    ['UNIDADE', 'Por unidade'],
                    ['POR_KG', 'Por quilo'],
                  ].map(([valor, rotulo]) => (
                    <label key={valor} className="opcao">
                      <input
                        type="radio"
                        name="tipoPreco"
                        checked={f.tipoPreco === valor}
                        onChange={() => mudar('tipoPreco', valor)}
                      />
                      {rotulo}
                    </label>
                  ))}
                </div>
              </div>
              {comOpcoes ? (
                <div className="campo">
                  <span className="campo__rotulo">Preço</span>
                  <span>{faixaDoProduto(f.opcoes)} · pela opção escolhida</span>
                </div>
              ) : (
                <Campo rotulo={porKg ? 'Preço do quilo (R$)' : 'Preço (R$)'} erro={erros.precoCentavos}>
                  {(id, d) => (
                    <CampoDinheiro
                      id={id}
                      valor={f.precoCentavos}
                      invalido={Boolean(erros.precoCentavos)}
                      descritoPor={d}
                      aoMudar={(c) => mudar('precoCentavos', c)}
                    />
                  )}
                </Campo>
              )}
              </>
            )}
            <Campo rotulo="Ordem na categoria" erro={erros.ordem} ajuda="Menor aparece primeiro">
              {(id, d) => (
                <input
                  id={id}
                  className="entrada entrada--curta"
                  inputMode="numeric"
                  value={f.ordem}
                  aria-describedby={d}
                  onChange={(e) => mudar('ordem', e.target.value.replace(/\D/g, ''))}
                />
              )}
            </Campo>

            <div className="campo inteiro">
              <span className="campo__rotulo">Turnos</span>
              <div className="opcoes">
                {dados.turnos.map((t) => (
                  <label key={t.id} className="opcao">
                    <input
                      type="checkbox"
                      checked={f.turnoIds.includes(t.id)}
                      onChange={(e) =>
                        mudar('turnoIds', e.target.checked ? [...f.turnoIds, t.id] : f.turnoIds.filter((x) => x !== t.id))
                      }
                    />
                    {t.nome}
                  </label>
                ))}
              </div>
              {!f.turnoIds.length && <span className="campo__ajuda">Sem turno, o produto não aparece em lugar nenhum.</span>}
            </div>

            <div className="campo">
              <Interruptor ligado={f.ativo} aoMudar={(v) => mudar('ativo', v)} rotulo="Ativo" />
            </div>
            <div className="campo">
              <Interruptor ligado={f.vendidoNoSite} aoMudar={(v) => mudar('vendidoNoSite', v)} rotulo="Vendido no site" />
            </div>
            <div className="campo">
              <Interruptor
                ligado={f.sugerirNaSacola}
                aoMudar={(v) => mudar('sugerirNaSacola', v)}
                rotulo="Sugerir na sacola"
              />
              <span className="campo__ajuda">Aparece em "Peça também" na sacola do site. Nenhum marcado: o site sugere as bebidas.</span>
            </div>
          </div>

          <SecaoOpcoes
            f={f}
            pizza={pizza}
            porKg={porKg}
            erro={erros.opcoes}
            aoMudar={(novo) => {
              setF((x) => ({ ...x, ...novo }));
              setErros((e) => (e.opcoes ? { ...e, opcoes: undefined } : e));
            }}
          />

          <SecaoEscolhas
            grupos={f.escolhas}
            pizza={pizza}
            porKg={porKg}
            erro={erros.escolhas}
            aoMudar={(escolhas) => {
              setF((x) => ({ ...x, escolhas }));
              setErros((e) => (e.escolhas ? { ...e, escolhas: undefined } : e));
            }}
          />

          <fieldset className="cartao" style={{ padding: '12px 16px 4px', margin: '4px 0 16px', boxShadow: 'none' }}>
            <legend className="campo__rotulo" style={{ padding: '0 4px' }}>
              Estoque
            </legend>
            {pizza ? (
              <p className="suave" style={{ marginTop: 0 }}>
                Pizza não controla estoque nem consome insumos (por enquanto).
              </p>
            ) : porKg ? (
              <p className="suave" style={{ marginTop: 0 }}>
                Produto por quilo não controla estoque nem consome insumos.
              </p>
            ) : (
              <>
                <div className="campo">
                  <Interruptor
                    ligado={f.controlaEstoque}
                    aoMudar={(v) => mudar('controlaEstoque', v)}
                    rotulo="Controla estoque próprio (ex.: bebidas)"
                  />
                </div>
                {f.controlaEstoque && (
                  <div className="grade-form">
                    <Campo rotulo="Estoque mínimo" erro={erros.estoqueMinimo} ajuda="Abaixo disso fica vermelho em Estoque">
                      {(id, d) => (
                        <input
                          id={id}
                          className="entrada entrada--curta"
                          inputMode="numeric"
                          placeholder="Sem mínimo"
                          value={f.estoqueMinimo}
                          aria-describedby={d}
                          onChange={(e) => mudar('estoqueMinimo', e.target.value.replace(/\D/g, ''))}
                        />
                      )}
                    </Campo>
                    <div className="campo">
                      <span className="campo__rotulo">Saldo</span>
                      <span>
                        {produto?.controlaEstoque ? `${produto.estoque} un.` : 'Começa em 0'} ·{' '}
                        <button type="button" className="botao botao--texto" onClick={irParaEstoque}>
                          entrada e ajuste em Estoque
                        </button>
                      </span>
                    </div>
                  </div>
                )}

                <div className="campo">
                  <span className="campo__rotulo">Insumos que consome (por unidade vendida)</span>
                  {f.insumos.map((linha, i) => (
                    <div key={i} className="linha-insumo">
                      <select
                        className="entrada"
                        aria-label="Insumo"
                        value={linha.insumoId}
                        onChange={(e) =>
                          mudar(
                            'insumos',
                            f.insumos.map((x, k) => (k === i ? { ...x, insumoId: Number(e.target.value) } : x)),
                          )
                        }
                      >
                        <option value="">Escolha…</option>
                        {dados.insumos.map((ins) => (
                          <option key={ins.id} value={ins.id}>
                            {ins.nome}
                          </option>
                        ))}
                      </select>
                      <input
                        className="entrada"
                        aria-label="Quantidade"
                        inputMode="numeric"
                        value={linha.quantidade}
                        onChange={(e) =>
                          mudar(
                            'insumos',
                            f.insumos.map((x, k) =>
                              k === i ? { ...x, quantidade: Number(e.target.value.replace(/\D/g, '')) || '' } : x,
                            ),
                          )
                        }
                      />
                      <button
                        type="button"
                        className="botao botao--icone botao--perigo"
                        aria-label="Remover insumo"
                        onClick={() => mudar('insumos', f.insumos.filter((_, k) => k !== i))}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  {erros.insumos && <span className="campo__erro">{erros.insumos}</span>}
                  <div>
                    <button
                      type="button"
                      className="botao botao--pequeno"
                      disabled={!dados.insumos.length}
                      onClick={() => mudar('insumos', [...f.insumos, { insumoId: '', quantidade: 1 }])}
                    >
                      + Insumo
                    </button>
                  </div>
                </div>
              </>
            )}
          </fieldset>

          <SecaoAdicionais
            porKg={porKg}
            pizza={pizza}
            cadastro={dados.adicionais}
            ids={f.adicionalIds}
            aoMudar={(ids) => mudar('adicionalIds', ids)}
            erro={erros.adicionalIds}
            irParaAdicionais={irParaAdicionais}
          />
        </>
      )}
    </Dialogo>
  );
}

/**
 * Escolha obrigatória do produto (ex.: Tamanho: Copo R$ 10,00 / Jarra R$ 20,00; Sabor: Laranja /
 * Uva). O cliente escolhe uma ao pedir, no app e no PDV; o preço do item é o da opção.
 */
function SecaoOpcoes({ f, pizza, porKg, erro, aoMudar }) {
  const mudarOpcao = (chave, campo, valor) => aoMudar({ opcoes: f.opcoes.map((o) => (o.chave === chave ? { ...o, [campo]: valor } : o)) });
  return (
    <fieldset className="cartao" style={{ padding: '12px 16px 4px', margin: '4px 0 16px', boxShadow: 'none', minWidth: 0 }}>
      <legend className="campo__rotulo" style={{ padding: '0 4px' }}>
        Escolha obrigatória
      </legend>
      {pizza ? (
        <p className="suave" style={{ marginTop: 0 }}>
          Pizza não tem esta escolha: o tamanho é escolhido na própria pizza.
        </p>
      ) : porKg ? (
        <p className="suave" style={{ marginTop: 0 }}>
          Produto por quilo não tem esta escolha.
        </p>
      ) : (
        <>
          <div className="campo">
            <Interruptor
              ligado={f.temOpcoes}
              aoMudar={(v) => aoMudar(v ? ligarOpcoes(f) : { temOpcoes: false })}
              rotulo="O cliente escolhe uma opção (ex.: Copo ou Jarra)"
            />
            <span className="campo__ajuda">O preço do produto passa a ser o da opção escolhida; no cardápio aparece a faixa (de R$ 10,00 a R$ 20,00).</span>
          </div>
          {f.temOpcoes && (
            <div className="campo">
              <Campo rotulo="Título da escolha" ajuda="Ex.: Tamanho, Sabor">
                {(id, d) => (
                  <input
                    id={id}
                    className="entrada"
                    maxLength={30}
                    placeholder="Tamanho"
                    value={f.tituloOpcoes}
                    aria-describedby={d}
                    onChange={(e) => aoMudar({ tituloOpcoes: e.target.value })}
                  />
                )}
              </Campo>
              <span className="campo__rotulo">Opções (na ordem em que aparecem)</span>
              {f.opcoes.map((o, i) => (
                <div key={o.chave} className="linha-opcao">
                  <input
                    className="entrada"
                    maxLength={40}
                    placeholder="Copo"
                    aria-label={`Nome da opção ${i + 1}`}
                    value={o.nome}
                    onChange={(e) => mudarOpcao(o.chave, 'nome', e.target.value)}
                  />
                  <CampoDinheiro valor={o.precoCentavos} aoMudar={(c) => mudarOpcao(o.chave, 'precoCentavos', c)} aria-label={`Preço da opção ${i + 1}`} />
                  <label className="opcao" title="Desativada não aparece no cardápio">
                    <input type="checkbox" checked={o.ativo} onChange={(e) => mudarOpcao(o.chave, 'ativo', e.target.checked)} />
                    Ativa
                  </label>
                  <button type="button" className="botao botao--icone" aria-label={`Subir ${o.nome || 'opção'}`} disabled={i === 0} onClick={() => aoMudar({ opcoes: moverOpcao(f.opcoes, i, -1) })}>
                    ↑
                  </button>
                  <button type="button" className="botao botao--icone" aria-label={`Descer ${o.nome || 'opção'}`} disabled={i === f.opcoes.length - 1} onClick={() => aoMudar({ opcoes: moverOpcao(f.opcoes, i, 1) })}>
                    ↓
                  </button>
                  <button type="button" className="botao botao--icone botao--perigo" aria-label={`Tirar ${o.nome || 'opção'}`} onClick={() => aoMudar({ opcoes: tirarOpcao(f.opcoes, o.chave) })}>
                    ×
                  </button>
                </div>
              ))}
              {erro && <span className="campo__erro">{erro}</span>}
              <span className="campo__ajuda">Opção que já foi vendida e sai da lista fica guardada como desativada (os pedidos antigos continuam certos).</span>
              <div>
                <button type="button" className="botao botao--pequeno" disabled={f.opcoes.length >= 10} onClick={() => aoMudar({ opcoes: [...f.opcoes, linhaDeOpcao()] })}>
                  + Opção
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}

/**
 * Outras escolhas do produto (além da que define o preço): grupos com mínimo e máximo de opções
 * marcadas, cada opção com um acréscimo (zero = sem custo). Ex.: Açúcar (escolha 1): Com / Sem /
 * Adoçante + R$ 0,50; Molhos (escolha até 2). O cliente marca no app e o PDV pergunta no toque.
 */
function SecaoEscolhas({ grupos, pizza, porKg, erro, aoMudar }) {
  const numero = (v) => (v === '' ? '' : Number(v));
  return (
    <fieldset className="cartao" style={{ padding: '12px 16px 4px', margin: '4px 0 16px', boxShadow: 'none', minWidth: 0 }}>
      <legend className="campo__rotulo" style={{ padding: '0 4px' }}>
        Outras escolhas
      </legend>
      {pizza ? (
        <p className="suave" style={{ marginTop: 0 }}>
          Pizza não tem outras escolhas: sabores e borda são escolhidos na própria pizza.
        </p>
      ) : porKg ? (
        <p className="suave" style={{ marginTop: 0 }}>
          Produto por quilo não tem outras escolhas.
        </p>
      ) : (
        <div className="campo">
          <span className="campo__ajuda" style={{ marginTop: 0 }}>
            Ex.: Açúcar (Com, Sem, Adoçante) ou Molhos. Cada opção pode ter um acréscimo no preço (R$ 0,00 = sem custo). Mínimo 0 = opcional.
          </span>
          {grupos.map((g, gi) => (
            <div key={g.chave} className="cartao" style={{ padding: '10px 12px', margin: '8px 0', boxShadow: 'none', border: '1px solid var(--cor-borda)' }}>
              <div className="linha-opcao" style={{ borderBottom: 0 }}>
                <input
                  className="entrada"
                  maxLength={30}
                  placeholder="Açúcar"
                  aria-label={`Título da escolha ${gi + 1}`}
                  value={g.titulo}
                  onChange={(e) => aoMudar(mudarGrupo(grupos, g.chave, { titulo: e.target.value }))}
                />
                <label className="opcao">
                  Mínimo
                  <input
                    className="entrada"
                    style={{ width: 64 }}
                    type="number"
                    min={0}
                    max={15}
                    value={g.minimo}
                    onChange={(e) => aoMudar(mudarGrupo(grupos, g.chave, { minimo: numero(e.target.value) }))}
                  />
                </label>
                <label className="opcao">
                  Máximo
                  <input
                    className="entrada"
                    style={{ width: 64 }}
                    type="number"
                    min={1}
                    max={15}
                    value={g.maximo}
                    onChange={(e) => aoMudar(mudarGrupo(grupos, g.chave, { maximo: numero(e.target.value) }))}
                  />
                </label>
                <label className="opcao" title="Desativada não aparece no cardápio">
                  <input type="checkbox" checked={g.ativo} onChange={(e) => aoMudar(mudarGrupo(grupos, g.chave, { ativo: e.target.checked }))} />
                  Ativa
                </label>
                <button type="button" className="botao botao--icone" aria-label={`Subir ${g.titulo || 'escolha'}`} disabled={gi === 0} onClick={() => aoMudar(moverOpcao(grupos, gi, -1))}>
                  ↑
                </button>
                <button type="button" className="botao botao--icone" aria-label={`Descer ${g.titulo || 'escolha'}`} disabled={gi === grupos.length - 1} onClick={() => aoMudar(moverOpcao(grupos, gi, 1))}>
                  ↓
                </button>
                <button type="button" className="botao botao--icone botao--perigo" aria-label={`Tirar ${g.titulo || 'escolha'}`} onClick={() => aoMudar(grupos.filter((x) => x.chave !== g.chave))}>
                  ×
                </button>
              </div>
              <span className="campo__ajuda">{resumoDaRegra(g)}</span>
              {g.itens.map((o, i) => (
                <div key={o.chave} className="linha-opcao">
                  <input
                    className="entrada"
                    maxLength={40}
                    placeholder="Sem açúcar"
                    aria-label={`Opção ${i + 1} de ${g.titulo || 'escolha'}`}
                    value={o.nome}
                    onChange={(e) => aoMudar(mudarOpcaoDoGrupo(grupos, g.chave, o.chave, { nome: e.target.value }))}
                  />
                  <CampoDinheiro
                    valor={o.precoCentavos}
                    aoMudar={(c) => aoMudar(mudarOpcaoDoGrupo(grupos, g.chave, o.chave, { precoCentavos: c }))}
                    aria-label={`Acréscimo da opção ${i + 1} de ${g.titulo || 'escolha'}`}
                  />
                  <label className="opcao" title="Desativada não aparece no cardápio">
                    <input type="checkbox" checked={o.ativo} onChange={(e) => aoMudar(mudarOpcaoDoGrupo(grupos, g.chave, o.chave, { ativo: e.target.checked }))} />
                    Ativa
                  </label>
                  <button type="button" className="botao botao--icone" aria-label={`Subir ${o.nome || 'opção'}`} disabled={i === 0} onClick={() => aoMudar(mudarGrupo(grupos, g.chave, { itens: moverOpcao(g.itens, i, -1) }))}>
                    ↑
                  </button>
                  <button type="button" className="botao botao--icone" aria-label={`Descer ${o.nome || 'opção'}`} disabled={i === g.itens.length - 1} onClick={() => aoMudar(mudarGrupo(grupos, g.chave, { itens: moverOpcao(g.itens, i, 1) }))}>
                    ↓
                  </button>
                  <button type="button" className="botao botao--icone botao--perigo" aria-label={`Tirar ${o.nome || 'opção'}`} onClick={() => aoMudar(mudarGrupo(grupos, g.chave, { itens: g.itens.filter((x) => x.chave !== o.chave) }))}>
                    ×
                  </button>
                </div>
              ))}
              <div style={{ marginTop: 6 }}>
                <button type="button" className="botao botao--pequeno" disabled={g.itens.length >= OPCOES_POR_GRUPO_MAX} onClick={() => aoMudar(mudarGrupo(grupos, g.chave, { itens: [...g.itens, opcaoNova()] }))}>
                  + Opção
                </button>
              </div>
            </div>
          ))}
          {erro && <span className="campo__erro">{erro}</span>}
          {grupos.length > 0 && (
            <span className="campo__ajuda">Opção ou escolha que já foi vendida e sai da lista fica guardada como desativada.</span>
          )}
          <div>
            <button type="button" className="botao botao--pequeno" disabled={grupos.length >= GRUPOS_MAX} onClick={() => aoMudar([...grupos, grupoNovo()])}>
              + Escolha
            </button>
          </div>
        </div>
      )}
    </fieldset>
  );
}

/**
 * Adicionais oferecidos no produto: "Disponibilizar todos" (os cadastrados
 * agora; um criado depois não entra sozinho), um por um, e × para tirar.
 */
function SecaoAdicionais({ porKg, pizza, cadastro, ids, aoMudar, erro, irParaAdicionais }) {
  const escolhidos = adicionaisEscolhidos(cadastro, ids);
  const fora = adicionaisFora(cadastro, ids);
  return (
    <fieldset className="cartao" style={{ padding: '12px 16px 4px', margin: '4px 0 16px', boxShadow: 'none', minWidth: 0 }}>
      <legend className="campo__rotulo" style={{ padding: '0 4px' }}>
        Adicionais
      </legend>
      {pizza ? (
        <p className="suave" style={{ marginTop: 0 }}>
          Pizza não tem adicionais: o cliente escolhe a borda na própria pizza (Tamanhos de pizza).
        </p>
      ) : porKg ? (
        <p className="suave" style={{ marginTop: 0 }}>
          Produto por quilo não tem adicionais.
        </p>
      ) : !cadastro.length ? (
        <p className="suave" style={{ marginTop: 0 }}>
          Nenhum adicional cadastrado.{' '}
          <button type="button" className="botao botao--texto" onClick={irParaAdicionais}>
            Cadastrar em Adicionais
          </button>
        </p>
      ) : (
        <div className="campo">
          <span className="campo__rotulo">Extras que o cliente pode escolher neste produto (preço por unidade)</span>
          {escolhidos.map((a) => (
            <div key={a.id} className="linha-adicional">
              <span className={a.ativo ? undefined : 'suave'}>
                {a.nome} · {a.precoCentavos ? formatarReais(a.precoCentavos) : 'grátis'}
                {!a.ativo && ' (desativado: não aparece agora)'}
              </span>
              <button
                type="button"
                className="botao botao--icone botao--perigo"
                aria-label={`Tirar ${a.nome} deste produto`}
                onClick={() => aoMudar(tirarAdicional(ids, a.id))}
              >
                ×
              </button>
            </div>
          ))}
          {!escolhidos.length && <span className="suave">Nenhum adicional neste produto.</span>}
          {erro && <span className="campo__erro">{erro}</span>}
          <div className="acoes" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="botao botao--pequeno"
              style={{ whiteSpace: 'normal', textAlign: 'left' }}
              disabled={!fora.length}
              onClick={() => aoMudar(todosOsAdicionais(cadastro))}
            >
              Disponibilizar todos os adicionais neste produto
            </button>
            {fora.length > 0 && (
              <select
                className="entrada"
                style={{ width: 'auto', minWidth: 190, maxWidth: '100%' }}
                aria-label="Adicionar um adicional"
                value=""
                onChange={(e) => e.target.value && aoMudar(incluirAdicional(ids, Number(e.target.value), cadastro))}
              >
                <option value="">+ Adicionar um…</option>
                {fora.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nome} ({a.precoCentavos ? formatarReais(a.precoCentavos) : 'grátis'}){a.ativo ? '' : ' · desativado'}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
}
