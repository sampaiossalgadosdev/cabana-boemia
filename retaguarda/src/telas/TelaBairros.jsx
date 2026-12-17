import { useState } from 'react';
import { api } from '../lib/api.js';
import { formatarReais } from '../lib/dinheiro.js';
import { errosPorCampo } from '../lib/formatar.js';
import { Campo, CampoDinheiro, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Bairros e taxas. Os bairros são da lista da cidade (cadastrada pelo ADMIN);
 * aqui o dono escolhe onde a loja entrega e por quanto. Desativar tira o bairro
 * do site e do PDV desta loja. A lista da cidade o ADMIN edita na plataforma
 * (TelaBairrosCidade).
 */
export function TelaBairros() {
  const carga = useCarregar(() => api.bairros.listar());
  const [editando, setEditando] = useState(null); // área | 'novo'
  const avisar = useAvisar();

  async function alternar(b, ativo) {
    try {
      await api.bairros.alterar(b.id, { ativo });
      avisar(ativo ? `${b.nome} ativado.` : `${b.nome} desativado: não aparece mais no site.`);
    } catch (err) {
      avisar(err.message, 'erro');
    }
    await carga.recarregar();
  }

  const tabelaDoTaaki = carga.dados?.tabelaDoTaaki === true;

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Bairros e taxas</h1>
          <p className="pagina__sub">
            {tabelaDoTaaki
              ? 'A entrega da sua loja é feita pelos entregadores do Taaki: os bairros e as taxas são os da tabela do Taaki.'
              : 'Onde a loja entrega. A taxa vale para pedidos novos; pedidos já feitos guardam a taxa da época.'}
          </p>
        </div>
        {carga.dados && !tabelaDoTaaki && (
          <button type="button" className="botao botao--primario" onClick={() => setEditando('novo')}>
            + Adicionar bairro
          </button>
        )}
      </div>
      <EstadoCarga carga={carga}>
        {({ bairros, tabelaDoTaaki: doTaaki, tabelaTaakiChamada }) =>
          doTaaki ? (
            <TabelaDoTaakiDaLoja bairros={bairros} />
          ) : (
          <>
          <section className="cartao tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Bairro</th>
                  <th className="num">Taxa de entrega</th>
                  <th>Ativo</th>
                  <th className="fim">
                    <span className="visualmente-oculto">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bairros.map((b) => (
                  <tr key={b.id} className={b.ativo && b.ativoNaCidade ? undefined : 'linha--inativa'}>
                    <td className="produto-nome">
                      {b.nome}
                      {!b.ativoNaCidade && <span className="etiqueta">Desativado na cidade</span>}
                    </td>
                    <td className="num">{b.taxaCentavos ? formatarReais(b.taxaCentavos) : 'Grátis'}</td>
                    <td>
                      <Interruptor ligado={b.ativo} rotulo={`${b.nome} ativo`} ocultarRotulo aoMudar={(v) => alternar(b, v)} />
                    </td>
                    <td className="fim">
                      <button type="button" className="botao botao--pequeno" onClick={() => setEditando(b)}>
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!bairros.length && <div className="tabela-vazia">Nenhum bairro na área de entrega.</div>}
          </section>
          {tabelaTaakiChamada && (
            <section className="cartao" style={{ marginTop: 16 }}>
              <h2 className="cartao__titulo">Tabela do Taaki (quando a loja chama o entregador do Taaki)</h2>
              <p className="suave">
                Sua loja está no modo híbrido. Quando o PDV chama um entregador do Taaki, a loja deve ao Taaki a taxa desta tabela para o
                bairro do pedido, cobrada no acerto semanal (o cliente continua pagando a taxa da sua área, acima). Só o Taaki muda estes valores.
              </p>
              <TabelaDoTaakiDaLoja bairros={tabelaTaakiChamada} />
            </section>
          )}
          </>
          )
        }
      </EstadoCarga>
      <FormArea
        area={editando}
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

/** Loja com entregador do Taaki: a tabela do Taaki, só leitura (quem muda é o administrador do Taaki). */
function TabelaDoTaakiDaLoja({ bairros }) {
  return (
    <section className="cartao tabela-rolagem">
      <table className="tabela">
        <thead>
          <tr>
            <th>Bairro</th>
            <th className="num">Taxa de entrega</th>
          </tr>
        </thead>
        <tbody>
          {bairros.map((b) => (
            <tr key={b.id}>
              <td className="produto-nome">{b.nome}</td>
              <td className="num">{b.taxaCentavos ? formatarReais(b.taxaCentavos) : 'Grátis'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!bairros.length && <div className="tabela-vazia">A tabela do Taaki ainda não tem bairros.</div>}
    </section>
  );
}

/** Adicionar (bairro da lista da cidade + taxa) ou editar a taxa de um bairro da área. */
function FormArea({ area, aoFechar, aoSalvar }) {
  const novo = area === 'novo';
  const [bairroId, setBairroId] = useState('');
  const [opcoes, setOpcoes] = useState(null);
  const [taxa, setTaxa] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (area !== aberto) {
    setAberto(area);
    setBairroId('');
    setOpcoes(null);
    setTaxa(area && !novo ? area.taxaCentavos : null);
    setErros({});
    setErroGeral('');
    setSalvando(false);
    if (novo) {
      api.bairros
        .daCidade()
        .then(({ bairros }) => setOpcoes(bairros))
        .catch((err) => setErroGeral(err.message));
    }
  }

  async function salvar() {
    const e = {};
    if (novo && !bairroId) e.bairroId = 'Escolha o bairro';
    if (taxa == null) e.taxaCentavos = 'Taxa inválida (use 0 para grátis)';
    setErros(e);
    if (Object.keys(e).length) return;
    setSalvando(true);
    setErroGeral('');
    try {
      if (novo) {
        const { bairro } = await api.bairros.criar({ bairroId: Number(bairroId), taxaCentavos: taxa });
        await aoSalvar(`${bairro.nome} adicionado à área de entrega.`);
      } else {
        await api.bairros.alterar(area.id, { taxaCentavos: taxa });
        await aoSalvar(`${area.nome} salvo.`);
      }
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(area)}
      titulo={novo ? 'Adicionar bairro' : `Taxa de ${area?.nome ?? ''}`}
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
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      {novo && (
        <Campo rotulo="Bairro" ajuda="Lista da cidade. Bairro que não aparece: peça ao administrador da plataforma." erro={erros.bairroId}>
          {(id, d) => (
            <select
              id={id}
              className="entrada"
              autoFocus
              value={bairroId}
              aria-describedby={d}
              disabled={!opcoes}
              onChange={(e) => {
                setBairroId(e.target.value);
                setErros((x) => ({ ...x, bairroId: undefined }));
              }}
            >
              <option value="">{opcoes ? (opcoes.length ? 'Escolha o bairro' : 'Todos os bairros já estão na área') : 'Carregando…'}</option>
              {(opcoes ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nome}
                </option>
              ))}
            </select>
          )}
        </Campo>
      )}
      <Campo rotulo="Taxa de entrega (R$)" erro={erros.taxaCentavos}>
        {(id, d) => (
          <CampoDinheiro
            id={id}
            valor={taxa}
            descritoPor={d}
            aoMudar={(c) => {
              setTaxa(c);
              setErros((x) => ({ ...x, taxaCentavos: undefined }));
            }}
          />
        )}
      </Campo>
    </Dialogo>
  );
}

/**
 * Plataforma (só ADMIN): a lista única de bairros da cidade, usada por todas as lojas, e a tabela de
 * bairros do Taaki (taxa de todas as lojas com entregador do Taaki).
 */
export function TelaBairrosCidade() {
  const [versao, setVersao] = useState(0);
  return (
    <>
      <BairrosDaCidade aoMudar={async () => setVersao((v) => v + 1)} />
      <TabelaTaaki versao={versao} />
    </>
  );
}

/**
 * Tabela de bairros do Taaki: um valor por bairro da cidade. Vale para TODAS as lojas com
 * entregador do Taaki (a área de entrega delas é ignorada). Bairro fora da tabela (ou desativado
 * nela) = essas lojas não entregam lá.
 */
function TabelaTaaki({ versao }) {
  const carga = useCarregar(() => api.plataforma.bairrosTaaki.listar(), [versao]);
  const [editando, setEditando] = useState(null);
  const avisar = useAvisar();

  async function alternar(b, ativo) {
    try {
      await api.plataforma.bairrosTaaki.definir(b.id, { ativo });
      avisar(ativo ? `${b.nome} ativado na tabela do Taaki.` : `${b.nome} fora da tabela: as lojas com entregador do Taaki não entregam lá.`);
    } catch (err) {
      avisar(err.message, 'erro');
    }
    await carga.recarregar();
  }

  return (
    <section className="cartao" style={{ marginTop: 16 }}>
      <div className="cartao__topo">
        <div>
          <h2 className="cartao__titulo">Tabela de bairros do Taaki</h2>
          <p className="pagina__sub">
            Taxa de entrega de todas as lojas com entregador do Taaki, no app, no site e no PDV. A área de entrega
            dessas lojas não vale. Bairro sem taxa aqui (ou desativado) = essas lojas não entregam lá.
          </p>
        </div>
      </div>
      <EstadoCarga carga={carga}>
        {({ bairros }) => (
          <div className="tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Bairro</th>
                  <th className="num">Taxa do Taaki</th>
                  <th>Ativo</th>
                  <th className="fim">
                    <span className="visualmente-oculto">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bairros.map((b) => (
                  <tr key={b.id} className={b.naTabela && b.ativo && b.ativoNaCidade ? undefined : 'linha--inativa'}>
                    <td className="produto-nome">
                      {b.nome}
                      {!b.ativoNaCidade && <span className="etiqueta">Desativado na cidade</span>}
                    </td>
                    <td className="num">{b.naTabela ? (b.taxaCentavos ? formatarReais(b.taxaCentavos) : 'Grátis') : '—'}</td>
                    <td>
                      <Interruptor
                        ligado={b.naTabela && b.ativo}
                        desabilitado={!b.naTabela}
                        rotulo={`${b.nome} ativo na tabela do Taaki`}
                        ocultarRotulo
                        aoMudar={(v) => alternar(b, v)}
                      />
                    </td>
                    <td className="fim">
                      <button type="button" className="botao botao--pequeno" onClick={() => setEditando(b)}>
                        {b.naTabela ? 'Editar taxa' : 'Definir taxa'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!bairros.length && <div className="tabela-vazia">Nenhum bairro cadastrado na cidade.</div>}
          </div>
        )}
      </EstadoCarga>
      <FormTaxaTaaki
        bairro={editando}
        aoFechar={() => setEditando(null)}
        aoSalvar={async (mensagem) => {
          setEditando(null);
          avisar(mensagem);
          await carga.recarregar();
        }}
      />
    </section>
  );
}

function FormTaxaTaaki({ bairro, aoFechar, aoSalvar }) {
  const [taxa, setTaxa] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (bairro !== aberto) {
    setAberto(bairro);
    setTaxa(bairro?.naTabela ? bairro.taxaCentavos : null);
    setErros({});
    setErroGeral('');
    setSalvando(false);
  }

  async function salvar() {
    if (taxa == null) {
      setErros({ taxaCentavos: 'Taxa inválida (use 0 para grátis)' });
      return;
    }
    setSalvando(true);
    setErroGeral('');
    try {
      await api.plataforma.bairrosTaaki.definir(bairro.id, { taxaCentavos: taxa, ...(bairro.naTabela ? {} : { ativo: true }) });
      await aoSalvar(`Taxa do Taaki em ${bairro.nome}: ${taxa ? formatarReais(taxa) : 'grátis'}.`);
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(bairro)}
      titulo={`Taxa do Taaki em ${bairro?.nome ?? ''}`}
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
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      <Campo rotulo="Taxa de entrega (R$)" ajuda="Vale para pedidos novos de todas as lojas com entregador do Taaki." erro={erros.taxaCentavos}>
        {(id, d) => (
          <CampoDinheiro
            id={id}
            valor={taxa}
            descritoPor={d}
            aoMudar={(c) => {
              setTaxa(c);
              setErros((x) => ({ ...x, taxaCentavos: undefined }));
            }}
          />
        )}
      </Campo>
    </Dialogo>
  );
}

/** Ajuda da entrada de outra cidade (solução provisória até o lote de cidades). */
const AJUDA_OUTRA_CIDADE =
  'Entrada provisória de outra cidade: o cliente vê o nome com "(informe o bairro no complemento)" e precisa escrever o bairro de lá no ' +
  'complemento. Na loja híbrida o pagamento é só pelo app; o frete grátis da loja não vale (a não ser com a opção da loja) e vale o desconto no frete.';

function BairrosDaCidade({ aoMudar = async () => {} }) {
  const carga = useCarregar(() => api.plataforma.bairros.listar());
  const [editando, setEditando] = useState(null); // bairro | 'novo'
  const avisar = useAvisar();

  async function alternar(b, ativo) {
    try {
      await api.plataforma.bairros.alterar(b.id, { ativo });
      avisar(ativo ? `${b.nome} ativado na cidade.` : `${b.nome} desativado: nenhuma loja entrega lá.`);
    } catch (err) {
      avisar(err.message, 'erro');
    }
    await carga.recarregar();
    await aoMudar();
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Bairros da cidade</h1>
          <p className="pagina__sub">Lista única usada por todas as lojas e pelos endereços dos clientes. Cada loja escolhe onde entrega (e a taxa) em Bairros e taxas.</p>
        </div>
        <button type="button" className="botao" onClick={() => setEditando('novo')}>
          + Novo bairro na cidade
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {({ bairros }) => (
          <section className="cartao tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Bairro</th>
                  <th className="num">Lojas que entregam</th>
                  <th className="num">Endereços</th>
                  <th>Ativo</th>
                  <th className="fim">
                    <span className="visualmente-oculto">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bairros.map((b) => (
                  <tr key={b.id} className={b.ativo ? undefined : 'linha--inativa'}>
                    <td className="produto-nome">
                      {b.nome}
                      {b.outraCidade && <span className="etiqueta">Outra cidade</span>}
                    </td>
                    <td className="num">{b.lojas}</td>
                    <td className="num">{b.enderecos}</td>
                    <td>
                      <Interruptor ligado={b.ativo} rotulo={`${b.nome} ativo na cidade`} ocultarRotulo aoMudar={(v) => alternar(b, v)} />
                    </td>
                    <td className="fim">
                      <button type="button" className="botao botao--pequeno" onClick={() => setEditando(b)}>
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!bairros.length && <div className="tabela-vazia">Nenhum bairro cadastrado.</div>}
          </section>
        )}
      </EstadoCarga>
      <FormBairroCidade
        bairro={editando}
        aoFechar={() => setEditando(null)}
        aoSalvar={async (mensagem) => {
          setEditando(null);
          avisar(mensagem);
          await carga.recarregar();
          await aoMudar();
        }}
      />
    </>
  );
}

function FormBairroCidade({ bairro, aoFechar, aoSalvar }) {
  const novo = bairro === 'novo';
  const [nome, setNome] = useState('');
  const [outraCidade, setOutraCidade] = useState(false);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (bairro !== aberto) {
    setAberto(bairro);
    setNome(bairro && !novo ? bairro.nome : '');
    setOutraCidade(Boolean(bairro && !novo && bairro.outraCidade));
    setErros({});
    setErroGeral('');
    setSalvando(false);
  }

  async function salvar() {
    if (!nome.trim()) {
      setErros({ nome: 'Informe o nome' });
      return;
    }
    setSalvando(true);
    setErroGeral('');
    try {
      if (novo) await api.plataforma.bairros.criar({ nome: nome.trim(), outraCidade });
      else await api.plataforma.bairros.alterar(bairro.id, { nome: nome.trim(), outraCidade });
      await aoSalvar(novo ? `${nome.trim()} cadastrado na cidade.` : `${nome.trim()} salvo.`);
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(bairro)}
      titulo={novo ? 'Novo bairro na cidade' : 'Editar bairro'}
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
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      <Campo rotulo="Nome" erro={erros.nome}>
        {(id, d) => (
          <input
            id={id}
            className="entrada"
            maxLength={80}
            autoFocus
            value={nome}
            aria-describedby={d}
            onChange={(e) => {
              setNome(e.target.value);
              setErros((x) => ({ ...x, nome: undefined }));
            }}
          />
        )}
      </Campo>
      <Interruptor ligado={outraCidade} rotulo="Outra cidade (ex.: Ribeirão do Pinhal)" aoMudar={setOutraCidade} />
      <p className="campo__ajuda">{AJUDA_OUTRA_CIDADE}</p>
    </Dialogo>
  );
}
