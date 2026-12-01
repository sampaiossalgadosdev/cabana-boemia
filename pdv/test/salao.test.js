import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { agruparItens } from '@restaurante/shared/itens';
import {
  aplicarComanda,
  filtrarProdutos,
  idParaRemover,
  idsDasUnidades,
  lerInteiro,
  opcoesDoItem,
  adicionaisDoProduto,
  primeiroLancavel,
  estadoNaComanda,
  QUANTIDADE_MAX_LINHA,
  teclaVaiParaBusca,
  contarItens,
  filtrarComandas,
  lerGramas,
  teclarPeso,
  tempoAberta,
  valorPorPeso,
  aEnviarDaLinha,
  mensagemDaReimpressao,
  perguntaDoEnvio,
  rotuloDoDocumento,
  textoAEnviar,
  unidadesAEnviar,
} from '../src/renderer/src/lib/salao.js';

const comanda = (id, nomeCliente, extra = {}) => ({
  id,
  nomeCliente,
  mesaRotulo: null,
  canal: 'SALAO',
  status: 'ABERTO',
  criadoEm: `2026-11-13T15:0${id}:00.000Z`,
  itens: [],
  ...extra,
});

describe('salão: busca e lista de comandas', () => {
  const lista = [comanda(1, 'João Silva'), comanda(2, 'MARIA'), comanda(3, 'Zé', { mesaRotulo: '12' })];

  test('busca pelo nome sem acento e sem diferenciar maiúsculas; também pela mesa', () => {
    assert.deepEqual(filtrarComandas(lista, 'joao').map((c) => c.id), [1]);
    assert.deepEqual(filtrarComandas(lista, '  mAr ').map((c) => c.id), [2]);
    assert.deepEqual(filtrarComandas(lista, 'ze').map((c) => c.id), [3]);
    assert.deepEqual(filtrarComandas(lista, '12').map((c) => c.id), [3]);
    assert.deepEqual(filtrarComandas(lista, '').map((c) => c.id), [1, 2, 3]);
    assert.deepEqual(filtrarComandas(lista, 'pedro'), []);
  });

  test('aplicarComanda: entra em ordem de abertura, atualiza, sai quando fecha; ignora delivery', () => {
    let l = aplicarComanda([], comanda(2, 'B'));
    l = aplicarComanda(l, comanda(1, 'A'));
    assert.deepEqual(l.map((c) => c.id), [1, 2]);
    l = aplicarComanda(l, comanda(1, 'A', { totalCentavos: 500 }));
    assert.equal(l[0].totalCentavos, 500);
    l = aplicarComanda(l, comanda(2, 'B', { status: 'FINALIZADO' }));
    assert.deepEqual(l.map((c) => c.id), [1]);
    assert.equal(aplicarComanda(l, comanda(9, 'Delivery', { canal: 'SITE' })), l);
  });

  test('tempo aberta e contagem de itens', () => {
    const criado = '2026-11-13T15:00:00.000Z';
    assert.equal(tempoAberta(criado, new Date('2026-11-13T15:00:30Z')), 'agora');
    assert.equal(tempoAberta(criado, new Date('2026-11-13T15:12:00Z')), '12 min');
    assert.equal(tempoAberta(criado, new Date('2026-11-13T16:05:00Z')), '1 h 05');
    assert.equal(tempoAberta(criado, new Date('2026-11-13T14:00:00Z')), 'agora', 'relógio atrasado não fica negativo');
    assert.equal(contarItens({ itens: [{ quantidade: 2 }, { quantidade: 1, pesoGramas: 487 }] }), 3);
  });
});

describe('salão: teclado de peso', () => {
  test('digita, apaga e limpa; sem zero à esquerda; máximo 5000 g', () => {
    let t = '';
    for (const tecla of ['0', '4', '8', '7']) t = teclarPeso(t, tecla);
    assert.equal(t, '487');
    assert.equal(teclarPeso(t, 'apagar'), '48');
    assert.equal(teclarPeso(t, 'limpar'), '');
    assert.equal(teclarPeso('500', '0'), '5000');
    assert.equal(teclarPeso('5000', '1'), '5000', 'não passa de 4 dígitos');
    assert.equal(teclarPeso('600', '0'), '600', '6000 g passa do máximo');
    assert.equal(teclarPeso('12', 'x'), '12');
  });

  test('lerGramas e valor: 487 g a R$ 59,90/kg = R$ 29,17', () => {
    assert.equal(lerGramas('487'), 487);
    assert.equal(lerGramas(''), null);
    assert.equal(lerGramas('0'), null);
    assert.equal(lerGramas('5001'), null);
    assert.equal(valorPorPeso(5990, 487), 2917);
    assert.equal(valorPorPeso(5990, 1000), 5990);
  });
});

