/**
 * Guarda de saída da comanda aberta (puro, testado): a tela principal pergunta antes de sair
 * dela por outro caminho (aba Delivery, F2, "Sair", "Trocar loja") quando há itens que ainda
 * não foram para a cozinha, com a mesma pergunta do Esc ("Enviar N itens à cozinha?").
 *
 * A comanda aberta registra `{ aEnviar: () => número, enviar: () => Promise }` e desfaz o
 * registro ao desmontar; só vale a última registrada.
 */
export function criarGuardaDeSaida() {
  let atual = null;
  return {
    /** @returns {() => void} desfaz o registro (só se ainda for este) */
    registrar(guarda) {
      atual = guarda;
      return () => {
        if (atual === guarda) atual = null;
      };
    },
    /**
     * Antes de sair: null = pode sair já; senão `{ quantidade, enviar }` para perguntar.
     * @returns {{ quantidade: number, enviar: () => Promise<unknown> } | null}
     */
    pendencia() {
      const quantidade = atual?.aEnviar?.() ?? 0;
      return quantidade > 0 ? { quantidade, enviar: atual.enviar } : null;
    },
  };
}

/**
 * Decide uma tentativa de sair: sem pendência, executa já (`{ sair: true }`); com pendência,
 * guarda a ação para depois da resposta (`{ sair: false, pergunta }`).
 * @param {ReturnType<typeof criarGuardaDeSaida>} guarda
 * @param {() => void} acao
 */
export function tentarSair(guarda, acao) {
  const p = guarda.pendencia();
  if (!p) return { sair: true, pergunta: null };
  return { sair: false, pergunta: { ...p, acao } };
}
