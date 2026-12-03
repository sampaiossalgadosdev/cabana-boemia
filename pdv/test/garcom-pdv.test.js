import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { acaoAoVoltar, linhasDaComanda, seloDoGarcom, textoAbertaPor } from '../src/renderer/src/lib/salao.js';
import { AVISO_GARCOM_NO_PDV, recusaDoPapel } from '../src/main/loja.js';

const item = (id, extra = {}) => ({ id, produtoId: 1, nome: 'X-Burguer', quantidade: 1, totalCentavos: 1200, precoUnitarioCentavos: 1200, observacao: null, adicionais: [], ...extra });

describe('salão pelo celular no PDV', () => {
  test('itens do garçom não se juntam com os do balcão nem com os de outro garçom; o selo mostra quem lançou', () => {
    const linhas = linhasDaComanda([
      item(1, { origemLancamento: 'PDV', lancadoPor: 'Bia' }),
      item(2, { origemLancamento: 'GARCOM', lancadoPor: 'Ana' }),
      item(3, { origemLancamento: 'GARCOM', lancadoPor: 'Ana' }),
      item(4, { origemLancamento: 'GARCOM', lancadoPor: 'Zé' }),
      item(5, { origemLancamento: 'PDV', lancadoPor: 'Bia' }),
      item(6), // item antigo, sem origem: como o do balcão
    ]);
    assert.deepEqual(linhas.map((l) => l.ids), [[1, 5, 6], [2, 3], [4]]);
    assert.deepEqual(linhas.map(seloDoGarcom), [null, '📱 Ana', '📱 Zé']);
    assert.equal(seloDoGarcom({ origemLancamento: 'GARCOM', lancadoPor: null }), '📱 Garçom');
  });

  test('cartão da comanda: quem abriu', () => {
    assert.equal(textoAbertaPor({ abertaPor: 'Ana' }), ' · por Ana');
    assert.equal(textoAbertaPor({}), '');
  });

  test('"← Voltar" e Esc na comanda: com itens a enviar pergunta; sem, volta direto', () => {
    assert.equal(acaoAoVoltar(2), 'perguntar');
    assert.equal(acaoAoVoltar(0), 'sair');
  });

  test('o garçom não entra no PDV', () => {
    assert.equal(recusaDoPapel('GARCOM'), AVISO_GARCOM_NO_PDV);
    assert.match(AVISO_GARCOM_NO_PDV, /app Taaki Garçom/);
    for (const papel of ['DONO', 'ATENDENTE', 'ADMIN']) assert.equal(recusaDoPapel(papel), null);
  });

  test('o entregador do Taaki não entra no PDV', () => {
    assert.equal(recusaDoPapel('ENTREGADOR'), 'Este usuário é entregador: use o app Taaki.');
  });
});
