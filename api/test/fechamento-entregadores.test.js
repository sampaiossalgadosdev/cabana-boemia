import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro, usarTabelaTaaki } from './helpers/banco.js';
import { calcularFechamento, visaoDoTaaki, motivoDoLancamento, diaDosEntregadores } from '../src/services/fechamentoEntregador.service.js';

/**
 * Entregadores do Taaki, Etapa 4: o financeiro do entregador (Pix manual). Regras puras do
 * fechamento e da visão do Taaki; no banco: corte das 03:00, idempotência, percentual guardado no
 * pedido, saldo negativo para o dia seguinte, perda e cliente não atendeu no cálculo, cancelado
 * antes/depois do "Retirei", dinheiro com o entregador (só o ADMIN cancela), "Marcar como pago",
 * extrato do app e os lançamentos das lojas no fechamento semanal.
 */
describe('fechamento dos entregadores: regras puras', () => {
  test('saldo = bruto − descontos + o negativo do último; só o negativo passa', () => {
    const l = [
      { tipo: 'GANHO', valorCentavos: 600 },
      { tipo: 'GANHO', valorCentavos: 600 },
      { tipo: 'PERDA', valorCentavos: -2500 },
    ];
    assert.deepEqual(calcularFechamento(l), {
      quantidadeEntregas: 2,
      brutoCentavos: 1200,
      descontosCentavos: 2500,
      saldoAnteriorCentavos: 0,
      saldoCentavos: -1300,
      status: 'SEM_PAGAMENTO',
    });
    const dia2 = calcularFechamento([{ tipo: 'GANHO', valorCentavos: 1600 }], -1300);
    assert.equal(dia2.saldoAnteriorCentavos, -1300);
    assert.equal(dia2.saldoCentavos, 300);
    assert.equal(dia2.status, 'AGUARDANDO_PAGAMENTO');
    assert.equal(calcularFechamento([{ tipo: 'GANHO', valorCentavos: 600 }], 900).saldoAnteriorCentavos, 0, 'positivo não passa (é pago à parte)');
    assert.equal(calcularFechamento([{ tipo: 'GANHO', valorCentavos: 0 }]).status, 'SEM_PAGAMENTO', 'zero = sem pagamento');
  });

  test('visão do Taaki: recebidas sem cancelado nem campanha; resultado = recebidas − repassado', () => {
    const v = visaoDoTaaki(
      [
        { ganhoCentavos: 570, taxaCheiaCentavos: 600, status: 'FINALIZADO', origemFreteGratis: 'NENHUM', taxaPagaPeloTaakiCentavos: 0 },
        { ganhoCentavos: 600, taxaCheiaCentavos: 600, status: 'CANCELADO', origemFreteGratis: 'NENHUM', taxaPagaPeloTaakiCentavos: 600 },
        { ganhoCentavos: 600, taxaCheiaCentavos: 600, status: 'FINALIZADO', origemFreteGratis: 'CAMPANHA', taxaPagaPeloTaakiCentavos: 0 },
        // Auditoria: chamado reaberto 2 vezes, bônus de R$ 1,00 pago pelo Taaki (no repassado e nas bancadas).
        { ganhoCentavos: 700, taxaCheiaCentavos: 600, status: 'FINALIZADO', origemFreteGratis: 'NENHUM', taxaPagaPeloTaakiCentavos: 100, bonusCentavos: 100 },
      ],
      2500,
    );
    assert.deepEqual(v, {
      entregas: 4,
      taxasRecebidasCentavos: 1200,
      repassadoCentavos: 2470,
      taxasBancadasCentavos: 700,
      bonusCentavos: 100,
      campanhaCentavos: 600,
      perdasCentavos: 2500,
      resultadoCentavos: -1270,
    });
  });

  test('motivos e o dia dos entregadores (vira às 03:00 de Brasília)', () => {
    const p = { numeroDia: 7, loja: { nome: 'Cabana' } };
    assert.equal(motivoDoLancamento({ tipo: 'PERDA', pedido: p }), 'Pedido #7 (Cabana) perdido/derrubado: desconto dos produtos');
    assert.equal(motivoDoLancamento({ tipo: 'GANHO', pedido: p, chamado: { entregueEm: new Date() } }), 'Pedido #7 (Cabana) entregue');
    assert.equal(motivoDoLancamento({ tipo: 'GANHO', pedido: p, chamado: { naoAtendidoEm: new Date() } }), 'Pedido #7 (Cabana): cliente não atendeu');
    assert.equal(motivoDoLancamento({ tipo: 'GANHO', pedido: p, chamado: {} }), 'Pedido #7 (Cabana) cancelado depois da retirada');
    assert.equal(motivoDoLancamento({ tipo: 'GANHO', pedido: p, chamado: { entregueEm: new Date(), bonusCentavos: 50 } }), 'Pedido #7 (Cabana) entregue (inclui bônus de R$ 0,50)');
    assert.equal(diaDosEntregadores(new Date('2026-11-21T02:59-03:00')), '2026-11-20');
    assert.equal(diaDosEntregadores(new Date('2026-11-21T03:01-03:00')), '2026-11-21');
  });
});

