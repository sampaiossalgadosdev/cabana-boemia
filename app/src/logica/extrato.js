/**
 * Extrato do entregador do Taaki (Etapa 4): textos puros da tela. O "dia" dos entregadores vai das
 * 03:00 às 03:00 (Brasília); o fechamento sai depois das 03:00 e o Pix é feito pelo Taaki.
 */
import { formatarPreco } from './dinheiro.js';

const dd = (n) => String(n).padStart(2, '0');

/** "2026-11-20" → "20/11". */
export function diaCurto(dia) {
  const [, m, d] = dia.split('-').map(Number);
  return `${dd(d)}/${dd(m)}`;
}

/** Situação do último fechamento em palavras (valor e se já foi pago). */
export function textoDoFechamento(f) {
  if (!f) return null;
  const quando = `Dia ${diaCurto(f.dia)}`;
  if (f.status === 'PAGO') return { titulo: `${quando}: ${formatarPreco(f.saldoCentavos)}`, situacao: 'Pago pelo Taaki', pago: true };
  if (f.status === 'AGUARDANDO_PAGAMENTO') return { titulo: `${quando}: ${formatarPreco(f.saldoCentavos)}`, situacao: 'Aguardando o Pix do Taaki', pago: false };
  if (f.saldoCentavos < 0) {
    return { titulo: `${quando}: saldo negativo de ${formatarPreco(-f.saldoCentavos)}`, situacao: 'Sem pagamento: desconta no próximo fechamento', pago: false };
  }
  return { titulo: `${quando}: nada a receber`, situacao: 'Sem pagamento', pago: false };
}

/** Resumo do dia em andamento (antes do fechamento). */
export function textoDoDia(emAndamento) {
  const n = emAndamento.quantidadeEntregas;
  const entregas = n === 0 ? 'Nenhuma entrega ainda' : n === 1 ? '1 entrega' : `${n} entregas`;
  return {
    entregas,
    bruto: formatarPreco(emAndamento.brutoCentavos),
    descontos: emAndamento.descontosCentavos ? `−${formatarPreco(emAndamento.descontosCentavos)}` : null,
    anterior: emAndamento.saldoAnteriorCentavos ? `−${formatarPreco(-emAndamento.saldoAnteriorCentavos)}` : null,
    previsto: emAndamento.previstoCentavos > 0 ? formatarPreco(emAndamento.previstoCentavos) : formatarPreco(0),
  };
}

/** Valor de um lançamento com o sinal ("+ R$ 6,00" / "− R$ 25,00"). */
export const valorComSinal = (centavos) => (centavos < 0 ? `− ${formatarPreco(-centavos)}` : `+ ${formatarPreco(centavos)}`);
