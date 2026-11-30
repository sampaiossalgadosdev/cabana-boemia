import { BASE_API } from '../lib/api.js';

const logoDe = (url) => (!url ? null : /^https?:/.test(url) ? url : `${BASE_API.replace(/\/api$/, '')}${url}`);

/** Loja, quem está usando, conexão e quantos envios esperam a internet. */
export function Cabecalho({ app, naFila = 0, voltar = null, titulo = null }) {
  const { inicio, usuario, online, acoes } = app;
  const logo = logoDe(inicio?.loja?.logoUrl);
  async function sair() {
    const aviso = naFila
      ? `Há ${naFila} envio(s) ainda não confirmados pelo servidor. Sair apaga tudo deste celular. Sair mesmo assim?`
      : 'Sair do Taaki Garçom neste celular?';
    if (window.confirm(aviso)) await acoes.sair();
  }
  return (
    <header className="cabecalho">
      {voltar ? (
        <button type="button" className="cabecalho__voltar" onClick={voltar} aria-label="Voltar às comandas">
          ←
        </button>
      ) : logo ? (
        <img className="cabecalho__logo" src={logo} alt="" />
      ) : null}
      <div className="cabecalho__texto">
        <strong className="cabecalho__titulo">{titulo ?? inicio?.loja?.nome ?? 'Taaki Garçom'}</strong>
        <span className="cabecalho__sub">
          <span className={`ponto ${online ? 'ponto--ok' : 'ponto--off'}`} aria-hidden="true" />
          {online ? 'Conectado' : 'Sem conexão'}
          {naFila > 0 ? ` · ${naFila} na fila` : ''}
          {!voltar && ` · ${usuario.nome}`}
        </span>
      </div>
      {!voltar && (
        <button type="button" className="botao botao--pequeno" onClick={sair}>
          Sair
        </button>
      )}
    </header>
  );
}
