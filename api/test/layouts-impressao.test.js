import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

/**
 * Layouts de impressão (regras): o que imprime, onde e quando.
 * - Delivery/balcão/app/site: ticket de entrega na principal + ordem de produção (OP) nas ilhas
 *   com impressora própria; com a opção da loja ligada, também nas ilhas sem impressora.
 * - Salão: "Enviar à cozinha" manda só os itens ainda não enviados ("ADICIONAL" do segundo envio
 *   em diante); removido depois de enviado = "CANCELADO" na ilha; finalizar envia o que faltava.
 */
describe('layouts de impressão: OP, ticket, envio do salão e cancelamento na ilha', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let token;
  let cliente;
  let endereco;
  /** A = ilha Pastel (impressora própria), B = Lanche (sem impressora), C = Cozinha (padrão, sem). */
  let A;
  let B;
  let C;
  let bacon;
  const ilha = {};

  async function api(metodo, rota, { corpo } = {}) {
    const headers = { authorization: `Bearer ${token}` };
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  const reservar = (extra = { ilhas: true, documentos: 2 }) =>
    api('POST', '/equipe/impressoes/reservar', { corpo: { agente: 'pdv-a', ...extra } });
  const trabalhosDo = (pedidoId) =>
    prisma.trabalhoImpressao.findMany({ where: { pedidoId }, orderBy: { id: 'asc' }, include: { itens: true } });
  const limparFila = () => prisma.trabalhoImpressao.updateMany({ where: { status: 'PENDENTE' }, data: { status: 'IMPRESSO' } });
  const resumo = (ts) => ts.map((t) => [t.tipo, t.ilhaId]);

  // Comanda
  const abrir = async (nomeCliente = 'João') => (await api('POST', '/equipe/comandas', { corpo: { nomeCliente, mesaRotulo: '4' } })).corpo.comanda;
  const lancar = async (id, produto, extra = {}) => {
    const r = await api('POST', `/equipe/comandas/${id}/itens`, { corpo: { produtoId: produto.id, ...extra } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.comanda;
  };
  const enviar = (id) => api('POST', `/equipe/comandas/${id}/enviar`);
  const idsDe = (comanda, produto) => comanda.itens.filter((i) => i.produtoId === produto.id).map((i) => i.id);

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarDono } = await import('../src/services/usuario.service.js');
    const { garantirIlhaPadrao } = await import('../src/services/ilha.service.js');

    const produtos = await prisma.produto.findMany({ where: { lojaId: 1, tipoPreco: 'UNIDADE' }, orderBy: { id: 'asc' } });
    const porCategoria = new Map();
    for (const p of produtos) if (!porCategoria.has(p.categoriaId)) porCategoria.set(p.categoriaId, p);
    [A, B, C] = [...porCategoria.values()];
    await prisma.produto.updateMany({ where: { id: { in: [A.id, B.id, C.id] } }, data: { ativo: true, precoCentavos: 1500 } });

    await garantirIlhaPadrao(1);
    ilha.cozinha = await prisma.ilhaImpressao.findFirst({ where: { lojaId: 1, padrao: true } });
    ilha.pastel = await prisma.ilhaImpressao.create({ data: { lojaId: 1, nome: 'Pastel' } });
    ilha.lanche = await prisma.ilhaImpressao.create({ data: { lojaId: 1, nome: 'Lanche' } });
    await prisma.produto.update({ where: { id: A.id }, data: { ilhaId: ilha.pastel.id } });
    await prisma.produto.update({ where: { id: B.id }, data: { ilhaId: ilha.lanche.id } });
    await prisma.impressoraLoja.create({ data: { lojaId: 1, ilhaId: ilha.pastel.id, tipo: 'REDE', ip: '127.0.0.1', porta: 9100 } });

    // Adicional de R$ 3,00 por unidade no produto A (o ticket precisa somar).
    bacon = await prisma.adicional.create({ data: { lojaId: 1, nome: 'Catupiry', precoCentavos: 300 } });
    await prisma.produtoAdicional.create({ data: { produtoId: A.id, adicionalId: bacon.id } });

    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    // Cadastro feito no PDV da loja (a equipe só lança para os clientes da loja; auditoria de 14/12/2026).
    cliente = await prisma.cliente.create({ data: { nome: 'Maria', telefone: '43999990002', criadoPorLojaId: 1, lojasVinculadas: { create: { lojaId: 1 } } } });
    endereco = await prisma.endereco.create({ data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua A', numero: '1', bairroId: centro.id, principal: true } });
    await criarDono({ nome: 'Bia', email: 'dono-layout@teste.com', senha: 'senha-do-dono' });

    servidor = http.createServer(criarApp({ log: false }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'dono-layout@teste.com', senha: 'senha-do-dono' }),
    });
    token = (await login.json()).accessToken;
    await api('POST', '/equipe/caixa/abrir', { corpo: { valorInicialCentavos: 0 } });
  });

  beforeEach(async () => {
    await prisma.produto.updateMany({ where: { controlaEstoque: true }, data: { estoque: 50 } });
    await prisma.insumo.updateMany({ data: { estoque: 50 } });
    await prisma.loja.update({ where: { id: 1 }, data: { imprimirOrdemProducao: false } });
    await limparFila();
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  const pedirDelivery = () =>
    api('POST', '/equipe/pedidos', {
      corpo: {
        clienteId: cliente.id,
        enderecoId: endereco.id,
        formaPagamento: 'DINHEIRO',
        trocoParaCentavos: 10000,
        itens: [
          { produtoId: A.id, quantidade: 2, observacao: 'bem frito', adicionais: [{ adicionalId: bacon.id, quantidade: 1 }] },
          { produtoId: B.id, quantidade: 1 },
          { produtoId: C.id, quantidade: 1 },
        ],
      },
    });

  test('delivery do PDV, opção desligada: ticket na principal + OP só na ilha com impressora própria', async () => {
    const r = await pedirDelivery();
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const trabalhos = await trabalhosDo(r.corpo.pedido.id);
    assert.deepEqual(resumo(trabalhos), [['PEDIDO', null], ['PEDIDO', ilha.pastel.id]]);
    const itens = await prisma.itemPedido.findMany({ where: { pedidoId: r.corpo.pedido.id } });
    assert.ok(itens.every((i) => i.enviadoCozinhaEm), 'todos os itens do delivery contam como enviados');
    assert.equal(trabalhos[1].itens.length, 1, 'a OP leva só o item do Pastel');

    const fila = (await reservar()).corpo.trabalhos;
    const ticket = fila.find((t) => !t.ilha);
    const op = fila.find((t) => t.ilha?.id === ilha.pastel.id);
    assert.equal(ticket.pedido.registradoPor, 'Bia');
    assert.equal(ticket.pedido.itens.length, 3);
    assert.deepEqual(op.pedido.itens.map((i) => i.produtoId), [A.id]);
    assert.deepEqual(op.outrasIlhas, ['Cozinha', 'Lanche'], 'em ordem de id da ilha');
    assert.equal(op.adicional, false);
  });

  test('ticket: valor da linha, subtotal e total com os adicionais batem com o pedido gravado', async () => {
    const r = await pedirDelivery();
    const ticket = (await reservar()).corpo.trabalhos.find((t) => !t.ilha && t.pedidoId === r.corpo.pedido.id);
    const { montarCupom, cupomParaTexto } = await import('@restaurante/shared/cupom');
    const texto = cupomParaTexto(montarCupom(ticket, { colunas: 48 }), 48);
    const gravado = await prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id } });
    // 2 × (15,00 + 3,00) + 15,00 + 15,00 = 66,00; + 5,00 de entrega = 71,00.
    assert.equal(gravado.subtotalCentavos, 6600);
    assert.equal(gravado.totalCentavos, 7100);
    assert.equal(ticket.pedido.itens.reduce((s, i) => s + i.totalCentavos, 0), gravado.subtotalCentavos);
    assert.match(texto, /2 x .+ 36,00$/m);
    assert.match(texto, /Total de produtos +R\$ 66,00/);
    assert.match(texto, /Total geral +R\$ 71,00/);
    assert.match(texto, /COBRAR: R\$ 71,00/);
    assert.match(texto, /Atendente: Bia/);
    assert.match(texto, /DELIVERY #\d+/);
  });

  test('opção "Imprimir ordem de produção" ligada: OP também nas ilhas sem impressora própria', async () => {
    const put = await api('PUT', '/retaguarda/impressao', { corpo: { imprimirOrdemProducao: true } });
    assert.deepEqual(put.corpo, { imprimirOrdemProducao: true, ticketContaSalao: 'PERGUNTAR' });
    assert.deepEqual((await api('GET', '/retaguarda/impressao')).corpo, { imprimirOrdemProducao: true, ticketContaSalao: 'PERGUNTAR' });
    const r = await pedirDelivery();
    const ilhas = (await trabalhosDo(r.corpo.pedido.id)).map((t) => t.ilhaId);
    assert.deepEqual(ilhas, [null, ...[ilha.cozinha.id, ilha.pastel.id, ilha.lanche.id].sort((a, b) => a - b)]);
    const destinos = (await api('GET', `/equipe/pedidos/${r.corpo.pedido.id}/destinos-impressao`)).corpo.destinos;
    assert.equal(destinos.length, 4, 'reimprimir oferece a principal e as três ilhas');
  });

  test('cancelar o delivery: CANCELADO só nas ilhas com impressora própria que receberam a OP', async () => {
    await prisma.loja.update({ where: { id: 1 }, data: { imprimirOrdemProducao: true } });
    const r = await pedirDelivery();
    await api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/cancelar`);
    const cancel = (await trabalhosDo(r.corpo.pedido.id)).filter((t) => t.tipo === 'CANCELAMENTO');
    assert.deepEqual(cancel.map((t) => t.ilhaId), [null, ilha.pastel.id]);
    const [naIlha] = (await reservar()).corpo.trabalhos.filter((t) => t.tipo === 'CANCELAMENTO' && t.ilha);
    assert.equal(naIlha.usuario.nome, 'Bia', 'o papel da ilha diz quem cancelou');
  });

  test('salão: lançar não imprime; "Enviar à cozinha" manda uma OP por ilha (mesmo sem impressora própria)', async () => {
    const c = await abrir();
    await lancar(c.id, A);
    const depois = await lancar(c.id, B);
    assert.deepEqual(await trabalhosDo(c.id), [], 'lançar não imprime');
    assert.ok(depois.itens.every((i) => i.enviadoCozinha === false));

    const r = await enviar(c.id);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.enviados, 2);
    assert.ok(r.corpo.comanda.itens.every((i) => i.enviadoCozinha));
    const ops = await trabalhosDo(c.id);
    assert.deepEqual(resumo(ops), [['PEDIDO', ilha.pastel.id], ['PEDIDO', ilha.lanche.id]]);
    assert.ok(ops.every((t) => !t.adicional && t.usuarioId != null));

    const fila = (await reservar()).corpo.trabalhos.filter((t) => t.pedidoId === c.id);
    assert.deepEqual(fila.find((t) => t.ilha.id === ilha.pastel.id).outrasIlhas, ['Lanche']);
    assert.equal(fila[0].usuario.nome, 'Bia');

    const deNovo = await enviar(c.id);
    assert.equal(deNovo.corpo.enviados, 0);
    assert.equal((await trabalhosDo(c.id)).length, 2, 'nada novo: nenhum papel');
  });

  test('salão: segundo envio leva só os itens novos, com "ADICIONAL"; o rodapé conta só o envio', async () => {
    const c = await abrir('Carlos');
    await lancar(c.id, A);
    await lancar(c.id, B);
    await enviar(c.id);
    await limparFila();
    await lancar(c.id, A, { observacao: 'sem sal' });
    await lancar(c.id, A);
    const r = await enviar(c.id);
    assert.equal(r.corpo.enviados, 2);
    const novos = (await trabalhosDo(c.id)).slice(2);
    assert.deepEqual(resumo(novos), [['PEDIDO', ilha.pastel.id]]);
    assert.equal(novos[0].adicional, true);
    assert.equal(novos[0].itens.length, 2, 'só as duas unidades novas');

    const [op] = (await reservar()).corpo.trabalhos.filter((t) => t.pedidoId === c.id);
    assert.equal(op.adicional, true);
    assert.equal(op.pedido.itens.length, 2);
    assert.deepEqual(op.outrasIlhas, [], 'o Lanche foi no envio anterior');
    const { montarCupom, cupomParaTexto } = await import('@restaurante/shared/cupom');
    const textoOp = cupomParaTexto(montarCupom(op, { colunas: 48 }), 48);
    assert.match(textoOp, /^ADICIONAL$/m);
    assert.match(textoOp, /^COMANDA CARLOS$/m);
  });

  test('salão: remover item enviado imprime CANCELADO na ilha dele; o não enviado sai sem papel', async () => {
    const c = await abrir('Rita');
    const c1 = await lancar(c.id, A);
    await enviar(c.id);
    const c2 = await lancar(c.id, B);
    const enviado = idsDe(c1, A)[0];
    const naoEnviado = idsDe(c2, B)[0];

    assert.equal((await api('DELETE', `/equipe/comandas/${c.id}/itens/${naoEnviado}`)).status, 200);
    assert.equal((await trabalhosDo(c.id)).filter((t) => t.tipo === 'CANCELAMENTO_ITEM').length, 0);

    assert.equal((await api('DELETE', `/equipe/comandas/${c.id}/itens/${enviado}`)).status, 200);
    const avisos = (await trabalhosDo(c.id)).filter((t) => t.tipo === 'CANCELAMENTO_ITEM');
    assert.deepEqual(avisos.map((t) => [t.ilhaId, t.itens.map((i) => i.itemPedidoId)]), [[ilha.pastel.id, [enviado]]]);

    // O PDV antigo (sem `documentos`) não recebe o aviso novo; o novo recebe com o item removido.
    const antigo = (await reservar({ ilhas: true })).corpo.trabalhos;
    assert.ok(!antigo.some((t) => t.tipo === 'CANCELAMENTO_ITEM'));
    await prisma.trabalhoImpressao.updateMany({ where: { reservadoPor: 'pdv-a' }, data: { reservadoPor: null, reservadoAte: null } });
    const [aviso] = (await reservar()).corpo.trabalhos.filter((t) => t.tipo === 'CANCELAMENTO_ITEM');
    assert.deepEqual(aviso.pedido.itens.map((i) => i.id), [enviado]);
    assert.equal(aviso.usuario.nome, 'Bia');
  });

  test('salão: diminuir a quantidade de itens enviados avisa a ilha com as unidades que saíram', async () => {
    const c = await abrir('Léo');
    await lancar(c.id, A);
    await lancar(c.id, A);
    const c3 = await lancar(c.id, A);
    await enviar(c.id);
    const ids = idsDe(c3, A);
    const r = await api('PATCH', `/equipe/comandas/${c.id}/itens/quantidade`, { corpo: { itemIds: ids, quantidade: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const [aviso] = (await trabalhosDo(c.id)).filter((t) => t.tipo === 'CANCELAMENTO_ITEM');
    assert.deepEqual(aviso.itens.map((i) => i.itemPedidoId).sort(), ids.slice(1).sort(), 'as duas mais recentes');
  });

  test('salão: observação ou adicionais de item já enviado = 409 ITEM_JA_ENVIADO; do não enviado, muda', async () => {
    const c = await abrir('Bruno');
    const c1 = await lancar(c.id, A);
    await enviar(c.id);
    const enviado = idsDe(c1, A);
    const obs = await api('PATCH', `/equipe/comandas/${c.id}/itens/observacao`, { corpo: { itemIds: enviado, observacao: 'sem cebola' } });
    assert.equal(obs.status, 409);
    assert.equal(obs.corpo.erro.codigo, 'ITEM_JA_ENVIADO');
    assert.equal(obs.corpo.erro.mensagem, 'Já foi para a cozinha: remova e lance de novo');
    const adic = await api('PATCH', `/equipe/comandas/${c.id}/itens/adicionais`, {
      corpo: { itemIds: enviado, adicionais: [{ adicionalId: bacon.id, quantidade: 1 }] },
    });
    assert.equal(adic.corpo.erro.codigo, 'ITEM_JA_ENVIADO');

    const c2 = await lancar(c.id, A);
    const novo = idsDe(c2, A).filter((id) => !enviado.includes(id));
    const ok = await api('PATCH', `/equipe/comandas/${c.id}/itens/observacao`, { corpo: { itemIds: novo, observacao: 'sem cebola' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  });

  test('salão: "Receber e finalizar" envia à cozinha o que faltava; cancelar a comanda avisa as ilhas', async () => {
    const c = await abrir('Paula');
    await lancar(c.id, A);
    await enviar(c.id);
    await lancar(c.id, B);
    const f = await api('POST', `/equipe/comandas/${c.id}/fechar`, { corpo: { formaPagamento: 'PIX' } });
    assert.equal(f.status, 200, JSON.stringify(f.corpo));
    const ts = await trabalhosDo(c.id);
    assert.deepEqual(resumo(ts), [['PEDIDO', ilha.pastel.id], ['PEDIDO', ilha.lanche.id]]);
    assert.equal(ts[1].adicional, true);

    const outra = await abrir('Rui');
    await lancar(outra.id, A);
    await enviar(outra.id);
    await lancar(outra.id, B); // não enviado: sem aviso
    const cancel = await api('PATCH', `/equipe/pedidos/${outra.id}/cancelar`);
    assert.equal(cancel.status, 200, JSON.stringify(cancel.corpo));
    const avisos = (await trabalhosDo(outra.id)).filter((t) => t.tipo === 'CANCELAMENTO_ITEM');
    assert.deepEqual(avisos.map((t) => t.ilhaId), [ilha.pastel.id]);
  });

  test('salão: categoria "sem papel" (ex.: cerveja) conta como enviada no lançamento, sem OP nem CANCELADO; o delivery imprime normal', async () => {
    const semPapel = (v) => api('PATCH', `/retaguarda/categorias/${C.categoriaId}`, { corpo: { imprimirNoSalao: v } });
    try {
      // Lançado antes de desligar (ainda "a enviar"): no envio vai sem papel.
      const z = await abrir('Zé');
      await lancar(z.id, C);
      const r = await semPapel(false);
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      assert.equal(r.corpo.categoria.imprimirNoSalao, false);
      const lista = (await api('GET', '/retaguarda/categorias')).corpo.categorias;
      assert.equal(lista.find((c) => c.id === C.categoriaId).imprimirNoSalao, false);
      const e0 = await enviar(z.id);
      assert.equal(e0.status, 200);
      assert.ok(e0.corpo.comanda.itens.every((i) => i.enviadoCozinha));
      assert.equal((await trabalhosDo(z.id)).length, 0, 'nenhum papel');

      // Lançado com a categoria desligada: já conta como enviado (fora do "a enviar" do PDV).
      const c = await abrir('Tião');
      const c1 = await lancar(c.id, C);
      const cerveja = idsDe(c1, C);
      assert.equal(c1.itens.find((i) => i.id === cerveja[0]).enviadoCozinha, true);
      // A observação continua editável (não saiu em papel nenhum).
      const obs = await api('PATCH', `/equipe/comandas/${c.id}/itens/observacao`, { corpo: { itemIds: cerveja, observacao: 'bem gelada' } });
      assert.equal(obs.status, 200, JSON.stringify(obs.corpo));
      // "Mais unidades" também nascem enviadas.
      const q = await api('PATCH', `/equipe/comandas/${c.id}/itens/quantidade`, { corpo: { itemIds: cerveja, quantidade: 3 } });
      assert.equal(q.status, 200, JSON.stringify(q.corpo));
      assert.ok(q.corpo.comanda.itens.filter((i) => i.produtoId === C.id).every((i) => i.enviadoCozinha));
      const e1 = await enviar(c.id);
      assert.equal(e1.corpo.enviados, 0);
      assert.equal((await trabalhosDo(c.id)).length, 0, 'só cerveja: nada impresso');

      // Comida depois: o primeiro papel NÃO é "ADICIONAL" e leva só a comida.
      await lancar(c.id, A);
      await enviar(c.id);
      const [op] = await trabalhosDo(c.id);
      assert.deepEqual(resumo([op]), [['PEDIDO', ilha.pastel.id]]);
      assert.equal(op.adicional, false);
      assert.equal(op.itens.length, 1);
      const [doPdv] = (await reservar()).corpo.trabalhos.filter((t) => t.pedidoId === c.id);
      assert.deepEqual(doPdv.outrasIlhas, [], 'a cerveja não aparece no "Também tem itens em"');

      // Tirar cerveja: sem "CANCELADO".
      const q2 = await api('PATCH', `/equipe/comandas/${c.id}/itens/quantidade`, { corpo: { itemIds: idsDe(q.corpo.comanda, C), quantidade: 1 } });
      assert.equal(q2.status, 200, JSON.stringify(q2.corpo));
      assert.equal((await trabalhosDo(c.id)).filter((t) => t.tipo === 'CANCELAMENTO_ITEM').length, 0);

      // Delivery não muda: com a OP nas ilhas sem impressora ligada, a cerveja sai na Cozinha.
      await prisma.loja.update({ where: { id: 1 }, data: { imprimirOrdemProducao: true } });
      const d = await pedirDelivery();
      assert.equal(d.status, 201, JSON.stringify(d.corpo));
      const ts = await trabalhosDo(d.corpo.pedido.id);
      const daCozinha = ts.find((t) => t.ilhaId === ilha.cozinha.id);
      assert.ok(daCozinha, 'OP da Cozinha no delivery');
      const itensC = (await prisma.itemPedido.findMany({ where: { pedidoId: d.corpo.pedido.id, produtoId: C.id } })).map((i) => i.id);
      assert.ok(daCozinha.itens.some((v) => itensC.includes(v.itemPedidoId)));
    } finally {
      await semPapel(true);
    }
  });

  test('enviar comanda fechada = 409 PEDIDO_ENCERRADO', async () => {
    const c = await abrir('Zé');
    await lancar(c.id, C);
    await api('POST', `/equipe/comandas/${c.id}/fechar`, { corpo: { formaPagamento: 'PIX' } });
    const r = await enviar(c.id);
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'PEDIDO_ENCERRADO');
  });
  test('reimprimir na comanda: OPs por envio e ilha (sem repetir as reimpressões), com a hora do envio', async () => {
    const c = await abrir('Nina');
    await lancar(c.id, A);
    await lancar(c.id, B);
    await enviar(c.id);
    const c2 = await lancar(c.id, A);
    await enviar(c.id);
    const docs = async () => (await api('GET', `/equipe/comandas/${c.id}/documentos`)).corpo.documentos;
    let lista = await docs();
    assert.deepEqual(
      lista.map((d) => [d.tipo, d.envio, d.ilha.nome, d.adicional, d.quantidade]),
      [['ORDEM_PRODUCAO', 1, 'Lanche', false, 1], ['ORDEM_PRODUCAO', 1, 'Pastel', false, 1], ['ORDEM_PRODUCAO', 2, 'Pastel', true, 1]],
    );

    await limparFila();
    const segundo = lista[2];
    const r = await api('POST', `/equipe/comandas/${c.id}/reimprimir`, { corpo: { trabalhoId: segundo.trabalhoId } });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const novo = await prisma.trabalhoImpressao.findUnique({ where: { id: r.corpo.trabalho.id }, include: { itens: true } });
    assert.equal(novo.tipo, 'PEDIDO');
    assert.equal(novo.ilhaId, ilha.pastel.id);
    assert.equal(novo.adicional, true);
    assert.deepEqual(novo.itens.map((i) => i.itemPedidoId), [idsDe(c2, A).at(-1)]);
    assert.equal((await docs()).length, 3, 'a reimpressão não aparece como documento novo');
    const [doc] = (await reservar()).corpo.trabalhos.filter((t) => t.id === novo.id);
    assert.equal(new Date(doc.enviadoEm).getTime(), new Date(segundo.enviadoEm).getTime(), 'a hora é a do envio');
    assert.equal(doc.pedido.itens.length, 1);

    // O item do 2º envio saiu da comanda: o envio some da lista e reimprimir dá 422.
    await api('DELETE', `/equipe/comandas/${c.id}/itens/${idsDe(c2, A).at(-1)}`);
    lista = await docs();
    assert.deepEqual(lista.map((d) => d.envio), [1, 1]);
    const vazio = await api('POST', `/equipe/comandas/${c.id}/reimprimir`, { corpo: { trabalhoId: segundo.trabalhoId } });
    assert.equal(vazio.status, 422);
    assert.equal(vazio.corpo.erro.codigo, 'NADA_A_REIMPRIMIR');
  });

  test('reimprimir na comanda: a conta aparece quando existe; documento de outra comanda ou pedido do delivery = 404', async () => {
    const c = await abrir('Otto');
    await lancar(c.id, C);
    const f = await api('POST', `/equipe/comandas/${c.id}/fechar`, { corpo: { formaPagamento: 'PIX', imprimirConta: true } });
    const lista = (await api('GET', `/equipe/comandas/${c.id}/documentos`)).corpo.documentos;
    assert.deepEqual(lista.map((d) => d.tipo), ['ORDEM_PRODUCAO', 'CONTA']);
    assert.equal(lista[1].trabalhoId, f.corpo.trabalho.id);
    const conta = await api('POST', `/equipe/comandas/${c.id}/reimprimir`, { corpo: { trabalhoId: lista[1].trabalhoId } });
    assert.equal(conta.status, 201);
    assert.equal(conta.corpo.trabalho.tipo, 'CONTA');

    const outra = await abrir('Pia');
    const deOutra = await api('POST', `/equipe/comandas/${outra.id}/reimprimir`, { corpo: { trabalhoId: lista[0].trabalhoId } });
    assert.equal(deOutra.status, 404);
    const d = await pedirDelivery();
    assert.equal((await api('GET', `/equipe/comandas/${d.corpo.pedido.id}/documentos`)).status, 404);
    assert.equal((await api('POST', `/equipe/comandas/${c.id}/reimprimir`, { corpo: {} })).status, 400);
    assert.deepEqual((await api('GET', `/equipe/comandas/${outra.id}/documentos`)).corpo.documentos, [], 'nada enviado: lista vazia');
  });
});
