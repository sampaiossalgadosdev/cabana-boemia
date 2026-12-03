import { useEffect, useSyncExternalStore } from 'react';
import { criarCobertura } from '../logica/cobertura.js';

const cobertura = criarCobertura();

/** A camada cobre a tela inteira enquanto `cobrindo` for verdadeiro. */
export function useCobrirTela(cobrindo) {
  useEffect(() => (cobrindo ? cobertura.cobrir() : undefined), [cobrindo]);
}

/** Alguma camada cobre a tela agora? */
export const useTelaCoberta = () => useSyncExternalStore(cobertura.assinar, cobertura.coberta, cobertura.coberta);
