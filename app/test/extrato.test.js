import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diaCurto, textoDoDia, textoDoFechamento, valorComSinal } from '../src/logica/extrato.js';

const f = (extra = {}) => ({ dia: '2026-11-20', saldoCentavos: 1250, status: 'AGUARDANDO_PAGAMENTO', ...extra });

test('extrato: último fechamento com o valor e se foi pago', () => {
  assert.equal(textoDoFechamento(null), null);
  const aguardando = textoDoFechamento(f());
  assert.match(aguardando.titulo, /^Dia 20\/11: R\$\s12,50$/);
  assert.equal(aguardando.situacao, 'Aguardando o Pix do Taaki');
  assert.equal(aguardando.pago, false);
  const pago = textoDoFechamento(f({ status: 'PAGO' }));
  assert.equal(pago.situacao, 'Pago pelo Taaki');
  assert.equal(pago.pago, true);
  const negativo = textoDoFechamento(f({ status: 'SEM_PAGAMENTO', saldoCentavos: -1900 }));
  assert.match(negativo.titulo, /saldo negativo de R\$\s19,00/);
  assert.match(negativo.situacao, /desconta no próximo fechamento/);
  assert.match(textoDoFechamento(f({ status: 'SEM_PAGAMENTO', saldoCentavos: 0 })).titulo, /nada a receber/);
});

test('extrato: dia em andamento, sinais e o dia curto', () => {
  const d = textoDoDia({ quantidadeEntregas: 2, brutoCentavos: 1200, descontosCentavos: 2500, saldoAnteriorCentavos: -300, previstoCentavos: -1600 });
  assert.equal(d.entregas, '2 entregas');
  assert.match(d.descontos, /^−R\$\s25,00$/);
  assert.match(d.anterior, /^−R\$\s3,00$/);
  assert.match(d.previsto, /^R\$\s0,00$/, 'negativo não aparece como valor a receber');
  assert.equal(textoDoDia({ quantidadeEntregas: 0, brutoCentavos: 0, descontosCentavos: 0, saldoAnteriorCentavos: 0, previstoCentavos: 0 }).entregas, 'Nenhuma entrega ainda');
  assert.equal(textoDoDia({ quantidadeEntregas: 1, brutoCentavos: 600, descontosCentavos: 0, saldoAnteriorCentavos: 0, previstoCentavos: 600 }).descontos, null);
  assert.match(valorComSinal(600), /^\+ R\$\s6,00$/);
  assert.match(valorComSinal(-2500), /^− R\$\s25,00$/);
  assert.equal(diaCurto('2026-12-01'), '01/12');
});
