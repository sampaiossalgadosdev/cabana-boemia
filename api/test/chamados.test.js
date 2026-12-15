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
  async function novoEntregador({ online = true, demonstracao } = {}) {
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
      ...(demonstracao !== undefined && { demonstracao }),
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
    await prisma.entregador.updateMany({ data: { online: false, motivoOffline: 'MANUAL', chamadoDisponivelDesde: null, recusasNoDia: 0 } });
    await prisma.dispositivoPush.deleteMany();
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA', aceitaRetirada: false } });
    await prisma.configuracaoPlataforma.update({
      where: { id: 1 },
      data: { recusasPorDiaMax: 5, offlineSemAceiteMin: 15, esperaChamadoMin: 15, bonusReaberturaCentavos: 50, bonusReaberturaTetoCentavos: 100 },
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
      // Auditoria: com a trava do chamado no cancelamento, aceite que venceu é visto pelo
      // cancelamento (ocorrência e aviso ao entregador), nunca os dois 200 sem o registro.
      const ocorrencias = await prisma.ocorrenciaEntrega.count({ where: { pedidoId: id, tipo: 'CANCELADO_APOS_ACEITE' } });
      assert.equal(ocorrencias, aceite.status === 200 ? 1 : 0);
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

  test('recusar: some só para quem recusou; no máximo N por dia (409 LIMITE_RECUSAS) sem ficar offline; aceitar não zera; o dia vira às 03:00', async () => {
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { recusasPorDiaMax: 2 } });
    const e = await novoEntregador();
    const outro = await novoEntregador(); // não recusa: o chamado não reabre
    const a = await chamadoPronto();
    const r1 = await api('POST', `/entregador/chamados/${a.id}/recusar`, { token: e.token });
    assert.equal(r1.status, 200);
    assert.equal(r1.corpo.ficouOffline, false);
    assert.equal(r1.corpo.entregador.recusasRestantes, 1);
    assert.equal((await api('GET', '/entregador/chamados', { token: e.token })).corpo.chamados.length, 0);
    assert.equal((await api('GET', '/entregador/chamados', { token: outro.token })).corpo.chamados.length, 1);
    // Recusar de novo o mesmo não conta de novo.
    await api('POST', `/entregador/chamados/${a.id}/recusar`, { token: e.token });
    assert.equal((await prisma.entregador.findUnique({ where: { usuarioId: e.id } })).recusasNoDia, 1);
    const b = await chamadoPronto();
    const r2 = await api('POST', `/entregador/chamados/${b.id}/recusar`, { token: e.token });
    assert.equal(r2.status, 200);
    assert.equal(r2.corpo.entregador.recusasRestantes, 0);
    assert.equal((await prisma.entregador.findUnique({ where: { usuarioId: e.id } })).online, true, 'recusar não deixa offline');
    // A 3ª: 409, nada gravado; a lista diz que não restam recusas (o app tira o botão).
    const c = await chamadoPronto();
    const r3 = await api('POST', `/entregador/chamados/${c.id}/recusar`, { token: e.token });
    assert.equal(r3.status, 409);
    assert.equal(r3.corpo.erro.codigo, 'LIMITE_RECUSAS');
    assert.equal(await prisma.recusaChamado.count({ where: { pedidoId: c.id } }), 0);
    const lista = (await api('GET', '/entregador/chamados', { token: e.token })).corpo;
    assert.equal(lista.recusasRestantes, 0);
    assert.equal(lista.recusasMax, 2);
    assert.equal((await api('GET', '/entregador/eu', { token: e.token })).corpo.entregador.recusasHoje, 2);
    // Aceitar não zera.
    assert.equal((await api('POST', `/entregador/chamados/${c.id}/aceitar`, { token: e.token })).status, 200);
    assert.equal((await api('GET', '/entregador/eu', { token: e.token })).corpo.entregador.recusasRestantes, 0);
    // Domingo 02:59 ainda é sábado; 03:00 é dia novo.
    agora = new Date('2026-11-15T02:59-03:00');
    assert.equal((await api('GET', '/entregador/eu', { token: e.token })).corpo.entregador.recusasRestantes, 0);
    agora = new Date('2026-11-15T03:00-03:00');
    assert.equal((await api('GET', '/entregador/eu', { token: e.token })).corpo.entregador.recusasRestantes, 2);
  });

  test('todos os elegíveis recusaram: o chamado reabre na hora (recusas apagadas, alarme de novo), bônus de R$ 0,50 até R$ 1,00, alerta só na 1ª', async () => {
    const e1 = await novoEntregador();
    const e2 = await novoEntregador();
    for (const e of [e1, e2]) await api('PUT', '/entregador/aparelho', { token: e.token, corpo: { token: `ExponentPushToken[r${e.id}]`, plataforma: 'android' } });
    const { id } = await chamadoPronto();
    const alertas = () => prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: id } });
    const chamado = () => prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
    const visivel = async (e) => (await api('GET', '/entregador/chamados', { token: e.token })).corpo.chamados.find((c) => c.pedidoId === id);
    const recusarTodos = async () => {
      enviados.length = 0;
      assert.equal((await api('POST', `/entregador/chamados/${id}/recusar`, { token: e1.token })).corpo.reaberto, false);
      assert.equal((await api('POST', `/entregador/chamados/${id}/recusar`, { token: e2.token })).corpo.reaberto, true);
      await new Promise((r) => setTimeout(r, 50));
    };
    assert.equal((await api('POST', `/entregador/chamados/${id}/recusar`, { token: e1.token })).status, 200);
    assert.equal(await alertas(), 0, 'um recusou: nada');
    assert.equal(await visivel(e1), undefined);
    enviados.length = 0;
    assert.equal((await api('POST', `/entregador/chamados/${id}/recusar`, { token: e2.token })).corpo.reaberto, true);
    await new Promise((r) => setTimeout(r, 50));
    // 1ª reabertura: recusas apagadas, os dois veem de novo com o bônus no valor, alarme para os dois, alerta.
    let c = await chamado();
    assert.equal(c.status, 'DISPONIVEL');
    assert.equal(c.reaberturas, 1);
    assert.equal(c.bonusCentavos, 50);
    assert.equal(await prisma.recusaChamado.count({ where: { pedidoId: id } }), 0);
    const card = await visivel(e1);
    assert.equal(card.valorEntregadorCentavos, 600 + 50);
    assert.equal(card.bonusCentavos, 50);
    assert.ok(await visivel(e2));
    const alarmes = enviados.filter((m) => m.data?.tipo === 'chamado' && m.data.pedidoId === id);
    assert.deepEqual(alarmes.map((m) => m.to).sort(), [`ExponentPushToken[r${e1.id}]`, `ExponentPushToken[r${e2.id}]`].sort());
    assert.match(alarmes[0].body, /R\$ 6,50/);
    assert.equal(await alertas(), 1);
    // 2ª: R$ 1,00 (teto). 3ª: continua reabrindo sem aumentar. O alerta não repete.
    await recusarTodos();
    c = await chamado();
    assert.deepEqual([c.reaberturas, c.bonusCentavos], [2, 100]);
    await recusarTodos();
    c = await chamado();
    assert.deepEqual([c.reaberturas, c.bonusCentavos], [3, 100]);
    assert.equal(await alertas(), 1, 'alerta só na primeira reabertura');
    // O PDV vê o bônus.
    const doPdv = (await api('GET', '/equipe/pedidos?status=todos', { token: tk.ana })).corpo.pedidos.find((p) => p.id === id);
    assert.equal(doPdv.chamado.bonusCentavos, 100);
    // Aceito e entregue: ganho = taxa + bônus (Taaki banca o bônus), no extrato e na visão do Taaki.
    const dia = (await import('../src/services/fechamentoEntregador.service.js')).diaDosEntregadores(agora);
    const visaoDoDia = async () => (await api('GET', `/plataforma/pagamentos-entregadores?dia=${dia}`, { token: tk.admin })).corpo.visaoTaaki;
    const antes = await visaoDoDia();
    assert.equal((await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e1.token })).corpo.pedido.valorEntregadorCentavos, 700);
    await api('POST', `/entregador/chamados/${id}/retirei`, { token: e1.token });
    await api('POST', `/entregador/chamados/${id}/entregue`, { token: e1.token });
    c = await chamado();
    assert.equal(c.ganhoEntregadorCentavos, 700);
    assert.equal(c.taxaPagaPeloTaakiCentavos, 100);
    const ganho = await prisma.lancamentoEntregador.findFirst({ where: { pedidoId: id, tipo: 'GANHO' } });
    assert.equal(ganho.valorCentavos, 700);
    const extrato = (await api('GET', '/entregador/extrato', { token: e1.token })).corpo;
    const linha = extrato.emAndamento.lancamentos.find((l) => l.pedido.id === id);
    assert.match(linha.motivo, /inclui bônus de R\$ 1,00/);
    assert.equal(linha.bonusCentavos, 100);
    const depois = await visaoDoDia();
    assert.equal(depois.bonusCentavos - antes.bonusCentavos, 100);
    assert.equal(depois.repassadoCentavos - antes.repassadoCentavos, 700);
    assert.equal(depois.taxasRecebidasCentavos - antes.taxasRecebidasCentavos, 600, 'a taxa recebida não muda com o bônus');
    assert.equal(depois.resultadoCentavos - antes.resultadoCentavos, -100);
  });

  test('reabertura: quem tem dinheiro pendente não conta nem recebe o alarme; duas recusas juntas reabrem uma vez; bônus configurável; ADMIN reabre sem bônus', async () => {
    const e1 = await novoEntregador();
    const e2 = await novoEntregador();
    const comDinheiro = await novoEntregador();
    await api('PUT', '/entregador/aparelho', { token: comDinheiro.token, corpo: { token: 'ExponentPushToken[din]', plataforma: 'android' } });
    await api('PUT', '/entregador/aparelho', { token: e1.token, corpo: { token: 'ExponentPushToken[livre]', plataforma: 'android' } });
    // Ele entrega um pedido em dinheiro e não leva o dinheiro à loja.
    const din = await chamadoPronto();
    for (const passo of ['aceitar', 'retirei', 'entregue']) await api('POST', `/entregador/chamados/${din.id}/${passo}`, { token: comDinheiro.token });
    enviados.length = 0;
    const { id } = await chamadoPronto();
    await new Promise((r) => setTimeout(r, 50));
    const para = enviados.filter((m) => m.data?.tipo === 'chamado' && m.data.pedidoId === id).map((m) => m.to);
    assert.deepEqual(para, ['ExponentPushToken[livre]'], 'o alarme não vai para quem não pode aceitar');
    // Os dois livres recusam ao mesmo tempo: reabre uma vez só (o com dinheiro pendente não conta).
    const respostas = await Promise.all([e1, e2].map((e) => api('POST', `/entregador/chamados/${id}/recusar`, { token: e.token })));
    assert.deepEqual(respostas.map((r) => r.status), [200, 200]);
    const c = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
    assert.deepEqual([c.reaberturas, c.bonusCentavos], [1, 50]);
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: id } }), 1);

    // Bônus zero na configuração: reabre sem bônus.
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { bonusReaberturaCentavos: 0 } });
    const sem = await chamadoPronto();
    for (const e of [e1, e2]) await api('POST', `/entregador/chamados/${sem.id}/recusar`, { token: e.token });
    const cs = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: sem.id } });
    assert.deepEqual([cs.reaberturas, cs.bonusCentavos], [1, 0]);

    // ADMIN: "Reabrir chamado" (sem bônus, sem alerta): quem recusou volta a ver.
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { bonusReaberturaCentavos: 50 } });
    const adm = await chamadoPronto();
    await api('POST', `/entregador/chamados/${adm.id}/recusar`, { token: e1.token });
    assert.equal((await api('GET', '/plataforma/entregas/esperando', { token: tk.admin })).corpo.chamados.find((x) => x.pedidoId === adm.id).recusas, 1);
    const r = await api('POST', `/plataforma/entregas/${adm.id}/reabrir`, { token: tk.admin });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual([r.corpo.reaberturas, r.corpo.bonusCentavos], [1, 0]);
    assert.ok((await api('GET', '/entregador/chamados', { token: e1.token })).corpo.chamados.some((x) => x.pedidoId === adm.id));
    assert.equal(await prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: adm.id } }), 0);
    assert.equal((await api('POST', `/plataforma/entregas/${adm.id}/reabrir`, { token: tk.ana })).status, 403);
    await api('POST', `/entregador/chamados/${adm.id}/aceitar`, { token: e1.token });
    assert.equal((await api('POST', `/plataforma/entregas/${adm.id}/reabrir`, { token: tk.admin })).corpo.erro.codigo, 'CHAMADO_JA_ACEITO');
  });

  test('entregador no meio de uma entrega não fica offline por SEM_ACEITE; a vitrine e o app continuam com entregador (era auditoria/offline-ocupado)', async () => {
    const a = await novoEntregador();
    const b = await novoEntregador();
    for (const e of [a, b]) {
      const { id } = await chamadoPronto(vila);
      assert.equal((await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token })).status, 200);
      assert.equal((await api('POST', `/entregador/chamados/${id}/retirei`, { token: e.token })).status, 200);
    }
    const novo = await chamadoPronto(centro);
    for (let m = 1; m <= 16; m++) {
      minutos(1);
      const { derrubados } = await chamadoService.rodarRotina(agora);
      assert.deepEqual(derrubados, [], `minuto ${m}`);
    }
    const estados = await prisma.entregador.findMany({ where: { usuarioId: { in: [a.id, b.id] } } });
    assert.ok(estados.every((e) => e.online && !e.chamadoDisponivelDesde), JSON.stringify(estados.map((e) => [e.online, e.motivoOffline])));
    assert.equal((await api('GET', '/publico/config')).corpo.entregadoresDisponiveis, true);
    assert.equal((await pedir(await novoCliente())).status, 201, 'o app continua aceitando pedidos com entrega');
    // Terminou a entrega: começa a contar a partir daí (e cai se continuar sem aceitar).
    const [primeiro] = await prisma.chamadoEntrega.findMany({ where: { entregadorId: a.id, status: 'ACEITO' } });
    assert.equal((await api('POST', `/entregador/chamados/${primeiro.pedidoId}/entregue`, { token: a.token })).status, 200);
    assert.equal((await api('POST', `/plataforma/entregas/${primeiro.pedidoId}/liberar-dinheiro`, { token: tk.admin })).status, 200);
    await chamadoService.rodarRotina(agora);
    const livre = await prisma.entregador.findUnique({ where: { usuarioId: a.id } });
    assert.equal(livre.chamadoDisponivelDesde?.getTime(), agora.getTime());
    minutos(15);
    const { derrubados } = await chamadoService.rodarRotina(agora);
    assert.deepEqual(derrubados, [a.id]);
    assert.ok(novo.id);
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

  test('push: aparelho registrado recebe o chamado no canal do alarme, com o tag do pedido; aceito, todos os Android recebem a remoção', async () => {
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
    // O tag acha a notificação na cortina (exibida pelo sistema, sem os dados) e o reaberto a substitui.
    assert.ok(novos.every((m) => m.tag === `chamado-${id}` && m.collapseId === `chamado-${id}`));
    assert.equal(novos.find((m) => m.to.includes('Velho')).sound, 'alarme_chamado.wav');
    // Token que o Expo diz não existir mais é apagado.
    assert.equal(await prisma.dispositivoPush.count({ where: { token: 'ExponentPushToken[Velho]' } }), 0);
    enviados.length = 0;
    await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e1.token });
    await new Promise((r) => setTimeout(r, 100));
    const removidos = enviados.filter((m) => m.data?.tipo === 'chamado-removido');
    // Também quem aceitou (o outro aparelho dele); a tela dele já apagou a do aparelho em que aceitou.
    assert.deepEqual(removidos.map((m) => m.to).sort(), ['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]']);
    assert.ok(removidos.every((m) => m.data.pedidoId === id));
    assert.equal(removidos[0].title, undefined);
    // Sair apaga o aparelho.
    assert.equal((await api('DELETE', '/entregador/aparelho', { token: e2.token, corpo: { token: 'ExponentPushToken[bbb]' } })).status, 204);
    assert.equal(await prisma.dispositivoPush.count({ where: { usuarioId: e2.id } }), 0);
  });

  test('push: entregador que fica offline (botão ou desativado) recebe a remoção de cada chamado disponível; os outros não', async () => {
    const e1 = await novoEntregador();
    const e2 = await novoEntregador();
    await api('PUT', '/entregador/aparelho', { token: e1.token, corpo: { token: 'ExponentPushToken[off1]', plataforma: 'android' } });
    await api('PUT', '/entregador/aparelho', { token: e2.token, corpo: { token: 'ExponentPushToken[off2]', plataforma: 'android' } });
    const a = await chamadoPronto();
    const b = await chamadoPronto();
    await new Promise((r) => setTimeout(r, 100));
    enviados.length = 0;
    assert.equal((await api('PUT', '/entregador/online', { token: e1.token, corpo: { online: false } })).status, 200);
    const removidos = enviados.filter((m) => m.data?.tipo === 'chamado-removido');
    assert.deepEqual(removidos.map((m) => m.to), ['ExponentPushToken[off1]', 'ExponentPushToken[off1]']);
    assert.deepEqual(removidos.map((m) => m.data.pedidoId).sort((x, y) => x - y), [a.id, b.id].sort((x, y) => x - y));
    enviados.length = 0;
    assert.equal((await api('POST', `/plataforma/entregadores/${e2.id}/desativar`, { token: tk.admin })).status, 200);
    assert.deepEqual(
      enviados.filter((m) => m.data?.tipo === 'chamado-removido').map((m) => m.to),
      ['ExponentPushToken[off2]', 'ExponentPushToken[off2]'],
    );
  });
  test('entregador de demonstração (revisores das lojas de apps): só loja escondida, fora dos disponíveis, sem o alarme de pedido real', async () => {
    const demo = await novoEntregador({ demonstracao: true });
    assert.equal((await prisma.entregador.findUnique({ where: { usuarioId: demo.id } })).demonstracao, true);
    const lista = (await api('GET', '/plataforma/entregadores', { token: tk.admin })).corpo.entregadores;
    assert.equal(lista.find((e) => e.id === demo.id).demonstracao, true);
    await api('PUT', '/entregador/aparelho', { token: demo.token, corpo: { token: 'ExponentPushToken[demo]', plataforma: 'android' } });

    // Só o de demonstração online: a loja PLATAFORMA continua "sem entregadores" e o pedido do app não sai.
    assert.equal((await api('GET', '/publico/config')).corpo.entregadoresDisponiveis, false);
    const semEntregador = await pedir(await novoCliente());
    assert.equal(semEntregador.status, 422);
    assert.equal(semEntregador.corpo.erro.codigo, 'SEM_ENTREGADORES');

    // Com um entregador de verdade: o pedido real não chega ao de demonstração (lista, aceite, recusa, push).
    const real = await novoEntregador();
    await api('PUT', '/entregador/aparelho', { token: real.token, corpo: { token: 'ExponentPushToken[real]', plataforma: 'android' } });
    const { id } = await chamadoPronto();
    await new Promise((r) => setTimeout(r, 100));
    const alarmes = enviados.filter((m) => m.data?.tipo === 'chamado').map((m) => m.to);
    assert.deepEqual(alarmes, ['ExponentPushToken[real]']);
    assert.equal((await api('GET', '/entregador/chamados', { token: demo.token })).corpo.chamados.length, 0);
    assert.equal((await api('GET', '/entregador/chamados', { token: real.token })).corpo.chamados.length, 1);
    const aceite = await api('POST', `/entregador/chamados/${id}/aceitar`, { token: demo.token });
    assert.equal(aceite.status, 409);
    assert.equal((await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } })).status, 'DISPONIVEL');
    assert.equal((await api('POST', `/entregador/chamados/${id}/recusar`, { token: demo.token })).status, 404);
    assert.equal(await prisma.recusaChamado.count({ where: { entregadorId: demo.id } }), 0);

    // O pedido real esperando não derruba o de demonstração por falta de aceite (ele não o vê).
    minutos(16);
    await chamadoService.rodarRotina(agora);
    assert.equal((await prisma.entregador.findUnique({ where: { usuarioId: demo.id } })).online, true);

    // Loja escondida (a de demonstração): ele vê e aceita.
    // (o real caiu por falta de aceite; o de demonstração não conta como disponível para o pedido sair;
    // o pedido real anterior é da mesma loja de teste e sai antes de ela virar escondida)
    await prisma.chamadoEntrega.update({ where: { pedidoId: id }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    await prisma.loja.update({ where: { id: 1 }, data: { oculta: true } });
    assert.equal((await api('PUT', '/entregador/online', { token: real.token, corpo: { online: true } })).status, 200);
    try {
      const oculto = await chamadoPronto();
      const meus = (await api('GET', '/entregador/chamados', { token: demo.token })).corpo.chamados;
      assert.deepEqual(meus.map((c) => c.pedidoId), [oculto.id]);
      assert.equal(meus[0].loja.oculta, undefined, 'a marca da loja não sai na resposta');
      assert.equal((await api('POST', `/entregador/chamados/${oculto.id}/aceitar`, { token: demo.token })).status, 200);
    } finally {
      await prisma.loja.update({ where: { id: 1 }, data: { oculta: false } });
    }
  });
});
