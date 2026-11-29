import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  adicionaisQueValem,
  adicionar,
  carregarCarrinho,
  conciliar,
  editar,
  idLinha,
  mensagensDaConciliacao,
  salvarCarrinho,
  subtotal,
  totalCentavos,
  CHAVE_STORAGE,
} from '../src/logica/carrinho.js';
import { aplicarPrecosNovos, corpoDoPedido, itensDoCorpo, repetirPedido, resumoItens } from '../src/logica/pedido.js';
import { repetirComSaldo } from '../src/logica/cardapio.js';
import { interpretarErroDoEnvio } from '../src/logica/checkout.js';

const BACON = { id: 3, nome: 'Bacon extra', precoCentavos: 300 };
const OVO = { id: 7, nome: 'Ovo', precoCentavos: 200 };
const XBACON = { id: 6, nome: 'X-Bacon', precoCentavos: 1600, adicionais: [BACON, OVO], maxSacola: 20 };
const COCA = { id: 23, nome: 'Coca-Cola 1L', precoCentavos: 900, adicionais: [], maxSacola: 20 };
const escolha = (a, quantidade) => ({ adicionalId: a.id, nome: a.nome, precoCentavos: a.precoCentavos, quantidade });

function storageFalso(inicial = {}) {
  const dados = new Map(Object.entries(inicial));
  return { getItem: (k) => (dados.has(k) ? dados.get(k) : null), setItem: (k, v) => dados.set(k, String(v)), dados };
}

describe('sacola do app com adicionais', () => {
  test('valor da linha: (preço + adicionais por unidade) × quantidade', () => {
    const itens = adicionar([], XBACON, 3, 'sem cebola', [escolha(BACON, 2), escolha(OVO, 1)]);
    assert.equal(subtotal(itens[0]), (1600 + 600 + 200) * 3);
    assert.equal(totalCentavos(adicionar(itens, COCA, 1)), 7200 + 900);
  });

  test('mesmo produto: adicionais iguais (em qualquer ordem) somam; diferentes viram outra linha; sem adicionais = id de antes', () => {
    let itens = adicionar([], XBACON, 1, '', [escolha(BACON, 2), escolha(OVO, 1)]);
    itens = adicionar(itens, XBACON, 2, '', [escolha(OVO, 1), escolha(BACON, 2)]);
    assert.equal(itens.length, 1);
    assert.equal(itens[0].quantidade, 3);
    itens = adicionar(itens, XBACON, 1, '', [escolha(BACON, 1)]);
    itens = adicionar(itens, XBACON, 1);
    assert.equal(itens.length, 3);
    assert.equal(idLinha(6, 'Sem cebola'), '6:sem cebola', 'linha sem adicionais mantém o id antigo');
    assert.equal(itens[2].id, '6:');
  });

  test('editar troca os adicionais (e junta com uma linha igual); sem o campo mantém', () => {
    let itens = adicionar([], XBACON, 1, '', [escolha(BACON, 1)]);
    itens = adicionar(itens, XBACON, 1);
    const semBacon = itens[1].id;
    itens = editar(itens, itens[0].id, { quantidade: 2, observacao: '' });
    assert.equal(itens[0].adicionais.length, 1, 'adicionais ausentes = mantém');
    itens = editar(itens, itens[0].id, { quantidade: 2, observacao: '', adicionais: [] });
    assert.equal(itens.length, 1, 'ficou igual à linha sem adicionais: juntou');
    assert.equal(itens[0].id, semBacon);
    assert.equal(itens[0].quantidade, 3);
  });

  test('conciliar: adicional que saiu do produto sai da linha com aviso; preço novo do adicional vale', () => {
    let itens = adicionar([], XBACON, 1, '', [escolha(BACON, 1), escolha(OVO, 1)]);
    itens = adicionar(itens, XBACON, 1, '', [escolha(BACON, 1)]);
    const categorias = [{ produtos: [{ ...XBACON, adicionais: [{ ...BACON, precoCentavos: 350 }] }] }];
    const r = conciliar(itens, categorias);
    assert.equal(r.mudou, true);
    assert.equal(r.itens.length, 1, 'as duas linhas ficaram "só bacon" e se juntaram');
    assert.equal(r.itens[0].quantidade, 2);
    assert.deepEqual(r.itens[0].adicionais, [{ adicionalId: 3, nome: 'Bacon extra', precoCentavos: 350, quantidade: 1 }]);
    assert.deepEqual(r.adicionaisRemovidos, [{ nome: 'Ovo', produto: 'X-Bacon' }]);
    const msgs = mensagensDaConciliacao(r);
    assert.ok(msgs.includes('O adicional Ovo não está mais disponível em X-Bacon e saiu da sua sacola.'));
    assert.ok(msgs.some((m) => m.startsWith('O preço de Bacon extra (X-Bacon) mudou de R$')));
  });

  test('conciliar sem mudança devolve a mesma lista; cardápio sem o campo (antigo/salvo) mantém os adicionais', () => {
    const itens = adicionar([], XBACON, 1, '', [escolha(BACON, 1)]);
    assert.equal(conciliar(itens, [{ produtos: [XBACON] }]).itens, itens);
    const { adicionais, ...semCampo } = XBACON;
    assert.equal(conciliar(itens, [{ produtos: [semCampo] }]).itens, itens);
    assert.equal(adicionais.length, 2);
  });

  test('salvar e carregar mantém os adicionais; adicional inválido é descartado; sacola antiga sem o campo carrega', async () => {
    const storage = storageFalso();
    const itens = adicionar([], XBACON, 2, 'sem cebola', [escolha(BACON, 2)]);
    await salvarCarrinho(itens, storage);
    assert.deepEqual(await carregarCarrinho(storage), itens);
    const ruim = JSON.stringify([{ ...itens[0], adicionais: [{ adicionalId: 3, nome: 'B', precoCentavos: -5, quantidade: 1 }, null] }]);
    const lida = await carregarCarrinho(storageFalso({ [CHAVE_STORAGE]: ruim }));
    assert.deepEqual(lida[0].adicionais, []);
    const antiga = JSON.stringify([{ produtoId: 6, nome: 'X-Bacon', precoCentavos: 1600, quantidade: 1, observacao: '' }]);
    assert.deepEqual((await carregarCarrinho(storageFalso({ [CHAVE_STORAGE]: antiga })))[0].adicionais, []);
  });
});

