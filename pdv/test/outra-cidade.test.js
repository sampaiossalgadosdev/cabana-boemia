import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bairroDoCep, totaisDoPedido } from '../src/renderer/src/lib/novoPedido.js';
import { freteGratisValeNoBairro } from '@restaurante/shared/outraCidade';

// Como a API manda desde o lote das cidades (cidade e nome curto em cada bairro).
const bairros = [
  { id: 1, nome: 'Centro', bairro: 'Centro', cidade: 'Abatiá', taxaCentavos: 500 },
  { id: 2, nome: 'Jardim Primavera', bairro: 'Jardim Primavera', cidade: 'Abatiá', taxaCentavos: 600 },
  { id: 9, nome: 'Centro · Ribeirão do Pinhal', bairro: 'Centro', cidade: 'Ribeirão do Pinhal', taxaCentavos: 2000, outraCidade: true },
  { id: 10, nome: 'Centro · Santa Amélia', bairro: 'Centro', cidade: 'Santa Amélia', taxaCentavos: 2000, outraCidade: true },
  { id: 11, nome: 'Aldeia · Santa Amélia', bairro: 'Aldeia', cidade: 'Santa Amélia', taxaCentavos: 2500, outraCidade: true },
];

test('CEP de Abatiá: o bairro de mesmo nome', () => {
  assert.equal(bairroDoCep({ cidade: 'Abatiá', bairro: 'centro' }, bairros).id, 1);
  assert.equal(bairroDoCep({ cidade: 'Abatia', bairro: 'Jardim Primavera' }, bairros).id, 2);
  assert.equal(bairroDoCep({ cidade: 'Abatiá', bairro: 'Vila Nova' }, bairros), null);
});

test('CEP de outra cidade: o bairro dentro da cidade do CEP (nunca o Centro de Abatiá)', () => {
  assert.equal(bairroDoCep({ cidade: 'Ribeirão do Pinhal', bairro: 'Centro' }, bairros).id, 9, 'nunca o Centro de Abatiá');
  assert.equal(bairroDoCep({ cidade: 'Ribeirao do Pinhal', bairro: '' }, bairros).id, 9, 'CEP geral: o único bairro da cidade');
  assert.equal(bairroDoCep({ cidade: 'Santa Amélia', bairro: 'Centro' }, bairros).id, 10);
  assert.equal(bairroDoCep({ cidade: 'Santa Amelia', bairro: 'aldeia' }, bairros).id, 11);
  assert.equal(bairroDoCep({ cidade: 'Santa Amélia', bairro: 'Vila' }, bairros), null, 'dois bairros e nenhum igual: o operador escolhe');
  assert.equal(bairroDoCep({ cidade: 'Ribeirão do Pinhal', bairro: 'Centro' }, bairros.slice(0, 2)), null, 'a loja não entrega lá');
});

test('prévia do PDV: sem o frete grátis da loja na entrada de outra cidade (a não ser com a opção da loja)', () => {
  const linhas = [{ produtoId: 1, quantidade: 1, precoCentavos: 5000, totalCentavos: 5000 }];
  const freteGratis = { minimoCentavos: 1000 };
  const ribeirao = bairros[2];
  assert.equal(ribeirao.outraCidade, true);
  const fg = (loja) => (freteGratisValeNoBairro(loja, ribeirao) ? freteGratis : null);
  assert.equal(totaisDoPedido(linhas, { taxaBairroCentavos: 2000, freteGratis: fg({ freteGratisOutraCidade: false }) }).taxaEntregaCentavos, 2000);
  assert.equal(totaisDoPedido(linhas, { taxaBairroCentavos: 2000, freteGratis: fg({ freteGratisOutraCidade: true }) }).taxaEntregaCentavos, 0);
});
