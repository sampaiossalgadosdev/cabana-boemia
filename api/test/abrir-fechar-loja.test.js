import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';
import { ajusteValendo, calcularProximaAbertura, calcularTurnoAtivo, calcularTurnoAtivoComInicio } from '../src/services/turno.service.js';
import { montarSituacao } from '../src/services/horarioLoja.service.js';

const local = (iso) => new Date(`${iso}-03:00`);
// Sábado 14/11/2026 (dia 6). Almoço 11:00–14:00 e Lanches 19:00–00:00.
const SAB = (hhmm) => local(`2026-11-14T${hhmm}`);
const ALMOCO = { id: 1, nome: 'Almoço', horarios: [{ diaSemana: 6, inicio: '11:00', fim: '14:00' }] };
const LANCHES = { id: 2, nome: 'Lanches', horarios: [{ diaSemana: 6, inicio: '19:00', fim: '00:00' }, { diaSemana: 4, inicio: '19:00', fim: '23:00' }] };
const TURNOS = [ALMOCO, LANCHES];

describe('abrir/fechar a loja agora: regras puras', () => {
  test('ajuste vencido ou ausente não vale', () => {
    assert.equal(ajusteValendo(null, SAB('12:00')), null);
    assert.equal(ajusteValendo({ fechadaAte: SAB('14:00') }, SAB('14:00')), null, 'vence na hora exata');
    assert.equal(ajusteValendo({ abertaAte: SAB('19:00'), abertaTurnoId: null }, SAB('18:00')), null, 'sem turno não vale');
    assert.deepEqual(ajusteValendo({ fechadaAte: SAB('14:00') }, SAB('13:59')), { tipo: 'FECHADA', ate: SAB('14:00') });
  });

  test('fechada pelo PDV: nenhum turno até o fim; a próxima abertura é depois do fechamento', () => {
    const loja = { fechadaAte: SAB('14:00') };
    assert.equal(calcularTurnoAtivo(TURNOS, SAB('12:30'), loja), null);
    assert.equal(calcularTurnoAtivo(TURNOS, SAB('12:30')).nome, 'Almoço', 'sem o ajuste, o horário normal');
    assert.deepEqual(calcularProximaAbertura(TURNOS, SAB('12:30'), loja).em, SAB('19:00'));
    // Um turno que começa exatamente quando o fechamento acaba também conta.
    const tarde = { id: 3, nome: 'Tarde', horarios: [{ diaSemana: 6, inicio: '14:00', fim: '18:00' }] };
    assert.deepEqual(calcularProximaAbertura([ALMOCO, tarde], SAB('12:30'), loja).em, SAB('14:00'));
    assert.equal(calcularTurnoAtivo([ALMOCO, tarde], SAB('14:00'), loja).nome, 'Tarde');
  });

  test('aberta antes da hora: o turno vale agora, com início e fim do horário normal; depois, o horário normal', () => {
    const loja = { abertaAte: SAB('19:00'), abertaTurnoId: 2 };
    const a = calcularTurnoAtivoComInicio(TURNOS, SAB('17:30'), loja);
    assert.equal(a.turno.nome, 'Lanches');
    assert.equal(a.antecipado, true);
    assert.deepEqual(a.inicioEm, SAB('19:00'), 'a data de referência dos insumos é a do turno normal');
    assert.deepEqual(a.fimEm, local('2026-11-15T00:00'));
    assert.equal(calcularProximaAbertura(TURNOS, SAB('17:30'), loja), null);
    const depois = calcularTurnoAtivoComInicio(TURNOS, SAB('19:00'), loja);
    assert.equal(depois.turno.nome, 'Lanches');
    assert.equal(depois.antecipado, undefined);
    // Turno desativado ou excluído depois: o ajuste é ignorado.
    assert.equal(calcularTurnoAtivo([ALMOCO], SAB('17:30'), loja), null);
  });

  test('situação: o que os botões fazem', () => {
    const s16 = montarSituacao(TURNOS, {}, SAB('16:00'));
    assert.equal(s16.aberta, false);
    assert.deepEqual(s16.abrir, { tipo: 'ANTECIPAR', turno: { id: 2, nome: 'Lanches' }, normalEm: SAB('19:00') });
    assert.equal(s16.podeFechar, false);

    const s20 = montarSituacao(TURNOS, {}, SAB('20:00'));
    assert.equal(s20.aberta, true);
    assert.deepEqual(s20.fimEm, local('2026-11-15T00:00'), 'fechar = até o fim do turno de hoje');
    assert.equal(s20.abrir, null);

    const fechada = montarSituacao(TURNOS, { fechadaAte: local('2026-11-15T00:00'), ajusteHorarioEm: SAB('21:00'), ajusteHorarioPor: { nome: 'Bia' } }, SAB('21:30'));
    assert.equal(fechada.aberta, false);
    assert.equal(fechada.abrir.tipo, 'REABRIR');
    assert.deepEqual(fechada.ajuste, { tipo: 'FECHADA', ate: local('2026-11-15T00:00'), turno: null, em: SAB('21:00'), por: { nome: 'Bia' } });
    assert.deepEqual(fechada.proximaAbertura.em, local('2026-11-19T19:00'), 'a próxima é a de quinta');

    // Depois do último turno de hoje: não abre o de outro dia.
    const madrugada = montarSituacao(TURNOS, {}, local('2026-11-15T01:00'));
    assert.equal(madrugada.abrir, null);
    assert.equal(madrugada.motivoSemAbrir, 'Não há outro turno hoje para abrir.');
    assert.equal(montarSituacao([], {}, SAB('16:00')).motivoSemAbrir, 'A loja não tem turno com horário.');
    // Antes da virada do dia (4h): o turno das 11h já é do dia seguinte.
    assert.equal(montarSituacao(TURNOS, {}, local('2026-11-14T03:00')).abrir, null);
    assert.equal(montarSituacao(TURNOS, {}, local('2026-11-14T05:00')).abrir.turno.nome, 'Almoço');
  });
});

