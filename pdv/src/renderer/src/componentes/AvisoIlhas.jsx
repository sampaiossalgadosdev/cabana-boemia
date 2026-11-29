import { useEffect, useState } from 'react';
import { chamar, pdv } from '../lib/pdv.js';
import { avisosDeIlhas } from '../lib/impressao.js';

/**
 * Faixa visível quando a impressora de uma ILHA está offline (ou sem papel, ou com erro),
 * dizendo qual. "Imprimir na principal" manda os documentos pendentes daquela ilha para a
 * impressora principal, com o destaque "ILHA: <nome>"; eles saem da fila da ilha. Só pelo botão.
 */
export function AvisoIlhas() {
  const [status, setStatus] = useState(null);
  const [ocupado, setOcupado] = useState(null);
  const [retorno, setRetorno] = useState('');

  useEffect(() => {
    chamar(pdv.impressao.status()).then(setStatus, () => {});
    return pdv.aoEvento('impressao:status', setStatus);
  }, []);

  useEffect(() => {
    if (!retorno) return undefined;
    const id = setTimeout(() => setRetorno(''), 6000);
    return () => clearTimeout(id);
  }, [retorno]);

  const avisos = avisosDeIlhas(status);
  if (!avisos.length && !retorno) return null;

  async function mandar(aviso) {
    setOcupado(aviso.ilhaId);
    try {
      const r = await chamar(pdv.impressao.ilhaNaPrincipal(aviso.ilhaId));
      setRetorno(
        r.quantidade
          ? `${r.quantidade} documento(s) da ilha ${aviso.nome} enviado(s) para a impressora principal.`
          : `Nada pendente da ilha ${aviso.nome}.`,
      );
    } catch (err) {
      setRetorno(err.message);
    } finally {
      setOcupado(null);
    }
  }

  return (
    <div className="aviso-ilhas" role="alert">
      {avisos.map((a) => (
        <div key={a.ilhaId} className="aviso-ilhas__linha">
          <span className="conexao__ponto" aria-hidden="true" />
          <span className="aviso-ilhas__texto" title={a.detalhe}>
            <strong>{a.texto}</strong>
            {a.detalhe && <small>{a.detalhe}</small>}
          </span>
          {a.pendentes > 0 && (
            <button type="button" className="botao botao--contorno botao--pequeno" disabled={ocupado != null} onClick={() => mandar(a)}>
              {ocupado === a.ilhaId ? 'Enviando…' : 'Imprimir na principal'}
            </button>
          )}
        </div>
      ))}
      {retorno && <p className="aviso-ilhas__retorno" role="status">{retorno}</p>}
    </div>
  );
}
