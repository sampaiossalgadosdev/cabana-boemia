import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cupomParaApi,
  formularioDoCupom,
  periodoParaApi,
  situacaoDoCupom,
  textoDaForma,
  textoDaRegra,
  textoDoGasto,
} from '../src/lib/cupomLancamento.js';

const config = {
  ativo: true,
  inicio: '2026-12-11T03:00:00.000Z',
  fim: '2026-12-13T03:00:00.000Z',
  percentual: 7,
  tetoCentavos: 300,
  exigirVerificado: true,
  orcamentoCentavos: 70000,
};

test('formulário: datas em Brasília e valores em reais; ida e volta', () => {
  const f = formularioDoCupom(config);
  assert.deepEqual(f, {
    ativo: true,
    inicio: '2026-12-11T00:00',
    fim: '2026-12-13T00:00',
    percentual: '7',
    teto: '3,00',
    exigirVerificado: true,
    orcamento: '700,00',
  });
  const { corpo, erros } = cupomParaApi(f);
  assert.deepEqual(erros, {});
  assert.deepEqual(corpo, {
    ativo: true,
    exigirVerificado: true,
    inicio: '2026-12-11T00:00:00-03:00',
    fim: '2026-12-13T00:00:00-03:00',
    percentual: 7,
    tetoCentavos: 300,
    orcamentoCentavos: 70000,
  });
  assert.equal(cupomParaApi({ ...f, orcamento: '' }).corpo.orcamentoCentavos, null);
});

test('faixas e período conferidos antes de mandar', () => {
  const f = formularioDoCupom(config);
  assert.ok(cupomParaApi({ ...f, percentual: '0' }).erros.percentual);
  assert.ok(cupomParaApi({ ...f, percentual: '51' }).erros.percentual);
  assert.ok(cupomParaApi({ ...f, percentual: '7,5' }).erros.percentual);
  assert.ok(cupomParaApi({ ...f, teto: '50,01' }).erros.teto);
  assert.ok(cupomParaApi({ ...f, teto: '0' }).erros.teto);
  assert.equal(cupomParaApi({ ...f, teto: '50' }).corpo.tetoCentavos, 5000);
  assert.ok(cupomParaApi({ ...f, orcamento: '0' }).erros.orcamento);
  assert.ok(cupomParaApi({ ...f, fim: '2026-12-10T00:00' }).erros.fim);
  assert.ok(cupomParaApi({ ...f, inicio: '' }).erros.inicio, 'ligado exige o início');
  assert.deepEqual(cupomParaApi({ ...f, ativo: false, inicio: '', fim: '' }).erros, {});
});

test('situação de agora, regra, gasto e forma', () => {
  assert.equal(situacaoDoCupom({ ...config, ativo: false }).texto, 'Desligado');
  assert.match(situacaoDoCupom(config, new Date('2026-12-10T12:00:00Z')).texto, /^Ligado: começa em 11\/12\/26 00:00/);
  assert.match(situacaoDoCupom(config, new Date('2026-12-12T12:00:00Z')).texto, /^No ar até 13\/12\/26 00:00/);
  assert.equal(situacaoDoCupom(config, new Date('2026-12-13T03:00:00Z')).texto, 'Ligado, mas o período já acabou');
  assert.equal(textoDaRegra(config), 'Cupom de lançamento: 7% de desconto, até R$ 3');
  assert.match(situacaoDoCupom(config, new Date('2026-12-12T12:00:00Z'), { segredoOk: false }).texto, /^Fora do ar/);
  assert.equal(textoDoGasto(12000, 70000), 'R$ 120,00 de R$ 700,00');
  assert.equal(textoDoGasto(12000, null), 'R$ 120,00 (sem teto total)');
  assert.equal(textoDaForma({ formaPagamento: 'PIX', pagoOnline: true }), 'Pix pelo app');
  assert.equal(textoDaForma({ formaPagamento: 'DINHEIRO', pagoOnline: false }), 'Dinheiro na entrega');
  assert.deepEqual(periodoParaApi({ de: '2026-12-11T00:00', ate: '' }), { de: '2026-12-11T00:00:00-03:00', ate: undefined });
});
