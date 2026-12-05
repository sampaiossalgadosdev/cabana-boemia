/**
 * Auditoria: monta uma API de verdade (HTTP + socket) no banco de TESTE com N lojas, entregadores
 * e clientes. Usado pelos testes de corrida, chamado, entrega, dinheiro, cupom e segurança.
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resetarBancoDeTeste } from '../test/helpers/banco.js';
import { ENV_PRODUCAO_SIMULADA, CHAVE_HEX, aplicarEnv, criarMercadoPagoFalso, criarExpoFalso, clienteHttp, conectarSocket, assinarWebhook } from './apoio.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

export async function montarAmbiente({
  lojas: defs = [{ slug: 'loja-a', modo: 'PLATAFORMA', online: true }, { slug: 'loja-b', modo: 'PROPRIO', online: false }],
  entregadores: nEntregadores = 3,
  agoraInicial = new Date('2026-12-11T12:00:00-03:00'),
  env = {},
  appOpcoes = {},
  porta = 0,
} = {}) {
  const restaurarEnv = aplicarEnv({ ...ENV_PRODUCAO_SIMULADA, ...env });
  resetarBancoDeTeste();
  const { prisma } = await import('../src/lib/prisma.js');
  const { seed } = await import('../prisma/seed.js');
  const { criarApp } = await import('../src/app.js');
  const { criarTempoReal } = await import('../src/lib/tempoReal.js');
  const usuarios = await import('../src/services/usuario.service.js');
  const { criarServicoPagamentos } = await import('../src/services/pagamento.service.js');
  const { criarServicoConexaoMp } = await import('../src/services/conexaoMp.service.js');
  const { criarClienteMercadoPago } = await import('../src/lib/mercadoPago.js');
  const { cifrar } = await import('../src/lib/cifra.js');
  const { usarEnviadorPush, criarEnviadorPush } = await import('../src/lib/push.js');
  const { gerarTokenCliente } = await import('../src/lib/tokens.js');

  const relogio = { agora: agoraInicial };
  const avancar = (min) => {
    relogio.agora = new Date(relogio.agora.getTime() + min * 60_000);
  };
  const contas = {};
  defs.forEach((d, i) => {
    if (d.online) contas[`APP_USR-${d.slug}`] = String(8000 + i);
  });
  const mp = criarMercadoPagoFalso({ contas });
  const expo = criarExpoFalso();
  const baseRef = { base: '' };
  const http_ = clienteHttp(baseRef);
  const { api } = http_;

  const lojas = [];
  for (const [i, d] of defs.entries()) {
    await seed(prisma, {
      log: () => {},
      caminho: path.join(PASTA, 'x.json'),
      cardapio: {
        loja: { slug: d.slug, corPrimaria: '#1E7B3C' },
        pratoPorKg: false,
        restaurante: { nome: d.nome ?? d.slug, cidade: 'Abatiá - PR' },
        turnos: [{ nome: 'Dia todo', horarios: DIAS.map((dia) => ({ dia, inicio: '00:00', fim: '23:59' })) }],
        insumos: [{ nome: 'Pão', estoque_inicial: 100000 }],
        areaEntrega: [
          { bairro: 'Centro', taxa_centavos: 400 },
          { bairro: 'Vila Nova', taxa_centavos: 500 },
        ],
        categorias: [
          { nome: 'Lanches', turnos: ['Dia todo'], produtos: [{ nome: 'X-Tudo', preco_centavos: 2390, insumos: [{ insumo: 'Pão', qtd: 1 }] }] },
          { nome: 'Bebidas', turnos: ['Dia todo'], produtos: [{ nome: 'Refri', preco_centavos: 650 }] },
        ],
      },
    });
    const loja = await prisma.loja.findUniqueOrThrow({ where: { slug: d.slug } });
    await prisma.loja.update({ where: { id: loja.id }, data: { modoEntrega: d.modo, aceitaRetirada: true, pagamentoOnlineAtivo: Boolean(d.online), whatsapp: '5543999990000' } });
    if (d.online) {
      await prisma.conexaoMercadoPago.create({
        data: { lojaId: loja.id, mpUserId: String(8000 + i), accessTokenCifrado: cifrar(`APP_USR-${d.slug}`, Buffer.from(CHAVE_HEX, 'hex')), status: 'CONECTADA' },
      });
    }
    const email = `dono@${d.slug}.test`;
    await usuarios.criarDono({ nome: `Dono ${d.slug}`, email, senha: 'senha-do-dono', lojaId: loja.id });
    await usuarios.criarAtendente({ nome: `Atendente ${d.slug}`, email: `atendente@${d.slug}.test`, senha: 'senha-da-atendente', lojaId: loja.id });
    await prisma.produto.updateMany({ where: { lojaId: loja.id }, data: { disponivelHoje: true, ativo: true } });
    const produtos = await prisma.produto.findMany({ where: { lojaId: loja.id }, orderBy: { id: 'asc' } });
    lojas.push({ ...d, id: loja.id, conta: d.online ? String(8000 + i) : null, emailDono: email, produtos });
  }
  const bairros = {};
  for (const nome of ['Centro', 'Vila Nova']) bairros[nome] = await prisma.bairro.findUniqueOrThrow({ where: { nome } });
  await prisma.taxaBairroTaaki.create({ data: { bairroId: bairros.Centro.id, taxaCentavos: 600, ativo: true } });
  await prisma.taxaBairroTaaki.create({ data: { bairroId: bairros['Vila Nova'].id, taxaCentavos: 700, ativo: true } });
  await prisma.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1, percentualEntregador: 100 }, update: { percentualEntregador: 100 } });
  await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@auditoria.test', senha: 'senha-do-admin' });
  await usuarios.promoverAAdmin('admin@auditoria.test');

  const clienteMp = criarClienteMercadoPago({ fetch: mp.fetch, config: { clientId: 'APP', clientSecret: 'segredo', redirectUri: ENV_PRODUCAO_SIMULADA.MP_REDIRECT_URI } });
  const avisos = [];
  const log = { warn: (m) => avisos.push(String(m)), info: () => {} };
  const pagamentos = criarServicoPagamentos({ mercadoPago: clienteMp, log });
  const conexaoMp = criarServicoConexaoMp({ mercadoPago: clienteMp, log, pagamentos });
  usarEnviadorPush(criarEnviadorPush({ fetch: expo.fetch, token: 'token-do-expo-falso', log: (m) => avisos.push(m) }));
  const mapas = { async distanciaDoPedido() { return { latitudeLoja: null, longitudeLoja: null, latitudeEntrega: null, longitudeEntrega: null, distanciaMetros: null, distanciaOrigem: null }; } };
  const servidor = http.createServer(criarApp({ log: false, relogio: () => relogio.agora, mapas, pagamentos, conexaoMp, ...appOpcoes }));
  const io = criarTempoReal(servidor);
  await new Promise((res) => servidor.listen(porta, res));
  const origem = `http://127.0.0.1:${servidor.address().port}`;
  baseRef.base = `${origem}/api`;

  const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo?.accessToken;
  const tk = { admin: await login('admin@auditoria.test', 'senha-do-admin') };
  for (const l of lojas) {
    l.dono = await login(l.emailDono, 'senha-do-dono');
    l.atendente = await login(`atendente@${l.slug}.test`, 'senha-da-atendente');
    await api('POST', '/equipe/caixa/abrir', { token: l.dono, corpo: { valorInicialCentavos: 10_000 } });
  }

  const entregadores = [];
  async function novoEntregador({ online = true, socket = false, plataforma = 'android' } = {}) {
    const i = entregadores.length + 1;
    const dados = {
      nome: `Entregador ${i}`, email: `e${i}@auditoria.test`, senha: 'senha-do-entregador', telefone: `4399888${String(1000 + i).slice(-4)}`, chavePix: `chave-pix-${i}@exemplo.com`,
      dataNascimento: '1995-03-10', cnhCategoria: 'A', cnhPrimeiraHabilitacao: '2015-06-01', cursoMotofrete: true, colete: true,
    };
    const c = await api('POST', '/plataforma/entregadores', { token: tk.admin, corpo: dados });
    if (c.status !== 201) throw new Error(JSON.stringify(c.corpo));
    const token = await login(dados.email, dados.senha);
    if (online) await api('PUT', '/entregador/online', { token, corpo: { online: true } });
    await api('PUT', '/entregador/aparelho', { token, corpo: { token: `ExponentPushToken[aparelho-${i}]`, plataforma } });
    const e = { id: c.corpo.entregador.id, nome: dados.nome, email: dados.email, token, s: null };
    if (socket) {
      e.s = conectarSocket(origem, token);
      await e.s.pronto;
    }
    entregadores.push(e);
    return e;
  }
  for (let i = 0; i < nEntregadores; i++) await novoEntregador();

  let seqCliente = 0;
  async function novoCliente({ bairro = 'Centro', verificado = true, telefone } = {}) {
    seqCliente++;
    const cliente = await prisma.cliente.create({
      data: {
        nome: `Cliente ${seqCliente}`, email: `cliente${seqCliente}@exemplo.com`,
        telefone: telefone ?? `4399${String(1000000 + seqCliente).slice(-7)}`, telefoneVerificado: verificado, telefoneVerificadoEm: verificado ? relogio.agora : null,
      },
    });
    const endereco = await prisma.endereco.create({
      data: { clienteId: cliente.id, rua: `Rua ${seqCliente}`, numero: '1', bairroId: bairros[bairro].id, principal: true, complemento: 'Casa verde', referencia: 'Perto da igreja' },
    });
    return { cliente, endereco, token: gerarTokenCliente(cliente) };
  }

  /** Pedido do app com o total da prévia. `pagamento`: DINHEIRO | PIX | CARTAO | RETIRADA */
  async function pedir(cli, loja, { pagamento = 'DINHEIRO', itens } = {}) {
    itens ??= [{ produtoId: loja.produtos[0].id, quantidade: 1 }];
    const entrega = pagamento === 'RETIRADA' ? { retirarNoBalcao: true } : { enderecoId: cli.endereco.id };
    const pv = await api('POST', '/cliente/pedidos/previa', { token: cli.token, corpo: { itens, origem: 'APP', lojaSlug: loja.slug, ...entrega } });
    if (pv.status !== 200) return pv;
    const corpo = { itens, origem: 'APP', lojaSlug: loja.slug, totalEsperadoCentavos: pv.corpo.previa.totalCentavos, ...entrega };
    if (pagamento === 'PIX' || pagamento === 'CARTAO') corpo.pagamentoOnline = pagamento;
    else corpo.formaPagamento = 'DINHEIRO';
    const res = await api('POST', '/cliente/pedidos', { token: cli.token, corpo });
    res.previa = pv.corpo.previa;
    return res;
  }

  async function aprovarPix(pedidoId, loja) {
    const p = await prisma.pagamento.findFirst({ where: { pedidoId }, orderBy: { id: 'desc' } });
    mp.aprovarPix(p.mpPaymentId);
    return webhook(p.mpPaymentId, loja);
  }
  async function webhook(mpId, loja, { requestId = `req-${Math.random().toString(36).slice(2)}`, id = Math.floor(Math.random() * 1e9) } = {}) {
    const dataId = String(mpId);
    const res = await api('POST', `/mercadopago/webhook?data.id=${dataId}&type=payment`, {
      corpo: { id, type: 'payment', action: 'payment.updated', user_id: Number(loja.conta), data: { id: dataId } },
      headers: { 'x-signature': assinarWebhook({ dataId, requestId, agora: relogio.agora }), 'x-request-id': requestId },
    });
    await pagamentos.aguardarProcessamentos();
    return res;
  }

  async function encerrar() {
    usarEnviadorPush(null);
    for (const e of entregadores) e.s?.socket.close();
    io.close();
    await new Promise((res) => servidor.close(res));
    await prisma.$disconnect();
    restaurarEnv();
  }

  return { prisma, api, http: http_, relogio, avancar, mp, expo, avisos, lojas, bairros, entregadores, novoEntregador, novoCliente, pedir, aprovarPix, webhook, tk, login, origem, pagamentos, encerrar };
}
