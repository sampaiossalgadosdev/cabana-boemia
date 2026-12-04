import { useState } from 'react';
import { sessao } from '../lib/api.js';
import { errosDaApiNaTroca, errosDaTrocaDeSenha, ondeEntra } from '../lib/conta.js';
import { Campo, Confirmar, useAvisar } from '../componentes/comuns.jsx';

const NOME_PAPEL = { DONO: 'Dono da loja', ADMIN: 'Administrador da plataforma' };

/**
 * Minha conta (DONO e ADMIN): os dados da conta, trocar a própria senha (os outros aparelhos
 * saem; esta aba continua) e "Sair de todos os aparelhos" (retaguarda, PDV e app, inclusive aqui).
 */
export function TelaMinhaConta({ usuario, aoSairDaConta }) {
  const avisar = useAvisar();
  const [f, setF] = useState({ atual: '', nova: '', confirmar: '' });
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);
  const [confirmar, setConfirmar] = useState(null);

  async function trocar(e) {
    e.preventDefault();
    const e1 = errosDaTrocaDeSenha(f);
    setErros(e1);
    if (Object.keys(e1).length) return;
    setSalvando(true);
    try {
      await sessao.trocarSenha(f.atual, f.nova);
      setF({ atual: '', nova: '', confirmar: '' });
      avisar('Senha trocada. Os outros aparelhos (PDV, app e outras abas) vão pedir login de novo.');
    } catch (err) {
      setErros(errosDaApiNaTroca(err));
    } finally {
      setSalvando(false);
    }
  }

  const campo = (nome, rotulo, autoComplete) => (
    <Campo rotulo={rotulo} erro={erros[nome]}>
      {(id, d) => (
        <input
          id={id}
          type="password"
          className="entrada"
          value={f[nome]}
          autoComplete={autoComplete}
          maxLength={72}
          aria-invalid={Boolean(erros[nome]) || undefined}
          aria-describedby={d}
          onChange={(ev) => {
            setF((x) => ({ ...x, [nome]: ev.target.value }));
            setErros((x) => ({ ...x, [nome]: undefined, geral: undefined }));
          }}
        />
      )}
    </Campo>
  );

  function pedirSairDeTodos() {
    setConfirmar({
      titulo: 'Sair de todos os aparelhos',
      texto: `Sua conta sai ${ondeEntra(usuario.papel)} em todos os aparelhos, inclusive aqui. Use se perdeu o celular ou desconfia que alguém sabe sua senha. Para entrar de novo, use o e-mail e a senha.`,
      confirmar: 'Sair de todos',
      acao: async () => {
        await sessao.sairDeTodos();
        aoSairDaConta();
      },
    });
  }

  return (
    <>
      <div className="pagina__topo">
        <div>
          <h1 className="pagina__titulo">Minha conta</h1>
          <p className="pagina__sub">Sua senha e os aparelhos em que sua conta está aberta.</p>
        </div>
      </div>

      <section className="cartao">
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Dados da conta</h2>
        </div>
        <div className="cartao__corpo">
          <p>
            <strong>{usuario.nome}</strong> · {usuario.email}
          </p>
          <p className="suave">{NOME_PAPEL[usuario.papel] ?? usuario.papel}</p>
        </div>
      </section>

      <section className="cartao">
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Trocar minha senha</h2>
        </div>
        <form className="cartao__corpo" style={{ maxWidth: 520 }} onSubmit={trocar} noValidate>
          <p className="suave">Ao trocar, a conta sai dos outros aparelhos (PDV, app e outras abas). Aqui ela continua aberta.</p>
          {erros.geral && <div className="alerta">{erros.geral}</div>}
          {/* Campo oculto de usuário: o gerenciador de senhas do navegador associa a senha à conta certa. */}
          <input type="email" value={usuario.email} autoComplete="username" readOnly hidden />
          {campo('atual', 'Senha atual', 'current-password')}
          {campo('nova', 'Senha nova (mínimo 8 caracteres)', 'new-password')}
          {campo('confirmar', 'Repita a senha nova', 'new-password')}
          <button type="submit" className="botao botao--primario" disabled={salvando}>
            {salvando ? 'Trocando…' : 'Trocar senha'}
          </button>
        </form>
      </section>

      <section className="cartao">
        <div className="cartao__topo">
          <h2 className="cartao__titulo">Sair de todos os aparelhos</h2>
        </div>
        <div className="cartao__corpo">
          <p className="suave">Fecha a sua conta {ondeEntra(usuario.papel)}, em todos os aparelhos, inclusive este. Útil se você perdeu o celular.</p>
          <button type="button" className="botao botao--perigo" onClick={pedirSairDeTodos}>
            Sair de todos os aparelhos
          </button>
        </div>
      </section>
      <Confirmar pedido={confirmar} aoFechar={() => setConfirmar(null)} />
    </>
  );
}
