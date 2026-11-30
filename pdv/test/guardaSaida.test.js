import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { criarGuardaDeSaida, tentarSair } from '../src/renderer/src/lib/guardaSaida.js';

describe('guarda de saída da comanda (aba Delivery, F2, Sair)', () => {
  test('sem comanda aberta: a troca de aba acontece na hora', () => {
    const guarda = criarGuardaDeSaida();
    let saiu = false;
    const r = tentarSair(guarda, () => (saiu = true));
    assert.deepEqual(r, { sair: true, pergunta: null });
    assert.equal(saiu, false, 'quem chama executa a ação');
  });

  test('comanda aberta sem itens a enviar: sai na hora', () => {
    const guarda = criarGuardaDeSaida();
    guarda.registrar({ aEnviar: () => 0, enviar: async () => {} });
    assert.equal(tentarSair(guarda, () => {}).sair, true);
  });

  test('com itens a enviar: não sai e devolve a pergunta com a quantidade, o envio e a ação guardada', async () => {
    const guarda = criarGuardaDeSaida();
    let enviados = 0;
    guarda.registrar({ aEnviar: () => 3, enviar: async () => (enviados += 1) });
    const acao = () => 'trocou de aba';
    const r = tentarSair(guarda, acao);
    assert.equal(r.sair, false);
    assert.equal(r.pergunta.quantidade, 3);
    assert.equal(r.pergunta.acao, acao, '"Continuar na comanda" simplesmente não chama a ação');
    await r.pergunta.enviar();
    assert.equal(enviados, 1);
  });

  test('a quantidade é lida na hora (a comanda mudou depois de registrar)', () => {
    const guarda = criarGuardaDeSaida();
    let n = 0;
    guarda.registrar({ aEnviar: () => n, enviar: async () => {} });
    assert.equal(tentarSair(guarda, () => {}).sair, true);
    n = 2;
    assert.equal(tentarSair(guarda, () => {}).pergunta.quantidade, 2);
  });

  test('comanda desmontada (voltou à grade): o registro some; um registro antigo não apaga o novo', () => {
    const guarda = criarGuardaDeSaida();
    const desfazerA = guarda.registrar({ aEnviar: () => 1, enviar: async () => {} });
    const desfazerB = guarda.registrar({ aEnviar: () => 5, enviar: async () => {} });
    desfazerA();
    assert.equal(guarda.pendencia().quantidade, 5, 'a comanda nova continua valendo');
    desfazerB();
    assert.equal(guarda.pendencia(), null);
  });
});
