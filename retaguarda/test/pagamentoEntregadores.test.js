import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOME_STATUS,
  linhasDaVisao,
  periodoDoDia,
  podeMarcarPago,
  textoConfirmarPago,
  textoDoResultado,
  textoDoSaldo,
} from '../src/lib/pagamentoEntregadores.js';
import { NOME_OCORRENCIA } from '../src/lib/entregas.js';

const f = (extra = {}) => ({ id: 1, saldoCentavos: 1250, status: 'AGUARDANDO_PAGAMENTO', entregador: { nome: 'Marcos', chavePix: 'marcos@pix.test' }, ...extra });

test('pagamento dos entregadores: só o aguardando se marca como pago; textos do saldo', () => {
  assert.equal(podeMarcarPago(f()), true);
  assert.equal(podeMarcarPago(f({ status: 'PAGO' })), false);
  assert.equal(podeMarcarPago(f({ status: 'SEM_PAGAMENTO', saldoCentavos: -300 })), false);
  assert.match(textoDoSaldo(f()), /A pagar R\$\s12,50/);
  assert.match(textoDoSaldo(f({ saldoCentavos: -300 })), /Negativo R\$\s3,00 \(passa para o próximo\)/);
  assert.equal(textoDoSaldo(f({ saldoCentavos: 0 })), 'Nada a pagar');
  assert.match(textoConfirmarPago(f()), /Pix de R\$\s12,50 para Marcos \(chave marcos@pix\.test\)/);
  assert.equal(NOME_STATUS.SEM_PAGAMENTO, 'Sem pagamento');
  assert.equal(NOME_OCORRENCIA.CANCELADO_COM_DINHEIRO, 'Cancelado com o dinheiro com o entregador');
});

test('pagamento dos entregadores: dia das 03:00 às 03:00 (virada de mês) e a visão do Taaki', () => {
  assert.equal(periodoDoDia('2026-11-30'), 'De 30/11 às 03:00 até 01/12 às 03:00');
  const v = { taxasRecebidasCentavos: 600, repassadoCentavos: 1200, taxasBancadasCentavos: 600, campanhaCentavos: 0, perdasCentavos: 2500, resultadoCentavos: -600 };
  assert.deepEqual(
    linhasDaVisao(v).map((l) => l.rotulo),
    ['Taxas recebidas', 'Repassado aos entregadores', 'Taxas bancadas pelo Taaki', 'Pedidos perdidos'],
  );
  assert.match(textoDoResultado(-600), /^−R\$\s6,00$/);
  assert.match(textoDoResultado(300), /^R\$\s3,00$/);
});

test('auditoria: visão do Taaki mostra o bônus das reaberturas quando houver', () => {
  const lista = linhasDaVisao({ taxasRecebidasCentavos: 600, repassadoCentavos: 700, taxasBancadasCentavos: 100, bonusCentavos: 100, campanhaCentavos: 0, perdasCentavos: 0, resultadoCentavos: -100 });
  assert.ok(lista.some((l) => l.rotulo === 'Bônus das reaberturas' && l.valor === 100));
});
