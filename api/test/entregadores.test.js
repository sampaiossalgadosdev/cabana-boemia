import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki, entregadorOnline } from './helpers/banco.js';

/**
 * Entregadores do Taaki, Etapa 1 (base): cadastro pelo ADMIN, login e perfil no app, online/offline
 * com as regras automáticas, configurações da plataforma, tabela de bairros do Taaki (taxa e split),
 * retirada no balcão no app/site e complemento/referência obrigatórios no endereço do cliente.
 */
describe('entregadores do Taaki (Etapa 1: base)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = new Date('2026-11-14T20:00-03:00'); // sábado, turno Lanches aberto
  let produto;
  let centro;
  let vila;
  let entregadorService;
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

  let seq = 0;
  const dadosEntregador = (extra = {}) => ({
    nome: 'Marcos Entregador',
    email: `entregador${++seq}@teste.test`,
    senha: 'senha-do-marcos',
    telefone: '(43) 99999-1234',
    chavePix: 'marcos@pix.test',
    dataNascimento: '1995-03-10',
    cnhCategoria: 'AB',
    cnhPrimeiraHabilitacao: '2015-06-01',
    cursoMotofrete: true,
    colete: true,
    ...extra,
  });

  /** Cria pelo ADMIN e entra no app: `{ id, token, refreshToken, email, senha }`. */
  async function novoEntregador(extra = {}) {
    const dados = dadosEntregador(extra);
    const r = await api('POST', '/plataforma/entregadores', { token: tk.admin, corpo: dados });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const l = await login(dados.email, dados.senha);
    assert.equal(l.status, 200, JSON.stringify(l.corpo));
    return { id: r.corpo.entregador.id, token: l.corpo.accessToken, refreshToken: l.corpo.refreshToken, ...dados };
  }

  async function novoCliente({ completo = true } = {}) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const cliente = await prisma.cliente.create({ data: { nome: `Cliente ${++seq}`, email: `c${seq}@teste.test`, telefone: '43999990001' } });
    const endereco = await prisma.endereco.create({
      data: {
        clienteId: cliente.id,
        rua: 'Rua A',
        numero: '10',
        bairroId: centro.id,
        principal: true,
        ...(completo ? { complemento: 'Casa verde', referencia: 'Perto da igreja' } : {}),
      },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const itens = () => [{ produtoId: produto.id, quantidade: 1 }];

  /** Pedido do cliente com o total da prévia (o que o app faz). */
  async function pedir(c, extra = {}) {
    const entrega = extra.retirarNoBalcao ? { retirarNoBalcao: true } : { enderecoId: extra.enderecoId ?? c.endereco.id };
    const p = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), origem: 'APP', ...entrega } });
    if (p.status !== 200) return p;
    const corpo = { itens: itens(), totalEsperadoCentavos: p.corpo.previa.totalCentavos, origem: 'APP', formaPagamento: 'DINHEIRO', ...entrega };
    return api('POST', '/cliente/pedidos', { token: c.token, corpo });
  }

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    await entregadorOnline(prisma);
    const { criarApp } = await import('../src/app.js');
    entregadorService = await import('../src/services/entregador.service.js');
    const usuarios = await import('../src/services/usuario.service.js');
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@teste.test', senha: 'senha-do-dono' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@teste.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@teste.test');
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@teste.test', senha: 'senha-da-ana' });
    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer' } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 500 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    vila = await criarBairro(prisma, { nome: 'Vila Nova', taxaCentavos: 700 });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.dono = (await login('dono@teste.test', 'senha-do-dono')).corpo.accessToken;
    tk.admin = (await login('admin@teste.test', 'senha-do-admin')).corpo.accessToken;
    tk.ana = (await login('ana@teste.test', 'senha-da-ana')).corpo.accessToken;
  });

  beforeEach(async () => {
    agora = new Date('2026-11-14T20:00-03:00');
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO', aceitaRetirada: false } });
    await prisma.configuracaoPlataforma.update({
      where: { id: 1 },
      data: { percentualEntregador: 100, recusasPorDiaMax: 5, offlineSemAceiteMin: 15, taxaTaakiPadraoCentavos: null },
    });
  });

  after(async () => {
    await new Promise((resolve) => (servidor ? servidor.close(resolve) : resolve()));
    await prisma?.$disconnect();
  });

  // ───────── Cadastro (ADMIN) ─────────

  test('ADMIN cria o entregador (sem loja), com os avisos da lei sem bloquear; DONO = 403; e-mail repetido = 409', async () => {
    const r = await api('POST', '/plataforma/entregadores', {
      token: tk.admin,
      corpo: dadosEntregador({ dataNascimento: '2006-01-01', cnhCategoria: 'B', cursoMotofrete: false, colete: false }),
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const e = r.corpo.entregador;
    assert.equal(e.telefone, '43999991234');
    assert.equal(e.ativo, true);
    assert.equal(e.online, false);
    assert.deepEqual(e.avisos, ['Menos de 21 anos', 'CNH sem a categoria A', 'Sem o curso de motofrete', 'Sem o colete']);
    const u = await prisma.usuario.findUnique({ where: { id: e.id } });
    assert.equal(u.papel, 'ENTREGADOR');
    assert.equal(u.lojaId, null);

    const ok = await api('POST', '/plataforma/entregadores', { token: tk.admin, corpo: dadosEntregador() });
    assert.deepEqual(ok.corpo.entregador.avisos, []);
    assert.equal((await api('POST', '/plataforma/entregadores', { token: tk.admin, corpo: dadosEntregador({ email: e.email }) })).status, 409);
    assert.equal((await api('POST', '/plataforma/entregadores', { token: tk.dono, corpo: dadosEntregador() })).status, 403);
    assert.equal((await api('GET', '/plataforma/entregadores', { token: tk.dono })).status, 403);
    const invalido = await api('POST', '/plataforma/entregadores', { token: tk.admin, corpo: dadosEntregador({ cnhCategoria: 'Z', dataNascimento: '1995-02-30' }) });
    assert.equal(invalido.status, 400);
    assert.deepEqual(invalido.corpo.erro.detalhes.map((d) => d.campo).sort(), ['cnhCategoria', 'dataNascimento']);

    const lista = (await api('GET', '/plataforma/entregadores', { token: tk.admin })).corpo.entregadores;
    assert.ok(lista.some((x) => x.id === e.id));
    const editado = await api('PATCH', `/plataforma/entregadores/${e.id}`, { token: tk.admin, corpo: { cnhCategoria: 'AB', chavePix: 'outra@pix' } });
    assert.equal(editado.status, 200);
    assert.equal(editado.corpo.entregador.chavePix, 'outra@pix');
    assert.deepEqual(editado.corpo.entregador.avisos, ['Menos de 21 anos', 'Sem o curso de motofrete', 'Sem o colete']);
  });

  // ───────── Login e perfil ─────────

  test('login: entregador entra com papel ENTREGADOR e só na área dele; cliente e equipe não entram nela', async () => {
    const e = await novoEntregador();
    const eu = await api('GET', '/entregador/eu', { token: e.token });
    assert.equal(eu.status, 200);
    assert.equal(eu.corpo.entregador.nome, 'Marcos Entregador');
    assert.equal(eu.corpo.entregador.online, false);
    const me = await api('GET', '/auth/me', { token: e.token });
    assert.equal(me.corpo.usuario.papel, 'ENTREGADOR');
    assert.equal(me.corpo.usuario.loja, null);
    // O entregador não entra na equipe, na retaguarda nem na plataforma.
    assert.equal((await api('GET', '/equipe/pedidos', { token: e.token })).status, 403);
    assert.equal((await api('GET', '/retaguarda/config', { token: e.token })).status, 403);
    assert.equal((await api('GET', '/plataforma/lojas', { token: e.token })).status, 403);
    // Cliente (outro segredo e audience) e atendente não entram na área do entregador.
    const c = await novoCliente();
    assert.equal((await api('GET', '/entregador/eu', { token: c.token })).status, 401);
    assert.equal((await api('GET', '/entregador/eu', { token: tk.ana })).status, 403);
    assert.equal((await api('GET', '/cliente/me', { token: e.token })).status, 401);
  });

  test('entregador desativado: login recusado, token aberto cai, refresh não renova; reativado entra de novo', async () => {
    const e = await novoEntregador();
    const d = await api('POST', `/plataforma/entregadores/${e.id}/desativar`, { token: tk.admin });
    assert.equal(d.status, 200);
    assert.equal(d.corpo.entregador.ativo, false);
    const l = await login(e.email, e.senha);
    assert.equal(l.status, 403);
    assert.equal(l.corpo.erro.codigo, 'USUARIO_INATIVO');
    assert.match(l.corpo.erro.mensagem, /Fale com o Taaki/);
    assert.equal((await api('GET', '/entregador/eu', { token: e.token })).status, 401);
    assert.equal((await api('POST', '/auth/refresh', { corpo: { refreshToken: e.refreshToken } })).status, 401);
    assert.equal((await api('POST', `/plataforma/entregadores/${e.id}/reativar`, { token: tk.admin })).status, 200);
    assert.equal((await login(e.email, e.senha)).status, 200);
  });

  test('desativar quem está online deixa offline (sem motivo) e grava no histórico', async () => {
    const e = await novoEntregador();
    await api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } });
    await api('POST', `/plataforma/entregadores/${e.id}/desativar`, { token: tk.admin });
    const banco = await prisma.entregador.findUnique({ where: { usuarioId: e.id } });
    assert.equal(banco.online, false);
    assert.equal(banco.motivoOffline, null);
    const hist = await prisma.historicoEstadoEntregador.findMany({ where: { entregadorId: e.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(hist.map((h) => h.online), [true, false]);
  });

  test('redefinir acesso: senha nova pelo ADMIN, a antiga não entra e as sessões caem', async () => {
    const e = await novoEntregador();
    assert.equal((await api('PUT', `/plataforma/entregadores/${e.id}/senha`, { token: tk.admin, corpo: { senha: 'curta' } })).status, 400);
    assert.equal((await api('PUT', `/plataforma/entregadores/${e.id}/senha`, { token: tk.admin, corpo: { senha: 'senha-nova-123' } })).status, 204);
    assert.equal((await login(e.email, e.senha)).status, 401);
    assert.equal((await login(e.email, 'senha-nova-123')).status, 200);
    assert.equal((await api('POST', '/auth/refresh', { corpo: { refreshToken: e.refreshToken } })).status, 401);
    assert.equal((await api('PUT', '/plataforma/entregadores/999999/senha', { token: tk.admin, corpo: { senha: 'senha-nova-123' } })).status, 404);
  });

  test('sem sessão = offline (sem motivo, com histórico): redefinir acesso, sair do app e sair de todos os aparelhos; a contagem de disponíveis cai', async () => {
    const { contarDisponiveis } = await import('../src/services/entregador.service.js');
    const ficarOnline = async (e) => {
      assert.equal((await api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } })).corpo.entregador.online, true);
    };
    const conferirOffline = async (e, caso) => {
      const banco = await prisma.entregador.findUnique({ where: { usuarioId: e.id } });
      assert.equal(banco.online, false, caso);
      assert.equal(banco.motivoOffline, null, caso);
      const ultimo = await prisma.historicoEstadoEntregador.findFirst({ where: { entregadorId: e.id }, orderBy: { id: 'desc' } });
      assert.deepEqual([ultimo.online, ultimo.motivo], [false, null], caso);
    };

    const a = await novoEntregador();
    await ficarOnline(a);
    const antes = await contarDisponiveis();
    assert.equal((await api('PUT', `/plataforma/entregadores/${a.id}/senha`, { token: tk.admin, corpo: { senha: 'senha-nova-123' } })).status, 204);
    await conferirOffline(a, 'redefinir acesso');
    assert.equal(await contarDisponiveis(), antes - 1, 'a loja deixa de contar com ele');

    const b = await novoEntregador();
    await ficarOnline(b);
    assert.equal((await api('POST', '/auth/logout', { corpo: { refreshToken: b.refreshToken } })).status, 204);
    await conferirOffline(b, 'sair do app');
    // Repetir o logout (token já revogado) não grava nada de novo.
    const hist = await prisma.historicoEstadoEntregador.count({ where: { entregadorId: b.id } });
    assert.equal((await api('POST', '/auth/logout', { corpo: { refreshToken: b.refreshToken } })).status, 204);
    assert.equal(await prisma.historicoEstadoEntregador.count({ where: { entregadorId: b.id } }), hist);

    const c = await novoEntregador();
    await ficarOnline(c);
    assert.equal((await api('POST', '/auth/sair-de-todos', { token: c.token })).status, 204);
    await conferirOffline(c, 'sair de todos os aparelhos');
  });

  // ───────── Online / offline ─────────

  test('online/offline pelo botão: estado e horário no servidor, offline manual com motivo MANUAL, histórico', async () => {
    const e = await novoEntregador();
    const on = await api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } });
    assert.equal(on.status, 200);
    assert.equal(on.corpo.entregador.online, true);
    assert.equal(new Date(on.corpo.entregador.estadoEm).getTime(), agora.getTime());
    agora = new Date(agora.getTime() + 60_000);
    // Repetir o mesmo estado não grava de novo.
    await api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } });
    const off = await api('PUT', '/entregador/online', { token: e.token, corpo: { online: false } });
    assert.equal(off.corpo.entregador.online, false);
    assert.equal(off.corpo.entregador.motivoOffline, 'MANUAL');
    assert.equal(off.corpo.entregador.textoMotivo, null, 'offline manual não mostra motivo');
    const hist = await prisma.historicoEstadoEntregador.findMany({ where: { entregadorId: e.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(hist.map((h) => [h.online, h.motivo]), [[true, null], [false, 'MANUAL']]);
    assert.equal((await api('PUT', '/entregador/online', { token: e.token, corpo: { online: 'sim' } })).status, 400);
  });

  // Recusas por dia (auditoria de 05/12/2026): testadas com chamados de verdade em
  // test/chamados.test.js ("recusar: no máximo N por dia...").

  test('sem aceite: passou o tempo com chamado disponível = offline SEM_ACEITE; aceitar antes não derruba', async () => {
    const a = await novoEntregador();
    const b = await novoEntregador();
    for (const e of [a, b]) await api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } });
    const desde = agora;
    await entregadorService.marcarChamadoDisponivel(a.id, desde);
    await entregadorService.marcarChamadoDisponivel(b.id, desde);
    // Marcar de novo não reinicia a contagem.
    await entregadorService.marcarChamadoDisponivel(a.id, new Date(desde.getTime() + 5 * 60_000));
    assert.deepEqual(await entregadorService.verificarSemAceite(new Date(desde.getTime() + 14 * 60_000 + 59_000)), []);
    await entregadorService.registrarAceite(b.id, new Date(desde.getTime() + 10 * 60_000));
    assert.deepEqual(await entregadorService.verificarSemAceite(new Date(desde.getTime() + 15 * 60_000)), [a.id]);
    const ea = (await api('GET', '/entregador/eu', { token: a.token })).corpo.entregador;
    assert.equal(ea.online, false);
    assert.equal(ea.motivoOffline, 'SEM_ACEITE');
    assert.match(ea.textoMotivo, /15 minutos sem aceitar/);
    assert.equal((await api('GET', '/entregador/eu', { token: b.token })).corpo.entregador.online, true);
    // Offline não recebe "chamado disponível".
    await entregadorService.marcarChamadoDisponivel(a.id, agora);
    assert.equal((await prisma.entregador.findUnique({ where: { usuarioId: a.id } })).chamadoDisponivelDesde, null);
  });

  // ───────── Configurações da plataforma ─────────

  test('configurações globais: padrões, alterar parcial, faixas conferidas; só o ADMIN', async () => {
    await prisma.configuracaoPlataforma.update({
      where: { id: 1 },
      data: { esperaChamadoMin: 15, offlineSemAceiteMin: 15, recusasPorDiaMax: 5, esperaClienteNaoAtendeuMin: 5, percentualEntregador: 100, bonusReaberturaCentavos: 50, bonusReaberturaTetoCentavos: 100 },
    });
    const g = await api('GET', '/plataforma/configuracoes', { token: tk.admin });
    assert.deepEqual(g.corpo.configuracao, {
      esperaChamadoMin: 15,
      offlineSemAceiteMin: 15,
      recusasPorDiaMax: 5,
      // Chamado recusado por todos reabre com bônus (auditoria): R$ 0,50 por vez, até R$ 1,00.
      bonusReaberturaCentavos: 50,
      bonusReaberturaTetoCentavos: 100,
      esperaClienteNaoAtendeuMin: 5,
      percentualEntregador: 100,
      // Verificação por SMS: nasce desligado (decisão do dono).
      exigirTelefoneVerificado: false,
      // Anúncio em tela cheia depois do pedido: X libera em 3 s.
      anuncioTelaCheiaSegundos: 3,
    });
    const p = await api('PUT', '/plataforma/configuracoes', { token: tk.admin, corpo: { esperaChamadoMin: 20, percentualEntregador: 90 } });
    assert.equal(p.corpo.configuracao.esperaChamadoMin, 20);
    assert.equal(p.corpo.configuracao.percentualEntregador, 90);
    assert.equal(p.corpo.configuracao.recusasPorDiaMax, 5);
    for (const corpo of [{ percentualEntregador: 101 }, { recusasPorDiaMax: 0 }, { bonusReaberturaCentavos: 1001 }, { bonusReaberturaTetoCentavos: -1 }, { offlineSemAceiteMin: 1.5 }, { exigirTelefoneVerificado: 'sim' }, { anuncioTelaCheiaSegundos: 0 }, { anuncioTelaCheiaSegundos: 16 }, {}]) {
      assert.equal((await api('PUT', '/plataforma/configuracoes', { token: tk.admin, corpo })).status, 400, JSON.stringify(corpo));
    }
    assert.equal((await api('GET', '/plataforma/configuracoes', { token: tk.dono })).status, 403);
    // O banco também recusa fora da faixa.
    await assert.rejects(prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { percentualEntregador: 150 } }));
  });

  // ───────── Tabela de bairros do Taaki ─────────

  test('taxa: loja com entregador do Taaki usa a tabela do Taaki; a loja com motoboy próprio usa a dela', async () => {
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 300 });
    const c = await novoCliente();
    // Motoboy próprio: a área da loja (R$ 5,00, origem nula no pedido).
    const proprio = await pedir(c);
    assert.equal(proprio.status, 201, JSON.stringify(proprio.corpo));
    const p1 = await prisma.pedido.findUnique({ where: { id: proprio.corpo.pedido.id } });
    assert.equal(p1.taxaEntregaCentavos, 500);
    assert.equal(p1.origemTaxaEntrega, null);

    // Entregador do Taaki: a tabela do Taaki (R$ 3,00) no app, no site e no PDV.
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA' } });
    const app = await pedir(c);
    assert.equal(app.status, 201, JSON.stringify(app.corpo));
    const p2 = await prisma.pedido.findUnique({ where: { id: app.corpo.pedido.id } });
    assert.equal(p2.taxaEntregaCentavos, 300);
    assert.equal(p2.origemTaxaEntrega, 'TABELA_TAAKI');
    const cli = await api('POST', '/equipe/clientes', {
      token: tk.ana,
      corpo: { nome: 'Lilian', telefone: '43999997777', endereco: { rua: 'Rua B', numero: '5', bairroId: centro.id } },
    });
    const pdv = await api('POST', '/equipe/pedidos', {
      token: tk.ana,
      corpo: { clienteId: cli.corpo.cliente.id, enderecoId: cli.corpo.cliente.enderecos[0].id, itens: itens(), formaPagamento: 'DINHEIRO' },
    });
    assert.equal(pdv.status, 201, JSON.stringify(pdv.corpo));
    assert.equal(pdv.corpo.pedido.taxaEntregaCentavos, 300);

    // Bairro na área da loja mas fora da tabela do Taaki: não entrega.
    const naVila = await prisma.endereco.create({
      data: { clienteId: c.cliente.id, rua: 'Rua C', numero: '1', complemento: 'Casa 1', referencia: 'Perto da praça', bairroId: vila.id },
    });
    const fora = await pedir(c, { enderecoId: naVila.id });
    assert.equal(fora.status, 422);
    assert.equal(fora.corpo.erro.codigo, 'BAIRRO_FORA_DA_AREA');
    // Linha desativada na tabela = também fora.
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 300, ativo: false });
    assert.equal((await pedir(c)).corpo.erro.codigo, 'BAIRRO_FORA_DA_AREA');
  });

  test('pino do cliente opcional na loja PLATAFORMA: app e site sem pino passam; com os dois pinos grava a distância', async () => {
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 300 });
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA', latitude: null, longitude: null } });
    const c = await novoCliente();
    // App sem pino (nem da loja nem do cliente).
    const app = await pedir(c);
    assert.equal(app.status, 201, JSON.stringify(app.corpo));
    let banco = await prisma.pedido.findUnique({ where: { id: app.corpo.pedido.id } });
    assert.equal(banco.latitudeEntrega, null);
    assert.equal(banco.distanciaMetros, null);
    // Site (sem origem) sem pino.
    const site = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), enderecoId: c.endereco.id, totalEsperadoCentavos: app.corpo.pedido.totalCentavos, formaPagamento: 'DINHEIRO' },
    });
    assert.equal(site.status, 201, JSON.stringify(site.corpo));
    assert.equal(site.corpo.pedido.taxaEntregaCentavos, 300);
    // Com o pino da loja e o do cliente: a distância fica gravada (estimada, sem Google no teste).
    await prisma.loja.update({ where: { id: 1 }, data: { latitude: -23.3049, longitude: -50.3133 } });
    await prisma.endereco.update({ where: { id: c.endereco.id }, data: { latitude: -23.31, longitude: -50.32 } });
    const comPino = await pedir(c);
    assert.equal(comPino.status, 201, JSON.stringify(comPino.corpo));
    banco = await prisma.pedido.findUnique({ where: { id: comPino.corpo.pedido.id } });
    assert.equal(banco.latitudeEntrega, -23.31);
    assert.ok(banco.distanciaMetros > 0);
    await prisma.loja.update({ where: { id: 1 }, data: { latitude: null, longitude: null } });
  });

  test('tabela do Taaki nas listas: vitrine/app, endereços, PDV e a retaguarda do dono (só leitura)', async () => {
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 300 });
    await prisma.taxaBairroTaaki.deleteMany({ where: { bairroId: vila.id } });
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA' } });
    const slug = (await prisma.loja.findUnique({ where: { id: 1 } })).slug;
    const sedeId = (await prisma.cidade.findFirst({ where: { sede: true } })).id;
    const linhaCentro = { id: centro.id, nome: 'Centro', taxaCentavos: 300, bairro: 'Centro', cidadeId: sedeId, cidade: 'Abatiá' };
    assert.deepEqual((await api('GET', `/publico/lojas/${slug}/bairros`)).corpo.bairros, [linhaCentro]);
    assert.deepEqual((await api('GET', '/equipe/bairros', { token: tk.ana })).corpo.bairros, [linhaCentro]);
    const c = await novoCliente();
    const [end] = (await api('GET', `/cliente/enderecos?lojaSlug=${slug}`, { token: c.token })).corpo.enderecos;
    assert.deepEqual(end.bairro, { id: centro.id, nome: 'Centro', taxaCentavos: 300, ativo: true, bairro: 'Centro', cidadeId: sedeId, cidade: 'Abatiá' });
    const dono = await api('GET', '/retaguarda/bairros', { token: tk.dono });
    assert.equal(dono.corpo.tabelaDoTaaki, true);
    assert.deepEqual(dono.corpo.bairros.map((b) => [b.nome, b.taxaCentavos]), [['Centro', 300]]);
    const muda = await api('PATCH', `/retaguarda/bairros/${centro.id}`, { token: tk.dono, corpo: { taxaCentavos: 100 } });
    assert.equal(muda.status, 409);
    assert.equal(muda.corpo.erro.codigo, 'TABELA_DO_TAAKI');
    // Loja com motoboy próprio: a taxa dela, editável.
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    const proprio = await api('GET', '/retaguarda/bairros', { token: tk.dono });
    assert.equal(proprio.corpo.tabelaDoTaaki, false);
    assert.equal(proprio.corpo.bairros.length, 2);
  });

  test('ADMIN mantém a tabela do Taaki: listar com todos os bairros, pôr, mudar a taxa e desativar; DONO = 403', async () => {
    await prisma.taxaBairroTaaki.deleteMany({});
    const doTaaki = (await api('GET', '/plataforma/bairros-taaki', { token: tk.admin })).corpo;
    const lista = doTaaki.cidades.flatMap((c) => c.bairros);
    assert.ok(lista.length > 0 && lista.every((b) => b.naTabela === false && b.taxaCentavos === null));
    assert.equal((await api('PUT', `/plataforma/bairros-taaki/${vila.id}`, { token: tk.admin, corpo: { ativo: true } })).status, 400, 'primeira vez exige a taxa');
    const pos = await api('PUT', `/plataforma/bairros-taaki/${vila.id}`, { token: tk.admin, corpo: { taxaCentavos: 500 } });
    assert.equal(pos.status, 200);
    const { cidadeId, ...linha } = pos.corpo.bairro;
    assert.ok(Number.isInteger(cidadeId));
    assert.deepEqual(linha, { id: vila.id, nome: 'Vila Nova', ativoNaCidade: true, naTabela: true, taxaCentavos: 500, ativo: true, taxaVigenteCentavos: 500 });
    const off = await api('PUT', `/plataforma/bairros-taaki/${vila.id}`, { token: tk.admin, corpo: { ativo: false } });
    assert.equal(off.corpo.bairro.taxaCentavos, 500);
    assert.equal(off.corpo.bairro.ativo, false);
    assert.equal((await api('PUT', `/plataforma/bairros-taaki/${vila.id}`, { token: tk.admin, corpo: { taxaCentavos: -1 } })).status, 400);
    assert.equal((await api('PUT', '/plataforma/bairros-taaki/999999', { token: tk.admin, corpo: { taxaCentavos: 100 } })).status, 404);
    assert.equal((await api('GET', '/plataforma/bairros-taaki', { token: tk.dono })).status, 403);
  });

  test('tabela do Taaki por cidade: padrão + exceções; outra cidade só ligada pela loja; local de loja fica de fora', async () => {
    await prisma.taxaBairroTaaki.deleteMany({});
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA' } });
    const slug = (await prisma.loja.findUnique({ where: { id: 1 } })).slug;
    const sede = await prisma.cidade.findFirst({ where: { sede: true } });
    const local = await prisma.bairro.create({ data: { nome: 'Sítio do Dono', lojaId: 1, cidadeId: sede.id } });
    const cidade = (await api('POST', '/plataforma/cidades', { token: tk.admin, corpo: { nome: 'Ribeirão Teste' } })).corpo.cidade;
    const ribeirao = (await api('POST', '/plataforma/bairros', { token: tk.admin, corpo: { nome: 'Centro', cidadeId: cidade.id } })).corpo.bairro;
    assert.equal(ribeirao.rotulo, 'Centro · Ribeirão Teste');
    const ids = (lista) => Object.fromEntries(lista.map((b) => [b.id, b.taxaCentavos]));
    const publica = async () => ids((await api('GET', `/publico/lojas/${slug}/bairros`)).corpo.bairros);

    // Sem padrão e sem exceção: o Taaki não entrega em lugar nenhum.
    assert.deepEqual(await publica(), {});

    // Padrão R$ 3 na sede e a Vila Nova como exceção a R$ 5.
    assert.equal((await api('PUT', '/plataforma/bairros-taaki/padrao', { token: tk.dono, corpo: { taxaCentavos: 300 } })).status, 403);
    assert.equal((await api('PUT', '/plataforma/bairros-taaki/padrao', { token: tk.admin, corpo: { taxaCentavos: -1 } })).status, 400);
    const padrao = await api('PUT', '/plataforma/bairros-taaki/padrao', { token: tk.admin, corpo: { taxaCentavos: 300 } });
    assert.equal(padrao.status, 200, JSON.stringify(padrao.corpo));
    assert.equal(padrao.corpo.cidades.find((c) => c.sede).padraoCentavos, 300);
    assert.equal((await api('PUT', `/plataforma/bairros-taaki/${vila.id}`, { token: tk.admin, corpo: { taxaCentavos: 500 } })).status, 200);
    // Outra cidade com padrão próprio: só entra depois que a loja liga a cidade.
    await api('PUT', '/plataforma/bairros-taaki/padrao', { token: tk.admin, corpo: { cidadeId: cidade.id, taxaCentavos: 2000 } });
    let lista = await publica();
    assert.equal(lista[centro.id], 300);
    assert.equal(lista[vila.id], 500);
    assert.equal(lista[local.id], undefined, 'local de loja nunca entra na tabela do Taaki');
    assert.equal(lista[ribeirao.id], undefined, 'outra cidade só ligada pela loja');
    const ligou = await api('PUT', `/retaguarda/bairros/cidades/${cidade.id}`, { token: tk.dono, corpo: { ligada: true } });
    assert.equal(ligou.status, 200, JSON.stringify(ligou.corpo));
    lista = await publica();
    assert.equal(lista[ribeirao.id], 2000);
    assert.deepEqual(ids((await api('GET', '/equipe/bairros', { token: tk.ana })).corpo.bairros), lista, 'o PDV vê o mesmo');

    // Endereço do cliente e o pedido com a taxa padrão.
    const c = await novoCliente();
    const [end] = (await api('GET', `/cliente/enderecos?lojaSlug=${slug}`, { token: c.token })).corpo.enderecos;
    assert.deepEqual(end.bairro, { id: centro.id, nome: 'Centro', taxaCentavos: 300, ativo: true, bairro: 'Centro', cidadeId: sede.id, cidade: 'Abatiá' });
    const r = await pedir(c);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const pedido = await prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id } });
    assert.equal(pedido.taxaEntregaCentavos, 300);
    assert.equal(pedido.origemTaxaEntrega, 'TABELA_TAAKI');
    assert.equal(pedido.bairroId, centro.id);

    // Lista do ADMIN: os bairros por cidade (sem os locais), com a taxa que vale.
    const admin = (await api('GET', '/plataforma/bairros-taaki', { token: tk.admin })).corpo;
    const doAdmin = Object.fromEntries(admin.cidades.flatMap((x) => x.bairros).map((b) => [b.id, b]));
    assert.equal(doAdmin[local.id], undefined);
    assert.equal(doAdmin[centro.id].naTabela, false);
    assert.equal(doAdmin[centro.id].taxaVigenteCentavos, 300);
    assert.equal(doAdmin[vila.id].taxaVigenteCentavos, 500);
    assert.equal(doAdmin[ribeirao.id].taxaVigenteCentavos, 2000);
    const noLocal = await api('PUT', `/plataforma/bairros-taaki/${local.id}`, { token: tk.admin, corpo: { taxaCentavos: 100 } });
    assert.equal(noLocal.status, 422);
    assert.equal(noLocal.corpo.erro.codigo, 'BAIRRO_INVALIDO');

    // Exceção inativa = o Taaki não entrega lá; tirar a exceção = volta ao padrão.
    await api('PUT', `/plataforma/bairros-taaki/${vila.id}`, { token: tk.admin, corpo: { ativo: false } });
    assert.equal((await publica())[vila.id], undefined);
    const tirada = await api('DELETE', `/plataforma/bairros-taaki/${vila.id}`, { token: tk.admin });
    assert.equal(tirada.status, 200);
    assert.equal(tirada.corpo.bairro.naTabela, false);
    assert.equal((await publica())[vila.id], 300);

    // Sem padrão na sede: só as exceções (e a outra cidade, com o padrão dela).
    await api('PUT', `/plataforma/bairros-taaki/${centro.id}`, { token: tk.admin, corpo: { taxaCentavos: 350 } });
    await api('PUT', '/plataforma/bairros-taaki/padrao', { token: tk.admin, corpo: { taxaCentavos: null } });
    lista = await publica();
    assert.deepEqual(lista, { [centro.id]: 350, [ribeirao.id]: 2000 });

    // Loja com motoboy próprio: a taxa dela onde tem; sem ela, a do Taaki (a Vila, sem valor nenhum, fica de fora).
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    lista = await publica();
    assert.equal(lista[centro.id], 500);
    assert.equal(lista[vila.id], 700, 'a Vila tem a taxa própria da loja');
    assert.equal(lista[ribeirao.id], 2000, 'sem taxa da loja: a do Taaki');
    await api('PUT', `/retaguarda/bairros/cidades/${cidade.id}`, { token: tk.dono, corpo: { ligada: false } });
    await prisma.taxaBairroTaaki.deleteMany({});
    await prisma.cidade.update({ where: { id: cidade.id }, data: { taxaTaakiPadraoCentavos: null } });
  });

  test('split: percentual do entregador da configuração; a taxa inteira continua sendo da plataforma', async () => {
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 400, percentualEntregador: 100 });
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA' } });
    const c = await novoCliente();
    const r100 = await pedir(c);
    const p100 = await prisma.pedido.findUnique({ where: { id: r100.corpo.pedido.id } });
    assert.equal(p100.valorEntregadorCentavos, 400);
    assert.equal(p100.valorPlataformaEntregaCentavos, 0);
    // Pedido antigo mantém o valor gravado quando o percentual muda.
    await api('PUT', '/plataforma/configuracoes', { token: tk.admin, corpo: { percentualEntregador: 80 } });
    const r80 = await pedir(c);
    const p80 = await prisma.pedido.findUnique({ where: { id: r80.corpo.pedido.id } });
    assert.equal(p80.valorEntregadorCentavos, 320);
    assert.equal(p80.valorPlataformaEntregaCentavos, 80);
    assert.equal((await prisma.pedido.findUnique({ where: { id: p100.id } })).valorEntregadorCentavos, 400);
  });

  // ───────── Retirada no balcão (app e site) ─────────

  test('retirada no balcão: só com a loja aceitando; sem endereço, sem taxa; endereço junto = 400', async () => {
    const c = await novoCliente();
    const recusada = await pedir(c, { retirarNoBalcao: true });
    assert.equal(recusada.status, 422);
    assert.equal(recusada.corpo.erro.codigo, 'RETIRADA_INDISPONIVEL');

    assert.equal((await api('PUT', '/retaguarda/retirada', { token: tk.dono, corpo: { ativo: true } })).corpo.ativo, true);
    assert.equal((await api('GET', '/publico/config')).corpo.aceitaRetirada, true);
    assert.equal((await api('GET', '/retaguarda/retirada', { token: tk.dono })).corpo.ativo, true);
    const r = await pedir(c, { retirarNoBalcao: true });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.pedido.retirarNoBalcao, true);
    assert.equal(r.corpo.pedido.taxaEntregaCentavos, 0);
    assert.equal(r.corpo.pedido.enderecoTexto, null);
    assert.equal(r.corpo.pedido.encomenda, false);

    const ambos = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), enderecoId: c.endereco.id, retirarNoBalcao: true, totalEsperadoCentavos: 1, formaPagamento: 'PIX' },
    });
    assert.equal(ambos.status, 400);
    const nenhum = await api('POST', '/cliente/pedidos', { token: c.token, corpo: { itens: itens(), totalEsperadoCentavos: 1, formaPagamento: 'PIX' } });
    assert.equal(nenhum.status, 400);

    // Loja com entregador do Taaki: na retirada vale qualquer forma (pago no balcão).
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA' } });
    const p = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), origem: 'APP', retirarNoBalcao: true } });
    assert.equal(p.status, 200);
    const debito = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), retirarNoBalcao: true, origem: 'APP', totalEsperadoCentavos: p.corpo.previa.totalCentavos, formaPagamento: 'DEBITO' },
    });
    assert.equal(debito.status, 201, JSON.stringify(debito.corpo));
    assert.equal((await prisma.pedido.findUnique({ where: { id: debito.corpo.pedido.id } })).origemTaxaEntrega, null);
    // Atendente não muda a opção.
    assert.equal((await api('PUT', '/retaguarda/retirada', { token: tk.ana, corpo: { ativo: false } })).status, 403);
  });

  // ───────── Complemento e referência ─────────

  test('endereço do cliente: complemento e referência obrigatórios (2+ letras); salvo sem eles = pedido 422; PDV opcional', async () => {
    const c = await novoCliente({ completo: false });
    const corpo = { rua: 'Rua D', numero: '9', bairroId: centro.id };
    const sem = await api('POST', '/cliente/enderecos', { token: c.token, corpo });
    assert.equal(sem.status, 400);
    assert.deepEqual(sem.corpo.erro.detalhes.map((d) => d.campo).sort(), ['complemento', 'referencia']);
    const curto = await api('POST', '/cliente/enderecos', { token: c.token, corpo: { ...corpo, complemento: ' a ', referencia: 'perto da igreja' } });
    assert.equal(curto.status, 400);
    const ok = await api('POST', '/cliente/enderecos', { token: c.token, corpo: { ...corpo, complemento: 'Casa verde', referencia: 'Perto da igreja' } });
    assert.equal(ok.status, 201);
    assert.equal((await api('PUT', `/cliente/enderecos/${ok.corpo.endereco.id}`, { token: c.token, corpo })).status, 400);

    // Endereço antigo sem os campos: o pedido pede para completar.
    const incompleto = await pedir(c);
    assert.equal(incompleto.status, 422);
    assert.equal(incompleto.corpo.erro.codigo, 'ENDERECO_INCOMPLETO');
    assert.equal(incompleto.corpo.erro.detalhes.enderecoId, c.endereco.id);
    const completo = await pedir(c, { enderecoId: ok.corpo.endereco.id });
    assert.equal(completo.status, 201, JSON.stringify(completo.corpo));
    assert.match(completo.corpo.pedido.enderecoTexto, /Casa verde \(Ref\.: Perto da igreja\)/);

    // PDV: continua opcional.
    const cli = await api('POST', '/equipe/clientes', {
      token: tk.ana,
      corpo: { nome: 'Sem complemento', telefone: '43999996666', endereco: { rua: 'Rua E', numero: '2', bairroId: centro.id } },
    });
    assert.equal(cli.status, 201);
  });
});
