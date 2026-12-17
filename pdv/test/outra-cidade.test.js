import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bairroDoCep, totaisDoPedido } from '../src/renderer/src/lib/novoPedido.js';
import { freteGratisValeNoBairro } from '@restaurante/shared/outraCidade';

const bairros = [
  { id: 1, nome: 'Centro', taxaCentavos: 500 },
  { id: 2, nome: 'Jardim Primavera', taxaCentavos: 600 },
  { id: 9, nome: 'Ribeirão do Pinhal', taxaCentavos: 2000, outraCidade: true },
];

test('CEP de Abatiá: o bairro de mesmo nome', () => {
  assert.equal(bairroDoCep({ cidade: 'Abatiá', bairro: 'centro' }, bairros).id, 1);
  assert.equal(bairroDoCep({ cidade: 'Abatia', bairro: 'Jardim Primavera' }, bairros).id, 2);
  assert.equal(bairroDoCep({ cidade: 'Abatiá', bairro: 'Vila Nova' }, bairros), null);
});

test('CEP de outra cidade: ignora o bairro do ViaCEP e escolhe a entrada daquela cidade, se houver', () => {
  assert.equal(bairroDoCep({ cidade: 'Ribeirão do Pinhal', bairro: 'Centro' }, bairros).id, 9, 'nunca o Centro de Abatiá');
  assert.equal(bairroDoCep({ cidade: 'Ribeirao do Pinhal', bairro: 'Centro' }, bairros).id, 9);
  assert.equal(bairroDoCep({ cidade: 'Santa Amélia', bairro: 'Centro' }, bairros), null, 'sem a entrada: o operador escolhe');
  assert.equal(bairroDoCep({ cidade: 'Ribeirão do Pinhal', bairro: 'Centro' }, bairros.slice(0, 2)), null);
});

test('prévia do PDV: sem o frete grátis da loja na entrada de outra cidade (a não ser com a opção da loja)', () => {
  const linhas = [{ produtoId: 1, quantidade: 1, precoCentavos: 5000, totalCentavos: 5000 }];
  const freteGratis = { minimoCentavos: 1000 };
  const ribeirao = bairros[2];
  const fg = (loja) => (freteGratisValeNoBairro(loja, ribeirao) ? freteGratis : null);
  assert.equal(totaisDoPedido(linhas, { taxaBairroCentavos: 2000, freteGratis: fg({ freteGratisOutraCidade: false }) }).taxaEntregaCentavos, 2000);
  assert.equal(totaisDoPedido(linhas, { taxaBairroCentavos: 2000, freteGratis: fg({ freteGratisOutraCidade: true }) }).taxaEntregaCentavos, 0);
});
