import { useState } from 'react';
import { api } from '../lib/api.js';
import { formatarDataHora } from '../lib/formatar.js';
import { formatarReais } from '../lib/dinheiro.js';
import { Campo, Confirmar, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';
import {
  TIPOS,
  cupomParaApi,
  errosDaApi,
  etiquetaDaSituacao,
  formularioDoCupom,
  periodoPadrao,
  periodoParaApi,
  textoDaForma,
  textoDoDesconto,
  textoDosResgates,
} from '../lib/cupons.js';

/**
 * Plataforma (só ADMIN): os cupons da aba "Cupons" do app. O ADMIN cria o código, o desconto (valor
 * fixo ou porcentagem sobre os produtos), o pedido mínimo, o período e quantas pessoas podem pegar;
 * o cliente digita o código no app e usa num pedido de qualquer loja. Quem paga é o Taaki: embaixo,
 * onde cada desconto foi usado, por loja (para descontar da mensalidade, fora do sistema).
 */
export function TelaCupons() {
  const carga = useCarregar(() => api.plataforma.cupons.listar());
  const avisar = useAvisar();
  const [editando, setEditando] = useState(null); // null | 'novo' | cupom
  const [detalhe, setDetalhe] = useState(null);
  const [confirmar, setConfirmar] = useState(null);

  function alternarAtivo(c) {
    setConfirmar({
      titulo: c.ativo ? `Desativar o cupom ${c.codigo}?` : `Reativar o cupom ${c.codigo}?`,
      texto: c.ativo
        ? 'Ninguém mais consegue pegar nem usar este cupom (quem já pegou vê como encerrado). Os pedidos já feitos não mudam.'
        : 'O cupom volta a valer dentro do período, para quem já pegou e para quem ainda pegar.',
      confirmar: c.ativo ? 'Desativar' : 'Reativar',
      acao: async () => {
        await api.plataforma.cupons.salvar(c.id, { ativo: !c.ativo });
        avisar(c.ativo ? `Cupom ${c.codigo} desativado.` : `Cupom ${c.codigo} reativado.`);
        await carga.recarregar();
      },
    });
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Cupons</h1>
          <p className="pagina__sub">
            O cliente digita o código na aba “Cupons” do app e usa num pedido de qualquer loja. O desconto é só nos produtos (a taxa de
            entrega não muda) e quem paga é o Taaki. Um cupom por pedido.
          </p>
        </div>
        <button type="button" className="botao botao--primario" onClick={() => setEditando('novo')}>
          + Novo cupom
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {({ cupons }) => (
          <>
            <ListaCupons cupons={cupons} aoEditar={setEditando} aoVer={setDetalhe} aoAlternar={alternarAtivo} />
            <Relatorio cupons={cupons} />
          </>
        )}
      </EstadoCarga>
      <FormCupom
        cupom={editando}
        aoFechar={() => setEditando(null)}
        aoSalvar={async (c, novo) => {
          setEditando(null);
          avisar(novo ? `Cupom ${c.codigo} criado.` : `Cupom ${c.codigo} salvo.`);
          await carga.recarregar();
        }}
      />
      <DetalheCupom cupom={detalhe} aoFechar={() => setDetalhe(null)} />
      <Confirmar pedido={confirmar} aoFechar={() => setConfirmar(null)} />
    </>
  );
}

function ListaCupons({ cupons, aoEditar, aoVer, aoAlternar }) {
  if (cupons.length === 0) {
    return (
      <section className="cartao">
        <div className="cartao__corpo">
          <p className="estado">Nenhum cupom ainda. Crie o primeiro em “+ Novo cupom”.</p>
        </div>
      </section>
    );
  }
  return (
    <section className="cartao">
      <div className="tabela-rolagem">
        <table className="tabela tabela--empilhada">
          <thead>
            <tr>
              <th>Código</th>
              <th>Desconto</th>
              <th>Quem pegou</th>
              <th className="num">Usados</th>
              <th className="num">Desconto dado</th>
              <th>Período</th>
              <th className="fim">
                <span className="visualmente-oculto">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {cupons.map((c) => {
              const etiqueta = etiquetaDaSituacao(c.situacao);
              return (
                <tr key={c.id}>
                  <td>
                    <strong className="codigo-cupom">{c.codigo}</strong> <span className={etiqueta.classe}>{etiqueta.texto}</span>
                    {c.descricao && <div className="suave">{c.descricao}</div>}
                  </td>
                  <td>
                    <span className="rotulo-celular">Desconto: </span>
                    {textoDoDesconto(c)}
                    <div className="suave">{c.minimoCentavos > 0 ? `Pedido mínimo ${formatarReais(c.minimoCentavos)}` : 'Sem pedido mínimo'}</div>
                    {!c.exigirCelularVerificado && <div className="suave">Sem confirmar o celular</div>}
                  </td>
                  <td>
                    <span className="rotulo-celular">Quem pegou: </span>
                    {textoDosResgates(c)}
                  </td>
                  <td className="num">
                    <span className="rotulo-celular">Usados: </span>
                    {c.usados}
                  </td>
                  <td className="num">
                    <span className="rotulo-celular">Desconto dado: </span>
                    <strong>{formatarReais(c.descontoCentavos)}</strong>
                  </td>
                  <td>
                    <span className="rotulo-celular">Período: </span>
                    {formatarDataHora(c.inicio)} até {formatarDataHora(c.fim)}
                  </td>
                  <td className="fim">
                    <div className="acoes">
                      <button type="button" className="botao botao--texto botao--pequeno" onClick={() => aoVer(c)}>
                        Quem pegou
                      </button>
                      <button type="button" className="botao botao--texto botao--pequeno" onClick={() => aoEditar(c)}>
                        Editar
                      </button>
                      <button type="button" className="botao botao--texto botao--pequeno" onClick={() => aoAlternar(c)}>
                        {c.ativo ? 'Desativar' : 'Reativar'}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FormCupom({ cupom, aoFechar, aoSalvar }) {
  const novo = cupom === 'novo';
  const aberto = Boolean(cupom);
  const [f, setF] = useState(() => formularioDoCupom(null));
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [abertoPara, setAbertoPara] = useState(null);
  // Reabre o formulário com os dados do cupom escolhido (ou vazio para o novo).
  if (aberto && abertoPara !== cupom) {
    setAbertoPara(cupom);
    setF(formularioDoCupom(novo ? null : cupom));
    setErros({});
    setErroGeral('');
  }
  if (!aberto && abertoPara !== null) setAbertoPara(null);
  const comResgates = !novo && cupom?.resgatados > 0;

  const mudar = (campo) => (e) => {
    const valor = e?.target ? e.target.value : e;
    setF((x) => ({ ...x, [campo]: valor }));
    setErros((x) => ({ ...x, [campo]: undefined }));
  };

  async function salvar() {
    const { corpo, erros: e } = cupomParaApi(f);
    setErros(e);
    setErroGeral('');
    if (Object.keys(e).length) return;
    setSalvando(true);
    try {
      const r = novo ? await api.plataforma.cupons.criar(corpo) : await api.plataforma.cupons.salvar(cupom.id, corpo);
      await aoSalvar(r.cupom, novo);
    } catch (err) {
      const porCampo = errosDaApi(err);
      setErros(porCampo);
      if (!Object.keys(porCampo).length) setErroGeral(err.message);
    } finally {
      setSalvando(false);
    }
  }

  const entrada = (campo, rotulo, { ajuda, inputMode, placeholder, classe = 'entrada', ...resto } = {}) => (
    <Campo rotulo={rotulo} ajuda={ajuda} erro={erros[campo]}>
      {(id, d) => (
        <input
          id={id}
          className={classe}
          inputMode={inputMode}
          placeholder={placeholder}
          value={f[campo]}
          aria-invalid={Boolean(erros[campo]) || undefined}
          aria-describedby={d}
          onChange={mudar(campo)}
          {...resto}
        />
      )}
    </Campo>
  );

  return (
    <Dialogo
      aberto={aberto}
      largo
      titulo={novo ? 'Novo cupom' : `Editar o cupom ${cupom?.codigo ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={salvar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : novo ? 'Criar cupom' : 'Salvar'}
          </button>
        </>
      }
    >
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      <div className="grade-form">
        {entrada('codigo', 'Código que o cliente digita', {
          ajuda: comResgates ? 'Alguém já pegou este cupom: o código não muda mais.' : '3 a 20 letras ou números, sem espaço. Ex.: BAILE10',
          classe: 'entrada entrada--codigo',
          maxLength: 20,
          autoCapitalize: 'characters',
          disabled: comResgates,
        })}
        {entrada('descricao', 'Descrição (opcional, só para você)', { maxLength: 80, placeholder: 'Ex.: Baile de sábado' })}
        <div className="campo inteiro">
          <span className="campo__rotulo">Tipo de desconto</span>
          <div className="opcoes" role="radiogroup" aria-label="Tipo de desconto">
            {TIPOS.map(([valor, rotulo]) => (
              <label key={valor} className="opcao">
                <input type="radio" name="tipo-cupom" value={valor} checked={f.tipo === valor} onChange={mudar('tipo')} /> {rotulo}
              </label>
            ))}
          </div>
        </div>
        {f.tipo === 'VALOR'
          ? entrada('valor', 'Valor do desconto (R$)', { inputMode: 'decimal', placeholder: '10,00', classe: 'entrada entrada--dinheiro entrada--curta', ajuda: 'Nunca passa do valor dos produtos.' })
          : (
            <>
              {entrada('percentual', 'Porcentagem (%)', { inputMode: 'numeric', placeholder: '15', classe: 'entrada entrada--curta', ajuda: 'De 1 a 100, sobre os produtos.' })}
              {entrada('teto', 'Desconto máximo (R$, opcional)', { inputMode: 'decimal', placeholder: 'Sem teto', classe: 'entrada entrada--dinheiro entrada--curta', ajuda: 'Ex.: 15% até R$ 10,00. Vazio = sem teto.' })}
            </>
          )}
        {entrada('minimo', 'Pedido mínimo em produtos (R$, opcional)', { inputMode: 'decimal', placeholder: 'Sem mínimo', classe: 'entrada entrada--dinheiro entrada--curta' })}
        {entrada('quantidade', 'Quantas pessoas podem pegar', {
          inputMode: 'numeric',
          classe: 'entrada entrada--curta',
          ajuda: comResgates ? `${cupom.resgatados} já pegaram: não pode ser menos que isso.` : 'Os primeiros que digitarem o código levam.',
        })}
        {entrada('inicio', 'Começa em (horário de Brasília)', { type: 'datetime-local' })}
        {entrada('fim', 'Termina em (horário de Brasília)', { type: 'datetime-local', ajuda: 'Depois disso ninguém pega nem usa (quem pegou e não usou perde).' })}
        <div className="campo inteiro">
          <Interruptor
            ligado={f.exigirCelularVerificado}
            aoMudar={mudar('exigirCelularVerificado')}
            rotulo="Exigir celular confirmado para pegar"
          />
          <span className="campo__ajuda">
            {f.exigirCelularVerificado
              ? 'Garante uma vez por pessoa: o cliente confirma o celular com o código por SMS antes de pegar.'
              : 'Desligado: basta estar logado. Vale uma vez por conta e pelo celular do cadastro, que não é confirmado (quem criar outra conta com outro número pega de novo).'}
          </span>
        </div>
        <div className="campo inteiro">
          <Interruptor ligado={f.ativo} aoMudar={mudar('ativo')} rotulo="Cupom ativo" />
          <span className="campo__ajuda">Desativado, ninguém pega nem usa, mesmo dentro do período.</span>
        </div>
      </div>
    </Dialogo>
  );
}

function DetalheCupom({ cupom, aoFechar }) {
  const carga = useCarregar(() => (cupom ? api.plataforma.cupons.detalhe(cupom.id) : Promise.resolve(null)), [cupom?.id]);
  return (
    <Dialogo
      aberto={Boolean(cupom)}
      largo
      titulo={cupom ? `Quem pegou o cupom ${cupom.codigo}` : ''}
      aoFechar={aoFechar}
      rodape={
        <button type="button" className="botao" onClick={aoFechar}>
          Fechar
        </button>
      }
    >
      {cupom && (
        <EstadoCarga carga={carga}>
          {(d) =>
            !d ? null : d.resgates.length === 0 ? (
              <p className="estado">Ninguém pegou este cupom ainda.</p>
            ) : (
              <>
                <p>
                  {textoDosResgates(d.cupom)} · {d.cupom.usados} {d.cupom.usados === 1 ? 'usou' : 'usaram'} · desconto dado{' '}
                  <strong>{formatarReais(d.cupom.descontoCentavos)}</strong>
                </p>
                <div className="tabela-rolagem">
                  <table className="tabela tabela--empilhada">
                    <thead>
                      <tr>
                        <th>Pegou em</th>
                        <th>Cliente</th>
                        <th>Usou em</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.resgates.map((r) => (
                        <tr key={r.id}>
                          <td>{formatarDataHora(r.resgatadoEm)}</td>
                          <td>
                            <span className="rotulo-celular">Cliente: </span>
                            {r.cliente.nome}
                            {r.cliente.telefone && <div className="suave">{r.cliente.telefone}</div>}
                          </td>
                          <td>
                            <span className="rotulo-celular">Usou em: </span>
                            {r.pedido ? (
                              <>
                                {r.pedido.loja} · pedido {r.pedido.numeroDia != null ? `#${r.pedido.numeroDia}` : `id ${r.pedido.id}`} ·{' '}
                                {formatarReais(r.pedido.descontoCentavos)}
                              </>
                            ) : (
                              <span className="suave">Ainda não usou</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )
          }
        </EstadoCarga>
      )}
    </Dialogo>
  );
}

function Relatorio({ cupons }) {
  const [periodo, setPeriodo] = useState(() => periodoPadrao());
  const [cupomId, setCupomId] = useState('');
  const [aberta, setAberta] = useState(null);
  const filtro = periodoParaApi(periodo);
  const carga = useCarregar(
    () => api.plataforma.cupons.relatorio({ ...filtro, cupomId: cupomId || undefined }),
    [filtro.de, filtro.ate, cupomId],
  );

  return (
    <section className="cartao" style={{ marginTop: 16 }}>
      <div className="cartao__topo">
        <h2 className="cartao__titulo">Onde os cupons foram usados</h2>
      </div>
      <div className="cartao__corpo">
        <div className="grade-form">
          <Campo rotulo="De (Brasília)">
            {(id) => (
              <input id={id} type="datetime-local" className="entrada" value={periodo.de} onChange={(e) => setPeriodo((p) => ({ ...p, de: e.target.value }))} />
            )}
          </Campo>
          <Campo rotulo="Até (Brasília, vazio = agora)">
            {(id) => (
              <input id={id} type="datetime-local" className="entrada" value={periodo.ate} onChange={(e) => setPeriodo((p) => ({ ...p, ate: e.target.value }))} />
            )}
          </Campo>
          <Campo rotulo="Cupom">
            {(id) => (
              <select id={id} className="entrada" value={cupomId} onChange={(e) => setCupomId(e.target.value)}>
                <option value="">Todos os cupons</option>
                {cupons.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.codigo}
                  </option>
                ))}
              </select>
            )}
          </Campo>
        </div>
        <p className="suave">Só pedidos pagos ou em andamento: cancelados, expirados e Pix/cartão ainda sem pagamento ficam de fora.</p>
        <EstadoCarga carga={carga}>
          {({ relatorio }) =>
            relatorio.lojas.length === 0 ? (
              <p className="estado">Nenhum pedido com cupom neste período.</p>
            ) : (
              <>
                <p>
                  <strong>{formatarReais(relatorio.descontoCentavos)}</strong> de desconto em {relatorio.quantidade}{' '}
                  {relatorio.quantidade === 1 ? 'pedido' : 'pedidos'}.
                </p>
                <div className="tabela-rolagem">
                  <table className="tabela tabela--empilhada">
                    <thead>
                      <tr>
                        <th>Loja</th>
                        <th className="num">Pedidos</th>
                        <th className="num">Produtos</th>
                        <th className="num">Desconto (Taaki paga)</th>
                        <th className="fim">
                          <span className="visualmente-oculto">Ações</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {relatorio.lojas.map((l) => (
                        <tr key={l.loja.id}>
                          <td>
                            <strong>{l.loja.nome}</strong>
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Pedidos: </span>
                            {l.quantidade}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Produtos: </span>
                            {formatarReais(l.produtosCentavos)}
                          </td>
                          <td className="num">
                            <span className="rotulo-celular">Desconto: </span>
                            <strong>{formatarReais(l.descontoCentavos)}</strong>
                          </td>
                          <td className="fim">
                            <button
                              type="button"
                              className="botao botao--texto botao--pequeno"
                              aria-expanded={aberta === l.loja.id}
                              onClick={() => setAberta((a) => (a === l.loja.id ? null : l.loja.id))}
                            >
                              {aberta === l.loja.id ? 'Esconder pedidos' : 'Ver pedidos'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {relatorio.lojas
                  .filter((l) => l.loja.id === aberta)
                  .map((l) => (
                    <div key={l.loja.id} style={{ marginTop: 16 }}>
                      <h3 className="cartao__titulo">Pedidos de {l.loja.nome}</h3>
                      <div className="tabela-rolagem">
                        <table className="tabela tabela--empilhada">
                          <thead>
                            <tr>
                              <th>Data</th>
                              <th>Pedido</th>
                              <th>Cliente</th>
                              <th>Cupom</th>
                              <th className="num">Produtos</th>
                              <th className="num">Desconto</th>
                              <th>Pagamento</th>
                            </tr>
                          </thead>
                          <tbody>
                            {l.pedidos.map((p) => (
                              <tr key={p.id}>
                                <td>{formatarDataHora(p.criadoEm)}</td>
                                <td>
                                  <span className="rotulo-celular">Pedido: </span>
                                  {p.numeroDia != null ? `#${p.numeroDia}` : '—'} <span className="suave">(id {p.id})</span>
                                  {p.status !== 'FINALIZADO' && <span className="suave"> · em andamento</span>}
                                </td>
                                <td>
                                  <span className="rotulo-celular">Cliente: </span>
                                  {p.cliente}
                                </td>
                                <td>
                                  <span className="rotulo-celular">Cupom: </span>
                                  {p.codigo}
                                </td>
                                <td className="num">
                                  <span className="rotulo-celular">Produtos: </span>
                                  {formatarReais(p.produtosCentavos)}
                                </td>
                                <td className="num">
                                  <span className="rotulo-celular">Desconto: </span>
                                  {formatarReais(p.descontoCentavos)}
                                </td>
                                <td>
                                  <span className="rotulo-celular">Pagamento: </span>
                                  {textoDaForma(p)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
              </>
            )
          }
        </EstadoCarga>
      </div>
    </section>
  );
}
