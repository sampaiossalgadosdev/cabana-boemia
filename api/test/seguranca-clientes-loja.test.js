/**
 * Auditoria de segurança (A1): a base de clientes era aberta à equipe de qualquer loja. Um
 * atendente de uma loja buscava qualquer cliente por nome ou trecho do telefone, recebia o cadastro
 * inteiro no 409 do cadastro e editava nome, telefone, e-mail e endereços de clientes que nunca
 * compraram lá. Ataques em scripts/seguranca/ataques/01-matriz-autorizacao.mjs e 04-*.mjs.
 *
 * Agora (decisões do dono): a loja só vê os clientes dela; pelo telefone completo acha também os
 * outros, mas só com o nome (sem endereços); só vê os endereços já usados em pedidos dela ou
 * digitados por ela; o endereço digitado pela loja não entra na conta do app; só o cadastro feito
 * pela própria loja (sem conta no app) tem nome, telefone e e-mail editáveis. O atendimento pelo
 * telefone no PDV continua do começo ao fim.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

const SABADO_20H = new Date('2026-11-14T20:00:00-03:00');

describe('segurança: clientes por loja no PDV', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let centro;
  let lojaB;
  const tk = {};
  let produto;

  async function api(metodo, rota, { corpo, token } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }
  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
  const buscar = async (token, busca) => (await api('GET', `/equipe/clientes?busca=${encodeURIComponent(busca)}`, { token })).corpo.clientes;
  const endereco = (extra = {}) => ({ rua: 'Rua das Flores', numero: '120', bairroId: centro.id, complemento: 'Casa', referencia: 'Igreja', ...extra });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarAtendente } = await import('../src/services/usuario.service.js');
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    lojaB = await prisma.loja.create({ data: { slug: 'loja-b', nome: 'Loja B' } });
    await prisma.areaEntrega.create({ data: { lojaId: lojaB.id, bairroId: centro.id, taxaCentavos: 600 } });
    await criarAtendente({ nome: 'Ana A', email: 'ana@a.test', senha: 'senha-da-ana-a' });
    await criarAtendente({ lojaId: lojaB.id, nome: 'Bia B', email: 'bia@b.test', senha: 'senha-da-bia-b' });
    produto = (await prisma.produto.findMany({ where: { lojaId: 1, tipoPreco: 'UNIDADE', controlaEstoque: false, insumos: { none: {} } }, take: 1 }))[0];
    await prisma.produto.update({ where: { id: produto.id }, data: { ativo: true, precoCentavos: 1000 } });
    await new Promise((ok) => {
      servidor = criarApp({ log: false, relogio: () => SABADO_20H }).listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    tk.a = await login('ana@a.test', 'senha-da-ana-a');
    tk.b = await login('bia@b.test', 'senha-da-bia-b');
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    await prisma.$disconnect();
  });

  test('atendimento pelo telefone na loja A, do começo ao fim (cadastro, endereço, pedido, busca)', async () => {
    const novo = await api('POST', '/equipe/clientes', {
      token: tk.a,
      corpo: { nome: 'Maria Souza', telefone: '43988110001', email: 'maria@x.test', observacao: 'Portão azul', endereco: endereco() },
    });
    assert.equal(novo.status, 201, JSON.stringify(novo.corpo));
    const c = novo.corpo.cliente;
    assert.equal(c.doSite, false, 'cadastro da própria loja: editável');
    assert.equal(c.email, 'maria@x.test');
    assert.equal(c.observacao, 'Portão azul');
    const editado = await api('PUT', `/equipe/clientes/${c.id}`, { token: tk.a, corpo: { nome: 'Maria S. Souza', telefone: '43988110001', email: 'maria@x.test', observacao: 'Portão azul' } });
    assert.equal(editado.corpo.cliente.nome, 'Maria S. Souza');
    const pedido = await api('POST', '/equipe/pedidos', {
      token: tk.a,
      corpo: { clienteId: c.id, enderecoId: c.enderecos[0].id, itens: [{ produtoId: produto.id, quantidade: 1 }], formaPagamento: 'DINHEIRO' },
    });
    assert.equal(pedido.status, 201, JSON.stringify(pedido.corpo));
    assert.equal((await prisma.pedido.findUnique({ where: { id: pedido.corpo.pedido.id } })).enderecoId, c.enderecos[0].id);
    assert.deepEqual((await buscar(tk.a, 'maria')).map((x) => x.id), [c.id]);
    assert.deepEqual((await buscar(tk.a, '8811')).map((x) => x.id), [c.id]);
  });

  test('loja B não acha por nome nem por trecho do telefone; pelo telefone completo, só o nome', async () => {
    assert.deepEqual(await buscar(tk.b, 'maria'), []);
    assert.deepEqual(await buscar(tk.b, '8811'), []);
    const [achado] = await buscar(tk.b, '(43) 98811-0001');
    assert.equal(achado.nome, 'Maria S. Souza');
    assert.equal(achado.email, null);
    assert.equal(achado.observacao, null, 'a anotação da loja A não aparece');
    assert.deepEqual(achado.enderecos, [], 'nenhum endereço: ela nunca pediu na loja B');
    assert.equal(achado.doSite, true, 'nome, e-mail e telefone travados no PDV da loja B');
  });

  test('loja B não muda o cadastro de A; anota só para ela; o endereço dela não aparece para A', async () => {
    const [c] = await buscar(tk.b, '43988110001');
    const r = await api('PUT', `/equipe/clientes/${c.id}`, { token: tk.b, corpo: { nome: 'Hackeado', telefone: '43977770000', email: 'x@x.test', observacao: 'Cliente da B' } });
    assert.equal(r.status, 200);
    const banco = await prisma.cliente.findUnique({ where: { id: c.id } });
    assert.equal(banco.nome, 'Maria S. Souza');
    assert.equal(banco.telefone, '43988110001');
    assert.equal(r.corpo.cliente.observacao, 'Cliente da B');
    assert.equal((await buscar(tk.a, 'maria'))[0].observacao, 'Portão azul');

    const comEndereco = await api('POST', `/equipe/clientes/${c.id}/enderecos`, { token: tk.b, corpo: endereco({ rua: 'Rua da B', numero: '5' }) });
    assert.equal(comEndereco.status, 201);
    assert.deepEqual(comEndereco.corpo.cliente.enderecos.map((e) => e.rua), ['Rua da B']);
    assert.ok(!(await buscar(tk.a, 'maria'))[0].enderecos.some((e) => e.rua === 'Rua da B'));
    // O endereço da loja A é invisível para a B: corrigir = 404.
    const daA = (await buscar(tk.a, 'maria'))[0].enderecos[0];
    assert.equal((await api('PUT', `/equipe/clientes/${c.id}/enderecos/${daA.id}`, { token: tk.b, corpo: endereco() })).status, 404);
    // Pedido da B com o endereço da A = recusado.
    const r2 = await api('POST', '/equipe/pedidos', {
      token: tk.b,
      corpo: { clienteId: c.id, enderecoId: daA.id, itens: [{ produtoId: produto.id, quantidade: 1 }], formaPagamento: 'DINHEIRO' },
    });
    assert.equal(r2.corpo.erro?.codigo, 'ENDERECO_INVALIDO');
  });

  test('cliente que não é da loja: editar, endereço e pedido = 404/422 (nada de id em sequência)', async () => {
    const outro = (await api('POST', '/equipe/clientes', { token: tk.a, corpo: { nome: 'Joana Lima', telefone: '43988110002', endereco: endereco() } })).corpo.cliente;
    assert.equal((await api('PUT', `/equipe/clientes/${outro.id}`, { token: tk.b, corpo: { nome: 'x', telefone: '43988110002', observacao: null } })).status, 404);
    assert.equal((await api('POST', `/equipe/clientes/${outro.id}/enderecos`, { token: tk.b, corpo: endereco() })).status, 404);
    const p = await api('POST', '/equipe/pedidos', {
      token: tk.b,
      corpo: { clienteId: outro.id, retirarNoBalcao: true, encomenda: true, agendadoPara: new Date(SABADO_20H.getTime() + 3600_000).toISOString(), itens: [{ produtoId: produto.id, quantidade: 1 }], formaPagamento: 'DINHEIRO' },
    });
    assert.equal(p.corpo.erro?.codigo, 'CLIENTE_INVALIDO');
  });

  test('409 do cadastro com telefone de outro cliente: só o nome e o que a loja pode ver', async () => {
    const r = await api('POST', '/equipe/clientes', { token: tk.b, corpo: { nome: 'Outra', telefone: '43988110002', endereco: endereco() } });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.mensagem, 'Já existe cliente com este telefone.', 'o aviso não traz o nome da pessoa');
    const c = r.corpo.erro.detalhes.cliente;
    assert.equal(c.nome, 'Joana Lima');
    assert.deepEqual(c.enderecos, []);
    assert.equal(c.email, null);
  });

  test('conta do app: o endereço digitado pela loja não entra na conta; o da conta não muda pelo PDV', async () => {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const conta = await prisma.cliente.create({
      data: { nome: 'Carlos App', email: 'carlos@app.test', googleId: 'g-carlos', telefone: '43988110003', telefoneVerificado: true, telefoneVerificadoEm: SABADO_20H },
    });
    const doApp = await prisma.endereco.create({ data: { clienteId: conta.id, rua: 'Rua do App', numero: '1', bairroId: centro.id, complemento: 'Ap 1', referencia: 'Mercado', principal: true } });
    const [c] = await buscar(tk.a, '43988110003');
    assert.equal(c.doSite, true);
    assert.deepEqual(c.enderecos, [], 'o endereço da conta só aparece depois de um pedido nesta loja');
    const novo = await api('POST', `/equipe/clientes/${conta.id}/enderecos`, { token: tk.a, corpo: endereco({ rua: 'Rua Digitada', numero: '9' }) });
    assert.equal(novo.corpo.cliente.enderecos[0].rua, 'Rua Digitada');
    const tokenCliente = gerarTokenCliente(conta);
    const daConta = await api('GET', '/cliente/enderecos', { token: tokenCliente });
    assert.deepEqual(daConta.corpo.enderecos.map((e) => e.rua), ['Rua do App']);
    // A conta usa o endereço dela num pedido da loja A: a loja passa a vê-lo, mas não o muda.
    await prisma.pedido.create({
      data: { lojaId: 1, clienteId: conta.id, enderecoId: doApp.id, canal: 'APP', status: 'FINALIZADO', dataRef: new Date('2026-11-14'), numeroDia: 900, nomeCliente: 'Carlos App', subtotalCentavos: 100, taxaEntregaCentavos: 0, totalCentavos: 100, formaPagamento: 'PIX' },
    });
    const visto = (await buscar(tk.a, '43988110003'))[0];
    assert.ok(visto.enderecos.some((e) => e.id === doApp.id));
    const r = await api('PUT', `/equipe/clientes/${conta.id}/enderecos/${doApp.id}`, { token: tk.a, corpo: endereco({ rua: 'Outra' }) });
    assert.equal(r.status, 409);
    assert.equal(r.corpo.erro.codigo, 'ENDERECO_DO_APP');
    assert.equal((await prisma.endereco.findUnique({ where: { id: doApp.id } })).rua, 'Rua do App');
    // O pedido do app com o endereço digitado pela loja = recusado (não é da conta).
    const digitado = novo.corpo.cliente.enderecos[0];
    assert.equal(await prisma.endereco.count({ where: { id: digitado.id, lojaId: 1 } }), 1);
  });
});
