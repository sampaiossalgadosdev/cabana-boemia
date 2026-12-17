import { useEffect, useState } from 'react';
import { chamar, pdv } from '../lib/pdv.js';
import { resumoImpressao } from '../lib/impressao.js';

/** Status do agente de impressão (atualiza sozinho). Fica no menu ☰ mesmo com ele fechado. */
export function useStatusImpressao() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    chamar(pdv.impressao.status()).then(setStatus, () => {});
    return pdv.aoEvento('impressao:status', setStatus);
  }, []);
  return status;
}

/** Indicador da impressora; o clique abre a tela "Impressoras" (aberta por quem chama). */
export function IndicadorImpressora({ status, aoAbrir }) {
  const r = resumoImpressao(status);
  return (
    <button
      type="button"
      className={`conexao impressora impressora--${r.classe}`}
      title={r.dica ? `${r.dica} — clique para configurar` : 'Configurar a impressora'}
      onClick={aoAbrir}
    >
      <span className="conexao__ponto" aria-hidden="true" />
      <span role="status">{r.texto}</span>
    </button>
  );
}
