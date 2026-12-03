import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki } from './helpers/banco.js';

/**
 * Entregadores do Taaki, Etapa 2 (chamado): "Pronto" no PDV, lista do entregador, aceite sem
 * duplicar (concorrência de verdade), regra dos 10 minutos, agrupamento no mesmo bairro,
 * recusas e offline, alerta do chamado sem aceite, sem entregadores no checkout, etapa do
 * cliente e o push.
 */
describe('entregadores do Taaki (Etapa 2: chamado)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = new Date('2026-11-14T20:00-03:00'); // sábado, turno Lanches aberto
  let produto;
  let centro;
  let vila;
  let chamadoService;
  const enviados = [];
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
  /** Entregador criado pelo ADMIN, logado e (por padrão) online. */
  async function novoEntregador({ online = true } = {}) {
    const dados = {
      nome: `Entregador ${++seq}`,
      email: `entregador${seq}@teste.test`,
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
    if (online) assert.equal((await api('PUT', '/entregador/online', { token, corpo: { online: true } })).status, 200);
    return { id: r.corpo.entregador.id, token, nome: dados.nome };
  }

  async function novoCliente(bairro = centro) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const cliente = await prisma.cliente.create({ data: { nome: `Cliente ${++seq}`, email: `c${seq}@teste.test`, telefone: '43999990001' } });
    const endereco = await prisma.endereco.create({
      data: { clienteId: cliente.id, rua: 'Rua A', numero: '10', bairroId: bairro.id, principal: true, complemento: 'Casa verde', referencia: 'Perto da igreja' },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const itens = () => [{ produtoId: produto.id, quantidade: 1 }];

  /** Pedido do app (com o total da prévia). */
  async function pedir(c, extra = {}) {
    const entrega = extra.retirarNoBalcao ? { retirarNoBalcao: true } : { enderecoId: c.endereco.id };
    const p = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), origem: 'APP', ...entrega } });
    if (p.status !== 200) return p;
    const corpo = { itens: itens(), totalEsperadoCentavos: p.corpo.previa.totalCentavos, origem: 'APP', formaPagamento: 'DINHEIRO', ...entrega };
    return api('POST', '/cliente/pedidos', { token: c.token, corpo });
  }

  /** Pedido de entrega já "pronto" no PDV: devolve o id. */
  async function chamadoPronto(bairro = centro) {
    const c = await novoCliente(bairro);
    const r = await pedir(c);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const pronto = await api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/pronto`, { token: tk.ana });
    assert.equal(pronto.status, 200, JSON.stringify(pronto.corpo));
    return { id: r.corpo.pedido.id, cliente: c };
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    chamadoService = await import('../src/services/chamado.service.js');
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush({
      async enviar(mensagens) {
        enviados.push(...mensagens);
        return { enviados: mensagens.length, invalidos: mensagens.filter((m) => m.to.includes('Velho')).map((m) => m.to) };
      },
    });
    const usuarios = await import('../src/services/usuario.service.js');
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@teste.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@teste.test');
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@teste.test', senha: 'senha-da-ana' });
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
    tk.admin = (await login('admin@teste.test', 'senha-do-admin')).corpo.accessToken;
    tk.ana = (await login('ana@teste.test', 'senha-da-ana')).corpo.accessToken;
  });

  beforeEach(async () => {
    agora = new Date('2026-11-14T20:00-03:00');
    enviados.length = 0;
    // Cada teste começa sem chamados abertos e sem ninguém online.
    await prisma.chamadoEntrega.updateMany({ where: { status: { not: 'ENCERRADO' } }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    await prisma.entregador.updateMany({ data: { online: false, motivoOffline: 'MANUAL', chamadoDisponivelDesde: null, recusasSeguidas: 0 } });
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA', aceitaRetirada: false } });
    await prisma.configuracaoPlataforma.update({
      where: { id: 1 },
      data: { recusasSeguidasMax: 5, offlineSemAceiteMin: 15, esperaChamadoMin: 15 },
    });
  });

  after(async () => {
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush(null);
    await new Promise((resolve) => (servidor ? servidor.close(resolve) : resolve()));
    await prisma?.$disconnect();
  });

  test('aceite concorrente: 10 entregadores ao mesmo tempo, só um leva; os outros recebem "já aceito"', async () => {
    const entregadores = [];
    for (let i = 0; i < 10; i++) entregadores.push(await novoEntregador());
    const { id } = await chamadoPronto();
    const respostas = await Promise.all(entregadores.map((e) => api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token })));
    const venceu = respostas.filter((r) => r.status === 200);
    const perderam = respostas.filter((r) => r.status === 409);
    assert.equal(venceu.length, 1, JSON.stringify(respostas.map((r) => r.status)));
    assert.equal(perderam.length, 9);
    assert.ok(perderam.every((r) => r.corpo.erro.codigo === 'CHAMADO_JA_ACEITO'));
    assert.equal(perderam[0].corpo.erro.mensagem, 'Pedido já aceito por outro entregador.');
    const chamado = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
    assert.equal(chamado.status, 'ACEITO');
    const vencedor = entregadores[respostas.findIndex((r) => r.status === 200)];
    assert.equal(chamado.entregadorId, vencedor.id);
    // Some da lista dos outros; o vencedor vê o pedido com o cliente e a loja.
    const outro = entregadores.find((e) => e !== vencedor);
    assert.equal((await api('GET', '/entregador/chamados', { token: outro.token })).corpo.chamados.length, 0);
    const meus = (await api('GET', '/entregador/chamados', { token: vencedor.token })).corpo;
    assert.equal(meus.aceitos.length, 1);
    assert.equal(meus.aceitos[0].cliente.telefone, '43999990001');
    assert.ok(meus.aceitos[0].loja.nome);
  });

  /**
   * A corrida que o teste acima pega só às vezes, provocada de propósito: o perdedor já leu o
   * chamado como disponível e, antes de montar a lista dele, outro entregador aceita (ou a loja
   * cancela). Ele precisa ouvir "já aceito" / "encerrado", nunca "Você recusou".
   */
  test('corrida provocada: aceito por outro (ou cancelado) entre as leituras do aceite = já aceito / encerrado; "Você recusou" só com recusa dele', async () => {
    const [perdedor, vencedor] = [await novoEntregador(), await novoEntregador()];
    try {
      const { id } = await chamadoPronto();
      chamadoService.ganchosDeTeste.depoisDeLerChamado = async () => {
        chamadoService.ganchosDeTeste.depoisDeLerChamado = null;
        // O que o aceite do outro deixa gravado (commit numa conexão à parte). O aceite inteiro do
        // vencedor não serve aqui: depois do commit ele recalcula os online, inclusive a linha do
        // perdedor, travada por esta transação parada no gancho (na vida real ninguém espera).
        await prisma.chamadoEntrega.update({ where: { pedidoId: id }, data: { status: 'ACEITO', entregadorId: vencedor.id, aceitoEm: agora } });
      };
      const r = await api('POST', `/entregador/chamados/${id}/aceitar`, { token: perdedor.token });
      assert.equal(r.status, 409);
      assert.equal(r.corpo.erro.codigo, 'CHAMADO_JA_ACEITO', JSON.stringify(r.corpo));
      assert.equal(r.corpo.erro.mensagem, 'Pedido já aceito por outro entregador.');
      const c = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
      assert.equal(c.entregadorId, vencedor.id, 'um pedido, um entregador');

      // Cancelado pela loja no mesmo intervalo: encerrado.
      const outro = await chamadoPronto();
      chamadoService.ganchosDeTeste.depoisDeLerChamado = async () => {
        chamadoService.ganchosDeTeste.depoisDeLerChamado = null;
        // O que o cancelamento deixa no chamado (mesmo motivo do gancho acima).
        await prisma.chamadoEntrega.update({ where: { pedidoId: outro.id }, data: { status: 'ENCERRADO', encerradoEm: agora } });
      };
      const e = await api('POST', `/entregador/chamados/${outro.id}/aceitar`, { token: perdedor.token });
      assert.equal(e.status, 409);
      assert.equal(e.corpo.erro.codigo, 'CHAMADO_ENCERRADO', JSON.stringify(e.corpo));

      // Recusa de verdade: aí sim "Você recusou este pedido."
      const terceiro = await chamadoPronto();
      assert.equal((await api('POST', `/entregador/chamados/${terceiro.id}/recusar`, { token: perdedor.token })).status, 200);
      const rec = await api('POST', `/entregador/chamados/${terceiro.id}/aceitar`, { token: perdedor.token });
      assert.equal(rec.status, 409);
      assert.equal(rec.corpo.erro.codigo, 'CHAMADO_RECUSADO');
      assert.equal(rec.corpo.erro.mensagem, 'Você recusou este pedido.');
    } finally {
      chamadoService.ganchosDeTeste.depoisDeLerChamado = null;
    }
  });

  test('várias rodadas de corrida (5 pedidos × 6 entregadores): nenhum pedido com dois entregadores', async () => {
    const entregadores = [];
    for (let i = 0; i < 6; i++) entregadores.push(await novoEntregador());
    for (let rodada = 0; rodada < 5; rodada++) {
      const { id } = await chamadoPronto();
      const r = await Promise.all(entregadores.map((e) => api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token })));
      assert.equal(r.filter((x) => x.status === 200).length, 1);
      // O vencedor retira e entrega, e a loja dá a baixa do dinheiro (libera para a próxima rodada).
      const vencedor = entregadores[r.findIndex((x) => x.status === 200)];
      assert.equal((await api('POST', `/entregador/chamados/${id}/retirei`, { token: vencedor.token })).status, 200);
      assert.equal((await api('POST', `/entregador/chamados/${id}/entregue`, { token: vencedor.token })).status, 200);
      if (!(await prisma.caixa.findFirst({ where: { fechadoEm: null } }))) {
        await api('POST', '/equipe/caixa/abrir', { token: tk.ana, corpo: { valorInicialCentavos: 0 } });
      }
      assert.equal((await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    }
  });

  test('"Pronto" duas vezes ao mesmo tempo: um chamado só, as duas respostas 200', async () => {
    await novoEntregador();
    const c = await novoCliente();
    const r = await pedir(c);
    const id = r.corpo.pedido.id;
    const respostas = await Promise.all([1, 2, 3].map(() => api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: tk.ana })));
    assert.deepEqual(respostas.map((x) => x.status), [200, 200, 200]);
    assert.equal(await prisma.chamadoEntrega.count({ where: { pedidoId: id } }), 1);
  });

  test('aceite e cancelamento ao mesmo tempo: estado final coerente, nunca "aceito" num pedido cancelado', async () => {
    const e = await novoEntregador();
    for (let i = 0; i < 4; i++) {
      const { id } = await chamadoPronto();
      const [aceite, cancel] = await Promise.all([
        api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token }),
        api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: tk.ana }),
      ]);
      assert.equal(cancel.status, 200);
      assert.ok(aceite.status === 200 || aceite.corpo.erro.codigo === 'CHAMADO_ENCERRADO', JSON.stringify(aceite.corpo));
      assert.equal((await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } })).status, 'ENCERRADO');
    }
  });

  test('lista: só online; mais antigo primeiro com o "mais antigo"; taxa do entregador, forma e espera; nada do cliente', async () => {
    const e = await novoEntregador();
    const a = await chamadoPronto(vila);
    minutos(2);
    const b = await chamadoPronto(centro);
    minutos(1);
    const lista = (await api('GET', '/entregador/chamados', { token: e.token })).corpo;
    assert.deepEqual(lista.chamados.map((c) => c.pedidoId), [a.id, b.id]);
    const [primeiro] = lista.chamados;
    assert.equal(primeiro.maisAntigo, true);
    assert.equal(primeiro.bairroNome, 'Vila Nova');
    assert.equal(primeiro.valorEntregadorCentavos, 800);
    assert.equal(primeiro.formaPagamento, 'DINHEIRO');
    assert.equal(primeiro.esperaMs, 3 * 60_000);
    assert.ok(primeiro.loja.nome);
    assert.equal(primeiro.cliente, undefined);
    // Offline: nenhum chamado.
    await api('PUT', '/entregador/online', { token: e.token, corpo: { online: false } });
    assert.deepEqual((await api('GET', '/entregador/chamados', { token: e.token })).corpo.chamados, []);
  });

  test('regra dos 10 minutos: só o mais antigo acima de 10 min é aceito, também na API', async () => {
    const e = await novoEntregador();
    const velho = await chamadoPronto(vila);
    minutos(11);
    const novo = await chamadoPronto(centro);
    const lista = (await api('GET', '/entregador/chamados', { token: e.token })).corpo.chamados;
    assert.equal(lista.find((c) => c.pedidoId === novo.id).podeAceitar, false);
    assert.match(lista.find((c) => c.pedidoId === novo.id).motivo, /10 minutos/);
    const recusado = await api('POST', `/entregador/chamados/${novo.id}/aceitar`, { token: e.token });
    assert.equal(recusado.status, 409);
    assert.equal(recusado.corpo.erro.codigo, 'CHAMADO_MAIS_ANTIGO_PRIMEIRO');
    assert.equal((await api('POST', `/entregador/chamados/${velho.id}/aceitar`, { token: e.token })).status, 200);
  });

  test('agrupamento: depois de aceitar, só pedidos do mesmo bairro (o filtro não olha a loja), destacados', async () => {
    const e = await novoEntregador();
    const primeiro = await chamadoPronto(centro);
    assert.equal((await api('POST', `/entregador/chamados/${primeiro.id}/aceitar`, { token: e.token })).status, 200);
    const mesmo = await chamadoPronto(centro);
    const outro = await chamadoPronto(vila);
    const lista = (await api('GET', '/entregador/chamados', { token: e.token })).corpo;
    assert.deepEqual(lista.bairrosEmAndamento, ['Centro']);
    const m = lista.chamados.find((c) => c.pedidoId === mesmo.id);
    const o = lista.chamados.find((c) => c.pedidoId === outro.id);
    assert.equal(m.mesmoBairro, true);
    assert.equal(m.podeAceitar, true);
    assert.equal(o.podeAceitar, false);
    const r = await api('POST', `/entregador/chamados/${outro.id}/aceitar`, { token: e.token });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'SO_MESMO_BAIRRO');
    assert.equal((await api('POST', `/entregador/chamados/${mesmo.id}/aceitar`, { token: e.token })).status, 200);
    // Outro entregador (sem pedido em andamento) aceita o da Vila normalmente.
    const e2 = await novoEntregador();
    assert.equal((await api('POST', `/entregador/chamados/${outro.id}/aceitar`, { token: e2.token })).status, 200);
  });

  test('recusar: some só para quem recusou; recusas seguidas levam a offline (RECUSAS)', async () => {
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { recusasSeguidasMax: 2 } });
    const e = await novoEntregador();
    const outro = await novoEntregador();
    const a = await chamadoPronto();
    const r1 = await api('POST', `/entregador/chamados/${a.id}/recusar`, { token: e.token });
    assert.equal(r1.status, 200);
    assert.equal(r1.corpo.ficouOffline, false);
    assert.equal((await api('GET', '/entregador/chamados', { token: e.token })).corpo.chamados.length, 0);
    assert.equal((await api('GET', '/entregador/chamados', { token: outro.token })).corpo.chamados.length, 1);
    // Recusar de novo o mesmo não conta de novo.
    await api('POST', `/entregador/chamados/${a.id}/recusar`, { token: e.token });
    assert.equal((await prisma.entregador.findUnique({ where: { usuarioId: e.id } })).recusasSeguidas, 1);
    const b = await chamadoPronto();
    const r2 = await api('POST', `/entregador/chamados/${b.id}/recusar`, { token: e.token });
    assert.equal(r2.corpo.ficouOffline, true);
    const banco = await prisma.entregador.findUnique({ where: { usuarioId: e.id } });
    assert.equal(banco.online, false);
    assert.equal(banco.motivoOffline, 'RECUSAS');
  });

  test('todos os online recusaram: alerta CHAMADO_SEM_ACEITE na hora (uma vez); o pedido continua disponível', async () => {
    const e1 = await novoEntregador();
    const e2 = await novoEntregador();
    const { id } = await chamadoPronto();
    await api('POST', `/entregador/chamados/${id}/recusar`, { token: e1.token });
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: id } }), 0);
    await api('POST', `/entregador/chamados/${id}/recusar`, { token: e2.token });
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: id } }), 1);
    assert.equal((await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } })).status, 'DISPONIVEL');
    // Um entregador novo ainda vê e aceita.
    const e3 = await novoEntregador();
    assert.equal((await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e3.token })).status, 200);
  });

  test('tempo máximo do chamado: alerta para o ADMIN pela rotina, sem cancelar; offline por tempo sem aceitar', async () => {
    const e = await novoEntregador();
    const { id } = await chamadoPronto();
    minutos(14);
    await chamadoService.rodarRotina(agora);
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: id } }), 0);
    assert.ok((await prisma.entregador.findUnique({ where: { usuarioId: e.id } })).chamadoDisponivelDesde);
    minutos(2);
    const { derrubados } = await chamadoService.rodarRotina(agora);
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: id } }), 1);
    assert.deepEqual(derrubados, [e.id]);
    const banco = await prisma.entregador.findUnique({ where: { usuarioId: e.id } });
    assert.equal(banco.motivoOffline, 'SEM_ACEITE');
    const pedido = await prisma.pedido.findUnique({ where: { id } });
    assert.notEqual(pedido.status, 'CANCELADO');
    assert.equal((await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } })).status, 'DISPONIVEL');
    // Rodar de novo não repete o alerta.
    await chamadoService.rodarRotina(agora);
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: id } }), 1);
  });

  test('o tempo sem aceite conta só a partir de quando ficou online (não do começo do chamado)', async () => {
    await novoEntregador(); // alguém online para o pedido entrar
    const { id } = await chamadoPronto();
    minutos(12);
    const tarde = await novoEntregador();
    minutos(5);
    const { derrubados } = await chamadoService.rodarRotina(agora);
    assert.ok(!derrubados.includes(tarde.id));
    assert.ok(id);
  });

  test('sem entregadores online: app e site recusados com SEM_ENTREGADORES; retirada passa; config avisa; o PDV lança', async () => {
    const c = await novoCliente();
    const cfg = await api('GET', '/publico/config');
    assert.equal(cfg.corpo.entregadoresDisponiveis, false);
    const r = await pedir(c);
    assert.equal(r.status, 422);
    assert.equal(r.corpo.erro.codigo, 'SEM_ENTREGADORES');
    assert.match(r.corpo.erro.mensagem, /Sem entregadores disponíveis no momento/);
    const site = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: 1, formaPagamento: 'DINHEIRO' },
    });
    assert.equal(site.corpo.erro.codigo, 'SEM_ENTREGADORES');
    // Loja com retirada: pode retirar.
    await prisma.loja.update({ where: { id: 1 }, data: { aceitaRetirada: true } });
    assert.match((await pedir(c)).corpo.erro.mensagem, /retirar no balcão/);
    assert.equal((await pedir(c, { retirarNoBalcao: true })).status, 201);
    // PDV lança mesmo assim.
    const cli = await api('POST', '/equipe/clientes', {
      token: tk.ana,
      corpo: { nome: 'Lilian', telefone: '43999997777', endereco: { rua: 'Rua B', numero: '5', bairroId: centro.id } },
    });
    const pdv = await api('POST', '/equipe/pedidos', {
      token: tk.ana,
      corpo: { clienteId: cli.corpo.cliente.id, enderecoId: cli.corpo.cliente.enderecos[0].id, itens: itens(), formaPagamento: 'DINHEIRO' },
    });
    assert.equal(pdv.status, 201, JSON.stringify(pdv.corpo));
    // Alguém fica online: o aviso some e o pedido passa.
    await novoEntregador();
    assert.equal((await api('GET', '/publico/config')).corpo.entregadoresDisponiveis, true);
    assert.equal((await pedir(c)).status, 201);
    // Motoboy próprio: sempre disponível.
    await prisma.entregador.updateMany({ data: { online: false } });
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    assert.equal((await api('GET', '/publico/config')).corpo.entregadoresDisponiveis, true);
  });

  test('etapa do cliente: aguardando → em preparo → chamando → a caminho da loja; PDV vê o entregador', async () => {
    const e = await novoEntregador();
    const c = await novoCliente();
    const r = await pedir(c);
    const id = r.corpo.pedido.id;
    const etapa = async () => (await api('GET', '/cliente/pedidos', { token: c.token })).corpo.pedidos.find((p) => p.id === id).etapa;
    assert.equal(r.corpo.pedido.etapa, 'AGUARDANDO_LOJA');
    await api('PATCH', `/equipe/pedidos/${id}/status`, { token: tk.ana, corpo: { status: 'EM_PREPARO' } });
    assert.equal(await etapa(), 'EM_PREPARO');
    const pronto = await api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: tk.ana });
    assert.equal(pronto.corpo.pedido.chamado.status, 'DISPONIVEL');
    assert.equal(await etapa(), 'CHAMANDO_ENTREGADOR');
    await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token });
    assert.equal(await etapa(), 'ENTREGADOR_A_CAMINHO');
    const lista = (await api('GET', '/equipe/pedidos?status=todos', { token: tk.ana })).corpo.pedidos;
    const doPdv = lista.find((p) => p.id === id);
    assert.equal(doPdv.chamado.status, 'ACEITO');
    assert.equal(doPdv.chamado.entregador.nome, e.nome);
    assert.equal(doPdv.chamado.entregador.telefone, '43999991234');
    // O cliente não recebe os dados do entregador.
    const doCliente = (await api('GET', '/cliente/pedidos', { token: c.token })).corpo.pedidos.find((p) => p.id === id);
    assert.equal(doCliente.chamado, undefined);
    // Etapa 3: "Saiu para entrega" é o "Retirei" do entregador (o PDV não marca mais).
    const pdv = await api('PATCH', `/equipe/pedidos/${id}/status`, { token: tk.ana, corpo: { status: 'SAIU_ENTREGA' } });
    assert.equal(pdv.corpo.erro.codigo, 'SAIU_PELO_ENTREGADOR');
    await api('POST', `/entregador/chamados/${id}/retirei`, { token: e.token });
    assert.equal(await etapa(), 'SAIU_PARA_ENTREGA');
  });

  test('"Pronto": só entrega pelos entregadores do Taaki; repetir não duplica; cancelar encerra o chamado', async () => {
    const e = await novoEntregador();
    await prisma.loja.update({ where: { id: 1 }, data: { aceitaRetirada: true } });
    const c = await novoCliente();
    const retirada = await pedir(c, { retirarNoBalcao: true });
    const r = await api('PATCH', `/equipe/pedidos/${retirada.corpo.pedido.id}/pronto`, { token: tk.ana });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'SEM_ENTREGADOR_TAAKI');
    const { id } = await chamadoPronto();
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: tk.ana })).status, 200);
    assert.equal(await prisma.chamadoEntrega.count({ where: { pedidoId: id } }), 1);
    assert.equal((await api('GET', '/entregador/chamados', { token: e.token })).corpo.chamados.length, 1);
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: tk.ana })).status, 200);
    assert.equal((await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } })).status, 'ENCERRADO');
    assert.equal((await api('GET', '/entregador/chamados', { token: e.token })).corpo.chamados.length, 0);
    const aceite = await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token });
    assert.equal(aceite.corpo.erro.codigo, 'CHAMADO_ENCERRADO');
  });

  test('push: aparelho registrado recebe o chamado no canal do alarme; aceito, os outros recebem a remoção', async () => {
    const e1 = await novoEntregador();
    const e2 = await novoEntregador();
    assert.equal((await api('PUT', '/entregador/aparelho', { token: e1.token, corpo: { token: 'ExponentPushToken[aaa]', plataforma: 'android' } })).status, 204);
    await api('PUT', '/entregador/aparelho', { token: e2.token, corpo: { token: 'ExponentPushToken[bbb]', plataforma: 'android' } });
    await api('PUT', '/entregador/aparelho', { token: e2.token, corpo: { token: 'ExponentPushToken[Velho]', plataforma: 'ios' } });
    assert.equal((await api('PUT', '/entregador/aparelho', { token: e1.token, corpo: { token: 'qualquer', plataforma: 'android' } })).status, 400);
    const { id } = await chamadoPronto();
    // Espera os avisos que saem depois da resposta.
    await new Promise((r) => setTimeout(r, 100));
    const novos = enviados.filter((m) => m.data?.tipo === 'chamado');
    assert.deepEqual(novos.map((m) => m.to).sort(), ['ExponentPushToken[Velho]', 'ExponentPushToken[aaa]', 'ExponentPushToken[bbb]']);
    assert.equal(novos[0].channelId, 'chamados');
    assert.equal(novos.find((m) => m.to.includes('Velho')).sound, 'alarme_chamado.wav');
    // Token que o Expo diz não existir mais é apagado.
    assert.equal(await prisma.dispositivoPush.count({ where: { token: 'ExponentPushToken[Velho]' } }), 0);
    enviados.length = 0;
    await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e1.token });
    await new Promise((r) => setTimeout(r, 100));
    const removidos = enviados.filter((m) => m.data?.tipo === 'chamado-removido');
    assert.deepEqual(removidos.map((m) => m.to), ['ExponentPushToken[bbb]']);
    assert.equal(removidos[0].title, undefined);
    // Sair apaga o aparelho.
    assert.equal((await api('DELETE', '/entregador/aparelho', { token: e2.token, corpo: { token: 'ExponentPushToken[bbb]' } })).status, 204);
    assert.equal(await prisma.dispositivoPush.count({ where: { usuarioId: e2.id } }), 0);
  });
});
