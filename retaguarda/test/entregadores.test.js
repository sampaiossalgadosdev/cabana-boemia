import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  avisosDoFormulario,
  corpoParaApi,
  formatarCelular,
  formularioDoEntregador,
  formularioVazio,
  hojeEmBrasilia,
  textoDaSituacao,
  validarFormulario,
} from '../src/lib/entregadores.js';
import { configParaApi, formularioDaConfig } from '../src/lib/configPlataforma.js';

const preenchido = () => ({
  ...formularioVazio(),
  nome: ' Marcos ',
  email: 'marcos@teste.test',
  senha: 'senha-123',
  telefone: '(43) 99999-1234',
  chavePix: ' marcos@pix ',
  dataNascimento: '1995-03-10',
  cnhCategoria: 'AB',
  cnhPrimeiraHabilitacao: '2015-06-01',
  cursoMotofrete: true,
  colete: true,
});

test('formulário novo: valida e manda tudo, com a senha e o celular só com números', () => {
  assert.deepEqual(Object.keys(validarFormulario(formularioVazio(), { novo: true })).sort(), [
    'chavePix',
    'cnhPrimeiraHabilitacao',
    'dataNascimento',
    'email',
    'nome',
    'senha',
    'telefone',
  ]);
  assert.deepEqual(validarFormulario(preenchido(), { novo: true }), {});
  const corpo = corpoParaApi(preenchido(), { novo: true });
  assert.equal(corpo.nome, 'Marcos');
  assert.equal(corpo.telefone, '43999991234');
  assert.equal(corpo.chavePix, 'marcos@pix');
  assert.equal(corpo.senha, 'senha-123');
});

const preenchidoNovo = () => ({ nome: 'Ana', email: 'a@t.test', senha: 'senha-123', telefone: '43999991234', chavePix: 'pix', dataNascimento: '1995-03-10', cnhCategoria: 'A', cnhPrimeiraHabilitacao: '2015-01-01', cursoMotofrete: false, colete: false });

test('edição: sem senha; só o que mudou; nada mudou = null', () => {
  const e = { nome: 'Marcos', email: 'm@t.test', telefone: '43999991234', chavePix: 'pix', dataNascimento: '1995-03-10', cnhCategoria: 'A', cnhPrimeiraHabilitacao: '2015-01-01', cursoMotofrete: true, colete: false };
  const original = formularioDoEntregador(e);
  assert.equal(original.telefone, '(43) 99999-1234');
  assert.deepEqual(validarFormulario(original, { novo: false }), {});
  assert.equal(corpoParaApi(original, { novo: false, original }), null);
  assert.deepEqual(corpoParaApi({ ...original, colete: true, chavePix: 'novo' }, { novo: false, original }), { chavePix: 'novo', colete: true });
  // Conta de demonstração (revisores das lojas de apps): nasce desligada e vai só quando muda.
  assert.equal(original.demonstracao, false);
  assert.deepEqual(corpoParaApi({ ...original, demonstracao: true }, { novo: false, original }), { demonstracao: true });
  assert.equal(corpoParaApi(preenchidoNovo(), { novo: true }).demonstracao, false);
});

test('avisos da lei no formulário só com as datas preenchidas; situação na lista', () => {
  assert.deepEqual(avisosDoFormulario(formularioVazio(), '2026-12-02'), []);
  assert.deepEqual(avisosDoFormulario({ ...preenchido(), colete: false }, '2026-12-02'), ['Sem o colete']);
  assert.equal(textoDaSituacao({ ativo: false, online: true }), 'Desativado');
  assert.equal(textoDaSituacao({ ativo: true, online: true }), 'Online');
  assert.equal(textoDaSituacao({ ativo: true, online: false, motivoOffline: 'RECUSAS' }), 'Offline (recusas)');
  assert.equal(formatarCelular('43999991234'), '(43) 99999-1234');
  assert.match(hojeEmBrasilia(new Date('2026-12-02T02:00:00Z')), /^2026-12-01$/);
});

test('configurações da plataforma: inteiros nas faixas da API', () => {
  const f = formularioDaConfig({ esperaChamadoMin: 15, offlineSemAceiteMin: 15, recusasPorDiaMax: 5, bonusReaberturaCentavos: 50, bonusReaberturaTetoCentavos: 100, esperaClienteNaoAtendeuMin: 5, percentualEntregador: 100, anuncioTelaCheiaSegundos: 3 });
  assert.deepEqual(configParaApi(f), {
    corpo: { esperaChamadoMin: 15, offlineSemAceiteMin: 15, recusasPorDiaMax: 5, bonusReaberturaCentavos: 50, bonusReaberturaTetoCentavos: 100, esperaClienteNaoAtendeuMin: 5, percentualEntregador: 100, anuncioTelaCheiaSegundos: 3 },
    erros: {},
  });
  const ruim = configParaApi({ ...f, percentualEntregador: '101', recusasPorDiaMax: '0', bonusReaberturaCentavos: '1001', esperaChamadoMin: '1,5', anuncioTelaCheiaSegundos: '16' });
  assert.deepEqual(Object.keys(ruim.erros).sort(), ['anuncioTelaCheiaSegundos', 'bonusReaberturaCentavos', 'esperaChamadoMin', 'percentualEntregador', 'recusasPorDiaMax']);
  assert.equal(configParaApi({ ...f, percentualEntregador: '0' }).corpo.percentualEntregador, 0);
});
