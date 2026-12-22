import { useState } from 'react';
import { api } from '../lib/api.js';
import { formatarReais } from '../lib/dinheiro.js';
import { errosPorCampo } from '../lib/formatar.js';
import { ordenarTurnos } from '../lib/turnos.js';
import { corpoDoInterruptor, interruptorHabilitado, linhaDaTabela, textoDoPadrao } from '../lib/tabelaTaaki.js';
import { formularioDoTurno, mudouOTurno, resumoPorTurno, taxasParaApi, textoPadrao, todosCom } from '../lib/taxaTurno.js';
import {
  ETIQUETA_DA_ORIGEM,
  ajudaDoValor,
  diferencaNoHibrido,
  origemDaLinha,
  porCidade,
  semValor,
  textoDaDiferenca,
  textoDaTaxa,
} from '../lib/freteLoja.js';
import { Campo, CampoDinheiro, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';

const SUBTITULO = {
  PROPRIO:
    'A loja entrega em todos os bairros da cidade dela e das cidades que você ligar. O valor de cada bairro já vem com o padrão do Taaki e você pode mudar. Vale para pedidos novos.',
  HIBRIDO:
    'A loja entrega em todos os bairros da cidade dela e das cidades que você ligar. O cliente paga o valor da loja (já vem com o padrão do Taaki e você pode mudar). Quando a loja chama o entregador do Taaki, deve a taxa do Taaki no acerto semanal (tabela no fim da página).',
  PLATAFORMA: 'A entrega da sua loja é feita pelos entregadores do Taaki: as taxas são as do Taaki e só o Taaki muda os valores.',
};

/**
 * Frete por bairro/cidade (dono). A loja entrega em todos os bairros da cidade dela e das cidades que
 * ligar; a taxa é a da loja ou, sem ela, a do Taaki. Motoboy próprio também cadastra locais (sítios).
 */
export function TelaBairros() {
  // Os turnos vêm junto: a taxa de cada bairro pode mudar por turno (ex.: grátis no almoço).
  const carga = useCarregar(async () => {
    const [tela, { turnos }] = await Promise.all([api.bairros.listar(), api.turnos.listar()]);
    return { ...tela, turnos: ordenarTurnos(turnos) };
  });
  const [editando, setEditando] = useState(null); // linha do bairro
  const [novoLocal, setNovoLocal] = useState(false);
  const avisar = useAvisar();

  async function chamar(fn, mensagem) {
    try {
      await fn();
      if (mensagem) avisar(mensagem);
    } catch (err) {
      avisar(err.message, 'erro');
    }
    await carga.recarregar();
  }

  const recarregarCom = async (mensagem) => {
    setEditando(null);
    setNovoLocal(false);
    avisar(mensagem);
    await carga.recarregar();
  };

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Frete por bairro/cidade</h1>
          <p className="pagina__sub">{SUBTITULO[carga.dados?.modoEntrega] ?? SUBTITULO.PROPRIO}</p>
        </div>
        {carga.dados?.podeCriarLocal && (
          <button type="button" className="botao botao--primario" onClick={() => setNovoLocal(true)}>
            + Outro local
          </button>
        )}
      </div>
      <EstadoCarga carga={carga}>
        {({ bairros, cidades, cidadeDaLoja, tabelaDoTaaki, modoEntrega, turnos }) => {
          const faltando = semValor(bairros);
          const comTurnos = !tabelaDoTaaki && turnos.length > 0;
          return (
            <>
              <Cidades
                cidades={cidades}
                cidadeDaLoja={cidadeDaLoja}
                aoLigar={(c, ligada) =>
                  chamar(
                    () => api.bairros.ligarCidade(c.id, ligada),
                    ligada ? `A loja passa a entregar em ${c.nome}.` : `A loja deixa de entregar em ${c.nome}.`,
                  )
                }
              />
              {faltando.length > 0 && (
                <div className="alerta" style={{ marginTop: 16 }}>
                  {faltando.length === 1 ? '1 bairro está' : `${faltando.length} bairros estão`} sem valor (o Taaki não tem taxa para{' '}
                  {faltando.length === 1 ? 'ele' : 'eles'}): a loja não entrega lá até você definir o valor. ({faltando.map((b) => b.rotulo).join(', ')})
                </div>
              )}
              {porCidade(bairros).map((g) => (
                <section key={g.cidadeId} className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
                  <div className="cartao__topo">
                    <h2 className="cartao__titulo">{g.cidade}</h2>
                  </div>
                  <table className="tabela">
                    <thead>
                      <tr>
                        <th>Bairro</th>
                        <th className="num">Taxa de entrega</th>
                        {comTurnos && <th>Por turno</th>}
                        <th className="fim">
                          <span className="visualmente-oculto">Ações</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {g.bairros.map((b) => (
                        <LinhaBairro
                          key={b.id}
                          b={b}
                          turnos={comTurnos ? turnos : null}
                          soLeitura={tabelaDoTaaki}
                          aoEditar={() => setEditando(b)}
                          aoUsarTaaki={() => chamar(() => api.bairros.alterar(b.id, { taxaCentavos: null }), `${b.rotulo}: volta ao padrão do Taaki.`)}
                          aoLigar={(ativo) => chamar(() => api.bairros.alterar(b.id, { ativo }), ativo ? `${b.nome} ligado.` : `${b.nome} desligado.`)}
                        />
                      ))}
                    </tbody>
                  </table>
                </section>
              ))}
              {!bairros.length && (
                <section className="cartao" style={{ marginTop: 16 }}>
                  <div className="tabela-vazia">
                    {tabelaDoTaaki ? 'O Taaki ainda não tem taxa nas cidades da sua loja.' : 'Nenhum bairro cadastrado nas cidades da sua loja.'}
                  </div>
                </section>
              )}
              {comTurnos && bairros.length > 0 && <TaxaPorTurno bairros={bairros} turnos={turnos} aoSalvar={recarregarCom} />}
              {modoEntrega === 'HIBRIDO' && <TabelaDoTaakiHibrida bairros={bairros.filter((b) => !b.local)} />}
            </>
          );
        }}
      </EstadoCarga>
      <FormTaxa linha={editando} aoFechar={() => setEditando(null)} aoSalvar={recarregarCom} />
      <FormLocal aberto={novoLocal} aoFechar={() => setNovoLocal(false)} aoSalvar={recarregarCom} />
    </>
  );
}