describe('salão: itens agrupados na tela da comanda', () => {
  const refri = (id, extra = {}) => ({
    id, produtoId: 22, nome: 'Refrigerante Lata', quantidade: 1, pesoGramas: null,
    precoUnitarioCentavos: 500, totalCentavos: 500, observacao: null, ...extra,
  });

  test('4 toques viram "4×"; o × remove uma unidade por vez (a mais recente) até sumir', () => {
    let itens = [refri(1), { ...refri(2), produtoId: 30, nome: 'Prato por kg', pesoGramas: 487, totalCentavos: 2917 }, refri(3), refri(4), refri(5)];
    let [linha] = agruparItens(itens);
    assert.equal(linha.quantidade, 4);
    assert.equal(linha.totalCentavos, 2000);
    for (const esperado of [3, 2, 1]) {
      const id = idParaRemover(linha);
      itens = itens.filter((i) => i.id !== id); // a API marca canceladoEm e não devolve mais o item
      [linha] = agruparItens(itens);
      assert.equal(linha.quantidade, esperado);
    }
    assert.equal(idParaRemover(linha), 1);
    itens = itens.filter((i) => i.id !== 1);
    assert.deepEqual(agruparItens(itens).map((l) => l.nome), ['Prato por kg']);
  });

  test('item com observação fica em linha própria e remove só ele', () => {
    const linhas = agruparItens([refri(1), refri(2, { observacao: 'bem gelado' }), refri(3)]);
    assert.deepEqual(linhas.map((l) => [l.quantidade, l.observacao]), [[2, null], [1, 'bem gelado']]);
    assert.equal(idParaRemover(linhas[1]), 2);
  });
});

describe('salão: busca de produtos na comanda', () => {
  const cardapio = {
    porKg: [{ id: 30, nome: 'Prato por kg', precoCentavos: 5990 }],
    categorias: [
      { nome: 'Bebidas', produtos: [
        { id: 12, nome: 'Coca-Cola 2L', esgotado: true },
        { id: 21, nome: 'Coca-Cola Lata', esgotado: false },
        { id: 5, nome: 'Água com gás', esgotado: false },
      ] },
      { nome: 'Lanches', produtos: [{ id: 120, nome: 'X-Coração', esgotado: false }] },
    ],
  };
  const nomes = (r) => r.map((p) => p.nome);

  test('qualquer parte do nome, sem acento nem maiúsculas, de todas as categorias', () => {
    assert.deepEqual(nomes(filtrarProdutos(cardapio, 'COCA')), ['Coca-Cola 2L', 'Coca-Cola Lata']);
    assert.deepEqual(nomes(filtrarProdutos(cardapio, 'agua')), ['Água com gás']);
    assert.deepEqual(nomes(filtrarProdutos(cardapio, 'cora')), ['X-Coração']);
    assert.deepEqual(nomes(filtrarProdutos(cardapio, 'lata')), ['Coca-Cola Lata']);
    assert.equal(filtrarProdutos(cardapio, 'coca')[0].categoria, 'Bebidas');
  });

  test('começa com o termo vem antes de quem só contém; prato por kg entra', () => {
    assert.deepEqual(nomes(filtrarProdutos(cardapio, 'co')), ['Coca-Cola 2L', 'Coca-Cola Lata', 'Água com gás', 'X-Coração']);
    const [kg] = filtrarProdutos(cardapio, 'prato');
    assert.equal(kg.porKg, true);
  });

  test('pelo código: exato primeiro, depois quem começa com ele', () => {
    assert.deepEqual(filtrarProdutos(cardapio, '12').map((p) => p.id), [12, 120]);
    assert.deepEqual(filtrarProdutos(cardapio, '30').map((p) => p.id), [30]);
  });

  test('busca vazia ou só espaços = nada (as categorias voltam); sem cardápio = nada', () => {
    assert.deepEqual(filtrarProdutos(cardapio, '   '), []);
    assert.deepEqual(filtrarProdutos(null, 'coca'), []);
  });

  test('Enter lança o primeiro que não está esgotado', () => {
    assert.equal(primeiroLancavel(filtrarProdutos(cardapio, 'coca')).nome, 'Coca-Cola Lata');
    assert.equal(primeiroLancavel(filtrarProdutos(cardapio, '2l')), null);
  });

  test('bloqueado por insumo do dia: desabilitado com o motivo e o Enter pula', () => {
    const bloqueado = { id: 40, nome: 'X-Bacon', esgotado: false, bloqueado: true, bloqueadoPorInsumo: [{ id: 7, nome: 'Pão de lanche' }] };
    const livre = { id: 41, nome: 'X-Burguer', esgotado: false, bloqueado: false, bloqueadoPorInsumo: [] };
    assert.deepEqual(estadoNaComanda(bloqueado), { desabilitado: true, selo: 'Bloqueado', bloqueio: 'Falta informar: Pão de lanche' });
    assert.deepEqual(estadoNaComanda({ id: 1, esgotado: true }), { desabilitado: true, selo: 'Esgotado', bloqueio: null });
    assert.deepEqual(estadoNaComanda(livre), { desabilitado: false, selo: null, bloqueio: null });
    const c = { categorias: [{ nome: 'Lanches', produtos: [bloqueado, livre] }] };
    assert.equal(primeiroLancavel(filtrarProdutos(c, 'x-')).nome, 'X-Burguer');
    assert.equal(primeiroLancavel(filtrarProdutos(c, 'bacon')), null);
  });

  test('letras e números vão para a busca; atalhos, espaço e teclas especiais não', () => {
    assert.ok(teclaVaiParaBusca({ key: 'c' }));
    assert.ok(teclaVaiParaBusca({ key: 'Ç' }));
    assert.ok(teclaVaiParaBusca({ key: '7' }));
    for (const e of [{ key: ' ' }, { key: 'Enter' }, { key: 'Escape' }, { key: 'F2' }, { key: 'ArrowDown' },
      { key: 'c', ctrlKey: true }, { key: 'v', metaKey: true }, { key: 'x', altKey: true }]) {
      assert.equal(teclaVaiParaBusca(e), false, JSON.stringify(e));
    }
  });
});

