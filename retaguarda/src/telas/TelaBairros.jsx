import { useState } from 'react';
import { api } from '../lib/api.js';
import { formatarReais } from '../lib/dinheiro.js';
import { errosPorCampo } from '../lib/formatar.js';
import { ordenarTurnos } from '../lib/turnos.js';
import { corpoDoInterruptor, interruptorHabilitado, linhaDaTabela, textoDoPadrao } from '../lib/tabelaTaaki.js';
import { formularioDoTurno, mudouOTurno, resumoPorTurno, taxasParaApi, textoPadrao, todosCom } from '../lib/taxaTurno.js';
import { Campo, CampoDinheiro, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Bairros e taxas. Os bairros são da lista da cidade (cadastrada pelo ADMIN);
 * aqui o dono escolhe onde a loja entrega e por quanto. Desativar tira o bairro
 * do site e do PDV desta loja. A lista da cidade o ADMIN edita na plataforma
 * (TelaBairrosCidade).
 */
export function TelaBairros() {
  // Os turnos vêm junto: a taxa de cada bairro pode mudar por turno (ex.: grátis no almoço).
  const carga = useCarregar(async () => {
    const [bairros, { turnos }] = await Promise.all([api.bairros.listar(), api.turnos.listar()]);
    return { ...bairros, turnos: ordenarTurnos(turnos) };
  });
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
          <h1 className="pagina__titulo">Frete por bairro/cidade</h1>
          <p className="pagina__sub">
            {tabelaDoTaaki
              ? 'A entrega da sua loja é feita pelos entregadores do Taaki: os bairros e as taxas são os da tabela do Taaki.'
              : 'Onde a loja entrega. A taxa vale para pedidos novos; pedidos já feitos guardam a taxa da época.'}
          </p>
        </div>
        {carga.dados && !tabelaDoTaaki && (
          <button type="button" className="botao botao--primario" onClick={() => setEditando('novo')}>
            + Adicionar bairro/cidade
          </button>
        )}
      </div>
      <EstadoCarga carga={carga}>
        {({ bairros, tabelaDoTaaki: doTaaki, tabelaTaakiChamada, turnos }) =>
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
                  {turnos.length > 0 && <th>Por turno</th>}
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
                      {b.outraCidade && <span className="etiqueta">Cidade</span>}
                      {!b.ativoNaCidade && <span className="etiqueta">Desativado na cidade</span>}
                    </td>
                    <td className="num">{b.taxaCentavos ? formatarReais(b.taxaCentavos) : 'Grátis'}</td>
                    {turnos.length > 0 && (
                      <td>
                        {resumoPorTurno(b, turnos).map((t) => (
                          <span key={t} className="etiqueta">
                            {t}
                          </span>
                        ))}
                        {!resumoPorTurno(b, turnos).length && <span className="suave">Igual em todos</span>}
                      </td>
                    )}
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
          {bairros.length > 0 && turnos.length > 0 && (
            <TaxaPorTurno
              bairros={bairros}
              turnos={turnos}
              aoSalvar={async (mensagem) => {
                avisar(mensagem);
                await carga.recarregar();
              }}
            />
          )}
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

/**
 * Taxa por turno: o dono escolhe o turno e a taxa de cada bairro nele. Em branco = a taxa padrão
 * do bairro. Ex.: no Almoço, grátis nos bairros da cidade e a Vila Rural e os sítios em branco
 * (cobram a taxa normal). Vale o turno aberto na hora do pedido (encomenda: o do horário marcado).
 */
function TaxaPorTurno({ bairros, turnos, aoSalvar }) {
  const avisar = useAvisar();
  const [turnoId, setTurnoId] = useState(turnos[0].id);
  const turno = turnos.find((t) => t.id === turnoId) ?? turnos[0];
  const [formulario, setFormulario] = useState(() => formularioDoTurno(bairros, turno.id));
  const [base, setBase] = useState({ bairros, turnoId: turno.id });
  const [salvando, setSalvando] = useState(false);
  // Recarregou ou trocou de turno: o formulário volta ao que está gravado.
  if (base.bairros !== bairros || base.turnoId !== turno.id) {
    setBase({ bairros, turnoId: turno.id });
    setFormulario(formularioDoTurno(bairros, turno.id));
  }
  const mudou = mudouOTurno(bairros, turno.id, formulario);

  function trocarTurno(id) {
    if (mudou && !window.confirm('Descartar as taxas não salvas deste turno?')) return;
    setTurnoId(id);
  }

  async function salvar() {
    setSalvando(true);
    try {
      await api.bairros.taxasDoTurno(turno.id, taxasParaApi(formulario));
      await aoSalvar(`Taxas do turno ${turno.nome} salvas.`);
    } catch (err) {
      avisar(err.message, 'erro');
    }
    setSalvando(false);
  }

  return (
    <section className="cartao" style={{ marginTop: 16 }}>
      <div className="cartao__topo">
        <h2 className="cartao__titulo">Taxa por turno</h2>
      </div>
      <div className="cartao__corpo" style={{ paddingBottom: 0 }}>
        <p className="suave" style={{ marginTop: 0 }}>
          Use quando a taxa muda conforme o turno (ex.: no almoço, entrega grátis na cidade). Em branco = a taxa padrão do bairro. Vale
          o turno aberto na hora do pedido; na encomenda, o turno do horário marcado.
        </p>
        <div className="abas" role="tablist" aria-label="Turno">
          {turnos.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === turno.id}
              className="aba"
              onClick={() => t.id !== turno.id && trocarTurno(t.id)}
            >
              {t.nome}
              {!t.ativo && ' (inativo)'}
            </button>
          ))}
        </div>
      </div>
      <div className="tabela-rolagem">
        <table className="tabela">
          <thead>
            <tr>
              <th>Bairro</th>
              <th className="num">Taxa padrão</th>
              <th className="num">No turno {turno.nome}</th>
            </tr>
          </thead>
          <tbody>
            {bairros.map((b) => (
              <tr key={b.id} className={b.ativo && b.ativoNaCidade ? undefined : 'linha--inativa'}>
                <td className="produto-nome">
                  <label htmlFor={`taxa-turno-${b.id}`}>{b.nome}</label>
                </td>
                <td className="num">{b.taxaCentavos ? formatarReais(b.taxaCentavos) : 'Grátis'}</td>
                <td className="num">
                  <CampoDinheiro
                    id={`taxa-turno-${b.id}`}
                    valor={formulario[b.id] ?? null}
                    placeholder={textoPadrao(b.taxaCentavos)}
                    aoMudar={(c) => setFormulario((f) => ({ ...f, [b.id]: c }))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="cartao__corpo acoes">
        <button type="button" className="botao" onClick={() => setFormulario(todosCom(bairros, 0))}>
          Grátis em todos
        </button>
        <button type="button" className="botao" onClick={() => setFormulario(todosCom(bairros, null))}>
          Limpar (usar a taxa padrão)
        </button>
        <button type="button" className="botao botao--primario" disabled={!mudou || salvando} onClick={salvar}>
          {salvando ? 'Salvando…' : 'Salvar taxas do turno'}
        </button>
      </div>
    </section>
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

/** Opção do "Adicionar bairro" para cadastrar um local que não está na lista (Vila Rural, sítio…). */
const LOCAL_NOVO = 'novo';

/**
 * Adicionar (bairro da lista da cidade, ou um local novo pelo nome, + taxa) ou editar a taxa de
 * um bairro da área.
 */
function FormArea({ area, aoFechar, aoSalvar }) {
  const novo = area === 'novo';
  const [bairroId, setBairroId] = useState('');
  const [nomeLocal, setNomeLocal] = useState('');
  const [opcoes, setOpcoes] = useState(null);
  const [taxa, setTaxa] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (area !== aberto) {
    setAberto(area);
    setBairroId('');
    setNomeLocal('');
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
    const localNovo = bairroId === LOCAL_NOVO;
    if (novo && !bairroId) e.bairroId = 'Escolha o bairro';
    if (novo && localNovo && nomeLocal.trim().length < 2) e.nome = 'Informe o nome do local';
    if (taxa == null) e.taxaCentavos = 'Taxa inválida (use 0 para grátis)';
    setErros(e);
    if (Object.keys(e).length) return;
    setSalvando(true);
    setErroGeral('');
    try {
      if (novo) {
        const { bairro } = await api.bairros.criar(
          localNovo ? { nome: nomeLocal.trim(), taxaCentavos: taxa } : { bairroId: Number(bairroId), taxaCentavos: taxa },
        );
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
      titulo={novo ? 'Adicionar bairro/cidade' : `Taxa de ${area?.nome ?? ''}`}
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
        <Campo rotulo="Bairro" ajuda="Não achou na lista (um sítio…)? Escolha “Outro local” e digite o nome." erro={erros.bairroId}>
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
              <option value="">{opcoes ? (opcoes.length ? 'Escolha o bairro ou a cidade' : 'Todos os bairros já estão na área') : 'Carregando…'}</option>
              {(opcoes ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.outraCidade ? `${b.nome} (cidade)` : b.nome}
                </option>
              ))}
              {opcoes && <option value={LOCAL_NOVO}>+ Outro local (digitar o nome)</option>}
            </select>
          )}
        </Campo>
      )}
      {novo && bairroId === LOCAL_NOVO && (
        <Campo
          rotulo="Nome do local"
          ajuda="Ex.: Sítio São João. Só a sua loja vê este local (ele não aparece para as outras lojas nem na tabela do Taaki); o cliente o escolhe no endereço ao pedir na sua loja."
          erro={erros.nome}
        >
          {(id, d) => (
            <input
              id={id}
              className="entrada"
              autoFocus
              maxLength={80}
              value={nomeLocal}
              aria-describedby={d}
              aria-invalid={Boolean(erros.nome) || undefined}
              onChange={(e) => {
                setNomeLocal(e.target.value);
                setErros((x) => ({ ...x, nome: undefined }));
              }}
            />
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
 * Tabela de bairros do Taaki: vale para TODAS as lojas com entregador do Taaki (a área de entrega
 * delas é ignorada). A taxa PADRÃO vale em todo bairro da cidade; a EXCEÇÃO muda a taxa de um bairro
 * (Vila Rural R$ 5) ou o tira (desligado = essas lojas não entregam lá). Os locais criados pelas
 * lojas com motoboy próprio não aparecem aqui.
 */
function TabelaTaaki({ versao }) {
  const carga = useCarregar(() => api.plataforma.bairrosTaaki.listar(), [versao]);
  const [editando, setEditando] = useState(null);
  const [editandoPadrao, setEditandoPadrao] = useState(false);
  const avisar = useAvisar();
  const padrao = carga.dados?.padraoCentavos ?? null;

  async function alternar(b, ligar) {
    const corpo = corpoDoInterruptor(b, ligar, padrao);
    if (!corpo) return;
    try {
      await api.plataforma.bairrosTaaki.definir(b.id, corpo);
      avisar(ligar ? `O Taaki volta a entregar em ${b.nome}.` : `${b.nome}: as lojas com entregador do Taaki não entregam lá.`);
    } catch (err) {
      avisar(err.message, 'erro');
    }
    await carga.recarregar();
  }

  async function usarPadrao(b) {
    try {
      await api.plataforma.bairrosTaaki.remover(b.id);
      avisar(`${b.nome} voltou à taxa padrão.`);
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
            dessas lojas não vale. A taxa padrão vale em todos os bairros da cidade; use a exceção para cobrar outro
            valor num bairro (ex.: Vila Rural) ou desligue o bairro para não entregar lá. Os locais cadastrados pelas
            lojas com motoboy próprio não entram aqui.
          </p>
        </div>
      </div>
      <EstadoCarga carga={carga}>
        {({ bairros, padraoCentavos }) => (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '4px 16px 14px' }}>
              <div>
                <div className="campo__rotulo">Taxa padrão da cidade</div>
                <strong style={{ fontSize: '1.25rem' }}>{textoDoPadrao(padraoCentavos ?? null)}</strong>
              </div>
              <button type="button" className="botao botao--pequeno" onClick={() => setEditandoPadrao(true)}>
                {padraoCentavos == null ? 'Definir taxa padrão' : 'Alterar taxa padrão'}
              </button>
            </div>
            <div className="tabela-rolagem">
              <table className="tabela">
                <thead>
                  <tr>
                    <th>Bairro</th>
                    <th className="num">Taxa do Taaki</th>
                    <th>Entrega</th>
                    <th className="fim">
                      <span className="visualmente-oculto">Ações</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {bairros.map((b) => {
                    const linha = linhaDaTabela(b);
                    return (
                      <tr key={b.id} className={linha.entrega ? undefined : 'linha--inativa'}>
                        <td className="produto-nome">
                          {b.nome}
                          {b.outraCidade && <span className="etiqueta">Cidade</span>}
                          {!b.ativoNaCidade && <span className="etiqueta">Desativado na cidade</span>}
                        </td>
                        <td className="num">
                          {linha.taxa}
                          {linha.origem === 'PADRAO' && <span className="etiqueta">padrão</span>}
                          {linha.origem === 'EXCECAO' && <span className="etiqueta">exceção</span>}
                        </td>
                        <td>
                          <Interruptor
                            ligado={linha.entrega}
                            desabilitado={!interruptorHabilitado(b)}
                            rotulo={`O Taaki entrega em ${b.nome}`}
                            ocultarRotulo
                            aoMudar={(v) => alternar(b, v)}
                          />
                        </td>
                        <td className="fim">
                          <button type="button" className="botao botao--pequeno" onClick={() => setEditando(b)}>
                            {b.naTabela ? 'Editar exceção' : 'Criar exceção'}
                          </button>
                          {b.naTabela && !b.outraCidade && padraoCentavos != null && (
                            <button type="button" className="botao botao--pequeno" style={{ marginLeft: 8 }} onClick={() => usarPadrao(b)}>
                              Usar padrão
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!bairros.length && <div className="tabela-vazia">Nenhum bairro cadastrado na cidade.</div>}
            </div>
          </>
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
      <FormPadraoTaaki
        aberto={editandoPadrao}
        padraoCentavos={padrao}
        aoFechar={() => setEditandoPadrao(false)}
        aoSalvar={async (mensagem) => {
          setEditandoPadrao(false);
          avisar(mensagem);
          await carga.recarregar();
        }}
      />
    </section>
  );
}

/** Taxa padrão da cidade (vazio + "Tirar taxa padrão" = só as exceções valem). */
function FormPadraoTaaki({ aberto, padraoCentavos, aoFechar, aoSalvar }) {
  const [taxa, setTaxa] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberta, setAberta] = useState(false);
  if (aberto !== aberta) {
    setAberta(aberto);
    setTaxa(padraoCentavos);
    setErro('');
    setSalvando(false);
  }

  async function gravar(valor) {
    setSalvando(true);
    setErro('');
    try {
      await api.plataforma.bairrosTaaki.definirPadrao(valor);
      await aoSalvar(valor == null ? 'Sem taxa padrão: só os bairros com exceção.' : `Taxa padrão do Taaki: ${valor ? formatarReais(valor) : 'grátis'}.`);
    } catch (err) {
      setErro(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={aberto}
      titulo="Taxa padrão da cidade"
      aoFechar={aoFechar}
      aoEnviar={() => (taxa == null ? setErro('Taxa inválida (use 0 para grátis)') : gravar(taxa))}
      rodape={
        <>
          {padraoCentavos != null && (
            <button type="button" className="botao" disabled={salvando} onClick={() => gravar(null)}>
              Tirar taxa padrão
            </button>
          )}
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
        </>
      }
    >
      <Campo
        rotulo="Taxa de entrega (R$)"
        ajuda="Vale em todos os bairros da cidade sem exceção, para pedidos novos de todas as lojas com entregador do Taaki."
        erro={erro}
      >
        {(id, d) => (
          <CampoDinheiro
            id={id}
            valor={taxa}
            descritoPor={d}
            aoMudar={(c) => {
              setTaxa(c);
              setErro('');
            }}
          />
        )}
      </Campo>
    </Dialogo>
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
      await aoSalvar(`Exceção do Taaki em ${bairro.nome}: ${taxa ? formatarReais(taxa) : 'grátis'}.`);
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(bairro)}
      titulo={`Exceção do Taaki em ${bairro?.nome ?? ''}`}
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
      <Campo rotulo="Taxa de entrega (R$)" ajuda="Esta taxa vale neste bairro no lugar da taxa padrão, para pedidos novos de todas as lojas com entregador do Taaki." erro={erros.taxaCentavos}>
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
  'Cidade vizinha com taxa fixa: no app o cliente escolhe a cidade (com a taxa) e escreve o bairro dele no campo "Bairro e complemento" ' +
  '(no app antigo, vê o nome com "(informe o bairro no complemento)"). Na loja híbrida o pagamento para lá é só pelo app; o frete grátis da ' +
  'loja não vale (a não ser com a opção da loja) e vale o desconto no frete.';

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
          <h1 className="pagina__titulo">Bairros e cidades</h1>
          <p className="pagina__sub">Bairros de Abatiá e as cidades vizinhas atendidas (etiqueta “Cidade”), usados por todas as lojas e pelos endereços dos clientes. Cada loja escolhe onde entrega (e a taxa) em Frete por bairro/cidade. Os locais que uma loja com motoboy próprio cadastra aparecem com a etiqueta “Local de …” e só ela usa.</p>
        </div>
        <button type="button" className="botao" onClick={() => setEditando('novo')}>
          + Novo bairro ou cidade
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
                      {b.outraCidade && <span className="etiqueta">Cidade</span>}
                      {b.loja && <span className="etiqueta">Local de {b.loja.nome}</span>}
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
      titulo={novo ? 'Novo bairro ou cidade' : 'Editar bairro ou cidade'}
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
      <Interruptor ligado={outraCidade} rotulo="É uma cidade vizinha, não um bairro de Abatiá (ex.: Ribeirão do Pinhal)" aoMudar={setOutraCidade} />
      <p className="campo__ajuda">{AJUDA_OUTRA_CIDADE}</p>
    </Dialogo>
  );
}
