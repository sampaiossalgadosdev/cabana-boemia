/**
 * Desconto no frete para outra cidade (Lote B), na tela de Configurações da plataforma: a mesma
 * faixa da API (shared). Lógica pura, testada.
 */
import { regraDoDescontoValida } from '@restaurante/shared/outraCidade';

/** Motivo para não salvar (ou null). */
export function problemaDoDescontoFrete(f) {
  if (!f) return 'Carregando…';
  if (!regraDoDescontoValida({ valorCentavos: f.valorCentavos, compras: Number(f.compras) })) {
    return 'Valor de R$ 0,01 a R$ 100,00 e de 1 a 20 compras.';
  }
  return null;
}
