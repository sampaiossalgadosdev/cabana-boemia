import { useState } from 'react';
import { BASE_API } from '../lib/api.js';
import { pendentes, recusados } from '../lib/fila.js';
import { FaixaPdv } from './FaixaPdv.jsx';

const logoDe = (url) => (!url ? null : /^https?:/.test(url) ? url : `${BASE_API.replace(/\/api$/, '')}${url}`);

/** Loja, quem está usando, conexão e quantos envios esperam a internet. */
/**
 * Na tela da comanda (`voltar`): só o nome do cliente (maior) e a mesa ao lado; a conexão só aparece
 * sem conexão (internet do celular ou tempo real com o servidor): "Sem conexão — os envios ficam guardados no celular".
 */
export function Cabecalho({ app, naFila = 0, voltar = null, titulo = null, mesa = null }) {
  const { inicio, usuario, online, acoes, fila } = app;
  const logo = logoDe(inicio?.loja?.logoUrl);
  const [saindo, setSaindo] = useState(false);
  const meusPendentes = pendentes(fila, usuario.id).length;
  const meusRecusados = recusados(fila, usuario.id).length;
  async function sair() {
    // Com envio pendente, não sai direto: pergunta (esperar ou descartar).
    if (meusPendentes) {
      setSaindo(true);
      return;
    }
    const extra = meusRecusados ? ` ${meusRecusados} ${meusRecusados === 1 ? 'envio recusado será apagado' : 'envios recusados serão apagados'}.` : '';
    if (window.confirm(`Sair do Taaki Garçom neste celular?${extra}`)) await acoes.sair({ descartar: true });
  }
  return (
    <>
      <div className="topo-fixo">
        <FaixaPdv mostrar={app.pdvDesconectado} />
        <header className={`cabecalho${voltar ? ' cabecalho--comanda' : ''}`}>
          {voltar ? (
            <button type="button" className="cabecalho__voltar" onClick={voltar} aria-label="Voltar às comandas">
              ←
            </button>
          ) : logo ? (
            <img className="cabecalho__logo" src={logo} alt="" />
          ) : null}
          <div className="cabecalho__texto">
            <strong className="cabecalho__titulo">
              {titulo ?? inicio?.loja?.nome ?? 'Taaki Garçom'}
              {voltar && mesa && <span className="cabecalho__mesa">Mesa {mesa}</span>}
            </strong>
            {voltar ? (
              !online && (
                <span className="cabecalho__offline" role="status">
                  Sem conexão — os envios ficam guardados no celular
                </span>
              )
            ) : (
              <span className="cabecalho__sub">
                <span className={`ponto ${online ? 'ponto--ok' : 'ponto--off'}`} aria-hidden="true" />
                {online ? 'Conectado' : 'Sem conexão'}
                {naFila > 0 ? ` · ${naFila} na fila` : ''}
                {` · ${usuario.nome}`}
              </span>
            )}
          </div>
          {!voltar && (
            <button type="button" className="botao botao--pequeno" onClick={sair}>
              Sair
            </button>
          )}
        </header>
      </div>
      {saindo && (
        <DialogoSairComPendentes
          pendentes={meusPendentes}
          recusados={meusRecusados}
          aoEsperar={() => {
            setSaindo(false);
            acoes.enviarAgora();
          }}
          aoDescartar={() => acoes.sair({ descartar: true })}
        />
      )}
    </>
  );
}

/** Sair com envios ainda não enviados: "Esperar e enviar" (fica) ou "Descartar e sair" (confirma antes). */
function DialogoSairComPendentes({ pendentes: n, recusados: r, aoEsperar, aoDescartar }) {
  const [confirmar, setConfirmar] = useState(false);
  return (
    <div className="folha" role="dialog" aria-modal="true" aria-labelledby="titulo-sair">
      <div className="folha__corpo">
        <h2 id="titulo-sair" className="titulo">
          {n === 1 ? 'Há 1 envio ainda não enviado' : `Há ${n} envios ainda não enviados`}
        </h2>
        <p className="texto-ajuda">
          {confirmar
            ? `Descartar ${n === 1 ? 'o envio' : `os ${n} envios`}? Os itens não vão para as comandas nem para a cozinha.`
            : n === 1
              ? 'Ele vai sozinho quando a internet voltar. Se sair agora, ele é apagado deste celular.'
              : 'Eles vão sozinhos quando a internet voltar. Se sair agora, eles são apagados deste celular.'}
          {r ? ` ${r} ${r === 1 ? 'envio recusado também será apagado' : 'envios recusados também serão apagados'}.` : ''}
        </p>
        <div className="folha__botoes">
          <button type="button" className="botao botao--perigo botao--grande" onClick={() => (confirmar ? aoDescartar() : setConfirmar(true))}>
            {confirmar ? 'Descartar e sair' : 'Descartar e sair…'}
          </button>
          <button type="button" className="botao botao--primario botao--grande" autoFocus onClick={aoEsperar}>
            Esperar e enviar
          </button>
        </div>
      </div>
    </div>
  );
}
