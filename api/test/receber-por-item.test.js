import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

const local = (iso) => new Date(`${iso}-03:00`);
const SEXTA_20H = local('2026-11-13T20:00');

describe('receber por item no salão: recebimentos parciais, divisão, pré-conta, caixa e relatório', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = SEXTA_20H;
  let token;
  let tokenDono;
  let bia;
  const p = {};

  async function api(metodo, rota, { corpo, tk = token } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (tk) headers.authorization = `Bearer ${tk}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  async function abrir(nomeCliente = 'Mesa do João') {
    const r = await api('POST', '/equipe/comandas', { corpo: { nomeCliente, mesaRotulo: '7' } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.comanda;
  }

  /** Lança `vezes` unidades (um item por toque, como o PDV) e devolve a comanda. */
  async function lancar(id, nome, vezes = 1) {
    let r;
    for (let i = 0; i < vezes; i += 1) {
      r = await api('POST', `/equipe/comandas/${id}/itens`, { corpo: { produtoId: p[nome].id } });
      assert.equal(r.status, 201, JSON.stringify(r.corpo));
    }
    return r.corpo.comanda;
  }

  const receber = (id, corpo) => api('POST', `/equipe/comandas/${id}/recebimentos`, { corpo });
  const desfazer = (id, rid) => api('POST', `/equipe/comandas/${id}/recebimentos/${rid}/desfazer`);
  const dividir = (id, itemId, partes) => api('POST', `/equipe/comandas/${id}/itens/${itemId}/dividir`, { corpo: { partes } });
  const desfazerDivisao = (id, itemId) => api('DELETE', `/equipe/comandas/${id}/itens/${itemId}/divisao`);
  const fechar = (id, corpo = {}) => api('POST', `/equipe/comandas/${id}/fechar`, { corpo });
  const idsDe = (comanda, nome) => comanda.itens.filter((i) => i.nome === nome).map((i) => i.id);
  const resumo = async (id) => {
    const { comanda } = (await api('GET', `/equipe/comandas/${id}`)).corpo;
    const { resumoDoPagamento } = await import('@restaurante/shared/recebimento');
    return { comanda, ...resumoDoPagamento(comanda) };
  };

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarAtendente, criarDono } = await import('../src/services/usuario.service.js');
    // A Coca 2L do exemplo do dono: R$ 14,00.
    await prisma.produto.update({ where: { lojaId_nome: { lojaId: 1, nome: 'Coca-Cola 2L' } }, data: { precoCentavos: 1400 } });
    for (const prod of await prisma.produto.findMany()) p[prod.nome] = prod;
    bia = await criarAtendente({ nome: 'Bia', email: 'bia@teste.com', senha: 'senha-da-bia' });
    await criarDono({ nome: 'Dono', email: 'dono@teste.com', senha: 'senha-do-dono' });

    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    token = (await api('POST', '/auth/login', { corpo: { email: 'bia@teste.com', senha: 'senha-da-bia' }, tk: null })).corpo.accessToken;
    tokenDono = (await api('POST', '/auth/login', { corpo: { email: 'dono@teste.com', senha: 'senha-do-dono' }, tk: null })).corpo.accessToken;
    assert.equal((await api('POST', '/equipe/caixa/abrir', { corpo: { valorInicialCentavos: 10000 } })).status, 201);
  });

  beforeEach(async () => {
    agora = SEXTA_20H;
    await prisma.produto.updateMany({ where: { nome: { not: 'Prato por kg' } }, data: { ativo: true } });
    await prisma.produto.updateMany({ where: { controlaEstoque: true }, data: { estoque: 50 } });
    await prisma.insumo.updateMany({ data: { estoque: 50 } });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('mesa de várias pessoas: recebe por partes em formas diferentes, aceita item novo e só finaliza tudo pago', async () => {
    const c = await abrir();
    await lancar(c.id, 'X-Burguer', 4);
    let comanda = await lancar(c.id, 'Suco 300ml', 2);
    const xs = idsDe(comanda, 'X-Burguer');

    // Duas pessoas pagam um X-Burguer cada no Pix.
    let r = await receber(c.id, { itemIds: xs.slice(0, 2), formaPagamento: 'PIX', valorEsperadoCentavos: 2400 });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    comanda = r.corpo.comanda;
    assert.equal(comanda.recebimentos.length, 1);
    assert.deepEqual(
      comanda.itens.filter((i) => i.recebimentoId).map((i) => i.id),
      xs.slice(0, 2),
    );
    const rec = await prisma.recebimento.findFirst({ where: { pedidoId: c.id } });
    assert.equal(rec.valorCentavos, 2400);
    assert.equal(rec.usuarioId, bia.id);
    assert.ok(rec.caixaId, 'conta no caixa aberto');

    // Valor mudou (a tela estava velha): nada é gravado.
    r = await receber(c.id, { itemIds: [xs[2]], formaPagamento: 'DINHEIRO', valorEsperadoCentavos: 999 });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'VALOR_ALTERADO');
    assert.equal(r.corpo.erro.detalhes.valorCentavos, 1200);

    // Receber de novo um item pago.
    r = await receber(c.id, { itemIds: [xs[0]], formaPagamento: 'PIX' });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.mensagem, 'Item já pago.');

    // Troco: em dinheiro e maior que o valor; fora do dinheiro = 400.
    assert.equal((await receber(c.id, { itemIds: [xs[2]], formaPagamento: 'DINHEIRO', trocoParaCentavos: 1000 })).corpo.erro.codigo, 'TROCO_INVALIDO');
    assert.equal((await receber(c.id, { itemIds: [xs[2]], formaPagamento: 'PIX', trocoParaCentavos: 5000 })).status, 400);
    r = await receber(c.id, { itemIds: [xs[2]], formaPagamento: 'DINHEIRO', trocoParaCentavos: 2000, valorEsperadoCentavos: 1200 });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));

    // Falta: X-Burguer + 2 sucos. Finalizar sem receber tudo = 409 com o que falta.
    let s = await resumo(c.id);
    assert.deepEqual([s.totalCentavos, s.pagoCentavos, s.faltaCentavos], [6200, 3600, 2600]);
    r = await fechar(c.id);
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'COMANDA_COM_SALDO');
    assert.equal(r.corpo.erro.detalhes.faltaCentavos, 2600);

    // A comanda continua aceitando itens depois do pagamento parcial.
    comanda = await lancar(c.id, 'Refrigerante Lata');
    s = await resumo(c.id);
    assert.equal(s.faltaCentavos, 3100);

    // O resto no crédito, de uma vez; aí finaliza (forma do pedido = a do maior recebimento).
    const livres = s.comanda.itens.filter((i) => !i.recebimentoId).map((i) => i.id);
    r = await receber(c.id, { itemIds: livres, formaPagamento: 'CREDITO', valorEsperadoCentavos: 3100 });
    assert.equal(r.status, 201);
    r = await fechar(c.id);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.comanda.status, 'FINALIZADO');
    assert.equal(r.corpo.comanda.formaPagamento, 'CREDITO');
  });

  test('item pago: não sai pelo ×, nem pela linha, nem diminuindo; não muda observação nem adicionais ("Item já pago.")', async () => {
    const c = await abrir('Ana');
    const comanda = await lancar(c.id, 'X-Burguer', 3);
    const [a, b, d] = idsDe(comanda, 'X-Burguer');
    // Paga a unidade MAIS RECENTE: diminuir a linha precisa tirar as outras.
    assert.equal((await receber(c.id, { itemIds: [d], formaPagamento: 'PIX' })).status, 201);

    const esperado409 = (r) => {
      assert.equal(r.status, 409, JSON.stringify(r.corpo));
      assert.equal(r.corpo.erro.codigo, 'ITEM_PAGO');
      assert.equal(r.corpo.erro.mensagem, 'Item já pago.');
    };
    esperado409(await api('DELETE', `/equipe/comandas/${c.id}/itens/${d}`));
    esperado409(await api('PATCH', `/equipe/comandas/${c.id}/itens/quantidade`, { corpo: { itemIds: [d], quantidade: 0 } }));
    esperado409(await api('PATCH', `/equipe/comandas/${c.id}/itens/observacao`, { corpo: { itemIds: [d], observacao: 'sem cebola' } }));
    esperado409(await api('PATCH', `/equipe/comandas/${c.id}/itens/adicionais`, { corpo: { itemIds: [d], adicionais: [] } }));
    esperado409(await dividir(c.id, d, 2));

    // Diminuir de 3 para 2 tira a mais recente NÃO paga (b); para 0 esbarra na paga.
    let r = await api('PATCH', `/equipe/comandas/${c.id}/itens/quantidade`, { corpo: { itemIds: [a, b, d], quantidade: 2 } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual(idsDe(r.corpo.comanda, 'X-Burguer'), [a, d]);
    esperado409(await api('PATCH', `/equipe/comandas/${c.id}/itens/quantidade`, { corpo: { itemIds: [a, d], quantidade: 0 } }));

    // Cancelar a comanda com pagamento recebido = desfazer antes.
    r = await api('PATCH', `/equipe/pedidos/${c.id}/cancelar`);
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'COMANDA_COM_RECEBIMENTO');

    // O não pago continua saindo normalmente.
    assert.equal((await api('DELETE', `/equipe/comandas/${c.id}/itens/${a}`)).status, 200);
  });

  test('desfazer recebimento: itens voltam a não pagos, fica o registro (quem e quando); duas vezes = 409', async () => {
    const c = await abrir('Caio');
    const comanda = await lancar(c.id, 'Suco 300ml', 2);
    const ids = idsDe(comanda, 'Suco 300ml');
    const { comanda: paga } = (await receber(c.id, { itemIds: ids, formaPagamento: 'DEBITO' })).corpo;
    const rid = paga.recebimentos[0].id;
    agora = local('2026-11-13T20:15');
    let r = await desfazer(c.id, rid);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.ok(r.corpo.comanda.itens.every((i) => i.recebimentoId === null));
    assert.equal(r.corpo.comanda.recebimentos[0].desfeitoPor.nome, 'Bia');
    const linha = await prisma.recebimento.findUnique({ where: { id: rid } });
    assert.equal(linha.desfeitoPorId, bia.id);
    assert.equal(linha.desfeitoEm.toISOString(), agora.toISOString());
    assert.equal((await resumo(c.id)).pagoCentavos, 0, 'desfeito não conta como pago');
    r = await desfazer(c.id, rid);
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'RECEBIMENTO_DESFEITO');
    assert.equal((await desfazer(c.id, 999999)).status, 404);
    // Agora o item sai (não está mais pago) e a comanda pode ser cancelada.
    assert.equal((await api('PATCH', `/equipe/pedidos/${c.id}/cancelar`)).status, 200);
  });

  test('dividir: Coca 2L de R$ 14,00 em 3 = 4,67 + 4,67 + 4,66; partes recebidas separadas; sem estoque nem papel', async () => {
    const c = await abrir('Mesa da Coca');
    const comanda = await lancar(c.id, 'Coca-Cola 2L');
    const [coca] = idsDe(comanda, 'Coca-Cola 2L');
    const estoqueAntes = (await prisma.produto.findUnique({ where: { id: p['Coca-Cola 2L'].id } })).estoque;
    const trabalhosAntes = await prisma.trabalhoImpressao.count({ where: { pedidoId: c.id } });

    for (const n of [1, 21]) assert.equal((await dividir(c.id, coca, n)).status, 400, `${n} partes`);
    let r = await dividir(c.id, coca, 3);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const item = r.corpo.comanda.itens.find((i) => i.id === coca);
    assert.deepEqual(item.partes.map((pt) => pt.valorCentavos), [467, 467, 466]);
    assert.equal(item.partes.reduce((s, pt) => s + pt.valorCentavos, 0), item.totalCentavos);
    assert.equal(item.totalCentavos, 1400, 'o item não muda');
    assert.equal((await dividir(c.id, coca, 2)).corpo.erro.codigo, 'ITEM_JA_DIVIDIDO');

    // Não muda estoque nem imprime nada.
    assert.equal((await prisma.produto.findUnique({ where: { id: p['Coca-Cola 2L'].id } })).estoque, estoqueAntes);
    assert.equal(await prisma.trabalhoImpressao.count({ where: { pedidoId: c.id } }), trabalhosAntes);

    // Item dividido só pelas partes.
    r = await receber(c.id, { itemIds: [coca], formaPagamento: 'PIX' });
    assert.equal(r.corpo.erro.codigo, 'ITEM_DIVIDIDO');
    const [p1, p2, p3] = item.partes.map((pt) => pt.id);
    r = await receber(c.id, { parteIds: [p1], formaPagamento: 'PIX', valorEsperadoCentavos: 467 });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    // Com parte paga: não desfaz a divisão, não sai.
    assert.equal((await desfazerDivisao(c.id, coca)).corpo.erro.codigo, 'ITEM_PAGO');
    assert.equal((await api('DELETE', `/equipe/comandas/${c.id}/itens/${coca}`)).corpo.erro.codigo, 'ITEM_PAGO');
    assert.equal((await receber(c.id, { parteIds: [p1], formaPagamento: 'PIX' })).corpo.erro.codigo, 'ITEM_PAGO');
    r = await receber(c.id, { parteIds: [p2], formaPagamento: 'DINHEIRO', trocoParaCentavos: 500 });
    assert.equal(r.status, 201);
    let s = await resumo(c.id);
    assert.deepEqual([s.totalCentavos, s.pagoCentavos, s.faltaCentavos], [1400, 934, 466]);
    r = await receber(c.id, { parteIds: [p3], formaPagamento: 'CREDITO', valorEsperadoCentavos: 466 });
    assert.equal(r.status, 201);
    s = await resumo(c.id);
    assert.equal(s.quitada, true);
    assert.equal(s.pagoCentavos, 1400, 'a soma das partes é o valor da unidade');
    assert.equal((await fechar(c.id)).status, 200);
  });

  test('desfazer a divisão sem parte paga; dividir R$ 0,15 em 20 = 422; item com várias unidades de uma vez = 422', async () => {
    const c = await abrir('Divisões');
    let comanda = await lancar(c.id, 'Suco 300ml');
    const [suco] = idsDe(comanda, 'Suco 300ml');
    assert.equal((await dividir(c.id, suco, 4)).status, 200);
    let r = await desfazerDivisao(c.id, suco);
    assert.equal(r.status, 200);
    assert.deepEqual(r.corpo.comanda.itens.find((i) => i.id === suco).partes, []);
    assert.equal((await desfazerDivisao(c.id, suco)).corpo.erro.codigo, 'ITEM_NAO_DIVIDIDO');

    const barato = await prisma.produto.update({ where: { id: p['Refrigerante Lata'].id }, data: { precoCentavos: 15 } });
    comanda = await lancar(c.id, 'Refrigerante Lata');
    const [lata] = idsDe(comanda, 'Refrigerante Lata');
    r = await dividir(c.id, lata, 20);
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'VALOR_PEQUENO');
    assert.equal((await dividir(c.id, lata, 15)).status, 200, '15 centavos em 15 partes de 1');
    await prisma.produto.update({ where: { id: barato.id }, data: { precoCentavos: 500 } });

    r = await api('POST', `/equipe/comandas/${c.id}/itens`, { corpo: { produtoId: p['Suco 300ml'].id, quantidade: 2 } });
    const dois = r.corpo.comanda.itens.find((i) => i.quantidade === 2);
    assert.equal((await dividir(c.id, dois.id, 2)).corpo.erro.codigo, 'ITEM_INDIVISIVEL');
    // Remover o item dividido não pago apaga as partes.
    assert.equal((await api('DELETE', `/equipe/comandas/${c.id}/itens/${lata}`)).status, 200);
    assert.equal(await prisma.parteItem.count({ where: { itemPedidoId: lata } }), 0);
  });

  test('dois PDVs recebendo o mesmo item ao mesmo tempo: um vence, o outro leva "Item já pago."', async () => {
    const c = await abrir('Corrida');
    const comanda = await lancar(c.id, 'X-Burguer');
    const [x] = idsDe(comanda, 'X-Burguer');
    const rs = await Promise.all([
      receber(c.id, { itemIds: [x], formaPagamento: 'PIX' }),
      receber(c.id, { itemIds: [x], formaPagamento: 'DINHEIRO' }),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await prisma.recebimento.count({ where: { pedidoId: c.id } }), 1);
    assert.equal((await fechar(c.id)).status, 200);
  });

  test('comanda paga de uma vez continua simples; PDV antigo (fechar com a forma) recebe o que falta', async () => {
    // Selecionar todos → receber → finalizar.
    let c = await abrir('Simples');
    let comanda = await lancar(c.id, 'X-Burguer', 2);
    assert.equal((await receber(c.id, { itemIds: comanda.itens.map((i) => i.id), formaPagamento: 'PIX', valorEsperadoCentavos: 2400 })).status, 201);
    assert.equal((await fechar(c.id)).status, 200);

    // PDV 0.3.9: fechar com a forma = recebe tudo nela (um recebimento) e finaliza.
    c = await abrir('PDV antigo');
    comanda = await lancar(c.id, 'Suco 300ml', 2);
    await receber(c.id, { itemIds: [comanda.itens[0].id], formaPagamento: 'DEBITO' });
    const r = await fechar(c.id, { formaPagamento: 'DINHEIRO' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const recs = await prisma.recebimento.findMany({ where: { pedidoId: c.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(recs.map((x) => [x.formaPagamento, x.valorCentavos]), [['DEBITO', 700], ['DINHEIRO', 700]]);
  });

  test('ticket da conta: SEMPRE imprime, NUNCA não, PERGUNTAR segue o PDV; opção na retaguarda e no PDV', async () => {
    const contas = (id) => prisma.trabalhoImpressao.count({ where: { pedidoId: id, tipo: 'CONTA' } });
    const finalizar = async (imprimirConta) => {
      const c = await abrir('Ticket');
      const comanda = await lancar(c.id, 'Refrigerante Lata');
      await receber(c.id, { itemIds: [comanda.itens[0].id], formaPagamento: 'PIX' });
      assert.equal((await fechar(c.id, { imprimirConta })).status, 200);
      return contas(c.id);
    };
    assert.deepEqual((await api('GET', '/equipe/salao/opcoes')).corpo, { ticketContaSalao: 'PERGUNTAR' });
    assert.equal(await finalizar(true), 1);
    assert.equal(await finalizar(false), 0);
    let r = await api('PUT', '/retaguarda/impressao', { corpo: { ticketContaSalao: 'SEMPRE' }, tk: tokenDono });
    assert.deepEqual(r.corpo, { imprimirOrdemProducao: false, ticketContaSalao: 'SEMPRE' });
    assert.equal(await finalizar(false), 1);
    await api('PUT', '/retaguarda/impressao', { corpo: { ticketContaSalao: 'NUNCA' }, tk: tokenDono });
    assert.equal((await api('GET', '/equipe/salao/opcoes')).corpo.ticketContaSalao, 'NUNCA');
    assert.equal(await finalizar(true), 0);
    assert.equal((await api('PUT', '/retaguarda/impressao', { corpo: { ticketContaSalao: 'TALVEZ' }, tk: tokenDono })).status, 400);
    assert.equal((await api('PUT', '/retaguarda/impressao', { corpo: {}, tk: tokenDono })).status, 400);
    await api('PUT', '/retaguarda/impressao', { corpo: { ticketContaSalao: 'PERGUNTAR' }, tk: tokenDono });
  });

  test('pré-conta: só com a comanda aberta; o agente novo recebe com os pagamentos; o 0.3.9 não; entra no "Reimprimir"', async () => {
    const c = await abrir('Pré');
    const comanda = await lancar(c.id, 'X-Burguer', 2);
    await receber(c.id, { itemIds: [comanda.itens[0].id], formaPagamento: 'PIX' });
    const r = await api('POST', `/equipe/comandas/${c.id}/pre-conta`);
    assert.equal(r.status, 201);
    assert.equal(r.corpo.trabalho.tipo, 'PRE_CONTA');

    const velho = await api('POST', '/equipe/impressoes/reservar', { corpo: { agente: 'pdv-039', ilhas: true, documentos: 2 } });
    assert.ok(!velho.corpo.trabalhos.some((t) => t.tipo === 'PRE_CONTA'), 'o PDV 0.3.9 não conhece a PRE_CONTA');
    const novo = await api('POST', '/equipe/impressoes/reservar', { corpo: { agente: 'pdv-0310', ilhas: true, documentos: 3 } });
    const pre = novo.corpo.trabalhos.find((t) => t.tipo === 'PRE_CONTA');
    assert.ok(pre);
    assert.equal(pre.pedido.recebimentos.length, 1);
    assert.equal(pre.pedido.itens.filter((i) => i.recebimentoId).length, 1);
    const { montarCupom, cupomParaTexto } = await import('@restaurante/shared/cupom');
    const texto = cupomParaTexto(montarCupom(pre, { colunas: 48 }), 48);
    assert.match(texto, /Falta +R\$ 12,00/);

    const docs = (await api('GET', `/equipe/comandas/${c.id}/documentos`)).corpo.documentos;
    const doc = docs.find((d) => d.tipo === 'PRE_CONTA');
    assert.ok(doc);
    const re = await api('POST', `/equipe/comandas/${c.id}/reimprimir`, { corpo: { trabalhoId: doc.trabalhoId } });
    assert.equal(re.status, 201);
    assert.equal(re.corpo.trabalho.tipo, 'PRE_CONTA');
    assert.notEqual(re.corpo.trabalho.id, doc.trabalhoId);

    await receber(c.id, { itemIds: [comanda.itens[1].id], formaPagamento: 'PIX' });
    await fechar(c.id);
    assert.equal((await api('POST', `/equipe/comandas/${c.id}/pre-conta`)).corpo.erro.codigo, 'PEDIDO_ENCERRADO');
  });

  test('caixa e relatório: Pix, dinheiro e crédito parciais; desfeito à parte; fechamento bate com o contado', async () => {
    // Caixa novo só para este cenário (as comandas dos outros testes saem do caminho).
    await prisma.pedido.updateMany({ where: { status: 'ABERTO' }, data: { status: 'CANCELADO', canceladoEm: agora } });
    const contado = 10000; // fundo
    assert.equal((await api('POST', '/equipe/caixa/fechar', { corpo: { valorContadoCentavos: 0 } })).status, 200);
    agora = local('2026-11-13T21:00');
    assert.equal((await api('POST', '/equipe/caixa/abrir', { corpo: { valorInicialCentavos: contado } })).status, 201);

    const c = await abrir('Mesa grande');
    await lancar(c.id, 'X-Burguer', 3); // 3 × 12,00
    let comanda = await lancar(c.id, 'Coca-Cola 2L'); // 14,00
    const xs = idsDe(comanda, 'X-Burguer');
    const [coca] = idsDe(comanda, 'Coca-Cola 2L');
    const partes = (await dividir(c.id, coca, 3)).corpo.comanda.itens.find((i) => i.id === coca).partes.map((pt) => pt.id);

    await receber(c.id, { itemIds: [xs[0]], formaPagamento: 'PIX' }); // 12,00
    await receber(c.id, { itemIds: [xs[1]], parteIds: [partes[0]], formaPagamento: 'DINHEIRO', trocoParaCentavos: 2000 }); // 16,67
    const errado = (await receber(c.id, { parteIds: [partes[1]], formaPagamento: 'CREDITO' })).corpo.comanda.recebimentos.at(-1); // 4,67
    agora = local('2026-11-13T21:30');
    await desfazer(c.id, errado.id); // era débito
    await receber(c.id, { parteIds: [partes[1]], formaPagamento: 'DEBITO' }); // 4,67
    await receber(c.id, { itemIds: [xs[2]], parteIds: [partes[2]], formaPagamento: 'CREDITO' }); // 16,66

    // Dinheiro já está no caixa antes de finalizar (conta no recebimento): retaguarda vê o esperado.
    const { caixas } = (await api('GET', '/retaguarda/caixas?data=2026-11-13', { tk: tokenDono })).corpo;
    const atual = caixas.find((x) => x.aberto);
    assert.equal(atual.vendasDinheiroCentavos, 1667);
    assert.equal(atual.esperadoCentavos, contado + 1667);

    assert.equal((await fechar(c.id)).status, 200);

    // Relatório (conta na finalização): por forma = pagamentos; total do dia = o pedido.
    const rel = (await api('GET', '/retaguarda/relatorios/dia?data=2026-11-13', { tk: tokenDono })).corpo;
    const daForma = (f) => rel.porFormaPagamento.find((x) => x.forma === f);
    assert.deepEqual([daForma('PIX').totalCentavos, daForma('DINHEIRO').totalCentavos, daForma('DEBITO').totalCentavos, daForma('CREDITO').totalCentavos].map(Boolean), [true, true, true, true]);
    const somaFormas = rel.porFormaPagamento.reduce((s, x) => s + x.totalCentavos, 0);
    assert.equal(somaFormas, rel.totalCentavos, 'soma das formas = total vendido no dia');

    // Fechamento cego: conto exatamente fundo + dinheiro; diferença zero.
    const f = await api('POST', '/equipe/caixa/fechar', { corpo: { valorContadoCentavos: contado + 1667 } });
    assert.equal(f.status, 200, JSON.stringify(f.corpo));
    const fechado = await prisma.caixa.findUnique({ where: { id: atual.id } });
    assert.equal(fechado.esperadoCentavos, contado + 1667);
    assert.equal(fechado.diferencaCentavos, 0);

    const { caixas: depois } = (await api('GET', '/retaguarda/caixas?data=2026-11-13', { tk: tokenDono })).corpo;
    const ret = depois.find((x) => x.id === atual.id);
    const porForma = Object.fromEntries(ret.totaisPorForma.map((t) => [t.forma, [t.quantidade, t.totalCentavos]]));
    assert.deepEqual(porForma, { PIX: [1, 1200], DINHEIRO: [1, 1667], DEBITO: [1, 467], CREDITO: [1, 1666] });
    assert.equal(ret.recebimentosDesfeitos.length, 1);
    const d = ret.recebimentosDesfeitos[0];
    assert.deepEqual([d.valorCentavos, d.formaPagamento, d.desfeitoPor.nome, d.comanda.nomeCliente], [467, 'CREDITO', 'Bia', 'Mesa grande']);

    // Cupom FECHAMENTO com a seção "Recebimentos desfeitos".
    const { resumoParaCupom } = await import('../src/services/caixa.service.js');
    const { montarCupom, cupomParaTexto } = await import('@restaurante/shared/cupom');
    const texto = cupomParaTexto(montarCupom({ id: 1, tipo: 'FECHAMENTO', criadoEm: agora, caixa: await resumoParaCupom(atual.id) }, { colunas: 48 }), 48);
    assert.match(texto, /Recebimentos desfeitos/);
    assert.match(texto, /Comanda #\d+ Mesa grande +R\$ 4,67/);
    assert.match(texto, /Total vendido \(4\) +R\$ 50,00/);
  });

  test('comanda só de itens grátis finaliza sem receber e fica fora dos totais por forma do caixa', async () => {
    // O teste do caixa fechou o caixa dele: abre outro.
    if (!(await prisma.caixa.findFirst({ where: { fechadoEm: null } }))) {
      assert.equal((await api('POST', '/equipe/caixa/abrir', { corpo: { valorInicialCentavos: 0 } })).status, 201);
    }
    const lata = await prisma.produto.update({ where: { id: p['Refrigerante Lata'].id }, data: { precoCentavos: 0 } });
    const c = await abrir('Cortesia');
    await lancar(c.id, 'Refrigerante Lata');
    const r = await fechar(c.id);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.comanda.formaPagamento, null);
    const pedido = await prisma.pedido.findUnique({ where: { id: c.id } });
    const { totaisPorForma } = await import('../src/repositories/caixa.repository.js');
    assert.ok((await totaisPorForma(pedido.caixaId)).every((t) => t.forma), 'nenhuma forma vazia');
    await prisma.produto.update({ where: { id: lata.id }, data: { precoCentavos: 500 } });
  });

  test('migration: comanda finalizada antes do lote ganha um recebimento com a forma, o total e o caixa', async () => {
    const caixa = await prisma.caixa.findFirst({ orderBy: { id: 'asc' } });
    const antiga = await prisma.pedido.create({
      data: { lojaId: 1, numeroDia: 900, dataRef: new Date('2026-11-10'), canal: 'SALAO', status: 'FINALIZADO', nomeCliente: 'Antiga',
        totalCentavos: 3210, subtotalCentavos: 3210, formaPagamento: 'DEBITO', caixaId: caixa.id, finalizadoEm: new Date('2026-11-10T20:00:00Z') },
    });
    const sql = readFileSync(new URL('../prisma/migrations/20261205120100_receber_por_item/migration.sql', import.meta.url), 'utf8');
    const insert = sql.slice(sql.indexOf('INSERT INTO "Recebimento"'));
    await prisma.$executeRawUnsafe(`${insert.trim().replace(/;$/, '')} AND "id" = ${antiga.id}`);
    const recs = await prisma.recebimento.findMany({ where: { pedidoId: antiga.id } });
    assert.deepEqual(recs.map((r) => [r.formaPagamento, r.valorCentavos, r.caixaId, r.usuarioId]), [['DEBITO', 3210, caixa.id, null]]);
  });
});
