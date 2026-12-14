#!/usr/bin/env node
// Seed FALSO da auditoria de segurança (banco local). Todos os dados são inventados.
//
//   node scripts/seguranca/seed-falso.mjs            (banco vazio: só as migrations)
//   node scripts/seguranca/seed-falso.mjs --resetar  (apaga o banco LOCAL e semeia de novo)
//
// A trava local vem primeiro: aborta se o banco não for localhost e bloqueia a rede externa.
// O cadastro passa pelos mesmos services/rotas da API (uma instância da API em processo, numa porta
// aleatória de 127.0.0.1), com o Mercado Pago e o push do Expo FALSOS da auditoria (api/auditoria).
//
// O que cria (senhas locais, só deste ambiente):
//   ADMIN            admin@seguranca.invalid                    Admin-Falso-123
//   Loja seg-plataforma  (entregadores do Taaki, Pix/cartão online falso, aceite automático)
//   Loja seg-propria     (motoboy próprio, salão pelo celular ligado)
//   Loja seg-manual      (aceite manual dos pedidos)
//   Em cada loja: dono@<slug>.invalid / Dono-Falso-123, atendente@<slug>.invalid / Atendente-Falso-123,
//                 garcom@<slug>.invalid / Garcom-Falso-123; caixa aberto.
//   Entregadores: entregador1@seguranca.invalid e entregador2@… / Entregador-Falso-123 (online)
//   Clientes: Cliente Falso Um/Dois/Três, telefones 43990000001..3 (verificados; login pelo celular
//             no modo test com os códigos 111111, 222222, 333333) e um endereço cada.
//   Cupom de lançamento ligado (7% até R$ 3, exige telefone verificado), 3 anúncios no ar,
//   pedidos em vários status e formas de pagamento.
import './trava-local.mjs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const API = path.join(RAIZ, 'api');
const SENHA = { admin: 'Admin-Falso-123', dono: 'Dono-Falso-123', atendente: 'Atendente-Falso-123', garcom: 'Garcom-Falso-123', entregador: 'Entregador-Falso-123' };
const DIAS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