describe('fechamento dos entregadores (Etapa 4)', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let agora;
  let produto;
  let centro;
  let fechar;
  const tk = {};

  async function api(metodo, rota, { corpo, token, loja } = {}) {
    const res = await fetch(`${base}${rota}`, {
      method: metodo,
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(loja && { 'x-loja': String(loja) }),
        ...(corpo !== undefined && { 'content-type': 'application/json' }),
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = (email, senha) => api('POST', '/auth/login', { corpo: { email, senha } });
  const em = (iso) => {
    agora = new Date(iso);
  };
  const minutos = (n) => {
    agora = new Date(agora.getTime() + n * 60_000);
  };

  let seq = 0;
  async function novoEntregador() {
    const dados = {
      nome: `Entregador ${++seq}`,
      email: `ent${seq}@etapa4.test`,
      senha: 'senha-do-entregador',
      telefone: '43999991234',
      chavePix: `pix${seq}@teste.test`,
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
    return { id: r.corpo.entregador.id, token, nome: dados.nome, chavePix: dados.chavePix };
  }

  async function caixaAberto() {
    if (!(await prisma.caixa.findFirst({ where: { lojaId: 1, fechadoEm: null } }))) {
      await api('POST', '/equipe/caixa/abrir', { token: tk.ana, corpo: { valorInicialCentavos: 0 } });
    }
  }

  /** Pedido do PDV (pago no balcão ou em dinheiro na entrega), pronto e aceito por `e`. */
  async function aceito(e, { pago = true } = {}) {
    const cliente = await prisma.cliente.create({ data: { nome: `Cliente ${++seq}`, telefone: '43999990001', criadoPorLojaId: 1, lojasVinculadas: { create: { lojaId: 1 } } } }); // cadastro do PDV da loja
    const endereco = await prisma.endereco.create({ data: { clienteId: cliente.id, rua: 'Rua A', numero: '10', bairroId: centro.id, principal: true } });
    await caixaAberto();
    const r = await api('POST', '/equipe/pedidos', {
      token: tk.ana,
      corpo: { clienteId: cliente.id, enderecoId: endereco.id, itens: [{ produtoId: produto.id, quantidade: 1 }], formaPagamento: pago ? 'PIX' : 'DINHEIRO', ...(pago && { pagoAgora: true }) },
    });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const id = r.corpo.pedido.id;
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: tk.ana })).status, 200);
    const a = await api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token });
    assert.equal(a.status, 200, JSON.stringify(a.corpo));
    return id;
  }
  const passo = async (e, id, nome) => {
    const r = await api('POST', `/entregador/chamados/${id}/${nome}`, { token: e.token });
    assert.equal(r.status, 200, `${nome}: ${JSON.stringify(r.corpo)}`);
    return r;
  };
  /** Entrega completa (pago no balcão: finaliza na hora). */
  async function entrega(e, quando, opcoes) {
    em(quando);
    const id = await aceito(e, opcoes);
    await passo(e, id, 'retirei');
    await passo(e, id, 'entregue');
    return id;
  }
  const fechamentosDe = (e) => prisma.fechamentoEntregador.findMany({ where: { entregadorId: e.id }, orderBy: { dia: 'asc' } });
  const dia = (f) => f.dia.toISOString().slice(0, 10);

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush({ async enviar(m) { return { enviados: m.length, invalidos: [] }; } });
    ({ fecharDias: fechar } = await import('../src/services/fechamentoEntregador.service.js'));
    const usuarios = await import('../src/services/usuario.service.js');
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@etapa4.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@etapa4.test');
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@etapa4.test', senha: 'senha-do-dono' });
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@etapa4.test', senha: 'senha-da-ana' });
    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer' } });
    await prisma.produto.update({ where: { id: produto.id }, data: { precoCentavos: 2500 } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 5000 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    await usarTabelaTaaki(prisma, { bairroId: centro.id, taxaCentavos: 600 });
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.admin = (await login('admin@etapa4.test', 'senha-do-admin')).corpo.accessToken;
    tk.dono = (await login('dono@etapa4.test', 'senha-do-dono')).corpo.accessToken;
    tk.ana = (await login('ana@etapa4.test', 'senha-da-ana')).corpo.accessToken;
  });

  beforeEach(async () => {
    em('2026-11-20T20:00-03:00');
    await prisma.chamadoEntrega.updateMany({ where: { status: { not: 'ENCERRADO' } }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    await prisma.entregador.updateMany({ data: { online: false, motivoOffline: 'MANUAL', chamadoDisponivelDesde: null, recusasNoDia: 0 } });
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PLATAFORMA' } });
    await prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { percentualEntregador: 100 } });
  });

  after(async () => {
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush(null);
    await new Promise((resolve) => (servidor ? servidor.close(resolve) : resolve()));
    await prisma?.$disconnect();
  });

  test('corte das 03:00: 02:59 é do dia anterior, 03:01 do dia novo; idempotente; só fecha dia terminado', async () => {
    const e = await novoEntregador();
    await entrega(e, '2026-11-21T02:59-03:00');
    await entrega(e, '2026-11-21T03:01-03:00');
    // 03:03: o dia 20 terminou, mas ainda dentro da folga de 5 min: nada.
    assert.equal((await fechar(new Date('2026-11-21T03:03-03:00'))).length, 0);
    const criados = await fechar(new Date('2026-11-21T03:06-03:00'));
    assert.equal(criados.filter((f) => f.entregadorId === e.id).length, 1);
    let fs = await fechamentosDe(e);
    assert.deepEqual(fs.map(dia), ['2026-11-20']);
    assert.equal(fs[0].quantidadeEntregas, 1);
    assert.equal(fs[0].brutoCentavos, 600);
    assert.equal(fs[0].saldoCentavos, 600);
    assert.equal(fs[0].status, 'AGUARDANDO_PAGAMENTO');
    // Rodar de novo (e ao mesmo tempo) não duplica.
    await Promise.all([fechar(new Date('2026-11-21T03:07-03:00')), fechar(new Date('2026-11-21T03:07-03:00'))]);
    assert.equal((await fechamentosDe(e)).length, 1);
    // Servidor "fora" até o dia 23: fecha o 21 quando volta (o 22 não tem nada).
    await fechar(new Date('2026-11-23T10:00-03:00'));
    fs = await fechamentosDe(e);
    assert.deepEqual(fs.map(dia), ['2026-11-20', '2026-11-21']);
    assert.equal(fs[1].brutoCentavos, 600);
    assert.equal(await prisma.lancamentoEntregador.count({ where: { entregadorId: e.id, fechamentoId: null } }), 0);
    // Lançamento e fechamento não se alteram nem se apagam (triggers).
    await assert.rejects(prisma.lancamentoEntregador.updateMany({ where: { entregadorId: e.id }, data: { valorCentavos: 1 } }));
    await assert.rejects(prisma.fechamentoEntregador.delete({ where: { id: fs[0].id } }));
  });

  test('percentual guardado no pedido: 100% em dezembro, 95% depois; o ganho vem do pedido', async () => {
    const e = await novoEntregador();
    const dez = await entrega(e, '2026-12-05T20:00-03:00');
    const r = await api('PUT', '/plataforma/configuracoes', { token: tk.admin, corpo: { percentualEntregador: 95 } });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const jan = await entrega(e, '2027-01-05T20:00-03:00');
    const pd = await prisma.pedido.findUnique({ where: { id: dez } });
    const pj = await prisma.pedido.findUnique({ where: { id: jan } });
    assert.equal(pd.percentualEntregador, 100);
    assert.equal(pd.valorEntregadorCentavos, 600);
    assert.equal(pj.percentualEntregador, 95);
    assert.equal(pj.valorEntregadorCentavos, 570);
    assert.equal(pj.valorPlataformaEntregaCentavos, 30);
    const ganhos = await prisma.lancamentoEntregador.findMany({ where: { entregadorId: e.id, tipo: 'GANHO' }, orderBy: { id: 'asc' } });
    assert.deepEqual(ganhos.map((g) => g.valorCentavos), [600, 570]);
    // Mudar o percentual de novo não mexe no pedido já criado.
    await api('PUT', '/plataforma/configuracoes', { token: tk.admin, corpo: { percentualEntregador: 100 } });
    assert.equal((await prisma.pedido.findUnique({ where: { id: jan } })).percentualEntregador, 95);
    // O retirado sem pedido da plataforma não tem percentual.
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    const c = await prisma.cliente.create({ data: { nome: 'Sem Taaki', telefone: '43999990002', criadoPorLojaId: 1, lojasVinculadas: { create: { lojaId: 1 } } } });
    const end = await prisma.endereco.create({ data: { clienteId: c.id, rua: 'Rua B', numero: '1', bairroId: centro.id, principal: true } });
    const proprio = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: c.id, enderecoId: end.id, itens: [{ produtoId: produto.id, quantidade: 1 }], formaPagamento: 'DINHEIRO' } });
    assert.equal((await prisma.pedido.findUnique({ where: { id: proprio.corpo.pedido.id } })).percentualEntregador, null);
  });

  test('perda, cliente não atendeu e saldo negativo passando para o fechamento seguinte', async () => {
    const e = await novoEntregador();
    // Dia 10: uma entrega (600) e um pedido perdido (2500 de produtos; depois cancelado na refação).
    await entrega(e, '2026-11-10T19:00-03:00');
    em('2026-11-10T20:00-03:00');
    const perdido = await aceito(e);
    await passo(e, perdido, 'retirei');
    await passo(e, perdido, 'perdi');
    const p = await prisma.pedido.findUnique({ where: { id: perdido } });
    const perda = p.subtotalCentavos - p.descontoCentavos;
    assert.equal(perda, 2500);
    // Cancelado na refação (sem nova retirada): ganho zero, o desconto fica.
    em('2026-11-10T20:30-03:00');
    // Pago no balcão: cancelar o pago agora é o cancelamento comum.
    assert.equal((await api('PATCH', `/equipe/pedidos/${perdido}/cancelar`, { token: tk.ana })).status, 200);
    assert.equal((await prisma.chamadoEntrega.findUnique({ where: { pedidoId: perdido } })).ganhoEntregadorCentavos, 0);
    // Dia 11: cliente não atendeu (em dinheiro): a taxa dele entra, o Taaki banca.
    em('2026-11-11T19:00-03:00');
    const na = await aceito(e, { pago: false });
    await passo(e, na, 'retirei');
    await passo(e, na, 'cheguei');
    minutos(6);
    await passo(e, na, 'nao-atendeu');
    minutos(10);
    assert.equal((await api('PATCH', `/equipe/pedidos/${na}/devolvido`, { token: tk.ana })).status, 200);
    assert.equal((await prisma.chamadoEntrega.findUnique({ where: { pedidoId: na } })).taxaPagaPeloTaakiCentavos, 600);
    await fechar(new Date('2026-11-12T04:00-03:00'));
    const [d20, d21] = await fechamentosDe(e);
    assert.equal(dia(d20), '2026-11-10');
    assert.equal(d20.brutoCentavos, 600);
    assert.equal(d20.descontosCentavos, 2500);
    assert.equal(d20.saldoCentavos, -1900);
    assert.equal(d20.status, 'SEM_PAGAMENTO');
    assert.equal(dia(d21), '2026-11-11');
    assert.equal(d21.brutoCentavos, 600, 'cliente não atendeu entra');
    assert.equal(d21.saldoAnteriorCentavos, -1900, 'o negativo passa');
    assert.equal(d21.saldoCentavos, -1300);
    assert.equal(d21.status, 'SEM_PAGAMENTO');
    // Dia 13 (12 vazio): o negativo do 11 passa de novo.
    await entrega(e, '2026-11-13T19:00-03:00');
    await entrega(e, '2026-11-13T19:30-03:00');
    await entrega(e, '2026-11-13T20:00-03:00');
    await fechar(new Date('2026-11-14T04:00-03:00'));
    const d23 = (await fechamentosDe(e)).at(-1);
    assert.equal(dia(d23), '2026-11-13');
    assert.equal(d23.saldoAnteriorCentavos, -1300);
    assert.equal(d23.saldoCentavos, 500);
    assert.equal(d23.status, 'AGUARDANDO_PAGAMENTO');
    // Visão do Taaki do dia 11: a taxa do não atendido foi bancada.
    const v = (await api('GET', '/plataforma/pagamentos-entregadores?dia=2026-11-11', { token: tk.admin })).corpo.visaoTaaki;
    assert.equal(v.taxasBancadasCentavos, 600);
    assert.equal(v.taxasRecebidasCentavos, 0);
    assert.equal(v.repassadoCentavos, 600);
    assert.equal(v.resultadoCentavos, -600);
  });

  test('cancelado antes do Retirei = sem ganho; depois do Retirei = ganha a taxa e o Taaki banca', async () => {
    const e = await novoEntregador();
    const antes = await aceito(e);
    assert.equal((await api('PATCH', `/equipe/pedidos/${antes}/cancelar`, { token: tk.ana })).status, 200);
    assert.equal(await prisma.lancamentoEntregador.count({ where: { pedidoId: antes } }), 0);
    minutos(5);
    const depois = await aceito(e);
    await passo(e, depois, 'retirei');
    assert.equal((await api('PATCH', `/equipe/pedidos/${depois}/cancelar`, { token: tk.ana })).status, 200);
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: depois } });
    assert.equal(ch.ganhoEntregadorCentavos, 600);
    assert.equal(ch.taxaPagaPeloTaakiCentavos, 600);
    const g = await prisma.lancamentoEntregador.findMany({ where: { pedidoId: depois } });
    assert.deepEqual(g.map((x) => [x.tipo, x.valorCentavos]), [['GANHO', 600]]);
    const oc = await prisma.ocorrenciaEntrega.findFirst({ where: { pedidoId: depois, tipo: 'CANCELADO_APOS_ACEITE' } });
    assert.match(oc.detalhe, /depois da retirada/);
    const v = (await api('GET', `/plataforma/pagamentos-entregadores?dia=${diaDosEntregadores(agora)}`, { token: tk.admin })).corpo;
    assert.equal(v.visaoTaaki.taxasBancadasCentavos, 600);
    const linha = v.emAberto.find((x) => x.entregador.id === e.id);
    assert.equal(linha.quantidadeEntregas, 1);
    assert.equal(linha.brutoCentavos, 600);
  });

  test('dinheiro com o entregador: a loja não cancela (409); o ADMIN cancela e vira ocorrência', async () => {
    const e = await novoEntregador();
    const id = await aceito(e, { pago: false });
    await passo(e, id, 'retirei');
    await passo(e, id, 'entregue');
    const loja = await api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: tk.ana });
    assert.equal(loja.status, 409);
    assert.equal(loja.corpo.erro.codigo, 'DINHEIRO_COM_ENTREGADOR');
    const dono = await api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: tk.dono });
    assert.equal(dono.corpo.erro.codigo, 'DINHEIRO_COM_ENTREGADOR');
    assert.equal((await prisma.pedido.findUnique({ where: { id } })).status, 'SAIU_ENTREGA');
    const admin = await api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: tk.admin, loja: 'cabana-boemia' });
    assert.equal(admin.status, 200, JSON.stringify(admin.corpo));
    const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
    assert.equal(ch.ganhoEntregadorCentavos, 600, 'a taxa dele fica');
    assert.equal(ch.taxaPagaPeloTaakiCentavos, 600, 'a loja não deve a taxa: o Taaki banca');
    const oc = await api('GET', '/plataforma/entregas/ocorrencias?tipo=CANCELADO_COM_DINHEIRO', { token: tk.admin });
    const linha = oc.corpo.ocorrencias.find((o) => o.pedidoId === id);
    assert.match(linha.detalhe, /com o entregador: resolver/);
    assert.equal(await prisma.lancamentoLoja.count({ where: { pedidoId: id, tipo: 'TAXA_ENTREGA_DINHEIRO' } }), 0);
  });

  test('relatório do ADMIN, detalhe por pedido, Marcar como pago e o extrato do app', async () => {
    const e = await novoEntregador();
    const id = await entrega(e, '2026-11-25T19:00-03:00');
    em('2026-11-25T20:00-03:00');
    // Extrato antes do fechamento: o dia em andamento.
    let x = (await api('GET', '/entregador/extrato', { token: e.token })).corpo;
    assert.equal(x.hoje, '2026-11-25');
    assert.equal(x.emAndamento.quantidadeEntregas, 1);
    assert.equal(x.emAndamento.brutoCentavos, 600);
    assert.match(x.emAndamento.lancamentos[0].motivo, /entregue/);
    await fechar(new Date('2026-11-26T04:00-03:00'));
    em('2026-11-26T10:00-03:00');
    const lista = await api('GET', '/plataforma/pagamentos-entregadores', { token: tk.admin });
    assert.equal(lista.status, 200);
    assert.equal(lista.corpo.dia, '2026-11-25', 'padrão: o último dia terminado');
    const f = lista.corpo.fechamentos.find((x) => x.entregador.id === e.id);
    assert.equal(f.entregador.chavePix, e.chavePix);
    assert.equal(f.aPagarCentavos, 600);
    assert.equal(lista.corpo.visaoTaaki.taxasRecebidasCentavos, 600);
    assert.equal(lista.corpo.visaoTaaki.resultadoCentavos, 0);
    assert.equal((await api('GET', '/plataforma/pagamentos-entregadores', { token: tk.dono })).status, 403);
    const det = await api('GET', `/plataforma/pagamentos-entregadores/${f.id}`, { token: tk.admin });
    assert.equal(det.corpo.fechamento.lancamentos[0].pedido.id, id);
    assert.equal(det.corpo.fechamento.lancamentos[0].pedido.percentualEntregador, 100);
    // Marcar como pago: quem e quando; repetir = 409; o aguardando some do filtro.
    const pago = await api('POST', `/plataforma/pagamentos-entregadores/${f.id}/pago`, { token: tk.admin, corpo: { observacao: 'Pix 26/11' } });
    assert.equal(pago.status, 200, JSON.stringify(pago.corpo));
    assert.equal(pago.corpo.fechamento.status, 'PAGO');
    assert.equal(pago.corpo.fechamento.pagoPor, 'Plataforma');
    assert.equal(new Date(pago.corpo.fechamento.pagoEm).getTime(), agora.getTime());
    assert.equal((await api('POST', `/plataforma/pagamentos-entregadores/${f.id}/pago`, { token: tk.admin })).corpo.erro.codigo, 'FECHAMENTO_PAGO');
    assert.equal((await api('POST', `/plataforma/pagamentos-entregadores/${f.id}/pago`, { token: tk.dono })).status, 403);
    const aguardando = await api('GET', '/plataforma/pagamentos-entregadores?status=AGUARDANDO_PAGAMENTO', { token: tk.admin });
    assert.ok(!aguardando.corpo.fechamentos.some((x) => x.id === f.id));
    // Sem pagamento (saldo zero/negativo) não se marca.
    const neg = await prisma.fechamentoEntregador.findFirst({ where: { status: 'SEM_PAGAMENTO' } });
    if (neg) assert.equal((await api('POST', `/plataforma/pagamentos-entregadores/${neg.id}/pago`, { token: tk.admin })).corpo.erro.codigo, 'FECHAMENTO_SEM_PAGAMENTO');
    // Extrato depois: o último fechamento pago.
    x = (await api('GET', '/entregador/extrato', { token: e.token })).corpo;
    assert.equal(x.ultimoFechamento.dia, '2026-11-25');
    assert.equal(x.ultimoFechamento.status, 'PAGO');
    assert.equal(x.emAndamento.quantidadeEntregas, 0);
    assert.equal((await api('GET', '/entregador/extrato', { token: tk.ana })).status, 403);
  });

  test('lojas no fechamento semanal: débito da taxa em dinheiro, crédito da perda; nada para motoboy próprio', async () => {
    const e = await novoEntregador();
    // Entregue em dinheiro + baixa da loja: a loja deve a taxa cheia.
    em('2026-11-27T19:00-03:00');
    const din = await aceito(e, { pago: false });
    await passo(e, din, 'retirei');
    await passo(e, din, 'entregue');
    assert.equal((await api('PATCH', `/equipe/pedidos/${din}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    const deb = await prisma.lancamentoLoja.findMany({ where: { pedidoId: din } });
    assert.deepEqual(deb.map((l) => [l.tipo, l.valorCentavos]), [['TAXA_ENTREGA_DINHEIRO', 600]]);
    // Perdido: crédito dos produtos para a loja (uma vez), desconto para o entregador.
    const per = await aceito(e);
    await passo(e, per, 'retirei');
    await passo(e, per, 'perdi');
    await passo(e, per, 'retirei');
    await passo(e, per, 'entregue');
    const cred = await prisma.lancamentoLoja.findMany({ where: { pedidoId: per }, orderBy: { id: 'asc' } });
    assert.deepEqual(cred.map((l) => [l.tipo, l.valorCentavos]), [['CREDITO_PERDA_ENTREGA', -2500], ['TAXA_ENTREGA_DINHEIRO', 600]]);
    const doEnt = await prisma.lancamentoEntregador.findMany({ where: { pedidoId: per }, orderBy: { id: 'asc' } });
    assert.deepEqual(doEnt.map((l) => [l.tipo, l.valorCentavos]), [['PERDA', -2500], ['GANHO', 600]]);
    // Motoboy próprio: nada no livro-razão.
    await prisma.loja.update({ where: { id: 1 }, data: { modoEntrega: 'PROPRIO' } });
    const c = await prisma.cliente.create({ data: { nome: 'Próprio', telefone: '43999990003', criadoPorLojaId: 1, lojasVinculadas: { create: { lojaId: 1 } } } });
    const end = await prisma.endereco.create({ data: { clienteId: c.id, rua: 'Rua C', numero: '1', bairroId: centro.id, principal: true } });
    const pr = await api('POST', '/equipe/pedidos', { token: tk.ana, corpo: { clienteId: c.id, enderecoId: end.id, itens: [{ produtoId: produto.id, quantidade: 1 }], formaPagamento: 'DINHEIRO' } });
    assert.equal((await api('PATCH', `/equipe/pedidos/${pr.corpo.pedido.id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    assert.equal(await prisma.lancamentoLoja.count({ where: { pedidoId: pr.corpo.pedido.id } }), 0);
    // A semana fecha com os dois lançamentos da loja.
    const { fecharSemanas } = await import('../src/services/livroRazao.service.js');
    await fecharSemanas(new Date('2026-12-01T05:00-03:00'));
    const sem = await prisma.lancamentoLoja.findMany({ where: { pedidoId: { in: [din, per] } } });
    assert.ok(sem.every((l) => l.fechamentoId != null));
  });
});
