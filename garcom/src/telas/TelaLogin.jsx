import { useState } from 'react';
import { mensagemDoLogin } from '../lib/login.js';

/** Login com o usuário que a loja criou (retaguarda › Equipe). Garçom, atendente ou dono. */
export function TelaLogin({ aoEntrar, emailInicial = '' }) {
  const [email, setEmail] = useState(emailInicial);
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [entrando, setEntrando] = useState(false);

  async function enviar(e) {
    e.preventDefault();
    if (entrando) return;
    setEntrando(true);
    setErro('');
    try {
      await aoEntrar(email.trim(), senha);
    } catch (err) {
      setErro(mensagemDoLogin(err));
      setEntrando(false);
    }
  }

  return (
    <main className="tela tela--centro tela--login">
      <img className="login__logo" src={`${import.meta.env.BASE_URL}icones/icone-512.png`} alt="" width="96" height="96" />
      <h1 className="titulo">Taaki Garçom</h1>
      <p className="texto-ajuda">Entre com o email e a senha que a loja criou para você.</p>
      <form className="formulario" onSubmit={enviar}>
        <label className="campo">
          <span className="campo__rotulo">Email</span>
          <input className="entrada" type="email" autoComplete="username" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="campo">
          <span className="campo__rotulo">Senha</span>
          <input className="entrada" type="password" autoComplete="current-password" required value={senha} onChange={(e) => setSenha(e.target.value)} />
        </label>
        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}
        <button type="submit" className="botao botao--primario botao--grande" disabled={entrando}>
          {entrando ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  );
}
