import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { quando, telaDoHorario } from '../src/renderer/src/lib/horario.js';

const local = (iso) => new Date(`${iso}-03:00`).toISOString();
const agora = new Date(local('2026-11-14T16:00')); // sábado

describe('menu ☰: loja aberta/fechada', () => {
  test('quando: hoje, amanhã ou o dia da semana', () => {
    assert.equal(quando(local('2026-11-14T19:00'), agora), 'hoje às 19:00');
    assert.equal(quando(local('2026-11-15T18:00'), agora), 'amanhã às 18:00');
    assert.equal(quando(local('2026-11-19T19:00'), agora), 'quinta-feira às 19:00');
  });

  test('aberta no horário normal: fechar até o fim do turno', () => {
    const t = telaDoHorario({ aberta: true, turno: { nome: 'Lanches' }, fimEm: local('2026-11-15T00:00'), antecipada: false, ajuste: null }, agora);
    assert.equal(t.titulo, 'Loja aberta');
    assert.equal(t.detalhe, 'Turno Lanches até 00:00');
    assert.equal(t.acao.tipo, 'FECHAR');
    assert.equal(t.acao.rotulo, 'Fechar loja agora');
    assert.match(t.acao.confirmacao, /^Fechar a loja até 00:00\?.*o PDV continua lançando/);
    assert.equal(t.desfazer, null);
  });

  test('aberta antes da hora: quem abriu e o "desfazer"', () => {
    const t = telaDoHorario({
      aberta: true, turno: { nome: 'Lanches' }, fimEm: local('2026-11-15T00:00'), antecipada: true,
      ajuste: { tipo: 'ABERTA', ate: local('2026-11-14T19:00'), em: local('2026-11-14T17:30'), por: { nome: 'Bia' } },
    }, agora);
    assert.equal(t.detalhe, 'Aberta antes da hora por Bia às 17:30 (normalmente abre às 19:00)');
    assert.equal(t.desfazer, 'Desfazer (voltar ao horário normal)');
  });

  test('fechada: pelo PDV (reabrir), fora do horário (abrir antes) e sem turno hoje', () => {
    const pdv = telaDoHorario({
      aberta: false, ajuste: { tipo: 'FECHADA', ate: local('2026-11-15T00:00'), em: local('2026-11-14T21:04'), por: { nome: 'Ana' } },
      abrir: { tipo: 'REABRIR', turno: { nome: 'Lanches' }, normalEm: null }, proximaAbertura: null,
    }, agora);
    assert.equal(pdv.detalhe, 'Fechada até 00:00 (fechada por Ana às 21:04)');
    assert.equal(pdv.acao.rotulo, 'Abrir loja agora');
    assert.match(pdv.acao.confirmacao, /^Reabrir a loja agora no turno Lanches\?/);

    const antes = telaDoHorario({
      aberta: false, ajuste: null, proximaAbertura: { em: local('2026-11-14T19:00'), turno: { nome: 'Lanches' } },
      abrir: { tipo: 'ANTECIPAR', turno: { nome: 'Lanches' }, normalEm: local('2026-11-14T19:00') },
    }, agora);
    assert.equal(antes.detalhe, 'Abre hoje às 19:00 (Lanches)');
    assert.match(antes.acao.confirmacao, /^Abrir agora o turno Lanches\? Normalmente ele abre às 19:00/);

    const nada = telaDoHorario({ aberta: false, ajuste: null, proximaAbertura: { em: local('2026-11-19T19:00'), turno: { nome: 'Lanches' } }, abrir: null, motivoSemAbrir: 'Não há outro turno hoje para abrir.' }, agora);
    assert.equal(nada.acao.tipo, null);
    assert.equal(nada.acao.motivo, 'Não há outro turno hoje para abrir.');
    assert.equal(nada.detalhe, 'Abre quinta-feira às 19:00 (Lanches)');
    assert.equal(telaDoHorario(null), null);
  });
});
