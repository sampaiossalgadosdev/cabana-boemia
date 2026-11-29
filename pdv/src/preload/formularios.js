/**
 * Formulários que o preload manda ao main (puro, testado): só campos simples.
 * O main valida de novo (configuracao.js).
 */

/** Impressora deste computador (primeira execução e config local). */
export const configImpressaoDoFormulario = (dados) => ({
  modo: String(dados?.modo ?? ''),
  impressora: String(dados?.impressora ?? ''),
  largura: Number(dados?.largura),
  tabela: String(dados?.tabela ?? ''),
  guilhotina: dados?.guilhotina === true,
  // Desligado precisa chegar como false (antes o campo era descartado e voltava ao padrão, ligado).
  qrMapa: dados?.qrMapa !== false,
});
