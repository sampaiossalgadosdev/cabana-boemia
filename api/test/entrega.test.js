import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki } from './helpers/banco.js';

/**
 * Entregadores do Taaki, Etapa 3 (entrega e exceções): Retirei/Entregue com agrupamento, dinheiro
 * pendente (bloqueio do aceite, fora da contagem, baixa da loja e liberação do ADMIN), cliente não
 * atendeu (tempo mínimo, taxa do entregador, Taaki banca, cliente marcado só com pagamento online,
 * motoboy próprio), cancelamento antes/depois do "Pronto" e com o entregador a caminho, pedido
 * perdido (desconto, crédito da loja, comanda de refação, alarme só para o entregador certo) e as
 * ocorrências do ADMIN.
 */
describe('entregadores do Taaki (Etapa 3: entrega e exceções)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = new Date('2026-11-14T20:00-03:00'); // sábado, turno Lanches aberto
  let produto;
  let centro;
  let vila;
  const enviados = [];
  const eventos = [];
  let pararEventos;
  const tk = {};

  async function api(metodo, rota, { corpo, token } = {}) {
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(corpo !== undefined && { 'content-type': 'application/json' }) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  const login = (email, senha) => api('POST', '/auth/login', { corpo: { email, senha } });
  const minutos = (n) => {
    agora = new Date(agora.getTime() + n * 60_000);
  };

  let seq = 0;
  async function novoEntregador() {
    const dados = {
      nome: `Entregador ${++seq}`,
      email: `ent${seq}@etapa3.test`,
      senha: 'senha-do-entregador',
      telefone: '43999991234',
      chavePix: 'pix@teste.test',
      dataNascimento: '1995-03-10',
      cnhCategoria: 'A',
      cnhPrimeiraHabilitacao: '2015-06-01',
      cursoMotofrete: true,
      colete: true,
    };
    const r = await api('POST', '/plataforma/entregadores', { token: tk.admin, corpo: dados });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const token = (await login(dados.email, dados.senha)).corpo.accessToken;
    assert.equal((await api('PUT', '/entregador/online', { token, corpo: { online: true } })).status, 200);
    await api('PUT', '/entregador/aparelho', { token, corpo: { token: `ExponentPushToken[ent${seq}]`, plataforma: 'android' } });
    return { id: r.corpo.entregador.id, token, nome: dados.nome, push: `ExponentPushToken[ent${seq}]` };
  }

  async function novoCliente(bairro = centro) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const cliente = await prisma.cliente.create({ data: { nome: `Cliente ${++seq}`, email: `c${seq}@etapa3.test`, telefone: '43999990001', criadoPorLojaId: 1, lojasVinculadas: { create: { lojaId: 1 } } } }); // pede pelo app e pelo PDV da loja
    const endereco = await prisma.endereco.create({
      data: { clienteId: cliente.id, rua: 'Rua A', numero: '10', bairroId: bairro.id, principal: true, complemento: 'Casa verde', referencia: 'Perto da igreja' },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const itens = (quantidade = 1) => [{ produtoId: produto.id, quantidade }];

  async function pedir(c, extra = {}) {
    const entrega = extra.retirarNoBalcao ? { retirarNoBalcao: true } : { enderecoId: c.endereco.id };
    const p = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), origem: 'APP', ...entrega } });
    if (p.status !== 200) return p;
    const corpo = { itens: itens(), totalEsperadoCentavos: p.corpo.previa.totalCentavos, origem: 'APP', formaPagamento: 'DINHEIRO', ...entrega };
    return api('POST', '/cliente/pedidos', { token: c.token, corpo });
  }

  async function caixaAberto() {
    if (!(await prisma.caixa.findFirst({ where: { lojaId: 1, fechadoEm: null } }))) {
      await api('POST', '/equipe/caixa/abrir', { token: tk.ana, corpo: { valorInicialCentavos: 0 } });
    }
  }

  /** Pedido do app pronto e aceito por `e`. */
  async function aceito(e, { bairro = centro, cliente = null } = {}) {
    const c = cliente ?? (await novoCliente(bairro));
    const r = await pedir(c);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const id = r.corpo.pedido.id;
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: tk.ana })).status, 200);
    const a = await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token });
    assert.equal(a.status, 200, JSON.stringify(a.corpo));
    return { id, cliente: c };
  }

  /** Pedido do PDV já pago no balcão (Pix), pronto e aceito por `e`. */
  async function aceitoPago(e) {
    const c = await novoCliente();
    await caixaAberto();
    const r = await api('POST', '/equipe/pedidos', {
      token: tk.ana,
      corpo: { clienteId: c.cliente.id, enderecoId: c.endereco.id, itens: itens(), formaPagamento: 'PIX', pagoAgora: true },
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const id = r.corpo.pedido.id;
    await api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: tk.ana });
    assert.equal((await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token })).status, 200);
    return { id, cliente: c };
  }

  const passo = (e, id, nome) => api('POST', `/entregador/chamados/${id}/${nome}`, { token: e.token });
  const etapaDoCliente = async (c, id) => (await api('GET', '/cliente/pedidos', { token: c.token })).corpo.pedidos.find((p) => p.id === id).etapa;
  const daEquipe = async (id) => (await api('GET', '/equipe/pedidos?status=todos', { token: tk.ana })).corpo.pedidos.find((p) => p.id === id);
  const meus = async (e) => (await api('GET', '/entregador/chamados', { token: e.token })).corpo;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush({
      async enviar(mensagens) {
        enviados.push(...mensagens);
        return { enviados: mensagens.length, invalidos: [] };
      },
    });
    const { aoEmitirParaEntregadores } = await import('../src/lib/eventos.js');
    pararEventos = aoEmitirParaEntregadores((evento, dados, usuarioId) => eventos.push({ evento, dados, usuarioId }));
    const usuarios = await import('../src/services/usuario.service.js');
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@etapa3.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@etapa3.test');
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@etapa3.test', senha: 'senha-do-dono' });
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@etapa3.test', senha: 'senha-da-ana' });
    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer' } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 5000 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    vila = await criarBairro(prisma, { nome: 'Vila Nova', taxaCentavos: 700 });
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 600 });
    await usarTabelaTaaki(prisma, { bairroId: vila.id, taxaCentavos: 800 });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.admin = (await login('admin@etapa3.test', 'senha-do-admin')).corpo.accessToken;
    tk.dono = (await login('dono@etapa3.test', 'senha-do-dono')).corpo.accessToken;
    tk.ana = (await login('ana@etapa3.test', 'senha-da-ana')).corpo.accessToken;
  });

  beforeEach(async () => {
    agora = new Date('2026-11-14T20:00-03:00');
    enviados.length = 0;
    eventos.length = 0;
    await prisma.chamadoEntrega.updateMany({ where: { status: { not: 'ENCERRADO' } }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    await prisma.entregador.updateMany({ data: { online: false, motivoOffline: 'MANUAL', chamadoDisponivelDesde: null, recusasNoDia: 0 } });
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA', aceitaRetirada: true } });
  });

  after(async () => {
    pararEventos?.();
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush(null);
    await new Promise((resolve) => (servidor ? servidor.close(resolve) : resolve()));
    await prisma?.$disconnect();
  });

  test('Retirei e Entregue com agrupamento: cada pedido com os seus botões; pago finaliza na hora', async () => {
    const e = await novoEntregador();
    const a = await aceito(e);
    const b = await aceitoPago(e);
    // Antes do "Retirei": Entregue e Perdi recusados.
    assert.equal((await passo(e, a.id, 'entregue')).corpo.erro.codigo, 'PASSO_INVALIDO');
    assert.equal((await passo(e, a.id, 'perdi')).corpo.erro.codigo, 'PASSO_INVALIDO');
    // A tela traz endereço separado, cobrar, troco e a situação.
    let tela = await meus(e);
    assert.equal(tela.aceitos.length, 2);
    const doA = tela.aceitos.find((x) => x.pedidoId === a.id);
    assert.equal(doA.situacao, 'IR_PARA_LOJA');
    assert.equal(doA.cliente.complemento, 'Casa verde');
    assert.equal(doA.cliente.referencia, 'Perto da igreja');
    assert.equal(doA.cliente.rua, 'Rua A, 10');
    assert.equal(doA.cobrarCentavos, doA.totalCentavos);
    assert.equal(tela.aceitos.find((x) => x.pedidoId === b.id).cobrarCentavos, 0);
    // Retirei no A: cliente vê "Saiu para entrega"; o B continua esperando (botões próprios).
    const r = await passo(e, a.id, 'retirei');
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pedido.situacao, 'A_CAMINHO');
    const voltar = await api('PATCH', `/equipe/pedidos/${a.id}/status`, { token: tk.ana, corpo: { status: 'EM_PREPARO' } });
    assert.equal(voltar.corpo.erro.codigo, 'PEDIDO_COM_ENTREGADOR', 'depois do Retirei a loja não muda o status');
    assert.equal((await prisma.pedido.findUnique({ where: { id: a.id } })).status, 'SAIU_ENTREGA');
    assert.equal(await etapaDoCliente(a.cliente, a.id), 'SAIU_PARA_ENTREGA');
    assert.equal((await meus(e)).aceitos.find((x) => x.pedidoId === b.id).situacao, 'IR_PARA_LOJA');
    // Ainda há um aceito sem retirada (B, Centro): outro bairro bloqueado pelo agrupamento.
    const outraVila = await novoCliente(vila);
    const pv = await pedir(outraVila);
    await api('PATCH', `/equipe/pedidos/${pv.corpo.pedido.id}/pronto`, { token: tk.ana });
    assert.equal((await api('POST', `/entregador/chamados/${pv.corpo.pedido.id}/aceitar`, { token: e.token })).corpo.erro.codigo, 'SO_MESMO_BAIRRO');
    // Retirou os dois: o agrupamento acaba no "Retirei".
    assert.equal((await passo(e, b.id, 'retirei')).status, 200);
    assert.equal((await api('POST', `/entregador/chamados/${pv.corpo.pedido.id}/aceitar`, { token: e.token })).status, 200);
    // Entregue no B (pago no balcão): finaliza sozinho e sai da lista.
    const eb = await passo(e, b.id, 'entregue');
    assert.equal(eb.status, 200, JSON.stringify(eb.corpo));
    assert.equal((await prisma.pedido.findUnique({ where: { id: b.id } })).status, 'FINALIZADO');
    const chB = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: b.id } });
    assert.equal(chB.status, 'ENCERRADO');
    assert.equal(chB.ganhoEntregadorCentavos, 600);
    tela = await meus(e);
    assert.ok(!tela.aceitos.some((x) => x.pedidoId === b.id));
    // Repetir é idempotente; o pedido de outro entregador = 404.
    const outro = await novoEntregador();
    assert.equal((await passo(outro, a.id, 'cheguei')).status, 404);
  });

  test('dinheiro pendente: bloqueia o aceite e a contagem; a baixa da loja libera e lança a taxa', async () => {
    const e = await novoEntregador();
    const a = await aceito(e);
    const b = await aceito(e); // mesmo agrupamento
    // A loja não finaliza antes do "Entregue".
    await caixaAberto();
    const cedo = await api('PATCH', `/equipe/pedidos/${a.id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } });
    assert.equal(cedo.status, 409);
    assert.equal(cedo.corpo.erro.codigo, 'ENTREGA_EM_ANDAMENTO');
    await passo(e, a.id, 'retirei');
    const ent = await passo(e, a.id, 'entregue');
    assert.equal(ent.corpo.pedido.situacao, 'DINHEIRO_PENDENTE');
    assert.equal(ent.corpo.pedido.dinheiroCentavos, (await prisma.pedido.findUnique({ where: { id: a.id } })).totalCentavos);
    assert.equal(await etapaDoCliente(a.cliente, a.id), 'ENTREGUE');
    const pdvPendente = (await daEquipe(a.id)).chamado;
    assert.ok(pdvPendente.entregueEm);
    assert.equal(pdvPendente.dinheiroCentavos, ent.corpo.pedido.dinheiroCentavos);
    // Pendente: continua na tela dele com o aviso; o pedido do mesmo agrupamento segue normal.
    const tela = await meus(e);
    assert.equal(tela.dinheiroPendente, true);
    assert.ok(tela.aceitos.find((x) => x.pedidoId === a.id).dinheiroPendente);
    assert.equal((await passo(e, b.id, 'retirei')).status, 200);
    // Não aceita pedido novo e não conta como disponível.
    const novo = await novoCliente();
    const pn = await pedir(novo);
    assert.equal(pn.status, 422, 'o único online está com dinheiro pendente: SEM_ENTREGADORES');
    assert.equal(pn.corpo.erro.codigo, 'SEM_ENTREGADORES');
    const pdv = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: novo.cliente.id, enderecoId: novo.endereco.id, itens: itens(), formaPagamento: 'DINHEIRO' } });
    await api('PATCH', `/equipe/pedidos/${pdv.corpo.pedido.id}/pronto`, { token: tk.ana });
    const bloqueado = await api('POST', `/entregador/chamados/${pdv.corpo.pedido.id}/aceitar`, { token: e.token });
    assert.equal(bloqueado.status, 409);
    assert.equal(bloqueado.corpo.erro.codigo, 'DINHEIRO_PENDENTE');
    assert.equal((await meus(e)).chamados.find((x) => x.pedidoId === pdv.corpo.pedido.id).motivo, 'Leve o dinheiro do pedido entregue à loja antes de aceitar outro pedido.');
    // Baixa no PDV ("Recebi o dinheiro do entregador"): quem e quando; libera; lança a taxa.
    const baixa = await api('PATCH', `/equipe/pedidos/${a.id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } });
    assert.equal(baixa.status, 200, JSON.stringify(baixa.corpo));
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: a.id } });
    assert.ok(ch.dinheiroRecebidoEm);
    assert.ok(ch.dinheiroRecebidoPorId);
    assert.equal(await prisma.lancamentoLoja.count({ where: { pedidoId: a.id, tipo: 'TAXA_ENTREGA_DINHEIRO' } }), 1);
    assert.equal((await api('POST', `/entregador/chamados/${pdv.corpo.pedido.id}/aceitar`, { token: e.token })).status, 200);
  });

  test('ADMIN libera o entregador (registro de quem); o pedido continua aberto até a baixa; ADMIN finaliza por ele', async () => {
    const e = await novoEntregador();
    const a = await aceito(e);
    await passo(e, a.id, 'retirei');
    await passo(e, a.id, 'entregue');
    const lista = await api('GET', '/plataforma/entregas/dinheiro-pendente', { token: tk.admin });
    assert.equal(lista.status, 200);
    const linha = lista.corpo.pendentes.find((p) => p.pedidoId === a.id);
    assert.equal(linha.entregador.nome, e.nome);
    assert.equal((await api('GET', '/plataforma/entregas/dinheiro-pendente', { token: tk.dono })).status, 403);
    const andamento = (await api('GET', '/plataforma/entregas/em-andamento', { token: tk.admin })).corpo.entregas.find((x) => x.pedidoId === a.id);
    assert.equal(andamento.situacao, 'DINHEIRO_PENDENTE');
    assert.equal(andamento.entregador.nome, e.nome);
    assert.equal((await api('POST', `/plataforma/entregas/${a.id}/liberar-dinheiro`, { token: tk.admin })).status, 200);
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: a.id } });
    assert.ok(ch.dinheiroLiberadoEm);
    const admin = await prisma.usuario.findUnique({ where: { email: 'admin@etapa3.test' } });
    assert.equal(ch.dinheiroLiberadoPorId, admin.id);
    assert.equal((await prisma.pedido.findUnique({ where: { id: a.id } })).status, 'SAIU_ENTREGA', 'o pedido continua aberto');
    assert.equal((await meus(e)).dinheiroPendente, false);
    assert.equal((await api('POST', `/plataforma/entregas/${a.id}/liberar-dinheiro`, { token: tk.admin })).corpo.erro.codigo, 'SEM_DINHEIRO_PENDENTE');
    // A loja ainda dá a baixa depois.
    await caixaAberto();
    assert.equal((await api('PATCH', `/equipe/pedidos/${a.id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);

    // Celular sem bateria: o ADMIN finaliza pela retaguarda (entregue + baixa no nome dele).
    const b = await aceito(e);
    const fin = await api('POST', `/plataforma/entregas/${b.id}/finalizar`, { token: tk.admin });
    assert.equal(fin.status, 200, JSON.stringify(fin.corpo));
    assert.equal(fin.corpo.pedido.status, 'FINALIZADO');
    const chB = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: b.id } });
    assert.equal(chB.entreguePorId, admin.id);
    assert.equal(chB.dinheiroRecebidoPorId, admin.id);
    assert.equal(chB.ganhoEntregadorCentavos, 600);
  });

  test('cliente não atendeu: só depois do tempo; devolvido em dinheiro = cancelado, Taaki banca, cliente marcado', async () => {
    const e = await novoEntregador();
    const a = await aceito(e);
    await passo(e, a.id, 'retirei');
    assert.equal((await passo(e, a.id, 'nao-atendeu')).corpo.erro.codigo, 'PASSO_INVALIDO', 'sem "Cheguei"');
    await passo(e, a.id, 'cheguei');
    minutos(4);
    const cedo = await passo(e, a.id, 'nao-atendeu');
    assert.equal(cedo.status, 409);
    assert.equal(cedo.corpo.erro.codigo, 'AINDA_NAO_PODE');
    assert.equal(cedo.corpo.erro.detalhes.segundos, 60);
    minutos(1);
    const na = await passo(e, a.id, 'nao-atendeu');
    assert.equal(na.status, 200, JSON.stringify(na.corpo));
    assert.equal(na.corpo.pedido.situacao, 'VOLTANDO');
    assert.ok((await daEquipe(a.id)).chamado.naoAtendidoEm);
    // A loja não finaliza: usa "Pedido devolvido".
    await caixaAberto();
    assert.equal((await api('PATCH', `/equipe/pedidos/${a.id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).corpo.erro.codigo, 'ENTREGA_EM_ANDAMENTO');
    const estoqueAntes = (await prisma.insumo.findMany({ select: { id: true, estoque: true } }));
    const dev = await api('PATCH', `/equipe/pedidos/${a.id}/devolvido`, { token: tk.ana });
    assert.equal(dev.status, 200, JSON.stringify(dev.corpo));
    assert.equal(dev.corpo.pedido.status, 'CANCELADO');
    const p = await prisma.pedido.findUnique({ where: { id: a.id } });
    assert.ok(p.naoEntregueEm);
    assert.ok((await daEquipe(a.id)).naoEntregueEm, 'o PDV vê o "Não entregue"');
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: a.id } });
    assert.equal(ch.ganhoEntregadorCentavos, 600, 'o entregador recebe a taxa');
    assert.equal(ch.taxaPagaPeloTaakiCentavos, 600, 'em dinheiro o Taaki banca');
    assert.equal(await prisma.lancamentoLoja.count({ where: { pedidoId: a.id } }), 0, 'a loja não deve a taxa');
    const estoqueDepois = await prisma.insumo.findMany({ select: { id: true, estoque: true } });
    assert.ok(estoqueDepois.some((d) => d.estoque > estoqueAntes.find((x) => x.id === d.id).estoque), 'o estoque volta');
    assert.equal(await etapaDoCliente(a.cliente, a.id), 'NAO_ENTREGUE');
    assert.equal(await prisma.ocorrenciaEntrega.count({ where: { pedidoId: a.id, tipo: 'CLIENTE_NAO_ATENDEU' } }), 1);
    assert.equal(await prisma.ocorrenciaEntrega.count({ where: { pedidoId: a.id, tipo: 'CANCELADO_APOS_ACEITE' } }), 0);
    // Cliente marcado: só pagamento online (entrega e retirada); o PDV lança normal.
    const c = await prisma.cliente.findUnique({ where: { id: a.cliente.cliente.id } });
    assert.equal(c.somenteOnline, true);
    const me = await api('GET', '/cliente/me', { token: a.cliente.token });
    assert.equal(me.corpo.cliente.somenteOnline, true);
    const previa = await api('POST', '/cliente/pedidos/previa', { token: a.cliente.token, corpo: { itens: itens(), origem: 'APP', enderecoId: a.cliente.endereco.id } });
    assert.deepEqual(previa.corpo.previa.formasPagamento.naEntrega, []);
    assert.equal((await pedir(a.cliente)).corpo.erro.codigo, 'SOMENTE_PAGAMENTO_ONLINE');
    assert.equal((await pedir(a.cliente, { retirarNoBalcao: true })).corpo.erro.codigo, 'SOMENTE_PAGAMENTO_ONLINE');
    const pdv = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: c.id, enderecoId: a.cliente.endereco.id, itens: itens(), formaPagamento: 'DINHEIRO' } });
    assert.equal(pdv.status, 201);
    // ADMIN vê e desmarca.
    const marcados = await api('GET', '/plataforma/clientes-marcados', { token: tk.admin });
    assert.ok(marcados.corpo.clientes.some((x) => x.id === c.id && x.somenteOnlinePedidoId === a.id));
    assert.equal((await api('POST', `/plataforma/clientes/${c.id}/desmarcar`, { token: tk.admin })).status, 200);
    assert.equal((await pedir(a.cliente)).status, 201);
    const oc = await api('GET', '/plataforma/entregas/ocorrencias?tipo=CLIENTE_NAO_ATENDEU', { token: tk.admin });
    const o = oc.corpo.ocorrencias.find((x) => x.pedidoId === a.id);
    assert.equal(o.entregador, e.nome);
    assert.equal(o.cliente.nome, a.cliente.cliente.nome);
    assert.ok(o.loja.nome);
  });

  test('cliente não atendeu pago (balcão) = finalizado sem estorno; motoboy próprio também devolve', async () => {
    const e = await novoEntregador();
    const a = await aceitoPago(e);
    await passo(e, a.id, 'retirei');
    await passo(e, a.id, 'cheguei');
    minutos(5);
    await passo(e, a.id, 'nao-atendeu');
    assert.equal((await api('PATCH', `/equipe/pedidos/${a.id}/devolvido`, { token: tk.ana })).corpo.pedido.status, 'FINALIZADO');
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: a.id } });
    assert.equal(ch.taxaPagaPeloTaakiCentavos, 0);
    assert.equal(ch.ganhoEntregadorCentavos, 600);
    assert.equal(await etapaDoCliente(a.cliente, a.id), 'NAO_ENTREGUE');

    // Motoboy próprio: a loja devolve direto (sem entregador).
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    const c = await novoCliente();
    const r = await pedir(c);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const dev = await api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/devolvido`, { token: tk.ana });
    assert.equal(dev.corpo.pedido.status, 'CANCELADO');
    assert.equal((await prisma.cliente.findUnique({ where: { id: c.cliente.id } })).somenteOnline, true);
    const oc = await prisma.ocorrenciaEntrega.findFirst({ where: { pedidoId: r.corpo.pedido.id } });
    assert.equal(oc.entregadorId, null);
    // Retirada não tem devolução.
    const ret = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: c.cliente.id, itens: itens(), formaPagamento: 'DINHEIRO', encomenda: true, agendadoPara: new Date(agora.getTime() + 3600_000).toISOString(), retirarNoBalcao: true } });
    assert.equal((await api('PATCH', `/equipe/pedidos/${ret.corpo.pedido.id}/devolvido`, { token: tk.ana })).corpo.erro.codigo, 'SEM_ENTREGA');
  });

  test('cancelamento: o cliente cancela até o "Pronto"; com o entregador a caminho, aviso, ganho zero e ocorrência', async () => {
    const e = await novoEntregador();
    const c = await novoCliente();
    const antes = (await pedir(c)).corpo.pedido;
    assert.equal(antes.podeCancelar, true);
    const ok = await api('POST', `/cliente/pedidos/${antes.id}/cancelar`, { token: c.token });
    assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
    assert.equal((await daEquipe(antes.id)).canceladoPeloCliente, true, 'o PDV vê "Cancelado pelo cliente"');
    // Depois do "Pronto": a API recusa e o botão some.
    const a = await aceito(e, { cliente: c });
    const lista = (await api('GET', '/cliente/pedidos', { token: c.token })).corpo.pedidos;
    assert.equal(lista.find((p) => p.id === a.id).podeCancelar, false);
    const nao = await api('POST', `/cliente/pedidos/${a.id}/cancelar`, { token: c.token });
    assert.equal(nao.status, 409);
    assert.equal(nao.corpo.erro.codigo, 'PEDIDO_PRONTO');
    // A loja cancela com o entregador a caminho: aviso imediato (socket + push), sem taxa, ocorrência.
    eventos.length = 0;
    enviados.length = 0;
    assert.equal((await api('PATCH', `/equipe/pedidos/${a.id}/cancelar`, { token: tk.ana })).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    const aviso = eventos.find((x) => x.evento === 'entrega:cancelada');
    assert.equal(aviso.usuarioId, e.id);
    assert.match(aviso.dados.mensagem, /não precisa ir à loja/);
    const pushCancelado = enviados.find((m) => m.to === e.push && m.data?.tipo === 'pedido-cancelado');
    assert.ok(pushCancelado);
    // Auditoria: aviso sem alarme vai no canal "avisos" (o "chamados" é só chamado e refação).
    assert.equal(pushCancelado.channelId, 'avisos');
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: a.id } });
    assert.equal(ch.ganhoEntregadorCentavos, 0);
    assert.equal(await prisma.ocorrenciaEntrega.count({ where: { pedidoId: a.id, tipo: 'CANCELADO_APOS_ACEITE' } }), 1);
    assert.equal((await meus(e)).aceitos.length, 0);
  });

  test('pedido perdido: desconto, crédito da loja, comanda de refação, mesmo entregador, alarme só para ele', async () => {
    const e = await novoEntregador();
    const outro = await novoEntregador();
    const a = await aceito(e);
    await passo(e, a.id, 'retirei');
    const p = await prisma.pedido.findUnique({ where: { id: a.id } });
    const estoque = await prisma.insumo.findMany({ select: { id: true, estoque: true }, orderBy: { id: 'asc' } });
    const trabalhosAntes = await prisma.trabalhoImpressao.count({ where: { pedidoId: a.id } });
    const r = await passo(e, a.id, 'perdi');
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pedido.situacao, 'REFAZENDO');
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: a.id } });
    const valor = p.subtotalCentavos - p.descontoCentavos;
    assert.equal(ch.descontoPerdaCentavos, valor, 'desconto da diária = produtos sem a taxa');
    assert.equal(ch.refacoes, 1);
    assert.equal(ch.entregadorId, e.id, 'o mesmo entregador');
    assert.equal(await prisma.chamadoEntrega.count({ where: { pedidoId: a.id } }), 1, 'sem novo chamado');
    const credito = await prisma.lancamentoLoja.findFirst({ where: { pedidoId: a.id, tipo: 'CREDITO_PERDA_ENTREGA' } });
    assert.equal(credito.valorCentavos, -valor, 'crédito da loja no fechamento semanal');
    assert.deepEqual(await prisma.insumo.findMany({ select: { id: true, estoque: true }, orderBy: { id: 'asc' } }), estoque, 'sem nova baixa de estoque');
    const refacao = await prisma.trabalhoImpressao.findMany({ where: { pedidoId: a.id, refacao: true } });
    assert.ok(refacao.length >= 1);
    assert.equal(await prisma.trabalhoImpressao.count({ where: { pedidoId: a.id } }), trabalhosAntes + refacao.length);
    assert.equal((await prisma.pedido.findUnique({ where: { id: a.id } })).status, 'EM_PREPARO');
    assert.equal(await etapaDoCliente(a.cliente, a.id), 'ATRASADO');
    // O PDV recebe a situação da entrega (refação) no pedido da equipe.
    const noPdv = await daEquipe(a.id);
    assert.ok(noPdv.chamado.refacaoDesde);
    assert.equal(noPdv.chamado.refacoes, 1);
    assert.equal(await prisma.ocorrenciaEntrega.count({ where: { pedidoId: a.id, tipo: 'PEDIDO_PERDIDO', valorCentavos: valor } }), 1);
    // A comanda de refação só vai para o PDV novo (documentos >= 4), com o nome do entregador.
    const velho = await api('POST', '/equipe/impressoes/reservar', { token: tk.ana, corpo: { agente: 'pdv-velho', ilhas: true, documentos: 3 } });
    assert.ok(!velho.corpo.trabalhos.some((t) => t.refacao));
    const novo = await api('POST', '/equipe/impressoes/reservar', { token: tk.ana, corpo: { agente: 'pdv-novo', ilhas: true, documentos: 4 } });
    const t = novo.corpo.trabalhos.find((x) => x.refacao);
    assert.equal(t.refacao.entregador, e.nome);
    assert.equal(t.pedido.numeroDia, p.numeroDia);
    // Refação: só o mesmo bairro até buscar o refeito.
    const vilaC = await novoCliente(vila);
    const pv = await pedir(vilaC);
    await api('PATCH', `/equipe/pedidos/${pv.corpo.pedido.id}/pronto`, { token: tk.ana });
    assert.equal((await api('POST', `/entregador/chamados/${pv.corpo.pedido.id}/aceitar`, { token: e.token })).corpo.erro.codigo, 'SO_MESMO_BAIRRO');
    // A loja marca pronto: alarme só no celular dele (socket na sala dele + push com alarme).
    eventos.length = 0;
    enviados.length = 0;
    const pronto = await api('PATCH', `/equipe/pedidos/${a.id}/pronto`, { token: tk.ana });
    assert.equal(pronto.status, 200, JSON.stringify(pronto.corpo));
    const alarme = eventos.filter((x) => x.evento === 'entrega:refacao-pronta');
    assert.equal(alarme.length, 1);
    assert.equal(alarme[0].usuarioId, e.id);
    assert.ok(enviados.every((m) => m.to !== outro.push), 'o outro entregador não recebe');
    const push = enviados.find((m) => m.to === e.push);
    assert.equal(push.title, 'SEU PEDIDO REFEITO ESTÁ PRONTO');
    assert.match(push.body, /Buscar na loja/);
    assert.equal(push.channelId, 'chamados');
    // Repetir o "Pronto" não toca de novo.
    eventos.length = 0;
    await api('PATCH', `/equipe/pedidos/${a.id}/pronto`, { token: tk.ana });
    assert.equal(eventos.filter((x) => x.evento === 'entrega:refacao-pronta').length, 0);
    assert.equal((await meus(e)).aceitos.find((x) => x.pedidoId === a.id).situacao, 'REFACAO_PRONTA');
    // Busca o refeito e entrega normalmente.
    assert.equal((await passo(e, a.id, 'retirei')).corpo.pedido.situacao, 'A_CAMINHO');
    assert.equal(await etapaDoCliente(a.cliente, a.id), 'SAIU_PARA_ENTREGA');
    assert.equal((await passo(e, a.id, 'entregue')).corpo.pedido.situacao, 'DINHEIRO_PENDENTE');
    const oc = await api('GET', '/plataforma/entregas/ocorrencias', { token: tk.admin });
    assert.ok(oc.corpo.ocorrencias.some((x) => x.pedidoId === a.id && x.tipo === 'PEDIDO_PERDIDO' && x.valorCentavos === valor));
  });

  test('corrida: Entregue e cancelamento da loja ao mesmo tempo terminam coerentes (sem 500)', async () => {
    const e = await novoEntregador();
    for (let i = 0; i < 4; i++) {
      const a = await aceito(e);
      await passo(e, a.id, 'retirei');
      const [ent, cancel] = await Promise.all([passo(e, a.id, 'entregue'), api('PATCH', `/equipe/pedidos/${a.id}/cancelar`, { token: tk.ana })]);
      assert.ok([200, 409].includes(ent.status), JSON.stringify(ent.corpo));
      assert.ok([200, 409].includes(cancel.status), JSON.stringify(cancel.corpo));
      const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: a.id } });
      const p = await prisma.pedido.findUnique({ where: { id: a.id } });
      if (p.status === 'CANCELADO') assert.equal(ch.status, 'ENCERRADO');
      // Encerra o que sobrou (dinheiro pendente) para a próxima rodada.
      await prisma.chamadoEntrega.updateMany({ where: { pedidoId: a.id, status: 'ACEITO' }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    }
  });
});