describe('pedido do app com adicionais', () => {
  test('corpo: só id e quantidade dos adicionais (nunca preço nem nome); linha sem adicionais sem o campo', () => {
    const itens = adicionar(adicionar([], XBACON, 2, '', [escolha(BACON, 2)]), COCA, 1);
    const corpo = corpoDoPedido(itens, { enderecoId: 1, formaPagamento: 'PIX', totalEsperadoCentavos: 5100 });
    assert.deepEqual(corpo.itens, [
      { produtoId: 6, quantidade: 2, adicionais: [{ adicionalId: 3, quantidade: 2 }] },
      { produtoId: 23, quantidade: 1 },
    ]);
    // A prévia do checkout usa os mesmos itens (sem os adicionais, o total da prévia não bateria com o envio).
    assert.deepEqual(itensDoCorpo(itens), corpo.itens);
  });

  test('histórico: o resumo mostra os adicionais do item', () => {
    const itens = [
      { nome: 'X-Bacon', quantidade: 2, adicionais: [{ nome: 'Bacon extra', quantidade: 2 }, { nome: 'Ovo', quantidade: 1 }] },
      { nome: 'Coca-Cola 1L', quantidade: 1, adicionais: [] },
    ];
    assert.equal(resumoItens(itens), '2× X-Bacon (+ 2x Bacon extra, 1x Ovo), 1× Coca-Cola 1L');
  });

  test('repetir: leva os adicionais que o produto ainda oferece, pelo preço de agora', () => {
    const pedido = {
      itens: [
        {
          produtoId: 6,
          nome: 'X-Bacon',
          quantidade: 2,
          observacao: null,
          adicionais: [
            { adicionalId: 3, nome: 'Bacon extra', precoUnitarioCentavos: 250, quantidade: 2 },
            { adicionalId: 99, nome: 'Saiu', precoUnitarioCentavos: 100, quantidade: 1 },
          ],
        },
      ],
    };
    const categorias = [{ produtos: [XBACON] }];
    for (const r of [repetirPedido([], pedido, categorias), repetirComSaldo([], pedido, categorias)]) {
      assert.deepEqual(r.itens[0].adicionais, [{ adicionalId: 3, nome: 'Bacon extra', precoCentavos: 300, quantidade: 2 }]);
      assert.equal(subtotal(r.itens[0]), (1600 + 600) * 2);
    }
    assert.deepEqual(adicionaisQueValem(pedido.itens[0].adicionais, XBACON).fora.map((a) => a.adicionalId), [99]);
  });

  test('409 PRECO_ALTERADO aplica o preço novo do adicional; ADICIONAL_INDISPONIVEL recarrega o cardápio', () => {
    const itens = adicionar([], XBACON, 1, '', [escolha(BACON, 1)]);
    const r = aplicarPrecosNovos(itens, [
      { produtoId: 6, nome: 'X-Bacon', precoUnitarioCentavos: 1600, adicionais: [{ id: 3, nome: 'Bacon extra', precoCentavos: 400 }] },
    ]);
    assert.equal(r.itens[0].adicionais[0].precoCentavos, 400);
    assert.equal(r.itens[0].precoCentavos, 1600);
    assert.deepEqual(r.alterados, [{ nome: 'Bacon extra (X-Bacon)', de: 300, para: 400 }]);
    assert.equal(aplicarPrecosNovos(itens, [{ produtoId: 6, nome: 'X-Bacon', precoUnitarioCentavos: 1600, adicionais: [BACON] }]).itens[0], itens[0]);

    const erro = Object.assign(new Error('Adicional indisponível agora: Ovo (X-Bacon).'), { status: 409, codigo: 'ADICIONAL_INDISPONIVEL' });
    assert.deepEqual(interpretarErroDoEnvio(erro, { itens, taxaBairroCentavos: 500, taxaEntregaCentavos: 500 }), {
      acao: 'cardapio',
      mensagem: 'Adicional indisponível agora: Ovo (X-Bacon).',
    });
  });
});
