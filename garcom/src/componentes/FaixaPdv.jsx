import { TEXTO_PDV_DESCONECTADO } from "../lib/sacola.js";

/**
 * "PDV da loja desconectado": fica dentro do topo fixo (cabeçalho e catálogo), então nunca é coberta
 * nem cobre o cabeçalho ao rolar, com uma ou duas linhas.
 */
export function FaixaPdv({ mostrar }) {
  if (!mostrar) return null;
  return (
    <div className="faixa-pdv" role="alert">
      {TEXTO_PDV_DESCONECTADO}
    </div>
  );
}