/** Cidades onde a loja entrega: a dela (sempre) e as outras com o interruptor. */
function Cidades({ cidades, cidadeDaLoja, aoLigar }) {
  const outras = cidades.filter((c) => !c.daLoja);
  return (
    <section className="cartao">
      <div className="cartao__topo">
        <h2 className="cartao__titulo">Cidades onde a loja entrega</h2>
      </div>
      <div className="cartao__corpo" style={{ display: 'grid', gap: 10 }}>
        <div>
          <strong>{cidadeDaLoja?.nome ?? 'Cidade da loja'}</strong> <span className="etiqueta">cidade da loja</span>
          <div className="suave">A loja entrega em todos os bairros dela.</div>
        </div>
        {outras.map((c) => (
          <Interruptor key={c.id} ligado={c.ligada} rotulo={`Entregar em ${c.nome} (todos os bairros)`} aoMudar={(v) => aoLigar(c, v)} />
        ))}
        {!outras.length && <div className="suave">Nenhuma outra cidade cadastrada pelo Taaki.</div>}
      </div>
    </section>
  );
}

function LinhaBairro({ b, turnos, soLeitura, aoEditar, aoUsarTaaki, aoLigar }) {
  const origem = origemDaLinha(b);
  const resumo = turnos ? resumoPorTurno(b, turnos) : [];
  return (
    <tr className={b.local && !b.ativo ? 'linha--inativa' : undefined}>
      <td className="produto-nome">
        {b.nome}
        {b.local && <span className="etiqueta">local da loja</span>}
      </td>
      <td className="num">
        {textoDaTaxa(b.taxaCentavos)}
        {!soLeitura && !b.local && (
          <span className={`etiqueta${origem === 'SEM_VALOR' ? ' etiqueta--alerta' : ''}`} style={{ marginLeft: 6 }}>
            {ETIQUETA_DA_ORIGEM[origem]}
          </span>
        )}
      </td>
      {turnos && (
        <td>
          {resumo.map((t) => (
            <span key={t} className="etiqueta">
              {t}
            </span>
          ))}
          {!resumo.length && <span className="suave">Igual em todos</span>}
        </td>
      )}
      <td className="fim">
        {!soLeitura && (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', alignItems: 'center' }}>
            {b.local && <Interruptor ligado={b.ativo} rotulo={`${b.nome} ligado`} ocultarRotulo aoMudar={aoLigar} />}
            <button type="button" className="botao botao--pequeno" onClick={aoEditar}>
              {origem === 'SEM_VALOR' ? 'Definir valor' : 'Alterar valor'}
            </button>
            {b.propria && !b.local && b.taxaTaakiCentavos != null && (
              <button type="button" className="botao botao--pequeno" onClick={aoUsarTaaki}>
                Usar padrão do Taaki
              </button>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

/**
 * Loja HÍBRIDA: o valor da loja (o cliente paga) e a taxa do Taaki (a loja deve ao chamar o
 * entregador do Taaki) de cada bairro, só leitura.
 */
function TabelaDoTaakiHibrida({ bairros }) {
  return (
    <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
      <div className="cartao__topo">
        <div>
          <h2 className="cartao__titulo">Tabela do Taaki (quando a loja chama o entregador do Taaki)</h2>
          <p className="pagina__sub">
            O cliente sempre paga o valor da loja. Quando o PDV chama um entregador do Taaki, a loja deve ao Taaki a taxa do Taaki daquele bairro,
            cobrada no acerto semanal. Só o Taaki muda esses valores.
          </p>
        </div>
      </div>
      <table className="tabela">
        <thead>
          <tr>
            <th>Bairro</th>
            <th className="num">Valor da loja</th>
            <th className="num">Taxa do Taaki</th>
            <th>Diferença</th>
          </tr>
        </thead>
        <tbody>
          {bairros.map((b) => (
            <tr key={b.id}>
              <td className="produto-nome">{b.rotulo}</td>
              <td className="num">{textoDaTaxa(b.taxaCentavos)}</td>
              <td className="num">{b.taxaTaakiCentavos == null ? 'O Taaki não entrega' : textoDaTaxa(b.taxaTaakiCentavos)}</td>
              <td>{textoDaDiferenca(diferencaNoHibrido(b))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Taxa por turno: o dono escolhe o turno e a taxa de cada bairro nele. Em branco = a taxa normal do
 * bairro. Ex.: no Almoço, grátis nos bairros da cidade e a Vila Rural e os sítios em branco.
 * Vale o turno aberto na hora do pedido (encomenda: o do horário marcado).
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
          Use quando a taxa muda conforme o turno (ex.: no almoço, entrega grátis na cidade). Em branco = a taxa normal do bairro. Vale o turno
          aberto na hora do pedido; na encomenda, o turno do horário marcado.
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
              <th className="num">Taxa normal</th>
              <th className="num">No turno {turno.nome}</th>
            </tr>
          </thead>
          <tbody>
            {bairros.map((b) => (
              <tr key={b.id} className={b.local && !b.ativo ? 'linha--inativa' : undefined}>
                <td className="produto-nome">
                  <label htmlFor={`taxa-turno-${b.id}`}>{b.rotulo}</label>
                </td>
                <td className="num">{textoDaTaxa(b.taxaCentavos)}</td>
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
          Limpar (usar a taxa normal)
        </button>
        <button type="button" className="botao botao--primario" disabled={!mudou || salvando} onClick={salvar}>
          {salvando ? 'Salvando…' : 'Salvar taxas do turno'}
        </button>
      </div>
    </section>
  );
}

/** Valor da loja num bairro (com o padrão do Taaki na ajuda e o atalho para voltar a ele). */
function FormTaxa({ linha, aoFechar, aoSalvar }) {
  const [taxa, setTaxa] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (linha !== aberto) {
    setAberto(linha);
    setTaxa(linha?.taxaCentavos ?? null);
    setErros({});
    setErroGeral('');
    setSalvando(false);
  }

  async function gravar(valor) {
    if (valor === undefined) {
      if (taxa == null) {
        setErros({ taxaCentavos: 'Taxa inválida (use 0 para grátis)' });
        return;
      }
      valor = taxa;
    }
    setSalvando(true);
    setErroGeral('');
    try {
      await api.bairros.alterar(linha.id, { taxaCentavos: valor });
      await aoSalvar(valor == null ? `${linha.rotulo}: volta ao padrão do Taaki.` : `${linha.rotulo}: ${textoDaTaxa(valor)}.`);
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(linha)}
      titulo={`Taxa de entrega em ${linha?.rotulo ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={() => gravar()}
      rodape={
        <>
          {linha?.propria && !linha.local && linha.taxaTaakiCentavos != null && (
            <button type="button" className="botao" disabled={salvando} onClick={() => gravar(null)}>
              Usar padrão do Taaki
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
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      <Campo rotulo="Valor da loja (R$)" ajuda={linha && !linha.local ? ajudaDoValor(linha) : 'Vale para pedidos novos.'} erro={erros.taxaCentavos}>
        {(id, d) => (
          <CampoDinheiro
            id={id}
            valor={taxa}
            descritoPor={d}
            autoFocus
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

/** "Outro local" (só motoboy próprio): um lugar fora da lista do Taaki, só da sua loja. */
function FormLocal({ aberto, aoFechar, aoSalvar }) {
  const [nome, setNome] = useState('');
  const [taxa, setTaxa] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [abriu, setAbriu] = useState(false);
  if (aberto !== abriu) {
    setAbriu(aberto);
    setNome('');
    setTaxa(null);
    setErros({});
    setErroGeral('');
    setSalvando(false);
  }

  async function salvar() {
    const e = {};
    if (nome.trim().length < 2) e.nome = 'Informe o nome do local';
    if (taxa == null) e.taxaCentavos = 'Taxa inválida (use 0 para grátis)';
    setErros(e);
    if (Object.keys(e).length) return;
    setSalvando(true);
    setErroGeral('');
    try {
      const { bairro } = await api.bairros.criar({ nome: nome.trim(), taxaCentavos: taxa });
      await aoSalvar(`${bairro?.rotulo ?? nome.trim()}: ${textoDaTaxa(taxa)}.`);
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={aberto}
      titulo="Outro local"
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
      <Campo
        rotulo="Nome do local"
        ajuda="Ex.: Sítio São João. Só a sua loja vê este local; o cliente o escolhe no endereço ao pedir na sua loja. Se o nome já existir na lista do Taaki, vale o bairro de lá com este valor."
        erro={erros.nome}
      >
        {(id, d) => (
          <input
            id={id}
            className="entrada"
            autoFocus
            maxLength={80}
            value={nome}
            aria-describedby={d}
            aria-invalid={Boolean(erros.nome) || undefined}
            onChange={(e) => {
              setNome(e.target.value);
              setErros((x) => ({ ...x, nome: undefined }));
            }}
          />
        )}
      </Campo>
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

// ───────── Plataforma (ADMIN): cidades, bairros e a tabela do Taaki ─────────

/**
 * Bairros e cidades (só ADMIN): as cidades atendidas, os bairros de cada uma e a tabela do Taaki por
 * cidade (taxa padrão + exceções). A taxa do Taaki é o valor das lojas com entregador do Taaki e o
 * valor padrão de todas as outras (até o dono mudar). Os locais cadastrados pelas lojas ficam à parte.
 */
export function TelaBairrosCidade() {
  const carga = useCarregar(async () => {
    const [{ cidades }, { bairros }, taaki] = await Promise.all([
      api.plataforma.cidades.listar(),
      api.plataforma.bairros.listar(),
      api.plataforma.bairrosTaaki.listar(),
    ]);
    return { cidades, bairros, taaki };
  });
  const [editandoCidade, setEditandoCidade] = useState(null); // cidade | 'nova'
  const [editandoBairro, setEditandoBairro] = useState(null); // { bairro } | { cidadeId }
  const [editandoExcecao, setEditandoExcecao] = useState(null);
  const [editandoPadrao, setEditandoPadrao] = useState(null); // cidade da tabela do Taaki
  const avisar = useAvisar();

  async function chamar(fn, mensagem) {
    try {
      await fn();
      if (mensagem) avisar(mensagem);
    } catch (err) {
      avisar(err.message, 'erro');
    }
    await carga.recarregar();
  }

  const fechar = async (mensagem) => {
    setEditandoCidade(null);
    setEditandoBairro(null);
    setEditandoExcecao(null);
    setEditandoPadrao(null);
    avisar(mensagem);
    await carga.recarregar();
  };

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Bairros e cidades</h1>
          <p className="pagina__sub">
            As cidades atendidas e os bairros de cada uma, usados por todas as lojas e pelos endereços dos clientes. Toda loja entrega em todos os
            bairros da cidade dela (e das cidades que ligar). A taxa do Taaki (padrão da cidade + exceções) é o valor das lojas com entregador do
            Taaki e o valor padrão das outras lojas, até o dono mudar.
          </p>
        </div>
        <button type="button" className="botao" onClick={() => setEditandoCidade('nova')}>
          + Nova cidade
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {({ cidades, bairros, taaki }) => {
          const locais = bairros.filter((b) => b.loja);
          return (
            <>
              {cidades.map((c) => (
                <CartaoCidade
                  key={c.id}
                  cidade={c}
                  bairros={bairros.filter((b) => !b.loja && b.cidadeId === c.id)}
                  taaki={taaki.cidades.find((x) => x.id === c.id)}
                  aoEditarCidade={() => setEditandoCidade(c)}
                  aoNovoBairro={() => setEditandoBairro({ cidadeId: c.id })}
                  aoEditarBairro={(b) => setEditandoBairro({ bairro: b })}
                  aoPadrao={(t) => setEditandoPadrao(t)}
                  aoExcecao={(linha) => setEditandoExcecao(linha)}
                  aoLigarBairro={(b, ativo) =>
                    chamar(() => api.plataforma.bairros.alterar(b.id, { ativo }), ativo ? `${b.rotulo} ativado.` : `${b.rotulo} desativado: nenhuma loja entrega lá.`)
                  }
                  aoLigarTaaki={(linha, ligar, padrao) => {
                    const corpo = corpoDoInterruptor(linha, ligar, padrao);
                    if (corpo) {
                      chamar(
                        () => api.plataforma.bairrosTaaki.definir(linha.id, corpo),
                        ligar ? `O Taaki volta a entregar em ${linha.nome}.` : `${linha.nome}: as lojas com entregador do Taaki não entregam lá.`,
                      );
                    }
                  }}
                  aoUsarPadrao={(linha) => chamar(() => api.plataforma.bairrosTaaki.remover(linha.id), `${linha.nome} voltou à taxa padrão.`)}
                />
              ))}
              {locais.length > 0 && (
                <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
                  <div className="cartao__topo">
                    <div>
                      <h2 className="cartao__titulo">Locais das lojas</h2>
                      <p className="pagina__sub">Lugares cadastrados por lojas com motoboy próprio (um sítio…): só a loja que criou usa, com a taxa dela.</p>
                    </div>
                  </div>
                  <table className="tabela">
                    <thead>
                      <tr>
                        <th>Local</th>
                        <th>Loja</th>
                        <th className="num">Endereços</th>
                        <th>Ativo</th>
                        <th className="fim">
                          <span className="visualmente-oculto">Ações</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {locais.map((b) => (
                        <tr key={b.id} className={b.ativo ? undefined : 'linha--inativa'}>
                          <td className="produto-nome">{b.rotulo}</td>
                          <td>{b.loja.nome}</td>
                          <td className="num">{b.enderecos}</td>
                          <td>
                            <Interruptor
                              ligado={b.ativo}
                              rotulo={`${b.nome} ativo`}
                              ocultarRotulo
                              aoMudar={(v) => chamar(() => api.plataforma.bairros.alterar(b.id, { ativo: v }), v ? `${b.nome} ativado.` : `${b.nome} desativado.`)}
                            />
                          </td>
                          <td className="fim">
                            <button type="button" className="botao botao--pequeno" onClick={() => setEditandoBairro({ bairro: b })}>
                              Editar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}
              <FormBairro
                pedido={editandoBairro}
                cidades={cidades}
                aoFechar={() => setEditandoBairro(null)}
                aoSalvar={fechar}
              />
            </>
          );
        }}
      </EstadoCarga>
      <FormCidade cidade={editandoCidade} aoFechar={() => setEditandoCidade(null)} aoSalvar={fechar} />
      <FormTaxaTaaki bairro={editandoExcecao} aoFechar={() => setEditandoExcecao(null)} aoSalvar={fechar} />
      <FormPadraoTaaki cidade={editandoPadrao} aoFechar={() => setEditandoPadrao(null)} aoSalvar={fechar} />
    </>
  );
}

/** Uma cidade: os bairros (ativo, taxa do Taaki com padrão/exceção, entrega do Taaki) e a taxa padrão dela. */
function CartaoCidade({ cidade, bairros, taaki, aoEditarCidade, aoNovoBairro, aoEditarBairro, aoPadrao, aoExcecao, aoLigarBairro, aoLigarTaaki, aoUsarPadrao }) {
  const padrao = taaki?.padraoCentavos ?? null;
  const linhaTaaki = (id) => taaki?.bairros.find((x) => x.id === id);
  return (
    <section className="cartao tabela-rolagem" style={{ marginTop: 16 }}>
      <div className="cartao__topo" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="cartao__titulo">
            {cidade.nome} ({cidade.uf}){cidade.sede && <span className="etiqueta">sede</span>}
            {!cidade.ativo && <span className="etiqueta">desativada</span>}
          </h2>
          <p className="pagina__sub">
            Taxa padrão do Taaki: <strong>{textoDoPadrao(padrao)}</strong> · {cidade.lojas ?? 0} loja(s) entregam aqui
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="botao botao--pequeno" onClick={() => aoPadrao({ ...cidade, padraoCentavos: padrao })}>
            {padrao == null ? 'Definir taxa padrão' : 'Alterar taxa padrão'}
          </button>
          <button type="button" className="botao botao--pequeno" onClick={aoEditarCidade}>
            Editar cidade
          </button>
          <button type="button" className="botao botao--pequeno botao--primario" onClick={aoNovoBairro}>
            + Novo bairro
          </button>
        </div>
      </div>
      <table className="tabela">
        <thead>
          <tr>
            <th>Bairro</th>
            <th className="num">Taxa do Taaki</th>
            <th>Taaki entrega</th>
            <th className="num">Endereços</th>
            <th>Ativo</th>
            <th className="fim">
              <span className="visualmente-oculto">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {bairros.map((b) => {
            const t = linhaTaaki(b.id);
            const vista = t ? linhaDaTabela(t) : { taxa: '—', origem: null, entrega: false };
            return (
              <tr key={b.id} className={b.ativo ? undefined : 'linha--inativa'}>
                <td className="produto-nome">{b.nome}</td>
                <td className="num">
                  {vista.taxa}
                  {vista.origem === 'PADRAO' && <span className="etiqueta">padrão</span>}
                  {vista.origem === 'EXCECAO' && <span className="etiqueta">exceção</span>}
                </td>
                <td>
                  {t && (
                    <Interruptor
                      ligado={vista.entrega}
                      desabilitado={!interruptorHabilitado(t)}
                      rotulo={`O Taaki entrega em ${b.nome}`}
                      ocultarRotulo
                      aoMudar={(v) => aoLigarTaaki(t, v, padrao)}
                    />
                  )}
                </td>
                <td className="num">{b.enderecos}</td>
                <td>
                  <Interruptor ligado={b.ativo} rotulo={`${b.nome} ativo`} ocultarRotulo aoMudar={(v) => aoLigarBairro(b, v)} />
                </td>
                <td className="fim">
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    <button type="button" className="botao botao--pequeno" onClick={() => aoEditarBairro(b)}>
                      Editar
                    </button>
                    {t && (
                      <button type="button" className="botao botao--pequeno" onClick={() => aoExcecao(t)}>
                        {t.naTabela ? 'Editar exceção' : 'Criar exceção'}
                      </button>
                    )}
                    {t?.naTabela && padrao != null && (
                      <button type="button" className="botao botao--pequeno" onClick={() => aoUsarPadrao(t)}>
                        Usar padrão
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!bairros.length && <div className="tabela-vazia">Nenhum bairro nesta cidade.</div>}
    </section>
  );
}

/** Nova cidade ou editar (nome, UF, ativa; a sede não se desativa). */
function FormCidade({ cidade, aoFechar, aoSalvar }) {
  const nova = cidade === 'nova';
  const [nome, setNome] = useState('');
  const [uf, setUf] = useState('PR');
  const [ativo, setAtivo] = useState(true);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (cidade !== aberto) {
    setAberto(cidade);
    setNome(cidade && !nova ? cidade.nome : '');
    setUf(cidade && !nova ? cidade.uf : 'PR');
    setAtivo(cidade && !nova ? cidade.ativo : true);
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
      const corpo = { nome: nome.trim(), uf: uf.trim(), ativo };
      if (nova) await api.plataforma.cidades.criar(corpo);
      else await api.plataforma.cidades.alterar(cidade.id, corpo);
      await aoSalvar(nova ? `${nome.trim()} cadastrada. Cadastre os bairros dela.` : `${nome.trim()} salva.`);
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(cidade)}
      titulo={nova ? 'Nova cidade' : 'Editar cidade'}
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
      <Campo rotulo="UF" erro={erros.uf}>
        {(id, d) => (
          <input id={id} className="entrada entrada--curta" maxLength={2} value={uf} aria-describedby={d} onChange={(e) => setUf(e.target.value.toUpperCase())} />
        )}
      </Campo>
      {!(cidade && !nova && cidade.sede) && (
        <Interruptor ligado={ativo} rotulo="Cidade ativa (desativada, nenhuma loja entrega lá)" aoMudar={setAtivo} />
      )}
    </Dialogo>
  );
}

/** Novo bairro numa cidade, ou editar (nome e cidade; o local de uma loja só muda o nome). */
function FormBairro({ pedido, cidades, aoFechar, aoSalvar }) {
  const bairro = pedido?.bairro ?? null;
  const [nome, setNome] = useState('');
  const [cidadeId, setCidadeId] = useState('');
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (pedido !== aberto) {
    setAberto(pedido);
    setNome(bairro?.nome ?? '');
    setCidadeId(String(bairro?.cidadeId ?? pedido?.cidadeId ?? ''));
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
      if (bairro) {
        const corpo = { nome: nome.trim(), ...(!bairro.loja && { cidadeId: Number(cidadeId) }) };
        await api.plataforma.bairros.alterar(bairro.id, corpo);
      } else {
        await api.plataforma.bairros.criar({ nome: nome.trim(), cidadeId: Number(cidadeId) });
      }
      await aoSalvar(bairro ? `${nome.trim()} salvo.` : `${nome.trim()} cadastrado.`);
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(pedido)}
      titulo={bairro ? `Editar ${bairro.loja ? 'local' : 'bairro'}` : 'Novo bairro'}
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
      {!bairro?.loja && (
        <Campo rotulo="Cidade" erro={erros.cidadeId}>
          {(id, d) => (
            <select id={id} className="entrada" value={cidadeId} aria-describedby={d} onChange={(e) => setCidadeId(e.target.value)}>
              {cidades.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          )}
        </Campo>
      )}
    </Dialogo>
  );
}

/** Taxa padrão do Taaki numa cidade (vazio + "Tirar taxa padrão" = só as exceções valem). */
function FormPadraoTaaki({ cidade, aoFechar, aoSalvar }) {
  const [taxa, setTaxa] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberta, setAberta] = useState(null);
  if (cidade !== aberta) {
    setAberta(cidade);
    setTaxa(cidade?.padraoCentavos ?? null);
    setErro('');
    setSalvando(false);
  }

  async function gravar(valor) {
    setSalvando(true);
    setErro('');
    try {
      await api.plataforma.bairrosTaaki.definirPadrao(cidade.id, valor);
      await aoSalvar(
        valor == null ? `${cidade.nome}: sem taxa padrão, só os bairros com exceção.` : `Taxa padrão do Taaki em ${cidade.nome}: ${valor ? formatarReais(valor) : 'grátis'}.`,
      );
    } catch (err) {
      setErro(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(cidade)}
      titulo={`Taxa padrão do Taaki em ${cidade?.nome ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={() => (taxa == null ? setErro('Taxa inválida (use 0 para grátis)') : gravar(taxa))}
      rodape={
        <>
          {cidade?.padraoCentavos != null && (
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
        ajuda="Vale em todos os bairros da cidade sem exceção, para pedidos novos: é a taxa das lojas com entregador do Taaki e o valor padrão das outras lojas (até o dono mudar)."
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

/** Exceção do Taaki num bairro (vale no lugar da taxa padrão da cidade). */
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
      <Campo
        rotulo="Taxa de entrega (R$)"
        ajuda="Vale neste bairro no lugar da taxa padrão da cidade, para pedidos novos (taxa das lojas com entregador do Taaki e valor padrão das outras)."
        erro={erros.taxaCentavos}
      >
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
