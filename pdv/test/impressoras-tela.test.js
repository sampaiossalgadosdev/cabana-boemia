import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { avisosDeIlhas, estadoDoDestino, formularioDaImpressora } from '../src/renderer/src/lib/impressao.js';

describe('tela "Impressoras" e aviso de ilha offline', () => {
  const status = (destinos, extra = {}) => ({ estado: 'offline', conexao: 'online', destinos, ...extra });

  test('aviso só para ilha com problema, dizendo qual ilha e quantos na fila', () => {
    const avisos = avisosDeIlhas(
      status([
        { chave: 'principal', nome: 'Impressora principal', ilhaId: null, estado: 'offline', pendentes: 1 },
        { chave: 'ilha-2', nome: 'Pastel', ilhaId: 2, estado: 'offline', mensagem: 'Impressora de rede não responde', pendentes: 2 },
        { chave: 'ilha-3', nome: 'Lanche', ilhaId: 3, estado: 'ok', pendentes: 0 },
        { chave: 'ilha-4', nome: 'Bebidas', ilhaId: 4, estado: 'sem-papel', pendentes: 0 },
      ]),
    );
    assert.deepEqual(avisos.map((a) => [a.texto, a.pendentes]), [
      ['Impressora da ilha Pastel offline · 2 na fila', 2],
      ['Impressora da ilha Bebidas sem papel', 0],
    ]);
  });

  test('impressão desligada ou sem destinos: nenhum aviso', () => {
    assert.deepEqual(avisosDeIlhas(null), []);
    assert.deepEqual(avisosDeIlhas({ estado: 'desligado', destinos: [{ ilhaId: 2, estado: 'offline' }] }), []);
    assert.deepEqual(avisosDeIlhas({ estado: 'ok' }), []);
  });

  test('formulário: o salvo na loja ou, sem ele, o deste computador (USB)', () => {
    assert.deepEqual(formularioDaImpressora(null, { impressora: 'EPSON', largura: 32, tabela: 'cp850', guilhotina: false, qrMapa: false }), {
      tipo: 'USB', nomeWindows: 'EPSON', ip: '', porta: 9100, largura: 32, tabela: 'cp850', guilhotina: false, qrMapa: false,
    });
    assert.equal(formularioDaImpressora({ tipo: 'REDE', ip: '10.0.0.5', porta: 9101, largura: 48, tabela: 'cp860' }).porta, 9101);
    assert.equal(formularioDaImpressora(null).tipo, 'USB');
  });

  test('estado do destino', () => {
    assert.deepEqual(estadoDoDestino({ estado: 'ok', pendentes: 0 }), { classe: 'ok', texto: 'OK' });
    assert.deepEqual(estadoDoDestino({ estado: 'offline', pendentes: 3 }), { classe: 'offline', texto: 'Offline · 3 na fila' });
    assert.equal(estadoDoDestino(undefined).classe, 'desligado');
  });
});