if (process.argv.includes('--resetar')) {
  console.log('[seed-falso] apagando o banco LOCAL (prisma migrate reset)...');
  const r = spawnSync('npx', ['prisma', 'migrate', 'reset', '--force', '--skip-seed'], {
    cwd: API,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, CHECKPOINT_DISABLE: '1' },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const { prisma } = await import('../../api/src/lib/prisma.js');
const { seed } = await import('../../api/prisma/seed.js');
const { criarApp } = await import('../../api/src/app.js');
const { criarTempoReal } = await import('../../api/src/lib/tempoReal.js');
const usuarios = await import('../../api/src/services/usuario.service.js');
const { criarServicoPagamentos } = await import('../../api/src/services/pagamento.service.js');
const { criarServicoConexaoMp } = await import('../../api/src/services/conexaoMp.service.js');
const { criarClienteMercadoPago } = await import('../../api/src/lib/mercadoPago.js');
const { cifrar } = await import('../../api/src/lib/cifra.js');
const { usarEnviadorPush, criarEnviadorPush } = await import('../../api/src/lib/push.js');
const { criarMercadoPagoFalso, criarExpoFalso, clienteHttp, assinarWebhook } = await import('../../api/auditoria/apoio.js');

if (await prisma.loja.findUnique({ where: { slug: 'seg-plataforma' } })) {
  console.error('[seed-falso] O banco local já tem o seed falso. Use --resetar para apagar e semear de novo.');
  await prisma.$disconnect();
  process.exit(1);
}

const LOJAS = [
  { slug: 'seg-plataforma', nome: 'Lanchonete Falsa Plataforma', modo: 'PLATAFORMA', online: true, aceite: 'AUTOMATICO', conta: '9001', cor: '#1E7B3C' },
  { slug: 'seg-propria', nome: 'Pastelaria Falsa Própria', modo: 'PROPRIO', online: false, aceite: 'AUTOMATICO', cor: '#1F4E9C' },
  { slug: 'seg-manual', nome: 'Pizzaria Falsa Manual', modo: 'PROPRIO', online: false, aceite: 'MANUAL', cor: '#7A1FA2' },
];
const tokenMp = (slug) => `APP_USR-falso-${slug}`;
const mp = criarMercadoPagoFalso({ contas: Object.fromEntries(LOJAS.filter((l) => l.online).map((l) => [tokenMp(l.slug), l.conta])) });
const expo = criarExpoFalso();
usarEnviadorPush(criarEnviadorPush({ fetch: expo.fetch, token: '', log: () => {} }));
const clienteMp = criarClienteMercadoPago({
  fetch: mp.fetch,
  config: { clientId: process.env.MP_CLIENT_ID, clientSecret: process.env.MP_CLIENT_SECRET, redirectUri: process.env.MP_REDIRECT_URI },
});
const silencioso = { warn: () => {}, info: () => {} };
const pagamentos = criarServicoPagamentos({ mercadoPago: clienteMp, log: silencioso });
const conexaoMp = criarServicoConexaoMp({ mercadoPago: clienteMp, log: silencioso, pagamentos });
const mapas = { async distanciaDoPedido() { return { latitudeLoja: null, longitudeLoja: null, latitudeEntrega: null, longitudeEntrega: null, distanciaMetros: null, distanciaOrigem: null }; } };

const servidor = http.createServer(criarApp({ log: false, mapas, pagamentos, conexaoMp }));
const io = criarTempoReal(servidor);
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const origem = `http://127.0.0.1:${servidor.address().port}`;
const { api } = clienteHttp({ base: `${origem}/api` });

async function esperar(promessa, status, rotulo) {
  const r = await promessa;
  const lista = Array.isArray(status) ? status : [status];
  if (!lista.includes(r.status)) throw new Error(`${rotulo}: HTTP ${r.status} ${JSON.stringify(r.corpo)?.slice(0, 400)}`);
  return r.corpo;
}
const login = async (email, senha) => (await esperar(api('POST', '/auth/login', { corpo: { email, senha } }), 200, `login ${email}`)).accessToken;
const resumo = [];

try {
  // ── Lojas, cardápio e área de entrega (pelo seed oficial, um JSON em memória por loja) ──
  for (const l of LOJAS) {
    await seed(prisma, {
      log: () => {},
      caminho: path.join(API, 'prisma', 'x.json'),
      cardapio: {
        loja: { slug: l.slug, corPrimaria: l.cor, descricao: 'Loja inventada para a auditoria de segurança' },
        pratoPorKg: false,
        restaurante: { nome: l.nome, cidade: 'Abatiá - PR' },
        turnos: [{ nome: 'Dia todo', horarios: DIAS.map((dia) => ({ dia, inicio: '00:00', fim: '23:59' })) }],
        insumos: [{ nome: 'Pão falso', estoque_inicial: 500 }],
        areaEntrega: [
          { bairro: 'Centro', taxa_centavos: 400 },
          { bairro: 'Vila Nova', taxa_centavos: 500 },
        ],
        categorias: [
          {
            nome: 'Lanches',
            turnos: ['Dia todo'],
            produtos: [
              { nome: 'X-Falso', preco_centavos: 2390, insumos: [{ insumo: 'Pão falso', qtd: 1 }] },
              { nome: 'X-Teste Duplo', preco_centavos: 3150, insumos: [{ insumo: 'Pão falso', qtd: 1 }] },
            ],
          },
          { nome: 'Bebidas', turnos: ['Dia todo'], produtos: [{ nome: 'Refri Falso Lata', preco_centavos: 650 }, { nome: 'Suco Falso', preco_centavos: 900 }] },
          { nome: 'Cervejas', turnos: ['Dia todo'], produtos: [{ nome: 'Cerveja Falsa Lata', preco_centavos: 790 }] },
        ],
      },
    });
    const loja = await prisma.loja.findUniqueOrThrow({ where: { slug: l.slug } });
    l.id = loja.id;
    await prisma.loja.update({
      where: { id: loja.id },
      data: { modoEntrega: l.modo, aceitaRetirada: true, aceitePedidos: l.aceite, pagamentoOnlineAtivo: l.online, whatsapp: '5543990009999', razaoSocial: `${l.nome} LTDA (falsa)`, endereco: 'Rua Inventada, 0 - Centro' },
    });
    if (l.online) {
      // Conexão Mercado Pago FALSA: token inventado, cifrado com a TOKEN_ENCRYPTION_KEY local; sem
      // refresh e sem validade (a renovação diária nunca tenta chamar o Mercado Pago real).
      await prisma.conexaoMercadoPago.create({ data: { lojaId: loja.id, mpUserId: l.conta, accessTokenCifrado: cifrar(tokenMp(l.slug)), status: 'CONECTADA' } });
    }
    await prisma.produto.updateMany({ where: { lojaId: loja.id }, data: { disponivelHoje: true, ativo: true } });
    l.produtos = await prisma.produto.findMany({ where: { lojaId: loja.id }, orderBy: { id: 'asc' } });
    l.porNome = Object.fromEntries(l.produtos.map((p) => [p.nome, p.id]));

    await usuarios.criarDono({ nome: `Dono Falso ${l.slug}`, email: `dono@${l.slug}.invalid`, senha: SENHA.dono, lojaId: loja.id });
    await usuarios.criarAtendente({ nome: `Atendente Falsa ${l.slug}`, email: `atendente@${l.slug}.invalid`, senha: SENHA.atendente, lojaId: loja.id });
    await usuarios.criarAtendente({ nome: `Garçom Falso ${l.slug}`, email: `garcom@${l.slug}.invalid`, senha: SENHA.garcom, lojaId: loja.id, papel: 'GARCOM' });
  }
  const bairros = Object.fromEntries(
    await Promise.all(['Centro', 'Vila Nova'].map(async (nome) => [nome, await prisma.bairro.findUniqueOrThrow({ where: { nome } })])),
  );
  await prisma.taxaBairroTaaki.createMany({
    data: [
      { bairroId: bairros.Centro.id, taxaCentavos: 600, ativo: true },
      { bairroId: bairros['Vila Nova'].id, taxaCentavos: 700, ativo: true },
    ],
  });
  await prisma.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1, percentualEntregador: 100 }, update: { percentualEntregador: 100 } });

  await usuarios.criarDono({ nome: 'Admin Falso da Plataforma', email: 'admin@seguranca.invalid', senha: SENHA.admin });
  await usuarios.promoverAAdmin('admin@seguranca.invalid');
  const admin = await login('admin@seguranca.invalid', SENHA.admin);
  resumo.push('ADMIN, 3 lojas com cardápio, donos, atendentes e garçons');

  for (const l of LOJAS) {
    l.dono = await login(`dono@${l.slug}.invalid`, SENHA.dono);
    l.atendente = await login(`atendente@${l.slug}.invalid`, SENHA.atendente);
    await esperar(api('POST', '/equipe/caixa/abrir', { token: l.dono, corpo: { valorInicialCentavos: 10_000 } }), 201, `caixa ${l.slug}`);
    const cats = await esperar(api('GET', '/retaguarda/categorias', { token: l.dono }), 200, 'categorias');
    const cerveja = (cats.categorias ?? cats).find((c) => c.nome === 'Cervejas');
    await esperar(api('PATCH', `/retaguarda/categorias/${cerveja.id}`, { token: l.dono, corpo: { alcoolica: true } }), 200, 'cerveja +18');
  }
  const [A, B, C] = LOJAS;
  await esperar(api('PUT', '/retaguarda/salao-celular', { token: B.dono, corpo: { ativo: true } }), 200, 'salão pelo celular');
  B.garcom = await login(`garcom@${B.slug}.invalid`, SENHA.garcom);

  // ── Entregadores (online) ──
  const entregadores = [];
  for (const i of [1, 2]) {
    const dados = {
      nome: `Entregador Falso ${i}`, email: `entregador${i}@seguranca.invalid`, senha: SENHA.entregador, telefone: `4399880000${i}`,
      chavePix: `pix-falso-${i}@seguranca.invalid`, dataNascimento: '1995-03-10', cnhCategoria: 'A', cnhPrimeiraHabilitacao: '2015-06-01', cursoMotofrete: true, colete: true,
    };
    await esperar(api('POST', '/plataforma/entregadores', { token: admin, corpo: dados }), 201, `entregador ${i}`);
    const token = await login(dados.email, dados.senha);
    await esperar(api('PUT', '/entregador/online', { token, corpo: { online: true } }), 200, 'online');
    entregadores.push({ token });
  }
  resumo.push('2 entregadores online');

  // ── Cupom de lançamento (primeira compra pelo app) ──
  const agora = Date.now();
  await esperar(
    api('PUT', '/plataforma/cupom-lancamento', {
      token: admin,
      corpo: { ativo: true, inicio: new Date(agora - 86_400_000).toISOString(), fim: new Date(agora + 60 * 86_400_000).toISOString(), percentual: 7, tetoCentavos: 300, exigirVerificado: true },
    }),
    200,
    'cupom',
  );
  resumo.push('cupom de lançamento ligado (7% até R$ 3,00, telefone verificado)');

  // ── Anúncios (imagem 1x1, anunciante inventado; CPF de teste 111.444.777-35) ──
  const r = await fetch(`${origem}/api/plataforma/anuncios/imagens`, { method: 'POST', headers: { authorization: `Bearer ${admin}`, 'content-type': 'image/png' }, body: PNG_1x1 });
  if (r.status !== 201 && r.status !== 200) throw new Error(`imagem do anúncio: HTTP ${r.status} ${await r.text()}`);
  const { imagemId } = await r.json();
  const baseAnuncio = { anuncianteDocumento: '11144477735', imagemId, inicio: new Date(agora - 3_600_000).toISOString(), fim: new Date(agora + 30 * 86_400_000).toISOString(), valorPagoCentavos: 10_000, naoDirigidoACriancas: true };
  for (const extra of [
    { anuncianteNome: 'Anunciante Falso WhatsApp', destino: 'WHATSAPP', destinoWhatsapp: '5543990008888' },
    { anuncianteNome: 'Anunciante Falso Loja', destino: 'LOJA', destinoLojaId: A.id },
    { anuncianteNome: 'Anunciante Falso Só Imagem', destino: 'NENHUM' },
  ]) {
    await esperar(api('POST', '/plataforma/anuncios', { token: admin, corpo: { ...baseAnuncio, ...extra } }), 201, `anúncio ${extra.destino}`);
  }
  resumo.push('3 anúncios no ar (WhatsApp, loja, só imagem)');

  // ── Clientes (telefone verificado = número do PHONE_TEST_NUMBERS) ──
  const { gerarTokenCliente } = await import('../../api/src/lib/tokens.js');
  const clientes = [];
  for (const [i, nome] of ['Um', 'Dois', 'Três'].entries()) {
    const n = i + 1;
    const cliente = await prisma.cliente.create({
      data: { nome: `Cliente Falso ${nome}`, email: `cliente${n}@seguranca.invalid`, telefone: `4399000000${n}`, telefoneVerificado: true, telefoneVerificadoEm: new Date() },
    });
    const endereco = await prisma.endereco.create({
      data: { clienteId: cliente.id, rua: `Rua Inventada ${n}`, numero: String(100 + n), bairroId: bairros[n === 2 ? 'Vila Nova' : 'Centro'].id, principal: true, complemento: 'Casa falsa', referencia: 'Perto de lugar nenhum' },
    });
    clientes.push({ cliente, endereco, token: gerarTokenCliente(cliente) });
  }
  resumo.push('3 clientes com endereço');

  async function pedirApp(cli, loja, { pagamento = 'DINHEIRO', itens, retirada = false } = {}) {
    itens ??= [{ produtoId: loja.porNome['X-Falso'], quantidade: 1 }];
    const entrega = retirada ? { retirarNoBalcao: true } : { enderecoId: cli.endereco.id };
    const pv = await esperar(api('POST', '/cliente/pedidos/previa', { token: cli.token, corpo: { itens, origem: 'APP', lojaSlug: loja.slug, ...entrega } }), 200, 'prévia');
    const corpo = { itens, origem: 'APP', lojaSlug: loja.slug, totalEsperadoCentavos: pv.previa.totalCentavos, chaveIdempotencia: randomUUID(), ...entrega };
    if (pagamento === 'PIX' || pagamento === 'CARTAO') corpo.pagamentoOnline = pagamento;
    else corpo.formaPagamento = pagamento;
    return (await esperar(api('POST', '/cliente/pedidos', { token: cli.token, corpo }), 201, `pedido ${loja.slug} ${pagamento}`)).pedido;
  }
  async function webhook(mpId, loja) {
    const dataId = String(mpId);
    const requestId = randomUUID();
    await esperar(
      api('POST', `/mercadopago/webhook?data.id=${dataId}&type=payment`, {
        corpo: { id: Date.now(), type: 'payment', action: 'payment.updated', user_id: Number(loja.conta), data: { id: dataId } },
        headers: { 'x-signature': assinarWebhook({ dataId, requestId, agora: new Date(), segredo: process.env.MP_WEBHOOK_SECRET }), 'x-request-id': requestId },
      }),
      200,
      'webhook',
    );
    await pagamentos.aguardarProcessamentos();
  }
  const equipe = (loja, metodo, rota, corpo, status = 200) => esperar(api(metodo, `/equipe${rota}`, { token: loja.dono, corpo }), status, `${metodo} ${rota}`);
  const [c1, c2, c3] = clientes;

  // Loja PLATAFORMA: dinheiro com o ciclo inteiro do entregador (finalizado), Pix aprovado e aceito,
  // cartão aprovado (crédito), Pix desistido (expirado), retirada cancelada pela loja e um chamado
  // esperando entregador.
  const p1 = await pedirApp(c1, A, { itens: [{ produtoId: A.porNome['X-Falso'], quantidade: 2 }] }); // 1º pedido do c1: cupom
  await equipe(A, 'PATCH', `/pedidos/${p1.id}/pronto`);
  const [e1] = entregadores;
  for (const passo of ['aceitar', 'retirei', 'cheguei', 'entregue']) {
    await esperar(api('POST', `/entregador/chamados/${p1.id}/${passo}`, { token: e1.token }), [200, 201], `entregador ${passo}`);
  }
  await equipe(A, 'PATCH', `/pedidos/${p1.id}/finalizar`, { formaPagamento: 'DINHEIRO' });

  const p2 = await pedirApp(c2, A, { pagamento: 'PIX' });
  const pg2 = await prisma.pagamento.findFirstOrThrow({ where: { pedidoId: p2.id }, orderBy: { id: 'desc' } });
  mp.aprovarPix(pg2.mpPaymentId);
  await webhook(pg2.mpPaymentId, A);
  await equipe(A, 'PATCH', `/pedidos/${p2.id}/aceitar`);

  const p3 = await pedirApp(c3, A, { pagamento: 'CARTAO', itens: [{ produtoId: A.porNome['X-Teste Duplo'], quantidade: 1 }] });
  const prefId = [...mp.preferencias.keys()].at(-1);
  const pagoCartao = mp.pagarCartao(prefId, { tipo: 'credit_card' });
  await webhook(pagoCartao.id, A);

  const p4 = await pedirApp(c1, A, { pagamento: 'PIX', itens: [{ produtoId: A.porNome['Suco Falso'], quantidade: 1 }] });
  await esperar(api('POST', `/cliente/pedidos/${p4.id}/desistir-pagamento`, { token: c1.token }), 200, 'desistir do Pix');

  const p5 = await pedirApp(c2, A, { retirada: true, itens: [{ produtoId: A.porNome['Refri Falso Lata'], quantidade: 2 }] });
  await equipe(A, 'PATCH', `/pedidos/${p5.id}/cancelar`);

  const p6 = await pedirApp(c3, A, { itens: [{ produtoId: A.porNome['X-Teste Duplo'], quantidade: 1 }] });
  await equipe(A, 'PATCH', `/pedidos/${p6.id}/pronto`);
  resumo.push('loja plataforma: finalizado (dinheiro, entregador), Pix aprovado e aceito, cartão aprovado, Pix expirado, retirada cancelada, chamado esperando');

  // Loja PRÓPRIA: pedido do app em preparo e saindo, pedido do PDV no débito finalizado, comanda do
  // salão aberta pelo garçom.
  const p7 = await pedirApp(c2, B, { itens: [{ produtoId: B.porNome['X-Falso'], quantidade: 1 }, { produtoId: B.porNome['Suco Falso'], quantidade: 1 }] });
  await equipe(B, 'PATCH', `/pedidos/${p7.id}/status`, { status: 'SAIU_ENTREGA' });
  const p8 = await pedirApp(c3, B, { itens: [{ produtoId: B.porNome['Refri Falso Lata'], quantidade: 1 }] });
  await equipe(B, 'PATCH', `/pedidos/${p8.id}/status`, { status: 'EM_PREPARO' });
  const cliPdv = await equipe(B, 'POST', '/clientes', { nome: 'Cliente Falso do Balcão', telefone: '43990000099', endereco: { rua: 'Rua Inventada do Balcão', numero: '9', bairroId: bairros.Centro.id, complemento: 'Fundos', referencia: 'Nenhuma' } }, 201);
  const idCliPdv = cliPdv.cliente?.id ?? cliPdv.id;
  const endPdv = (cliPdv.cliente ?? cliPdv).enderecos[0].id;
  const p9 = await equipe(B, 'POST', '/pedidos', { clienteId: idCliPdv, enderecoId: endPdv, itens: [{ produtoId: B.porNome['X-Teste Duplo'], quantidade: 1 }], formaPagamento: 'DEBITO', chaveIdempotencia: randomUUID() }, 201);
  await equipe(B, 'PATCH', `/pedidos/${p9.pedido.id}/finalizar`, { formaPagamento: 'DEBITO' });
  const comanda = await esperar(api('POST', '/garcom/comandas', { token: B.garcom, corpo: { idEnvio: randomUUID(), nomeCliente: 'Mesa Falsa', mesaRotulo: '3' } }), [200, 201], 'comanda');
  const comandaId = comanda.comanda?.id ?? comanda.id;
  await esperar(
    api('POST', '/garcom/lancamentos', { token: B.garcom, corpo: { idEnvio: randomUUID(), comandaId, itens: [{ produtoId: B.porNome['X-Falso'], quantidade: 2, observacao: 'sem cebola' }, { produtoId: B.porNome['Cerveja Falsa Lata'], quantidade: 1 }] } }),
    [200, 201],
    'lançamento do garçom',
  );
  resumo.push('loja própria: app saindo para entrega e em preparo, PDV no débito finalizado, comanda aberta pelo garçom');

  // Loja de ACEITE MANUAL: um esperando o aceite, um recusado (produto em falta), um aceito.
  const p10 = await pedirApp(c1, C);
  await equipe(C, 'PATCH', `/pedidos/${p10.id}/recusar`, { motivo: 'PRODUTO_EM_FALTA' });
  const p11 = await pedirApp(c2, C, { itens: [{ produtoId: C.porNome['X-Teste Duplo'], quantidade: 1 }] });
  await equipe(C, 'PATCH', `/pedidos/${p11.id}/aceitar`);
  await pedirApp(c3, C, { itens: [{ produtoId: C.porNome['Suco Falso'], quantidade: 2 }] });
  resumo.push('loja manual: recusado, aceito e um esperando o aceite (cancela sozinho em 15 min com a API rodando)');

  const porStatus = await prisma.pedido.groupBy({ by: ['status'], _count: true });
  console.log('[seed-falso] pronto:');
  for (const linha of resumo) console.log(`  - ${linha}`);
  console.log('  - pedidos por status:', porStatus.map((s) => `${s.status} ${s._count}`).join(', '));
  console.log(`  - chamadas ao Mercado Pago FALSO: ${mp.chamadas.length}; push ao Expo FALSO: ${expo.envios.length} (nada saiu da máquina)`);
} finally {
  usarEnviadorPush(null);
  io.close();
  await new Promise((ok) => servidor.close(ok));
  await prisma.$disconnect();
}