describe('abrir/fechar a loja agora pelo PDV', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora = SAB('16:00');
  let tokenDono;
  let tokenAtendente;
  let tokenCliente;
  let endereco;
  let cliente;
  let lata;
  let lanches;
  let total;

  async function api(metodo, rota, { corpo, token = tokenAtendente } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const pedirApp = () =>
    api('POST', '/cliente/pedidos', {
      token: tokenCliente,
      corpo: { itens: [{ produtoId: lata.id, quantidade: 1 }], enderecoId: endereco.id, formaPagamento: 'PIX', totalEsperadoCentavos: total, origem: 'APP' },
    });
  const pedirPdv = () =>
    api('POST', '/equipe/pedidos', {
      corpo: { clienteId: cliente.id, enderecoId: endereco.id, itens: [{ produtoId: lata.id, quantidade: 1 }], formaPagamento: 'DINHEIRO' },
    });
  const horario = async () => (await api('GET', '/equipe/loja/horario')).corpo.horario;
  const aberto = async () => (await api('GET', '/publico/cardapio', { token: null })).corpo.aberto;
  const naVitrine = async () => (await api('GET', '/publico/lojas', { token: null })).corpo.lojas.find((l) => l.slug === 'cabana-boemia');

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const { criarApp } = await import('../src/app.js');
    const usuarios = await import('../src/services/usuario.service.js');

    const almoco = await prisma.turno.findFirst({ where: { lojaId: 1, nome: 'Almoço' } });
    await prisma.horarioTurno.create({ data: { turnoId: almoco.id, diaSemana: 6, inicio: '11:00', fim: '14:00' } });
    lanches = await prisma.turno.findFirst({ where: { lojaId: 1, nome: 'Lanches' } });
    lata = await prisma.produto.findFirst({ where: { lojaId: 1, nome: 'Refrigerante Lata' } });
    await prisma.produto.update({ where: { id: lata.id }, data: { estoque: 100 } });
    total = lata.precoCentavos + 500;

    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    cliente = await prisma.cliente.create({ data: { googleId: 'abrir-1', nome: 'Ana', email: 'ana@ex.com', telefone: '43999990001' } });
    endereco = await prisma.endereco.create({
      data: { clienteId: cliente.id, rua: 'Rua A', numero: '1', complemento: 'Casa verde', referencia: 'Igreja', bairroId: centro.id, principal: true },
    });
    tokenCliente = gerarTokenCliente(cliente);

    await usuarios.criarDono({ nome: 'Dono', email: 'dono-abrir@teste.com', senha: 'senha-do-dono' });
    await usuarios.criarAtendente({ nome: 'Bia', email: 'bia-abrir@teste.com', senha: 'senha-da-bia' });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha }, token: null })).corpo.accessToken;
    tokenDono = await login('dono-abrir@teste.com', 'senha-do-dono');
    tokenAtendente = await login('bia-abrir@teste.com', 'senha-da-bia');
  });

  beforeEach(async () => {
    await prisma.loja.update({ where: { id: 1 }, data: { fechadaAte: null, abertaAte: null, abertaTurnoId: null, ajusteHorarioEm: null, ajusteHorarioPorId: null } });
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('abrir agora (atendente): o próximo turno abre antes da hora em todo lugar; às 19h vale o horário normal', async () => {
    agora = SAB('16:00');
    const antes = await horario();
    assert.equal(antes.aberta, false);
    assert.equal(antes.abrir.tipo, 'ANTECIPAR');
    assert.equal(antes.abrir.turno.nome, 'Lanches');
    assert.equal(await aberto(), false);
    assert.equal((await pedirApp()).corpo.erro.codigo, 'LOJA_FECHADA');
    assert.equal((await api('GET', '/equipe/insumos/pendentes')).corpo.turno, null);

    const r = await api('POST', '/equipe/loja/abrir-agora');
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.horario.aberta, true);
    assert.equal(r.corpo.horario.antecipada, true);
    assert.equal(r.corpo.horario.ajuste.tipo, 'ABERTA');
    assert.equal(r.corpo.horario.ajuste.por.nome, 'Bia');
    assert.equal(r.corpo.horario.turno.nome, 'Lanches');

    assert.equal(await aberto(), true, 'cardápio público');
    assert.equal((await naVitrine()).aberta, true, 'vitrine do app');
    assert.equal((await api('GET', '/equipe/cardapio')).corpo.turnoAtivo.nome, 'Lanches', 'cardápio do PDV');
    assert.equal((await api('GET', '/equipe/insumos/pendentes')).corpo.turno.nome, 'Lanches', 'insumos do dia');
    const pedido = await pedirApp();
    assert.equal(pedido.status, 201, JSON.stringify(pedido.corpo));
    assert.equal((await api('POST', '/equipe/loja/abrir-agora')).corpo.erro.codigo, 'LOJA_JA_ABERTA');

    agora = SAB('19:30');
    const normal = await horario();
    assert.equal(normal.aberta, true);
    assert.equal(normal.ajuste, null, 'o ajuste venceu sozinho');
  });

  test('fechar agora (dono): fechada até o fim do turno; o PDV continua lançando; reabrir e depois o dia seguinte', async () => {
    agora = SAB('21:00');
    const r = await api('POST', '/equipe/loja/fechar-agora', { token: tokenDono });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.horario.aberta, false);
    assert.equal(r.corpo.horario.ajuste.tipo, 'FECHADA');
    assert.equal(new Date(r.corpo.horario.ajuste.ate).getTime(), local('2026-11-15T00:00').getTime());
    assert.equal(r.corpo.horario.abrir.tipo, 'REABRIR');

    assert.equal(await aberto(), false);
    const naV = await naVitrine();
    assert.equal(naV.aberta, false);
    // O seed tem Lanches no domingo às 18:00: a próxima abertura é essa, não a de hoje.
    assert.equal(new Date(naV.proximaAbertura.em).getTime(), local('2026-11-15T18:00').getTime(), 'abre domingo às 18h');
    assert.equal((await pedirApp()).corpo.erro.codigo, 'LOJA_FECHADA');
    assert.equal((await pedirPdv()).status, 201, 'a equipe lança fora do horário');
    assert.equal((await api('POST', '/equipe/loja/fechar-agora')).corpo.erro.codigo, 'LOJA_JA_FECHADA');

    agora = SAB('21:30');
    const reaberta = await api('POST', '/equipe/loja/abrir-agora');
    assert.equal(reaberta.corpo.horario.aberta, true);
    assert.equal(reaberta.corpo.horario.ajuste, null, 'reabrir = horário normal');
    assert.equal(await aberto(), true);

    await api('POST', '/equipe/loja/fechar-agora');
    agora = local('2026-11-15T00:01');
    const domingo = await horario();
    assert.equal(domingo.ajuste, null, 'o fechamento venceu');
    assert.equal(domingo.abrir, null, 'às 00:01 ainda é o dia operacional de sábado: o turno de domingo não abre');
    const semTurno = await api('POST', '/equipe/loja/abrir-agora');
    assert.equal(semTurno.status, 409);
    assert.equal(semTurno.corpo.erro.codigo, 'SEM_TURNO_HOJE');
  });

  test('voltar ao horário normal desfaz a abertura antecipada', async () => {
    agora = SAB('17:00');
    await api('POST', '/equipe/loja/abrir-agora');
    assert.equal(await aberto(), true);
    const r = await api('POST', '/equipe/loja/horario-normal');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.horario.aberta, false);
    assert.equal(r.corpo.horario.ajuste, null);
    assert.equal(await aberto(), false);
  });

  test('aberta antes da hora e fechada: fica fechada até o fim do turno (não reabre às 19h)', async () => {
    agora = SAB('17:00');
    await api('POST', '/equipe/loja/abrir-agora');
    agora = SAB('18:00');
    const r = await api('POST', '/equipe/loja/fechar-agora');
    assert.equal(new Date(r.corpo.horario.ajuste.ate).getTime(), local('2026-11-15T00:00').getTime());
    agora = SAB('20:00');
    assert.equal(await aberto(), false);
  });

  test('dois PDVs fechando ao mesmo tempo: um fecha, o outro leva 409', async () => {
    agora = SAB('20:00');
    const [a, b] = await Promise.all([api('POST', '/equipe/loja/fechar-agora'), api('POST', '/equipe/loja/fechar-agora', { token: tokenDono })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  });

  test('cliente e sem login não usam as rotas', async () => {
    assert.equal((await api('POST', '/equipe/loja/fechar-agora', { token: null })).status, 401);
    assert.equal((await api('POST', '/equipe/loja/fechar-agora', { token: tokenCliente })).status, 401);
  });

  test('turno excluído com a loja aberta antes da hora: o ajuste deixa de valer', async () => {
    agora = SAB('16:00');
    await api('POST', '/equipe/loja/abrir-agora');
    await prisma.produtoTurno.deleteMany({ where: { turnoId: lanches.id } });
    const del = await api('DELETE', `/retaguarda/turnos/${lanches.id}`, { token: tokenDono });
    assert.equal(del.status, 200, JSON.stringify(del.corpo));
    const loja = await prisma.loja.findUnique({ where: { id: 1 } });
    assert.equal(loja.abertaTurnoId, null);
    assert.equal(await aberto(), false);
  });
});
