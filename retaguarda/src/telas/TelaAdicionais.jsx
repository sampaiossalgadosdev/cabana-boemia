import { useState } from 'react';
import { api } from '../lib/api.js';
import { centavosParaCampo, formatarReais, lerReais } from '../lib/dinheiro.js';
import { errosPorCampo, moverNaOrdem } from '../lib/formatar.js';
import { Campo, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Adicionais da loja (bacon extra, ovo…): nome, preço (zero = grátis), ordem e
 * ativo (sem excluir). Desativado some do app e do PDV na hora (ex.: acabou o
 * bacon). Quais produtos oferecem cada um se escolhe em Produtos.
 */
export function TelaAdicionais() {
  const carga = useCarregar(() => api.adicionais.listar());
  const [editando, setEditando] = useState(null); // adicional | 'novo'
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

  const mover = (adicionais, id, direcao) =>
    executar(async () => {
      for (const m of moverNaOrdem(adicionais, id, direcao)) await api.adicionais.alterar(m.id, { ordem: m.ordem });
    });

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Adicionais</h1>
          <p className="pagina__sub">
            Extras com preço que o cliente escolhe no produto (ex.: bacon, ovo). Acabou? Desative: some do app e do PDV na hora.
            Escolha em Produtos onde cada um aparece.
          </p>
        </div>
        <button type="button" className="botao botao--primario" onClick={() => setEditando('novo')}>
          + Novo adicional
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {({ adicionais }) => (
          <section className="cartao tabela-rolagem">
            <table className="tabela">
              <thead>
                <tr>
                  <th>Ordem</th>
                  <th>Adicional</th>
                  <th className="num">Preço</th>
                  <th className="num">Produtos</th>
                  <th>Ativo</th>
                  <th className="fim">
                    <span className="visualmente-oculto">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {adicionais.map((a, i) => (
                  <tr key={a.id} className={a.ativo ? undefined : 'linha--inativa'}>
                    <td>
                      <div className="acoes" style={{ flexWrap: 'nowrap', gap: 4 }}>
                        <button
                          type="button"
                          className="botao botao--icone"
                          aria-label={`Subir ${a.nome}`}
                          disabled={ocupado || i === 0}
                          onClick={() => mover(adicionais, a.id, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="botao botao--icone"
                          aria-label={`Descer ${a.nome}`}
                          disabled={ocupado || i === adicionais.length - 1}
                          onClick={() => mover(adicionais, a.id, +1)}
                        >
                          ↓
                        </button>
                      </div>
                    </td>
                    <td className="produto-nome">{a.nome}</td>
                    <td className="num">{a.precoCentavos ? formatarReais(a.precoCentavos) : 'Grátis'}</td>
                    <td className="num">{a.quantidadeProdutos}</td>
                    <td>
                      <Interruptor
                        ligado={a.ativo}
                        desabilitado={ocupado}
                        rotulo={`${a.nome} ativo`}
                        ocultarRotulo
                        aoMudar={(ativo) =>
                          executar(
                            () => api.adicionais.alterar(a.id, { ativo }),
                            ativo ? `${a.nome} ativado.` : `${a.nome} desativado: saiu do app e do PDV.`,
                          )
                        }
                      />
                    </td>
                    <td className="fim">
                      <button type="button" className="botao botao--pequeno" onClick={() => setEditando(a)}>
                        Editar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!adicionais.length && <div className="tabela-vazia">Nenhum adicional. Crie o primeiro em “+ Novo adicional”.</div>}
          </section>
        )}
      </EstadoCarga>
      <FormAdicional
        adicional={editando}
        proximaOrdem={(carga.dados?.adicionais.at(-1)?.ordem ?? 0) + 10}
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

function FormAdicional({ adicional, proximaOrdem, aoFechar, aoSalvar }) {
  const novo = adicional === 'novo';
  const [nome, setNome] = useState('');
  const [preco, setPreco] = useState('');
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (adicional !== aberto) {
    setAberto(adicional);
    setNome(adicional && !novo ? adicional.nome : '');
    setPreco(adicional && !novo ? centavosParaCampo(adicional.precoCentavos) : '');
    setErros({});
    setSalvando(false);
  }

  async function salvar() {
    const e = {};
    const precoCentavos = lerReais(preco);
    if (!nome.trim()) e.nome = 'Informe o nome';
    if (precoCentavos == null) e.precoCentavos = 'Informe o preço (0,00 = grátis)';
    setErros(e);
    if (Object.keys(e).length) return;
    setSalvando(true);
    try {
      const dados = { nome: nome.trim(), precoCentavos };
      if (novo) await api.adicionais.criar({ ...dados, ordem: proximaOrdem });
      else await api.adicionais.alterar(adicional.id, dados);
      await aoSalvar(novo ? `Adicional ${dados.nome} criado.` : 'Adicional salvo.');
    } catch (err) {
      const porCampo = errosPorCampo(err);
      setErros(Object.keys(porCampo).length ? porCampo : { nome: err.message });
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(adicional)}
      titulo={novo ? 'Novo adicional' : 'Editar adicional'}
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
      <Campo rotulo="Nome" erro={erros.nome}>
        {(id, d) => (
          <input
            id={id}
            className="entrada"
            maxLength={60}
            autoFocus
            placeholder="Ex.: Bacon extra"
            value={nome}
            aria-invalid={Boolean(erros.nome) || undefined}
            aria-describedby={d}
            onChange={(e) => setNome(e.target.value)}
          />
        )}
      </Campo>
      <Campo rotulo="Preço (R$)" erro={erros.precoCentavos} ajuda="Por unidade do produto. 0,00 = grátis.">
        {(id, d) => (
          <input
            id={id}
            className="entrada"
            inputMode="decimal"
            placeholder="0,00"
            value={preco}
            aria-invalid={Boolean(erros.precoCentavos) || undefined}
            aria-describedby={d}
            onChange={(e) => setPreco(e.target.value)}
          />
        )}
      </Campo>
    </Dialogo>
  );
}
