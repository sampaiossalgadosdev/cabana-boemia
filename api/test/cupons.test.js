/**
 * Cupons da plataforma (aba "Cupons" do app): cadastro do ADMIN, resgate pelo código (celular
 * verificado, um por conta e por celular, os primeiros N levam mesmo com muita gente ao mesmo tempo,
 * período e encerrado), prévia e pedido com o desconto só nos produtos, um cupom por pedido, a volta
 * para a carteira no cancelamento, o formato que o PDV instalado já entende, o detalhe e o relatório.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

const SABADO_20H = new Date('2026-11-14T20:00:00-03:00');
const INICIO = '2026-11-14T00:00:00-03:00';
const FIM = '2026-11-21T00:00:00-03:00';

describe('cupons da plataforma pela API', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tk = {};
  let produto;
  let centro;
  let agora = SABADO_20H;
  const ENV_ANTES = {};
  const ENV = { CAMPANHA_TELEFONE_SECRET: 'segredo-dos-cupons-com-mais-de-32-caracteres!', CAMPANHA_FRETE_GRATIS_ATIVA: '' };

  async function api(metodo, caminho, { token, corpo } = {}) {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  let seq = 0;
  async function novoCliente({ verificado = true, telefone } = {}) {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    seq += 1;
    const tel = telefone ?? `4398${String(100000 + seq * 37).slice(-6)}1`.slice(0, 11);
    const cliente = await prisma.cliente.create({
      data: {
        nome: `Cliente ${seq}`,
        email: `cupom${seq}@cupons.test`,
        telefone: tel,
        telefoneVerificado: verificado,
        telefoneVerificadoEm: verificado ? agora : null,
        criadoPorLojaId: 1,
        lojasVinculadas: { create: { lojaId: 1 } },
      },
    });
    const endereco = await prisma.endereco.create({
      data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua C', numero: '9', bairroId: centro.id, principal: true },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  const criarCupom = (dados = {}) =>
    api('POST', '/plataforma/cupons', {
      token: tk.admin,
      corpo: { codigo: 'BAILE10', tipo: 'VALOR', valorCentavos: 1000, minimoCentavos: 0, quantidade: 20, inicio: INICIO, fim: FIM, ...dados },
    });
  const resgatar = (c, codigo) => api('POST', '/cliente/cupons', { token: c.token, corpo: { codigo } });
  const carteira = async (c) => (await api('GET', '/cliente/cupons', { token: c.token })).corpo.cupons;
  const itens = (quantidade = 1) => [{ produtoId: produto.id, quantidade }];
  const previa = (c, extra = {}, quantidade = 1) =>
    api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(quantidade), enderecoId: c.endereco.id, origem: 'APP', ...extra } });
  async function pedir(c, extra = {}, quantidade = 1) {
    const p = await previa(c, extra.cupomId ? { cupomId: extra.cupomId } : {}, quantidade);
    assert.equal(p.status, 200, JSON.stringify(p.corpo));
    return api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(quantidade), enderecoId: c.endereco.id, origem: 'APP', formaPagamento: 'DINHEIRO', totalEsperadoCentavos: p.corpo.previa.totalCentavos, ...extra },
    });
  }

  before(async () => {
    for (const [k, v] of Object.entries(ENV)) {
      ENV_ANTES[k] = process.env[k];
      process.env[k] = v;
    }
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const usuarios = await import('../src/services/usuario.service.js');
    produto = await prisma.produto.findFirstOrThrow({ where: { nome: 'X-Burguer', lojaId: 1 } });
    await prisma.produto.updateMany({ data: { disponivelHoje: true, ativo: true } });
    await prisma.insumo.updateMany({ data: { estoque: 5000 } });
    centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    await usuarios.criarAtendente({ nome: 'Ana', email: 'ana@cupons.test', senha: 'senha-da-ana' });
    await usuarios.criarDono({ nome: 'Dono', email: 'dono@cupons.test', senha: 'senha-do-dono' });
    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@cupons.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@cupons.test');
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
    tk = { ana: await login('ana@cupons.test', 'senha-da-ana'), dono: await login('dono@cupons.test', 'senha-do-dono'), admin: await login('admin@cupons.test', 'senha-do-admin') };
    assert.equal((await api('POST', '/equipe/caixa/abrir', { token: tk.ana, corpo: { valorInicialCentavos: 10000 } })).status, 201);
  });

  beforeEach(() => {
    agora = SABADO_20H;
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve) ?? resolve());
    for (const [k, v] of Object.entries(ENV_ANTES)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await prisma?.$disconnect();
  });

  test('ADMIN cadastra: validação, código normalizado e repetido; o dono não entra', async () => {
    assert.equal((await api('GET', '/plataforma/cupons', { token: tk.dono })).status, 403);
    const invalido = await criarCupom({ codigo: 'AB', valorCentavos: 0 });
    assert.equal(invalido.status, 400);
    assert.deepEqual(invalido.corpo.erro.detalhes.map((d) => d.campo).sort(), ['codigo', 'valorCentavos']);
    assert.equal((await criarCupom({ fim: INICIO })).status, 400);
    const r = await criarCupom({ codigo: ' festa-5 ', valorCentavos: 500, quantidade: 3, descricao: 'Baile de sábado' });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal(r.corpo.cupom.codigo, 'FESTA5');
    assert.equal(r.corpo.cupom.situacao, 'NO_AR');
    assert.equal(r.corpo.cupom.restantes, 3);
    assert.equal((await criarCupom({ codigo: 'FESTA5' })).status, 409);
    const pct = await criarCupom({ codigo: 'TAAKI15', tipo: 'PERCENTUAL', percentual: 15, tetoCentavos: 300, valorCentavos: 999 });
    assert.equal(pct.status, 201);
    assert.equal(pct.corpo.cupom.valorCentavos, null, 'porcentagem não guarda valor');
  });

  test('resgate: celular verificado, código errado, já pego, outro celular/conta e os primeiros N levam ao mesmo tempo', async () => {
    const semVerificar = await novoCliente({ verificado: false });
    assert.equal((await resgatar(semVerificar, 'FESTA5')).status, 422);

    const ana = await novoCliente();
    assert.equal((await resgatar(ana, 'NAOEXISTE')).corpo.erro.codigo, 'CUPOM_NAO_ENCONTRADO');
    const ok = await resgatar(ana, 'festa 5');
    assert.equal(ok.status, 201, JSON.stringify(ok.corpo));
    assert.equal(ok.corpo.cupom.situacao, 'DISPONIVEL');
    assert.equal((await resgatar(ana, 'FESTA5')).corpo.erro.codigo, 'CUPOM_JA_RESGATADO');

    // O mesmo celular verificado em outra conta (a primeira perdeu a verificação) não pega de novo.
    await prisma.cliente.update({ where: { id: ana.cliente.id }, data: { telefoneVerificado: false, telefoneVerificadoEm: null } });
    const outraConta = await novoCliente({ telefone: ana.cliente.telefone });
    const repetido = await resgatar(outraConta, 'FESTA5');
    assert.equal(repetido.corpo.erro.codigo, 'CUPOM_JA_RESGATADO');
    assert.match(repetido.corpo.erro.mensagem, /outra conta/);

    // Sobram 2 de 3: seis pessoas digitam ao mesmo tempo, só duas levam.
    const pessoas = await Promise.all(Array.from({ length: 6 }, () => novoCliente()));
    const respostas = await Promise.all(pessoas.map((p) => resgatar(p, 'FESTA5')));
    assert.equal(respostas.filter((r) => r.status === 201).length, 2);
    assert.equal(respostas.filter((r) => r.corpo?.erro?.codigo === 'CUPOM_ESGOTADO').length, 4);
    assert.equal(await prisma.cupomCliente.count({ where: { cupom: { codigo: 'FESTA5' } } }), 3);
    const lista = (await api('GET', '/plataforma/cupons', { token: tk.admin })).corpo.cupons.find((c) => c.codigo === 'FESTA5');
    assert.equal(lista.situacao, 'ESGOTADO');
    assert.equal(lista.resgatados, 3);
  });

  test('cupom sem exigir celular confirmado: basta estar logado; uma vez por conta e pelo celular digitado', async () => {
    const r = await criarCupom({ codigo: 'LIVRE', exigirCelularVerificado: false, quantidade: 10 });
    assert.equal(r.status, 201);
    assert.equal(r.corpo.cupom.exigirCelularVerificado, false);
    assert.equal((await criarCupom({ codigo: 'PADRAO' })).corpo.cupom.exigirCelularVerificado, true, 'o padrão exige');

    const naoVerificado = await novoCliente({ verificado: false });
    assert.equal((await resgatar(naoVerificado, 'PADRAO')).corpo.erro.codigo, 'TELEFONE_NAO_VERIFICADO');
    assert.equal((await resgatar(naoVerificado, 'LIVRE')).status, 201);
    assert.equal((await resgatar(naoVerificado, 'LIVRE')).corpo.erro.codigo, 'CUPOM_JA_RESGATADO');

    // Outra conta com o mesmo celular digitado: não pega de novo.
    const mesmoNumero = await novoCliente({ verificado: false, telefone: naoVerificado.cliente.telefone });
    assert.equal((await resgatar(mesmoNumero, 'LIVRE')).corpo.erro.codigo, 'CUPOM_JA_RESGATADO');

    // Conta sem celular nenhum: pega uma vez (só a regra da conta).
    const semCelular = await novoCliente({ verificado: false });
    await prisma.cliente.update({ where: { id: semCelular.cliente.id }, data: { telefone: null } });
    assert.equal((await resgatar(semCelular, 'LIVRE')).status, 201);
    assert.equal((await resgatar(semCelular, 'LIVRE')).corpo.erro.codigo, 'CUPOM_JA_RESGATADO');
    assert.equal(await prisma.cupomCliente.count({ where: { cupom: { codigo: 'LIVRE' }, telefoneHash: null } }), 1);

    // O ADMIN liga a exigência depois: quem não confirmou não pega mais.
    const outro = await novoCliente({ verificado: false });
    await api('PATCH', `/plataforma/cupons/${r.corpo.cupom.id}`, { token: tk.admin, corpo: { exigirCelularVerificado: true } });
    assert.equal((await resgatar(outro, 'LIVRE')).corpo.erro.codigo, 'TELEFONE_NAO_VERIFICADO');
  });

  test('período e encerrado: antes do início, vencido e desativado', async () => {
    const futuro = await criarCupom({ codigo: 'NATAL', inicio: '2026-12-20T00:00:00-03:00', fim: '2026-12-26T00:00:00-03:00' });
    assert.equal(futuro.corpo.cupom.situacao, 'AGENDADO');
    const c = await novoCliente();
    assert.equal((await resgatar(c, 'NATAL')).corpo.erro.codigo, 'CUPOM_AINDA_NAO');
    agora = new Date('2026-12-26T00:00:00-03:00');
    assert.equal((await resgatar(c, 'NATAL')).corpo.erro.codigo, 'CUPOM_VENCIDO');
    agora = SABADO_20H;
    const des = await criarCupom({ codigo: 'DESLIGADO', ativo: false });
    assert.equal(des.corpo.cupom.situacao, 'DESATIVADO');
    assert.equal((await resgatar(c, 'DESLIGADO')).corpo.erro.codigo, 'CUPOM_ENCERRADO');
  });

  test('página do QR (cupomPublico): valor, regras e situação, sem dado do ADMIN nem de quem pegou', async () => {
    const { cupomPublico } = await import('../src/services/cupom.service.js');
    const festa = await cupomPublico(' festa-5 ', { agora });
    assert.deepEqual(Object.keys(festa).sort(), ['codigo', 'inicio', 'regras', 'situacao', 'valor']);
    assert.equal(festa.codigo, 'FESTA5');
    assert.equal(festa.valor, 'R$ 5');
    assert.equal(festa.situacao, 'ESGOTADO', 'os 3 foram pegos no teste do resgate');
    assert.equal((await cupomPublico('TAAKI15', { agora })).situacao, 'DISPONIVEL');
    assert.equal((await cupomPublico('TAAKI15', { agora })).valor, '15%');
    assert.equal((await cupomPublico('NATAL', { agora })).situacao, 'AINDA_NAO');
    assert.equal((await cupomPublico('NATAL', { agora: new Date('2026-12-26T00:00:00-03:00') })).situacao, 'VENCIDO');
    assert.equal((await cupomPublico('DESLIGADO', { agora })).situacao, 'ENCERRADO');
    assert.equal(await cupomPublico('NAOEXISTE', { agora }), null);
    assert.equal(await cupomPublico('ab', { agora }), null);
  });

  test('prévia e pedido: desconto só nos produtos, pedido mínimo, um uso, o formato do PDV instalado e a volta no cancelamento', async () => {
    await criarCupom({ codigo: 'DEZ', valorCentavos: 1000, minimoCentavos: 2000 });
    const c = await novoCliente();
    const { cupom } = (await resgatar(c, 'DEZ')).corpo;

    // Abaixo do mínimo: a prévia diz o motivo e não dá desconto; o envio é recusado.
    const sem = await previa(c);
    const abaixo = await previa(c, { cupomId: cupom.id });
    assert.equal(abaixo.corpo.previa.cupomEscolhido, null);
    assert.equal(abaixo.corpo.previa.cupomRecusado.codigo, 'CUPOM_PEDIDO_MINIMO');
    assert.equal(abaixo.corpo.previa.totalCentavos, sem.corpo.previa.totalCentavos);
    const recusado = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(), enderecoId: c.endereco.id, origem: 'APP', formaPagamento: 'DINHEIRO', totalEsperadoCentavos: sem.corpo.previa.totalCentavos, cupomId: cupom.id },
    });
    assert.equal(recusado.status, 422);
    assert.equal(recusado.corpo.erro.codigo, 'CUPOM_PEDIDO_MINIMO');

    // Com 2 lanches passa do mínimo: R$ 10 a menos nos produtos, a taxa igual.
    const duas = await previa(c, { cupomId: cupom.id }, 2);
    const semCupom = await previa(c, {}, 2);
    assert.equal(duas.corpo.previa.cupomEscolhido.descontoCentavos, 1000);
    assert.equal(duas.corpo.previa.cupom.nome, 'Cupom DEZ');
    assert.equal(duas.corpo.previa.taxaEntregaCentavos, semCupom.corpo.previa.taxaEntregaCentavos);
    assert.equal(duas.corpo.previa.totalCentavos, semCupom.corpo.previa.totalCentavos - 1000);

    const r = await pedir(c, { cupomId: cupom.id }, 2);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const p = r.corpo.pedido;
    assert.deepEqual(p.cupom, { codigo: 'DEZ', nome: 'Cupom DEZ', descontoCentavos: 1000 });
    assert.equal(p.cupomLancamento.nome, 'Cupom DEZ', 'o PDV instalado mostra como pago pelo Taaki');
    assert.equal(p.descontoCentavos, 1000);
    assert.equal(p.totalCentavos, p.subtotalCentavos + p.taxaEntregaCentavos - 1000);
    assert.equal((await carteira(c)).find((x) => x.id === cupom.id).situacao, 'USADO');

    // O mesmo cupom de novo: recusado.
    const deNovo = await api('POST', '/cliente/pedidos', {
      token: c.token,
      corpo: { itens: itens(2), enderecoId: c.endereco.id, origem: 'APP', formaPagamento: 'DINHEIRO', totalEsperadoCentavos: duas.corpo.previa.totalCentavos, cupomId: cupom.id },
    });
    assert.equal(deNovo.corpo.erro.codigo, 'CUPOM_USADO');

    // A loja cancela: o cupom volta para a carteira; o pedido guarda o que valeu.
    assert.equal((await api('PATCH', `/equipe/pedidos/${p.id}/cancelar`, { token: tk.ana })).status, 200);
    assert.equal((await carteira(c)).find((x) => x.id === cupom.id).situacao, 'DISPONIVEL');
    const usado = await pedir(c, { cupomId: cupom.id }, 2);
    assert.equal(usado.status, 201);

    // Finalizado: nenhum lançamento no livro-razão (o Taaki paga fora do sistema).
    assert.equal((await api('PATCH', `/equipe/pedidos/${usado.corpo.pedido.id}/finalizar`, { token: tk.ana, corpo: { formaPagamento: 'DINHEIRO' } })).status, 200);
    assert.equal(await prisma.lancamentoLoja.count({ where: { pedidoId: usado.corpo.pedido.id } }), 0);
  });

  test('porcentagem com teto; cupom de outra pessoa; só pelo app', async () => {
    const c = await novoCliente();
    const { cupom } = (await resgatar(c, 'TAAKI15')).corpo;
    const uma = await previa(c, { cupomId: cupom.id });
    const sub = uma.corpo.previa.subtotalCentavos;
    assert.equal(uma.corpo.previa.cupomEscolhido.descontoCentavos, Math.min(300, Math.floor((sub * 15 + 50) / 100)));
    const muitas = await previa(c, { cupomId: cupom.id }, 10);
    assert.equal(muitas.corpo.previa.cupomEscolhido.descontoCentavos, 300, 'teto de R$ 3,00');

    const outro = await novoCliente();
    assert.equal((await previa(outro, { cupomId: cupom.id })).corpo.previa.cupomRecusado.codigo, 'CUPOM_INVALIDO');
    const site = await api('POST', '/cliente/pedidos/previa', { token: c.token, corpo: { itens: itens(), enderecoId: c.endereco.id, cupomId: cupom.id } });
    assert.equal(site.status, 422);
  });

  test('ADMIN: editar com resgates, detalhe com quem pegou e relatório por loja', async () => {
    const festa = (await api('GET', '/plataforma/cupons', { token: tk.admin })).corpo.cupons.find((c) => c.codigo === 'FESTA5');
    assert.equal((await api('PATCH', `/plataforma/cupons/${festa.id}`, { token: tk.admin, corpo: { quantidade: 2 } })).corpo.erro.codigo, 'QUANTIDADE_MENOR');
    assert.equal((await api('PATCH', `/plataforma/cupons/${festa.id}`, { token: tk.admin, corpo: { codigo: 'OUTRO' } })).corpo.erro.codigo, 'CUPOM_COM_RESGATES');
    const mais = await api('PATCH', `/plataforma/cupons/${festa.id}`, { token: tk.admin, corpo: { quantidade: 5 } });
    assert.equal(mais.corpo.cupom.situacao, 'NO_AR');
    assert.equal(mais.corpo.cupom.restantes, 2);

    const dez = (await api('GET', '/plataforma/cupons', { token: tk.admin })).corpo.cupons.find((c) => c.codigo === 'DEZ');
    assert.equal(dez.usados, 1);
    assert.equal(dez.descontoCentavos, 1000, 'o pedido cancelado não conta');
    const det = (await api('GET', `/plataforma/cupons/${dez.id}`, { token: tk.admin })).corpo;
    assert.equal(det.resgates.length, 1);
    assert.equal(det.resgates[0].pedido.loja, 'Cabana Boemia');
    assert.ok(det.resgates[0].cliente.nome.startsWith('Cliente'));

    const rel = (await api('GET', '/plataforma/cupons/relatorio', { token: tk.admin })).corpo.relatorio;
    assert.equal(rel.quantidade, 1);
    assert.equal(rel.descontoCentavos, 1000);
    assert.equal(rel.lojas[0].loja.nome, 'Cabana Boemia');
    assert.equal(rel.lojas[0].pedidos[0].codigo, 'DEZ');
    const antigo = (await api('GET', '/plataforma/cupons/relatorio?de=2020-01-01T00:00:00-03:00&ate=2020-02-01T00:00:00-03:00', { token: tk.admin })).corpo.relatorio;
    assert.equal(antigo.quantidade, 0, 'fora do período');
    const soFesta = (await api('GET', `/plataforma/cupons/relatorio?cupomId=${festa.id}`, { token: tk.admin })).corpo.relatorio;
    assert.equal(soFesta.quantidade, 0);
  });
});
