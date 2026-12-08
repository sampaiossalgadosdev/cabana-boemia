import { useState } from 'react';
import { api } from '../lib/api.js';
import { formatarReais } from '../lib/dinheiro.js';
import { errosPorCampo, moverNaOrdem } from '../lib/formatar.js';
import { formularioDoTamanho, lerTamanho, resumoDoTamanho } from '../lib/pizza.js';
import { Campo, Dialogo, EstadoCarga, Interruptor, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Tamanhos de pizza e sabores de borda da loja. Valem para todos os sabores: salgada e doce
 * têm o mesmo preço no tamanho, e a borda custa o preço dela naquele tamanho. Sem excluir:
 * desativar tira do app e do PDV na hora. Quais produtos são sabores se escolhe em Produtos.
 */
export function TelaPizza() {
  const carga = useCarregar(() => api.pizza.listar());
  const [tamanho, setTamanho] = useState(null); // tamanho | 'novo'
  const [borda, setBorda] = useState(null); // borda | 'nova'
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

  const mover = (lista, id, direcao, alterar) =>
    executar(async () => {
      for (const m of moverNaOrdem(lista, id, direcao)) await alterar(m.id, { ordem: m.ordem });
    });

  const setas = (lista, item, i, alterar) => (
    <div className="acoes" style={{ flexWrap: 'nowrap', gap: 4 }}>
      <button
        type="button"
        className="botao botao--icone"
        aria-label={`Subir ${item.nome}`}
        disabled={ocupado || i === 0}
        onClick={() => mover(lista, item.id, -1, alterar)}
      >
        ↑
      </button>
      <button
        type="button"
        className="botao botao--icone"
        aria-label={`Descer ${item.nome}`}
        disabled={ocupado || i === lista.length - 1}
        onClick={() => mover(lista, item.id, +1, alterar)}
      >
        ↓
      </button>
    </div>
  );

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Tamanhos de pizza</h1>
          <p className="pagina__sub">
            Preço, fatias e sabores de cada tamanho, para todos os sabores (salgada e doce custam igual). Em Produtos, marque
            quais produtos são sabores de pizza e qual é o “Monte sua pizza”.
          </p>
        </div>
      </div>
      <EstadoCarga carga={carga}>
        {({ tamanhos, bordas }) => (
          <>
            <section className="cartao" style={{ marginBottom: 16 }}>
              <div className="cartao__topo">
                <h2 className="cartao__titulo">Tamanhos</h2>
                <button type="button" className="botao botao--primario" onClick={() => setTamanho('novo')}>
                  + Novo tamanho
                </button>
              </div>
              <div className="tabela-rolagem">
                <table className="tabela">
                  <thead>
                    <tr>
                      <th>Ordem</th>
                      <th>Tamanho</th>
                      <th className="num">Preço</th>
                      <th>Serve</th>
                      <th className="num">Borda</th>
                      <th>Ativo</th>
                      <th className="fim">
                        <span className="visualmente-oculto">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {tamanhos.map((t, i) => (
                      <tr key={t.id} className={t.ativo ? undefined : 'linha--inativa'}>
                        <td>{setas(tamanhos, t, i, api.pizza.alterarTamanho)}</td>
                        <td className="produto-nome">{t.nome}</td>
                        <td className="num">{formatarReais(t.precoCentavos)}</td>
                        <td>{resumoDoTamanho(t)}</td>
                        <td className="num">{t.bordaPrecoCentavos ? formatarReais(t.bordaPrecoCentavos) : 'Grátis'}</td>
                        <td>
                          <Interruptor
                            ligado={t.ativo}
                            desabilitado={ocupado}
                            rotulo={`${t.nome} ativo`}
                            ocultarRotulo
                            aoMudar={(ativo) =>
                              executar(
                                () => api.pizza.alterarTamanho(t.id, { ativo }),
                                ativo ? `${t.nome} ativado.` : `${t.nome} desativado: saiu do app e do PDV.`,
                              )
                            }
                          />
                        </td>
                        <td className="fim">
                          <button type="button" className="botao botao--pequeno" onClick={() => setTamanho(t)}>
                            Editar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!tamanhos.length && (
                  <div className="tabela-vazia">Nenhum tamanho. Sem tamanho ativo, as pizzas não aparecem no app nem no PDV.</div>
                )}
              </div>
            </section>

            <section className="cartao">
              <div className="cartao__topo">
                <div>
                  <h2 className="cartao__titulo">Bordas recheadas</h2>
                  <p className="pagina__sub">
                    Opcional para o cliente. Toda borda vale em qualquer pizza (salgada ou doce); o preço é o da coluna “Borda” do
                    tamanho escolhido.
                  </p>
                </div>
                <button type="button" className="botao" onClick={() => setBorda('nova')}>
                  + Nova borda
                </button>
              </div>
              <div className="tabela-rolagem">
                <table className="tabela">
                  <thead>
                    <tr>
                      <th>Ordem</th>
                      <th>Borda</th>
                      <th>Ativa</th>
                      <th className="fim">
                        <span className="visualmente-oculto">Ações</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {bordas.map((b, i) => (
                      <tr key={b.id} className={b.ativo ? undefined : 'linha--inativa'}>
                        <td>{setas(bordas, b, i, api.pizza.alterarBorda)}</td>
                        <td className="produto-nome">{b.nome}</td>
                        <td>
                          <Interruptor
                            ligado={b.ativo}
                            desabilitado={ocupado}
                            rotulo={`${b.nome} ativa`}
                            ocultarRotulo
                            aoMudar={(ativo) =>
                              executar(
                                () => api.pizza.alterarBorda(b.id, { ativo }),
                                ativo ? `Borda ${b.nome} ativada.` : `Borda ${b.nome} desativada: saiu do app e do PDV.`,
                              )
                            }
                          />
                        </td>
                        <td className="fim">
                          <button type="button" className="botao botao--pequeno" onClick={() => setBorda(b)}>
                            Editar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!bordas.length && <div className="tabela-vazia">Nenhuma borda. Sem borda, o cliente não vê a opção.</div>}
              </div>
            </section>
          </>
        )}
      </EstadoCarga>
      <FormTamanho
        tamanho={tamanho}
        proximaOrdem={(carga.dados?.tamanhos.at(-1)?.ordem ?? 0) + 10}
        aoFechar={() => setTamanho(null)}
        aoSalvar={async (mensagem) => {
          setTamanho(null);
          avisar(mensagem);
          await carga.recarregar();
        }}
      />
      <FormBorda
        borda={borda}
        proximaOrdem={(carga.dados?.bordas.at(-1)?.ordem ?? 0) + 10}
        aoFechar={() => setBorda(null)}
        aoSalvar={async (mensagem) => {
          setBorda(null);
          avisar(mensagem);
          await carga.recarregar();
        }}
      />
    </>
  );
}

function FormTamanho({ tamanho, proximaOrdem, aoFechar, aoSalvar }) {
  const novo = tamanho === 'novo';
  const [f, setF] = useState(formularioDoTamanho(null));
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (tamanho !== aberto) {
    setAberto(tamanho);
    setF(formularioDoTamanho(tamanho && !novo ? tamanho : null));
    setErros({});
    setSalvando(false);
  }
  const mudar = (campo, valor) => setF((x) => ({ ...x, [campo]: valor }));

  async function salvar() {
    const { erros: e, dados } = lerTamanho(f);
    setErros(e);
    if (!dados) return;
    setSalvando(true);
    try {
      if (novo) await api.pizza.criarTamanho({ ...dados, ordem: proximaOrdem });
      else await api.pizza.alterarTamanho(tamanho.id, dados);
      await aoSalvar(novo ? `Tamanho ${dados.nome} criado.` : 'Tamanho salvo.');
    } catch (err) {
      const porCampo = errosPorCampo(err);
      setErros(Object.keys(porCampo).length ? porCampo : { nome: err.message });
      setSalvando(false);
    }
  }

  const campo = (chave, erroChave, rotulo, ajuda, props) => (
    <Campo rotulo={rotulo} erro={erros[erroChave]} ajuda={ajuda}>
      {(id, d) => (
        <input
          id={id}
          className="entrada"
          value={f[chave]}
          aria-invalid={Boolean(erros[erroChave]) || undefined}
          aria-describedby={d}
          onChange={(e) => mudar(chave, e.target.value)}
          {...props}
        />
      )}
    </Campo>
  );

  return (
    <Dialogo
      aberto={Boolean(tamanho)}
      titulo={novo ? 'Novo tamanho' : 'Editar tamanho'}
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
      {campo('nome', 'nome', 'Nome', null, {
        maxLength: 40,
        autoFocus: true,
        placeholder: 'Ex.: Grande',
      })}
      {campo('preco', 'precoCentavos', 'Preço da pizza (R$)', 'O mesmo para salgada e doce.', {
        inputMode: 'decimal',
        placeholder: '0,00',
      })}
      {campo('fatias', 'fatias', 'Fatias', 'Quantas fatias serve.', {
        inputMode: 'numeric',
        className: 'entrada entrada--curta',
      })}
      {campo('maxSabores', 'maxSabores', 'Sabores (máximo)', 'Em quantos sabores pode ser dividida (1 a 6).', {
        inputMode: 'numeric',
        className: 'entrada entrada--curta',
      })}
      {campo('precoBorda', 'bordaPrecoCentavos', 'Preço da borda neste tamanho (R$)', '0,00 = borda grátis.', {
        inputMode: 'decimal',
        placeholder: '0,00',
      })}
    </Dialogo>
  );
}

function FormBorda({ borda, proximaOrdem, aoFechar, aoSalvar }) {
  const nova = borda === 'nova';
  const [nome, setNome] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (borda !== aberto) {
    setAberto(borda);
    setNome(borda && !nova ? borda.nome : '');
    setErro('');
    setSalvando(false);
  }

  async function salvar() {
    if (!nome.trim()) return setErro('Informe o nome');
    setSalvando(true);
    try {
      if (nova) await api.pizza.criarBorda({ nome: nome.trim(), ordem: proximaOrdem });
      else await api.pizza.alterarBorda(borda.id, { nome: nome.trim() });
      await aoSalvar(nova ? `Borda ${nome.trim()} criada.` : 'Borda salva.');
    } catch (err) {
      setErro(err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(borda)}
      titulo={nova ? 'Nova borda' : 'Editar borda'}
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
      <Campo rotulo="Sabor da borda" erro={erro}>
        {(id, d) => (
          <input
            id={id}
            className="entrada"
            maxLength={60}
            autoFocus
            placeholder="Ex.: Catupiry"
            value={nome}
            aria-invalid={Boolean(erro) || undefined}
            aria-describedby={d}
            onChange={(e) => setNome(e.target.value)}
          />
        )}
      </Campo>
    </Dialogo>
  );
}