describe('salão: menu do item da comanda', () => {
  const um = (id, extra = {}) => ({ id, produtoId: 9, nome: 'X-Burger', quantidade: 1, pesoGramas: null,
    precoUnitarioCentavos: 2000, totalCentavos: 2000, observacao: null, ...extra });

  test('"4 X-Burger, 1 sem cebola": as últimas unidades saem da linha', () => {
    const itens = [um(1), um(2), um(3), um(4)];
    const [linha] = agruparItens(itens);
    assert.deepEqual(idsDasUnidades(linha, 1, itens), [4]);
    assert.deepEqual(idsDasUnidades(linha, 3, itens), [2, 3, 4]);
    assert.deepEqual(idsDasUnidades(linha, 4, itens), [1, 2, 3, 4], 'padrão = a linha toda');
  });

  test('item lançado com várias unidades vai inteiro', () => {
    const itens = [um(1), um(2, { quantidade: 3, totalCentavos: 6000 })];
    const [linha] = agruparItens(itens);
    assert.equal(linha.quantidade, 4);
    assert.deepEqual(idsDasUnidades(linha, 1, itens), [2]);
    assert.deepEqual(idsDasUnidades(linha, 4, itens), [1, 2]);
  });

  test('campo de unidades/quantidade: só inteiros dentro do limite', () => {
    assert.deepEqual(lerInteiro(' 3 ', { min: 1, max: 4 }), { valor: 3, erro: null });
    assert.equal(lerInteiro('5', { min: 1, max: 4 }).erro, 'De 1 a 4');
    assert.equal(lerInteiro('0', { min: 1, max: 4 }).erro, 'De 1 a 4');
    assert.equal(lerInteiro('2,5', { min: 1, max: 4 }).erro, 'Use só números');
    assert.equal(lerInteiro('', { min: 1, max: 4 }).erro, 'Use só números');
    assert.equal(QUANTIDADE_MAX_LINHA, 99, 'o mesmo limite da API');
  });

  test('opções: observação, quantidade e remover; prato por kg sem quantidade', () => {
    assert.deepEqual(opcoesDoItem(um(1)).map((o) => o.id), ['observacao', 'quantidade', 'remover']);
    assert.equal(opcoesDoItem(um(1)).at(0).rotulo, 'Adicionar observação');
    assert.equal(opcoesDoItem(um(1, { observacao: 'sem cebola' })).at(0).rotulo, 'Editar observação');
    assert.deepEqual(opcoesDoItem(um(1, { pesoGramas: 400 })).map((o) => o.id), ['observacao', 'remover']);
    assert.ok(opcoesDoItem(um(1)).at(-1).perigo);
  });

  test('"Adicionais" no menu: produto com adicionais ou linha que já tem; nunca no prato por kg', () => {
    assert.deepEqual(opcoesDoItem(um(1), { comAdicionais: true }).map((o) => o.id), ['observacao', 'adicionais', 'quantidade', 'remover']);
    const comBacon = um(1, { adicionais: [{ adicionalId: 3, nome: 'Bacon', quantidade: 1 }] });
    assert.ok(opcoesDoItem(comBacon).some((o) => o.id === 'adicionais'), 'para tirar o que já tem');
    assert.ok(!opcoesDoItem(um(1, { pesoGramas: 400 }), { comAdicionais: true }).some((o) => o.id === 'adicionais'));
  });

  test('adicionaisDoProduto procura em todas as categorias do cardápio carregado', () => {
    const bacon = { id: 3, nome: 'Bacon', precoCentavos: 300 };
    const cardapio = { categorias: [{ produtos: [{ id: 1 }] }, { produtos: [{ id: 2, adicionais: [bacon] }] }] };
    assert.deepEqual(adicionaisDoProduto(cardapio, 2), [bacon]);
    assert.deepEqual(adicionaisDoProduto(cardapio, 1), [], 'produto sem adicionais');
    assert.equal(adicionaisDoProduto(cardapio, 9), null, 'fora do turno carregado: não se sabe');
    assert.equal(adicionaisDoProduto(null, 2), null);
  });
});

