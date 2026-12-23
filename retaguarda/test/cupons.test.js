import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cupomParaApi,
  errosDaApi,
  etiquetaDaSituacao,
  formularioDoCupom,
  periodoPadrao,
  periodoParaApi,
  textoDaForma,
  textoDoDesconto,
  textoDosResgates,
} from '../src/lib/cupons.js';

const cupomApi = {
  id: 3,
  codigo: 'BAILE10',
  descricao: 'Baile de sábado',
  tipo: 'VALOR',
  valorCentavos: 1000,
  percentual: null,
  tetoCentavos: null,
  minimoCentavos: 3000,
  quantidade: 20,
  inicio: '2026-12-20T03:00:00.000Z',
  fim: '2026-12-21T03:00:00.000Z',
  ativo: true,
  resgatados: 12,
};

test('formulário: novo com 20 vagas e o cupom da API nos campos (Brasília)', () => {
  const novo = formularioDoCupom(null, new Date('2026-12-22T15:00:00Z'));
  assert.equal(novo.tipo, 'VALOR');
  assert.equal(novo.quantidade, '20');
  assert.equal(novo.inicio, '2026-12-22T12:00');
  assert.equal(novo.fim, '');
  const f = formularioDoCupom(cupomApi);
  assert.equal(f.valor, '10,00');
  assert.equal(f.minimo, '30,00');
  assert.equal(f.inicio, '2026-12-20T00:00');
  assert.equal(f.fim, '2026-12-21T00:00');
  assert.equal(novo.exigirCelularVerificado, true, 'o novo exige o celular confirmado');
  assert.equal(f.exigirCelularVerificado, true);
  assert.equal(formularioDoCupom({ ...cupomApi, exigirCelularVerificado: false }).exigirCelularVerificado, false);
});

test('para a API: valor fixo, porcentagem com e sem teto, código normalizado', () => {
  const f = { ...formularioDoCupom(cupomApi), codigo: ' baile 10 ' };
  const { corpo, erros } = cupomParaApi(f);
  assert.deepEqual(erros, {});
  assert.equal(corpo.codigo, 'BAILE10');
  assert.equal(corpo.valorCentavos, 1000);
  assert.equal(corpo.percentual, null);
  assert.equal(corpo.minimoCentavos, 3000);
  assert.equal(corpo.quantidade, 20);
  assert.equal(corpo.inicio, '2026-12-20T00:00:00-03:00');
  assert.equal(corpo.exigirCelularVerificado, true);
  assert.equal(cupomParaApi({ ...f, exigirCelularVerificado: false }).corpo.exigirCelularVerificado, false);

  const pct = cupomParaApi({ ...f, tipo: 'PERCENTUAL', percentual: '15', teto: '', minimo: '' });
  assert.deepEqual(pct.erros, {});
  assert.equal(pct.corpo.valorCentavos, null);
  assert.equal(pct.corpo.percentual, 15);
  assert.equal(pct.corpo.tetoCentavos, null);
  assert.equal(pct.corpo.minimoCentavos, 0);
  assert.equal(cupomParaApi({ ...f, tipo: 'PERCENTUAL', percentual: '15', teto: '8,00' }).corpo.tetoCentavos, 800);
});

test('para a API: erros nos campos da tela', () => {
  const f = formularioDoCupom(cupomApi);
  assert.ok(cupomParaApi({ ...f, codigo: 'ab' }).erros.codigo);
  assert.ok(cupomParaApi({ ...f, valor: '' }).erros.valor);
  assert.ok(cupomParaApi({ ...f, valor: 'abc' }).erros.valor);
  assert.ok(cupomParaApi({ ...f, tipo: 'PERCENTUAL', percentual: '0' }).erros.percentual);
  assert.ok(cupomParaApi({ ...f, tipo: 'PERCENTUAL', percentual: '10', teto: 'x' }).erros.teto);
  assert.ok(cupomParaApi({ ...f, quantidade: '0' }).erros.quantidade);
  assert.ok(cupomParaApi({ ...f, quantidade: '2,5' }).erros.quantidade);
  assert.ok(cupomParaApi({ ...f, fim: f.inicio }).erros.fim);
  assert.ok(cupomParaApi({ ...f, fim: '' }).erros.fim);
});

test('textos da lista e do relatório', () => {
  assert.equal(textoDoDesconto(cupomApi), 'R$ 10,00');
  assert.equal(textoDoDesconto({ tipo: 'PERCENTUAL', percentual: 15, tetoCentavos: 800 }), '15% (até R$ 8,00)');
  assert.equal(textoDoDesconto({ tipo: 'PERCENTUAL', percentual: 15, tetoCentavos: null }), '15%');
  assert.equal(textoDosResgates(cupomApi), '12 de 20 pegaram');
  assert.equal(textoDosResgates({ resgatados: 1, quantidade: 20 }), '1 de 20 pegou');
  assert.equal(textoDosResgates({ resgatados: 0, quantidade: 20 }), 'Ninguém pegou ainda (20 disponíveis)');
  assert.deepEqual(etiquetaDaSituacao('ESGOTADO'), { texto: 'Esgotado', classe: 'etiqueta etiqueta--alerta' });
  assert.equal(etiquetaDaSituacao('NO_AR').texto, 'No ar');
  assert.equal(textoDaForma({ formaPagamento: 'PIX', pagoOnline: true }), 'Pix pelo app');
  assert.equal(textoDaForma({ formaPagamento: 'DINHEIRO', pagoOnline: false }), 'Dinheiro na entrega');
});

test('período do relatório e erros da API por campo', () => {
  assert.deepEqual(periodoPadrao(new Date('2026-12-31T15:00:00Z')), { de: '2026-12-01T12:00', ate: '' });
  assert.deepEqual(periodoParaApi({ de: '2026-12-01T12:00', ate: '' }), { de: '2026-12-01T12:00:00-03:00', ate: undefined });
  const err = { codigo: 'QUANTIDADE_MENOR', detalhes: [{ campo: 'quantidade', mensagem: 'Já pegaram 12' }, { campo: 'valorCentavos', mensagem: 'x' }] };
  assert.deepEqual(errosDaApi(err), { quantidade: 'Já pegaram 12', valor: 'x' });
  assert.deepEqual(errosDaApi(new Error('rede')), {});
});
