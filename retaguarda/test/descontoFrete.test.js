import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemaDoDescontoFrete } from '../src/lib/descontoFrete.js';
import { linhasDaVisao } from '../src/lib/pagamentoEntregadores.js';

test('desconto no frete: as faixas antes de salvar', () => {
  assert.equal(problemaDoDescontoFrete({ valorCentavos: 500, compras: 2 }), null);
  assert.equal(problemaDoDescontoFrete({ valorCentavos: 500, compras: '3' }), null);
  assert.match(problemaDoDescontoFrete({ valorCentavos: null, compras: 2 }), /R\$ 0,01 a R\$ 100,00/);
  assert.match(problemaDoDescontoFrete({ valorCentavos: 500, compras: 21 }), /1 a 20 compras/);
});

test('visão do Taaki: a linha do desconto no frete só quando houve', () => {
  const base = { taxasRecebidasCentavos: 1500, repassadoCentavos: 2000, taxasBancadasCentavos: 0 };
  assert.equal(linhasDaVisao(base).some((l) => l.rotulo === 'Desconto no frete (outra cidade)'), false);
  const com = linhasDaVisao({ ...base, descontoFreteCentavos: 500 }).find((l) => l.rotulo === 'Desconto no frete (outra cidade)');
  assert.equal(com.valor, 500);
});