describe('salão: envio à cozinha', () => {
  const itens = [
    { id: 1, produtoId: 3, nome: 'X', quantidade: 1, precoUnitarioCentavos: 100, totalCentavos: 100, enviadoCozinha: true },
    { id: 2, produtoId: 3, nome: 'X', quantidade: 1, precoUnitarioCentavos: 100, totalCentavos: 100, enviadoCozinha: false },
    { id: 3, produtoId: 3, nome: 'X', quantidade: 2, precoUnitarioCentavos: 100, totalCentavos: 200, enviadoCozinha: false },
    { id: 4, produtoId: 9, nome: 'Prato', quantidade: 1, pesoGramas: 450, precoUnitarioCentavos: 5990, totalCentavos: 2696, enviadoCozinha: false },
  ];

  test('unidades a enviar: soma as não enviadas (prato por kg conta 1); sem o campo = enviado', () => {
    assert.equal(unidadesAEnviar(itens), 4);
    assert.equal(unidadesAEnviar([{ id: 1, quantidade: 3 }]), 0, 'API antiga: não pergunta nada');
    assert.equal(unidadesAEnviar([]), 0);
  });

  test('por linha da tela (agrupada): só as unidades da linha que faltam', () => {
    const [linha, prato] = agruparItens(itens);
    assert.deepEqual(linha.ids, [1, 2, 3]);
    assert.equal(aEnviarDaLinha(linha, itens), 3);
    assert.equal(aEnviarDaLinha(prato, itens), 1);
  });

  test('textos: pergunta no singular e no plural, contador', () => {
    assert.equal(perguntaDoEnvio(1), 'Enviar 1 item à cozinha?');
    assert.equal(perguntaDoEnvio(3), 'Enviar 3 itens à cozinha?');
    assert.equal(textoAEnviar(2), '2 a enviar');
  });
});

describe('salão: reimprimir na comanda', () => {
  const op = (envio, ilha, quantidade, adicional = false) => ({ trabalhoId: envio, tipo: 'ORDEM_PRODUCAO', envio, adicional, ilha: { id: 1, nome: ilha }, quantidade });

  test('rótulos: envio, adicional, ilha e unidades; conta e pré-conta', () => {
    assert.equal(rotuloDoDocumento(op(1, 'Lanche', 2)), '1º envio · Lanche · 2 itens');
    assert.equal(rotuloDoDocumento(op(2, 'Pastel', 1, true)), '2º envio (adicional) · Pastel · 1 item');
    assert.equal(rotuloDoDocumento({ tipo: 'CONTA' }), 'Conta');
    assert.equal(rotuloDoDocumento({ tipo: 'PRE_CONTA' }), 'Pré-conta');
  });

  test('aviso depois de reimprimir', () => {
    assert.equal(mensagemDaReimpressao(op(1, 'Lanche', 2)), 'Ordem de produção enviada para a ilha Lanche.');
    assert.equal(mensagemDaReimpressao({ tipo: 'CONTA' }), 'Conta enviada para a impressora.');
  });
});
