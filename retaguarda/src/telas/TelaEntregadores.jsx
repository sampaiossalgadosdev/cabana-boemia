import { useState } from 'react';
import { api } from '../lib/api.js';
import { errosPorCampo } from '../lib/formatar.js';
import {
  CATEGORIAS_CNH,
  MIN_SENHA,
  avisosDoFormulario,
  corpoParaApi,
  formatarCelular,
  formularioDoEntregador,
  formularioVazio,
  hojeEmBrasilia,
  textoDaSituacao,
  validarFormulario,
} from '../lib/entregadores.js';
import { Campo, Confirmar, Dialogo, EstadoCarga, useAvisar, useCarregar } from '../componentes/comuns.jsx';

/**
 * Entregadores do Taaki (só ADMIN): criar, editar, ativar/desativar e redefinir o acesso (senha
 * nova; as sessões dele caem). Eles entram no app Taaki Delivery com e-mail e senha e atendem só
 * as lojas com entregador do Taaki. Requisito da lei que falta aparece como aviso, sem bloquear.
 */
export function TelaEntregadores() {
  const carga = useCarregar(() => api.plataforma.entregadores.listar());
  const [editando, setEditando] = useState(null); // entregador | 'novo'
  const [senhaDe, setSenhaDe] = useState(null);
  const [confirmar, setConfirmar] = useState(null);
  const avisar = useAvisar();

  function pedirAlternar(e) {
    setConfirmar(
      e.ativo
        ? {
            titulo: `Desativar ${e.nome}`,
            texto: `${e.nome} sai do app na hora, fica offline e não consegue mais entrar na área do entregador.`,
            confirmar: 'Desativar',
            acao: async () => {
              await api.plataforma.entregadores.desativar(e.id);
              avisar(`${e.nome} desativado.`);
              await carga.recarregar();
            },
          }
        : {
            titulo: `Reativar ${e.nome}`,
            texto: `${e.nome} volta a poder entrar no app com a senha atual.`,
            confirmar: 'Reativar',
            acao: async () => {
              await api.plataforma.entregadores.reativar(e.id);
              avisar(`${e.nome} reativado.`);
              await carga.recarregar();
            },
          },
    );
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Entregadores</h1>
          <p className="pagina__sub">
            Entregadores do Taaki: entram no app Taaki Delivery com e-mail e senha e atendem as lojas com entregador do
            Taaki. Ninguém é excluído: desative quem saiu.
          </p>
        </div>
        <button type="button" className="botao botao--primario" onClick={() => setEditando('novo')}>
          + Novo entregador
        </button>
      </div>
      <EstadoCarga carga={carga}>
        {({ entregadores }) => (
          <section className="cartao tabela-rolagem">
            <table className="tabela tabela--empilhada">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Celular</th>
                  <th>Situação</th>
                  <th>Requisitos</th>
                  <th className="fim">
                    <span className="visualmente-oculto">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {entregadores.map((e) => (
                  <tr key={e.id} className={e.ativo ? undefined : 'linha--inativa'}>
                    <td className="produto-nome">
                      {e.nome}
                      <small>{e.email}</small>
                    </td>
                    <td>{formatarCelular(e.telefone)}</td>
                    <td>
                      <span className={`etiqueta${e.ativo && e.online ? ' etiqueta--ok' : ''}`}>{textoDaSituacao(e)}</span>
                      {e.demonstracao && <span className="etiqueta"> demonstração</span>}
                    </td>
                    <td>
                      {e.avisos.length ? (
                        <div className="etiquetas">
                          {e.avisos.map((a) => (
                            <span key={a} className="etiqueta etiqueta--aviso">
                              {a}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="etiqueta etiqueta--ok">Em dia</span>
                      )}
                    </td>
                    <td className="fim">
                      <div className="acoes">
                        <button type="button" className="botao botao--pequeno" onClick={() => setEditando(e)}>
                          Editar
                        </button>
                        <button type="button" className="botao botao--pequeno" onClick={() => setSenhaDe(e)}>
                          Redefinir acesso
                        </button>
                        <button type="button" className={`botao botao--pequeno${e.ativo ? ' botao--perigo' : ''}`} onClick={() => pedirAlternar(e)}>
                          {e.ativo ? 'Desativar' : 'Reativar'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!entregadores.length && <div className="tabela-vazia">Nenhum entregador cadastrado.</div>}
          </section>
        )}
      </EstadoCarga>
      <FormEntregador
        entregador={editando}
        aoFechar={() => setEditando(null)}
        aoSalvar={async (mensagem) => {
          setEditando(null);
          avisar(mensagem);
          await carga.recarregar();
        }}
      />
      <FormAcesso
        entregador={senhaDe}
        aoFechar={() => setSenhaDe(null)}
        aoSalvar={(nome) => {
          setSenhaDe(null);
          avisar(`Acesso de ${nome} redefinido. O app vai pedir login com a senha nova.`);
        }}
      />
      <Confirmar pedido={confirmar} aoFechar={() => setConfirmar(null)} />
    </>
  );
}

function FormEntregador({ entregador, aoFechar, aoSalvar }) {
  const novo = entregador === 'novo';
  const [f, setF] = useState(formularioVazio);
  const [original, setOriginal] = useState(null);
  const [erros, setErros] = useState({});
  const [erroGeral, setErroGeral] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [aberto, setAberto] = useState(null);
  if (entregador !== aberto) {
    setAberto(entregador);
    const inicial = entregador && !novo ? formularioDoEntregador(entregador) : formularioVazio();
    setF(inicial);
    setOriginal(inicial);
    setErros({});
    setErroGeral('');
    setSalvando(false);
  }

  const mudar = (nome, valor) => {
    setF((x) => ({ ...x, [nome]: valor }));
    setErros((x) => ({ ...x, [nome]: undefined }));
  };

  async function salvar() {
    const e = validarFormulario(f, { novo });
    setErros(e);
    if (Object.keys(e).length) return;
    const corpo = corpoParaApi(f, { novo, original });
    if (!corpo) return aoFechar();
    setSalvando(true);
    setErroGeral('');
    try {
      if (novo) {
        await api.plataforma.entregadores.criar(corpo);
        await aoSalvar(`${f.nome.trim()} cadastrado. Já pode entrar no app com o e-mail e a senha.`);
      } else {
        await api.plataforma.entregadores.alterar(entregador.id, corpo);
        await aoSalvar(`${f.nome.trim()} salvo.`);
      }
    } catch (err) {
      setErros(errosPorCampo(err));
      setErroGeral(err.message);
      setSalvando(false);
    }
  }

  const texto = (nome, rotulo, input = {}, ajuda) => (
    <Campo rotulo={rotulo} erro={erros[nome]} ajuda={ajuda}>
      {(id, d) => (
        <input
          id={id}
          className="entrada"
          value={f[nome]}
          aria-invalid={Boolean(erros[nome]) || undefined}
          aria-describedby={d}
          onChange={(e) => mudar(nome, e.target.value)}
          {...input}
        />
      )}
    </Campo>
  );

  const avisos = avisosDoFormulario(f, hojeEmBrasilia());

  return (
    <Dialogo
      aberto={Boolean(entregador)}
      largo
      titulo={novo ? 'Novo entregador' : `Editar ${original?.nome ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={salvar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : novo ? 'Cadastrar' : 'Salvar'}
          </button>
        </>
      }
    >
      {erroGeral && <div className="alerta">{erroGeral}</div>}
      {avisos.length > 0 && (
        <div className="nota" role="status">
          Faltam requisitos da lei do motofrete (Lei 12.009/2009): {avisos.join('; ')}. O cadastro não é bloqueado.
        </div>
      )}
      <div className="grade-form">
        {texto('nome', 'Nome', { maxLength: 100, autoFocus: true, autoComplete: 'off' })}
        {texto('email', 'Email (login no app)', { type: 'email', autoComplete: 'off' })}
        {novo &&
          texto(
            'senha',
            'Senha inicial',
            { type: 'password', autoComplete: 'new-password', maxLength: 72 },
            `Pelo menos ${MIN_SENHA} caracteres. Entregue a senha pessoalmente.`,
          )}
        {texto('telefone', 'Celular', { inputMode: 'tel', autoComplete: 'off', placeholder: '(43) 99999-0000' })}
        {texto('chavePix', 'Chave Pix', { maxLength: 140, autoComplete: 'off' }, 'Para o pagamento das entregas.')}
        {texto('dataNascimento', 'Data de nascimento', { type: 'date' })}
        <Campo rotulo="Categoria da CNH" erro={erros.cnhCategoria}>
          {(id, d) => (
            <select id={id} className="entrada" value={f.cnhCategoria} aria-describedby={d} onChange={(e) => mudar('cnhCategoria', e.target.value)}>
              {CATEGORIAS_CNH.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </Campo>
        {texto('cnhPrimeiraHabilitacao', 'Data da primeira habilitação', { type: 'date' })}
        <label className="declaracao">
          <input type="checkbox" checked={f.cursoMotofrete} onChange={(e) => mudar('cursoMotofrete', e.target.checked)} />
          Fez o curso de motofrete
        </label>
        <label className="declaracao">
          <input type="checkbox" checked={f.colete} onChange={(e) => mudar('colete', e.target.checked)} />
          Tem o colete de segurança
        </label>
        <label className="declaracao">
          <input type="checkbox" checked={Boolean(f.demonstracao)} onChange={(e) => mudar('demonstracao', e.target.checked)} />
          Conta de demonstração (revisores da Apple e do Google): só vê os pedidos da loja escondida e não conta como entregador disponível
        </label>
      </div>
    </Dialogo>
  );
}

function FormAcesso({ entregador, aoFechar, aoSalvar }) {
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [de, setDe] = useState(null);
  if (entregador !== de) {
    setDe(entregador);
    setSenha('');
    setErro('');
    setSalvando(false);
  }

  async function salvar() {
    if (senha.length < MIN_SENHA) {
      setErro(`Pelo menos ${MIN_SENHA} caracteres`);
      return;
    }
    setSalvando(true);
    try {
      await api.plataforma.entregadores.redefinirAcesso(entregador.id, senha);
      aoSalvar(entregador.nome);
    } catch (err) {
      setErro(errosPorCampo(err).senha ?? err.message);
      setSalvando(false);
    }
  }

  return (
    <Dialogo
      aberto={Boolean(entregador)}
      titulo={`Redefinir acesso de ${entregador?.nome ?? ''}`}
      aoFechar={aoFechar}
      aoEnviar={salvar}
      rodape={
        <>
          <button type="button" className="botao" onClick={aoFechar}>
            Cancelar
          </button>
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Definir senha nova'}
          </button>
        </>
      }
    >
      <p className="pagina__sub" style={{ marginTop: 0 }}>
        A senha atual deixa de valer e o app sai da conta dele. Entregue a senha nova pessoalmente.
      </p>
      <Campo rotulo="Senha nova" erro={erro} ajuda={`Pelo menos ${MIN_SENHA} caracteres.`}>
        {(id, d) => (
          <input
            id={id}
            type="password"
            className="entrada"
            autoComplete="new-password"
            maxLength={72}
            autoFocus
            value={senha}
            aria-invalid={Boolean(erro) || undefined}
            aria-describedby={d}
            onChange={(e) => {
              setSenha(e.target.value);
              setErro('');
            }}
          />
        )}
      </Campo>
    </Dialogo>
  );
}
