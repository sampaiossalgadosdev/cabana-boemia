/**
 * AUDITORIA A: simulação de um dia de lançamento, por HTTP e socket de verdade, no BANCO DE TESTE.
 *
 * 4 lojas (2 PLATAFORMA, 2 com motoboy próprio), 6 entregadores, 40 clientes novos e 120 pedidos ao
 * longo de um "dia" (sexta 11/12/2026, relógio controlado), com Pix, cartão online, dinheiro e
 * retirada, cupom de lançamento, agrupamento, recusas, um pedido perdido, um cliente que não atendeu,
 * cancelamentos antes e depois do Pronto e um entregador ficando offline sozinho. No fim: o
 * fechamento das 3h dos entregadores e o fechamento semanal das lojas, conferidos contra um modelo
 * calculado à parte, pedido a pedido.
 *
 * Rodar: node --env-file-if-exists=.env --import ./test/setup.js --test --test-concurrency=1 auditoria/simulacao-dia.test.js
 * Relatório: auditoria/resultados/simulacao-dia.json
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste, resetarBancoDeTeste } from '../test/helpers/banco.js';
import {
  ENV_PRODUCAO_SIMULADA,
  CHAVE_HEX,
  aplicarEnv,
  rng,
  criarMercadoPagoFalso,
  criarExpoFalso,
  assinarWebhook,
  clienteHttp,
  conectarSocket,
  esperar,
} from './apoio.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const r = rng(20261211);
const BRT = (s) => new Date(`${s}-03:00`);

describe('AUDITORIA A: um dia de lançamento simulado', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let io;
  const baseRef = { base: '' };
  let origem;
  const { api, erros5xx, resumoTempos } = clienteHttp(baseRef);
  let agora = BRT('2026-12-11T10:00');
  const avancar = (min) => {
    agora = new Date(agora.getTime() + min * 60_000);
  };
  let restaurarEnv;
  let pagamentos;
  let chamadoService;
  const mp = criarMercadoPagoFalso({ contas: { 'APP_USR-loja-1': '7001', 'APP_USR-loja-2': '7002', 'APP_USR-loja-3': '7003' } });
  const expo = criarExpoFalso();
  const tk = {};
  const lojas = []; // { id, slug, modo, online, dono: token, produtos: [] }
  const bairros = {};
  const entregadores = []; // { id, nome, token, socket }
  const clientes = []; // { cliente, endereco, token, bairro }
  const pedidos = new Map(); // id → { loja, cliente, tipo, pagamento, esperado... , historia: [] }
  const aceitesOk = new Map(); // pedidoId → Set(entregadorId)
  const eventosNotaveis = [];
  const anomalias = [];
  const precoAlterado = [];
  const voltasOnline = [];

  const nota = (t) => eventosNotaveis.push(`${agora.toISOString()} ${t}`);
  const anomalia = (t, dados) => anomalias.push({ quando: agora.toISOString(), t, dados });

  async function webhookDoPagamento(mpId, contaLoja, { requestId = `req-${Math.random().toString(36).slice(2)}`, idNotificacao } = {}) {
    const dataId = String(mpId);
    const corpo = { id: idNotificacao ?? Number(String(Date.now()).slice(-9) + Math.floor(r() * 1000)), type: 'payment', action: 'payment.updated', user_id: Number(contaLoja), data: { id: dataId } };
    const resp = await api('POST', `/mercadopago/webhook?data.id=${dataId}&type=payment`, {
      corpo,
      headers: { 'x-signature': assinarWebhook({ dataId, requestId, agora }), 'x-request-id': requestId },
      rotulo: 'webhook',
    });
    await pagamentos.aguardarProcessamentos();
    return { resp, corpo, requestId };
  }

  // ───────── preparação ─────────
  before(async () => {
    restaurarEnv = aplicarEnv(ENV_PRODUCAO_SIMULADA);
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    const { criarApp } = await import('../src/app.js');
    const { criarTempoReal } = await import('../src/lib/tempoReal.js');
    const usuarios = await import('../src/services/usuario.service.js');
    const { criarServicoPagamentos } = await import('../src/services/pagamento.service.js');
    const { criarServicoConexaoMp } = await import('../src/services/conexaoMp.service.js');
    const { criarClienteMercadoPago } = await import('../src/lib/mercadoPago.js');
    const { cifrar } = await import('../src/lib/cifra.js');
    const { usarEnviadorPush, criarEnviadorPush } = await import('../src/lib/push.js');
    chamadoService = await import('../src/services/chamado.service.js');

    // 4 lojas com o mesmo cardápio pequeno (turno o dia todo).
    const definicoes = [
      { slug: 'loja-plat-a', nome: 'Plataforma A', modo: 'PLATAFORMA', online: true, conta: '7001', token: 'APP_USR-loja-1' },
      { slug: 'loja-plat-b', nome: 'Plataforma B', modo: 'PLATAFORMA', online: true, conta: '7002', token: 'APP_USR-loja-2' },
      { slug: 'loja-prop-c', nome: 'Próprio C', modo: 'PROPRIO', online: true, conta: '7003', token: 'APP_USR-loja-3' },
      { slug: 'loja-prop-d', nome: 'Próprio D', modo: 'PROPRIO', online: false },
    ];
    const dias = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    for (const d of definicoes) {
      await seed(prisma, {
        log: () => {},
        caminho: path.join(PASTA, 'x.json'),
        cardapio: {
          loja: { slug: d.slug, corPrimaria: '#1E7B3C' },
          pratoPorKg: false,
          restaurante: { nome: d.nome, cidade: 'Abatiá - PR' },
          turnos: [{ nome: 'Dia todo', horarios: dias.map((dia) => ({ dia, inicio: '00:00', fim: '23:59' })) }],
          insumos: [{ nome: 'Pão', estoque_inicial: 5000 }],
          areaEntrega: [
            { bairro: 'Centro', taxa_centavos: 400 },
            { bairro: 'Vila Nova', taxa_centavos: 500 },
            { bairro: 'Jardim', taxa_centavos: 600 },
          ],
          categorias: [
            { nome: 'Lanches', turnos: ['Dia todo'], produtos: [{ nome: 'X-Tudo', preco_centavos: 2390, insumos: [{ insumo: 'Pão', qtd: 1 }] }, { nome: 'X-Salada', preco_centavos: 1790, insumos: [{ insumo: 'Pão', qtd: 1 }] }] },
            { nome: 'Bebidas', turnos: ['Dia todo'], produtos: [{ nome: 'Refri', preco_centavos: 650 }, { nome: 'Suco', preco_centavos: 833 }] },
          ],
        },
      });
      const loja = await prisma.loja.findUniqueOrThrow({ where: { slug: d.slug } });
      await prisma.loja.update({
        where: { id: loja.id },
        data: { modoEntrega: d.modo, aceitaRetirada: true, pagamentoOnlineAtivo: d.online, whatsapp: '5543999990000', razaoSocial: d.nome },
      });
      if (d.online) {
        await prisma.conexaoMercadoPago.create({ data: { lojaId: loja.id, mpUserId: d.conta, accessTokenCifrado: cifrar(d.token, Buffer.from(CHAVE_HEX, 'hex')), status: 'CONECTADA' } });
      }
      const email = `dono@${d.slug}.test`;
      await usuarios.criarDono({ nome: `Dono ${d.nome}`, email, senha: 'senha-do-dono', lojaId: loja.id });
      const produtos = await prisma.produto.findMany({ where: { lojaId: loja.id }, orderBy: { id: 'asc' } });
      await prisma.produto.updateMany({ where: { lojaId: loja.id }, data: { disponivelHoje: true, ativo: true } });
      lojas.push({ ...d, id: loja.id, emailDono: email, produtos });
    }
    for (const nome of ['Centro', 'Vila Nova', 'Jardim']) bairros[nome] = await prisma.bairro.findUniqueOrThrow({ where: { nome } });
    // Tabela do Taaki (lojas PLATAFORMA) e configuração de dezembro: 100% para o entregador.
    for (const [nome, taxa] of [['Centro', 600], ['Vila Nova', 700], ['Jardim', 800]]) {
      await prisma.taxaBairroTaaki.create({ data: { bairroId: bairros[nome].id, taxaCentavos: taxa, ativo: true } });
    }
    await prisma.configuracaoPlataforma.upsert({ where: { id: 1 }, create: { id: 1, percentualEntregador: 100 }, update: { percentualEntregador: 100 } });

    await usuarios.criarDono({ nome: 'Plataforma', email: 'admin@auditoria.test', senha: 'senha-do-admin' });
    await usuarios.promoverAAdmin('admin@auditoria.test');

    // Mercado Pago e Expo falsos no nível do HTTP (o cliente HTTP de verdade da API fala com eles).
    const clienteMp = criarClienteMercadoPago({ fetch: mp.fetch, config: { clientId: 'APP', clientSecret: 'segredo', redirectUri: ENV_PRODUCAO_SIMULADA.MP_REDIRECT_URI } });
    const silencioso = { warn: (m) => nota(`[log] ${m}`), info: () => {} };
    pagamentos = criarServicoPagamentos({ mercadoPago: clienteMp, log: silencioso });
    const conexaoMp = criarServicoConexaoMp({ mercadoPago: clienteMp, log: silencioso, pagamentos });
    usarEnviadorPush(criarEnviadorPush({ fetch: expo.fetch, token: 'token-do-expo-falso', log: (m) => nota(m) }));

    const mapas = { async distanciaDoPedido() { return { latitudeLoja: null, longitudeLoja: null, latitudeEntrega: null, longitudeEntrega: null, distanciaMetros: null, distanciaOrigem: null }; } };
    servidor = http.createServer(criarApp({ log: false, relogio: () => agora, mapas, pagamentos, conexaoMp }));
    io = criarTempoReal(servidor);
    await new Promise((res) => servidor.listen(0, res));
    origem = `http://127.0.0.1:${servidor.address().port}`;
    baseRef.base = `${origem}/api`;

    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha } })).corpo.accessToken;
    tk.admin = await login('admin@auditoria.test', 'senha-do-admin');
    for (const l of lojas) {
      l.dono = await login(l.emailDono, 'senha-do-dono');
      const cx = await api('POST', '/equipe/caixa/abrir', { token: l.dono, corpo: { valorInicialCentavos: 10_000 } });
      assert.equal(cx.status, 201, JSON.stringify(cx.corpo));
    }

    // Cupom de lançamento: 11/12 00:00 a 13/12 00:00 (Brasília), 7% até R$ 3,00, teto total R$ 60,00.
    const cupom = await api('PUT', '/plataforma/cupom-lancamento', {
      token: tk.admin,
      corpo: { ativo: true, inicio: '2026-12-11T00:00:00-03:00', fim: '2026-12-13T00:00:00-03:00', percentual: 7, tetoCentavos: 300, exigirVerificado: true, orcamentoCentavos: 6000 },
    });
    assert.equal(cupom.status, 200, JSON.stringify(cupom.corpo));

    // 6 entregadores criados pelo ADMIN, logados, online, com aparelho e socket de verdade.
    for (let i = 1; i <= 6; i++) {
      const dados = {
        nome: `Entregador ${i}`, email: `e${i}@auditoria.test`, senha: 'senha-do-entregador', telefone: `4399888000${i}`, chavePix: `chave-pix-${i}@exemplo.com`,
        dataNascimento: '1995-03-10', cnhCategoria: 'A', cnhPrimeiraHabilitacao: '2015-06-01', cursoMotofrete: true, colete: true,
      };
      const c = await api('POST', '/plataforma/entregadores', { token: tk.admin, corpo: dados });
      assert.equal(c.status, 201, JSON.stringify(c.corpo));
      const token = await login(dados.email, dados.senha);
      assert.equal((await api('PUT', '/entregador/online', { token, corpo: { online: true } })).status, 200);
      const ap = await api('PUT', '/entregador/aparelho', { token, corpo: { token: `ExponentPushToken[aparelho-${i}]`, plataforma: i >= 5 ? 'ios' : 'android' } });
      assert.equal(ap.status, 204, JSON.stringify(ap.corpo));
      const s = conectarSocket(origem, token);
      await s.pronto;
      entregadores.push({ id: c.corpo.entregador.id, nome: dados.nome, token, s, online: true });
    }

    // 40 clientes novos com telefone verificado (como depois do SMS), endereço completo.
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    const nomesBairros = Object.keys(bairros);
    for (let i = 1; i <= 40; i++) {
      const bairro = nomesBairros[i % 3];
      const cliente = await prisma.cliente.create({
        data: { nome: `Cliente ${i}`, email: `cliente${i}@exemplo.com`, telefone: `43991${String(100000 + i).slice(1)}`, telefoneVerificado: true, telefoneVerificadoEm: agora },
      });
      const endereco = await prisma.endereco.create({
        data: { clienteId: cliente.id, rua: `Rua ${i}`, numero: String(i), bairroId: bairros[bairro].id, principal: true, complemento: 'Casa verde', referencia: 'Perto da igreja' },
      });
      clientes.push({ cliente, endereco, token: gerarTokenCliente(cliente), bairro });
    }
  });

  after(async () => {
    const { usarEnviadorPush } = await import('../src/lib/push.js');
    usarEnviadorPush(null);
    for (const e of entregadores) e.s.socket.close();
    io?.close();
    await new Promise((res) => (servidor ? servidor.close(res) : res()));
    await prisma?.$disconnect();
    restaurarEnv?.();
  });

  // ───────── ações ─────────

  async function fazerPedido({ cli, loja, tipo }) {
    const itens = [{ produtoId: r.escolher(loja.produtos.slice(0, 2)).id, quantidade: 1 + Math.floor(r() * 2) }];
    if (r.chance(0.6)) itens.push({ produtoId: r.escolher(loja.produtos.slice(2)).id, quantidade: 1 + Math.floor(r() * 3) });
    const entrega = tipo === 'RETIRADA' ? { retirarNoBalcao: true } : { enderecoId: cli.endereco.id };
    const pv = await api('POST', '/cliente/pedidos/previa', { token: cli.token, corpo: { itens, origem: 'APP', lojaSlug: loja.slug, ...entrega }, rotulo: 'previa' });
    if (pv.status !== 200) return { erro: pv };
    const corpo = { itens, origem: 'APP', lojaSlug: loja.slug, totalEsperadoCentavos: pv.corpo.previa.totalCentavos, ...entrega };
    if (tipo === 'PIX') corpo.pagamentoOnline = 'PIX';
    else if (tipo === 'CARTAO') corpo.pagamentoOnline = 'CARTAO';
    else corpo.formaPagamento = r.escolher(['DINHEIRO', 'DINHEIRO', 'PIX', 'DEBITO']);
    if (tipo === 'DINHEIRO') corpo.formaPagamento = 'DINHEIRO';
    let res = await api('POST', '/cliente/pedidos', { token: cli.token, corpo, rotulo: 'checkout (POST /cliente/pedidos)' });
    if (res.status === 409 && res.corpo?.erro?.codigo === 'PRECO_ALTERADO') {
      // O app mostra o total novo ("o cupom não vale mais") e o cliente envia de novo.
      precoAlterado.push({ cupomNovo: res.corpo.erro.detalhes?.cupom ?? null, totalVisto: corpo.totalEsperadoCentavos, totalNovo: res.corpo.erro.detalhes?.totalCentavos });
      corpo.totalEsperadoCentavos = res.corpo.erro.detalhes.totalCentavos;
      res = await api('POST', '/cliente/pedidos', { token: cli.token, corpo, rotulo: 'checkout (POST /cliente/pedidos)' });
    }
    if (res.status !== 201) return { erro: res, previa: pv.corpo.previa };
    const p = res.corpo.pedido;
    pedidos.set(p.id, { id: p.id, loja, cli, tipo, forma: corpo.formaPagamento ?? corpo.pagamentoOnline, previa: pv.corpo.previa, desfecho: null });
    return { pedido: p, pagamento: res.corpo.pagamento };
  }

  async function pagarOnline(info, { duplicar = false, foraDeOrdem = false } = {}) {
    const banco = await prisma.pagamento.findFirst({ where: { pedidoId: info.id }, orderBy: { id: 'desc' } });
    if (!banco) return anomalia('pagamento online sem linha Pagamento', { pedido: info.id });
    if (banco.metodo === 'PIX') {
      if (foraDeOrdem) {
        // Notificação "pending" chegando DEPOIS da aprovada (mesmo pagamento: a consulta devolve approved).
        mp.aprovarPix(banco.mpPaymentId);
        const w1 = await webhookDoPagamento(banco.mpPaymentId, info.loja.conta);
        const p = mp.pagamentos.get(String(banco.mpPaymentId));
        p.status = 'pending'; // o Mercado Pago "volta" na consulta (não deveria; a nossa transição só anda para frente)
        await webhookDoPagamento(banco.mpPaymentId, info.loja.conta);
        p.status = 'approved';
        return w1;
      }
      mp.aprovarPix(banco.mpPaymentId);
      const w = await webhookDoPagamento(banco.mpPaymentId, info.loja.conta);
      if (duplicar) {
        const d = await webhookDoPagamento(banco.mpPaymentId, info.loja.conta, { requestId: w.requestId, idNotificacao: w.corpo.id });
        if (!d.resp.corpo?.duplicado) anomalia('webhook duplicado não foi reconhecido como duplicado', d.resp.corpo);
      }
      return w;
    }
    // Cartão: o cliente paga no Checkout Pro (débito ou crédito), nasce o pagamento no Mercado Pago.
    const pref = banco.mpPreferenceId ?? [...mp.preferencias.keys()].find((k) => mp.preferencias.get(k).corpo.external_reference === String(info.id));
    const pago = mp.pagarCartao(pref, { tipo: r.chance(0.5) ? 'debit_card' : 'credit_card' });
    return webhookDoPagamento(pago.id, info.loja.conta);
  }

  /** Entregadores online disputam os chamados disponíveis (em paralelo, como na rua). */
  /** Quem o sistema deixou offline (sem aceite ou recusas) percebe e volta (como na rua). */
  async function quemCaiuVolta() {
    for (const e of entregadores) {
      if (!e.online) continue; // offline de propósito (noite)
      const est = await prisma.entregador.findUnique({ where: { usuarioId: e.id } });
      if (!est.online) {
        voltasOnline.push({ quando: agora.toISOString(), entregador: e.nome, motivo: est.motivoOffline });
        await api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } });
      }
    }
  }

  async function rodadaDeAceites({ maxPorEntregador = 2, chanceRecusa = 0.08 } = {}) {
    await quemCaiuVolta();
    for (let volta = 0; volta < 6; volta++) {
      const online = entregadores.filter((e) => e.online);
      const tentativas = await Promise.all(
        online.map(async (e) => {
          const lista = await api('GET', '/entregador/chamados', { token: e.token, rotulo: 'lista de chamados (GET /entregador/chamados)' });
          if (lista.status !== 200) return anomalia('lista de chamados falhou', lista);
          if (lista.corpo.aceitos.filter((a) => !a.retiradoEm).length >= maxPorEntregador) return null;
          const possiveis = lista.corpo.chamados.filter((c) => c.podeAceitar);
          if (!possiveis.length) return null;
          const alvo = possiveis[0];
          if (r.chance(chanceRecusa)) {
            const rec = await api('POST', `/entregador/chamados/${alvo.pedidoId}/recusar`, { token: e.token, rotulo: 'recusar' });
            if (rec.status === 409 && rec.corpo?.erro?.codigo === 'LIMITE_RECUSAS') nota(`${e.nome} chegou ao limite de recusas do dia`);
            else if (rec.status !== 200) anomalia('recusa com status inesperado', rec);
            return { recusou: alvo.pedidoId };
          }
          const a = await api('POST', `/entregador/chamados/${alvo.pedidoId}/aceitar`, { token: e.token, rotulo: 'aceite (POST .../aceitar)' });
          if (a.status === 200) {
            if (!aceitesOk.has(alvo.pedidoId)) aceitesOk.set(alvo.pedidoId, new Set());
            aceitesOk.get(alvo.pedidoId).add(e.id);
            pedidos.get(alvo.pedidoId).entregador = e;
          } else if (a.status !== 409) anomalia('aceite com status inesperado', a);
          return a.status;
        }),
      );
      if (tentativas.every((t) => t == null)) break;
    }
  }

  async function aceitosDe(e) {
    return (await api('GET', '/entregador/chamados', { token: e.token })).corpo.aceitos;
  }

  async function entregarTudo({ perder = null, naoAtende = null } = {}) {
    for (const e of entregadores) {
      for (const a of await aceitosDe(e)) {
        if (a.entregueEm || a.naoAtendidoEm) continue;
        const id = a.pedidoId;
        if (!a.retiradoEm) {
          if (a.refacaoDesde && !a.refacaoProntaEm) continue; // esperando o refeito
          const rt = await api('POST', `/entregador/chamados/${id}/retirei`, { token: e.token, rotulo: 'retirei' });
          if (rt.status !== 200) {
            anomalia('retirei falhou', { id, rt });
            continue;
          }
        }
        if (perder === id) {
          const pd = await api('POST', `/entregador/chamados/${id}/perdi`, { token: e.token, rotulo: 'perdi' });
          assert.equal(pd.status, 200, JSON.stringify(pd.corpo));
          nota(`pedido ${id} perdido por ${e.nome}`);
          continue;
        }
        const ch = await api('POST', `/entregador/chamados/${id}/cheguei`, { token: e.token, rotulo: 'cheguei' });
        if (ch.status !== 200) anomalia('cheguei falhou', { id, ch });
        if (naoAtende === id) {
          const cedo = await api('POST', `/entregador/chamados/${id}/nao-atendeu`, { token: e.token });
          if (cedo.status !== 409 || cedo.corpo.erro.codigo !== 'AINDA_NAO_PODE') anomalia('não atendeu antes do tempo não deu 409 AINDA_NAO_PODE', cedo);
          continue; // o tempo precisa passar
        }
        const en = await api('POST', `/entregador/chamados/${id}/entregue`, { token: e.token, rotulo: 'entregue' });
        if (en.status !== 200) anomalia('entregue falhou', { id, en });
        const info = pedidos.get(id);
        if (en.status === 200) info.desfecho = 'ENTREGUE';
        if (en.status === 200 && en.corpo.pedido.dinheiroPendente) {
          // A loja dá a baixa ("Recebi o dinheiro do entregador").
          const outro = await api('GET', '/entregador/chamados', { token: e.token });
          if (outro.corpo.chamados.some((c) => c.podeAceitar)) anomalia('entregador com dinheiro pendente ainda pode aceitar', { id });
          const fin = await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: info.loja.dono, corpo: { formaPagamento: 'DINHEIRO' }, rotulo: 'baixa do dinheiro (finalizar)' });
          if (fin.status !== 200) anomalia('baixa do dinheiro falhou', fin);
        }
      }
    }
  }

  async function prontoTodos(lista) {
    await Promise.all(
      lista.map(async (info) => {
        const res = await api('PATCH', `/equipe/pedidos/${info.id}/pronto`, { token: info.loja.dono, rotulo: 'pronto' });
        if (res.status !== 200) anomalia('pronto falhou', { id: info.id, res });
      }),
    );
  }

  async function rotinas() {
    await chamadoService.rodarRotina(agora);
    await pagamentos.rodarRotina(agora);
  }

  // ───────── o dia ─────────
  test('120 pedidos ao longo do dia', { timeout: 900_000 }, async () => {
    let nCliente = 0;
    const lojaPorPeso = () => r.escolher([lojas[0], lojas[0], lojas[1], lojas[1], lojas[2], lojas[3]]);
    const casos = { perdido: null, naoAtendeu: null, cancelAntes: [], cancelDepoisPronto: [], lojaCancelaAntesRetirei: null, lojaCancelaDepoisRetirei: null };
    let feitos = 0;

    for (let onda = 0; onda < 12; onda++) {
      // 10 pedidos por onda, criados ao mesmo tempo (checkout concorrente).
      const lote = [];
      for (let k = 0; k < 10; k++) {
        const cli = clientes[nCliente++ % clientes.length];
        const loja = lojaPorPeso();
        const tipo = loja.online ? r.escolher(['PIX', 'PIX', 'CARTAO', 'DINHEIRO', 'DINHEIRO', 'DINHEIRO', 'RETIRADA']) : r.escolher(['DINHEIRO', 'DINHEIRO', 'RETIRADA']);
        lote.push({ cli, loja, tipo });
      }
      const criados = await Promise.all(lote.map(fazerPedido));
      for (const c of criados) {
        if (c.erro) {
          // Esperados: SEM_ENTREGADORES (todos offline numa onda) e PRECO_ALTERADO (cupom esgotou no meio).
          const codigo = c.erro.corpo?.erro?.codigo;
          if (!['PRECO_ALTERADO', 'SEM_ENTREGADORES'].includes(codigo)) anomalia('checkout falhou', c.erro);
          else nota(`checkout recusado: ${codigo}`);
        } else feitos++;
      }
      const novos = criados.filter((c) => c.pedido).map((c) => pedidos.get(c.pedido.id));

      // Pagamentos online (alguns webhooks duplicados, um fora de ordem).
      for (const info of novos.filter((i) => i.tipo === 'PIX' || i.tipo === 'CARTAO')) {
        await pagarOnline(info, { duplicar: r.chance(0.3), foraDeOrdem: onda === 3 && info.tipo === 'PIX' && !casos.foraDeOrdem && (casos.foraDeOrdem = info.id) });
      }
      avancar(2);
      await rotinas();

      // Cancelamento pelo cliente antes do Pronto (dinheiro em loja PLATAFORMA): livre.
      const cancelavel = novos.find((i) => i.loja.modo === 'PLATAFORMA' && i.tipo === 'DINHEIRO' && casos.cancelAntes.length < 3);
      if (cancelavel) {
        const c = await api('POST', `/cliente/pedidos/${cancelavel.id}/cancelar`, { token: cancelavel.cli.token, rotulo: 'cancelar (cliente)' });
        if (c.status !== 200) anomalia('cliente não conseguiu cancelar antes do Pronto', c);
        else {
          casos.cancelAntes.push(cancelavel.id);
          cancelavel.desfecho = 'CANCELADO_CLIENTE';
        }
      }
      // Cancelamento pelo cliente de Pix pago antes do aceite da loja (estorno total).
      const pixCancelavel = novos.find((i) => i.tipo === 'PIX' && i.loja.modo === 'PLATAFORMA' && !casos.pixCancelado);
      if (pixCancelavel && onda === 5) {
        const c = await api('POST', `/cliente/pedidos/${pixCancelavel.id}/cancelar`, { token: pixCancelavel.cli.token, rotulo: 'cancelar (cliente)' });
        if (c.status !== 200) anomalia('cliente não cancelou o Pix pago antes do aceite', c);
        else {
          casos.pixCancelado = pixCancelavel.id;
          pixCancelavel.desfecho = 'CANCELADO_CLIENTE_ESTORNO';
        }
      }

      const vivos = novos.filter((i) => !i.desfecho);
      // Loja aceita os pagos online e as retiradas/motoboy próprio andam.
      for (const info of vivos) {
        const banco = await prisma.pedido.findUnique({ where: { id: info.id }, select: { status: true, meioOnline: true } });
        if (banco.status === 'AGUARDANDO_PAGAMENTO' || banco.status === 'EXPIRADO') {
          anomalia('pedido online não foi aprovado', { id: info.id, status: banco.status });
          info.desfecho = banco.status;
          continue;
        }
        if (banco.meioOnline && info.loja.modo === 'PROPRIO') {
          const ac = await api('PATCH', `/equipe/pedidos/${info.id}/aceitar`, { token: info.loja.dono });
          if (ac.status !== 200) anomalia('aceitar falhou', ac);
        }
      }
      avancar(10);
      await rotinas();

      // Lojas com motoboy próprio e retiradas: finalizam na loja.
      for (const info of vivos.filter((i) => i.loja.modo === 'PROPRIO' || i.tipo === 'RETIRADA')) {
        const banco = await prisma.pedido.findUnique({ where: { id: info.id }, select: { meioOnline: true, formaPagamento: true } });
        if (banco.meioOnline && info.tipo === 'RETIRADA') await api('PATCH', `/equipe/pedidos/${info.id}/aceitar`, { token: info.loja.dono });
        const fin = await api('PATCH', `/equipe/pedidos/${info.id}/finalizar`, {
          token: info.loja.dono,
          corpo: banco.meioOnline ? {} : { formaPagamento: banco.formaPagamento ?? 'DINHEIRO' },
          rotulo: 'finalizar (loja)',
        });
        if (fin.status !== 200) anomalia('finalizar na loja falhou', { id: info.id, fin });
        else info.desfecho = 'FINALIZADO_LOJA';
      }

      // Lojas PLATAFORMA com entrega: Pronto (chamado).
      const entregas = vivos.filter((i) => i.loja.modo === 'PLATAFORMA' && i.tipo !== 'RETIRADA');
      // Onda 2: dois "Pronto" ao mesmo tempo no mesmo pedido.
      if (onda === 2 && entregas[0]) {
        const [a, b] = await Promise.all([1, 2].map(() => api('PATCH', `/equipe/pedidos/${entregas[0].id}/pronto`, { token: entregas[0].loja.dono })));
        if (a.status !== 200 || b.status !== 200) anomalia('dois Pronto ao mesmo tempo', { a: a.status, b: b.status });
      }
      await prontoTodos(entregas);
      const nChamados = await prisma.chamadoEntrega.count({ where: { pedidoId: { in: entregas.map((i) => i.id) } } });
      if (nChamados !== entregas.length) anomalia('chamados criados ≠ Prontos', { nChamados, prontos: entregas.length });

      // Cliente tenta cancelar depois do Pronto: 409 PEDIDO_PRONTO.
      const depois = entregas.find((i) => i.tipo === 'DINHEIRO');
      if (depois && casos.cancelDepoisPronto.length < 2) {
        const c = await api('POST', `/cliente/pedidos/${depois.id}/cancelar`, { token: depois.cli.token });
        casos.cancelDepoisPronto.push({ id: depois.id, status: c.status, codigo: c.corpo?.erro?.codigo });
      }

      avancar(3);
      await rodadaDeAceites();
      await rotinas();

      // Casos especiais.
      if (onda === 4 && !casos.lojaCancelaAntesRetirei) {
        const alvo = [...pedidos.values()].find((i) => i.entregador && !i.desfecho && i.loja.modo === 'PLATAFORMA');
        if (!alvo) anomalia('sem candidato para a loja cancelar antes do Retirei', {});
        if (alvo) {
          const c = await api('PATCH', `/equipe/pedidos/${alvo.id}/cancelar`, { token: alvo.loja.dono });
          if (c.status === 200) {
            casos.lojaCancelaAntesRetirei = alvo.id;
            alvo.desfecho = 'CANCELADO_LOJA_ANTES_RETIREI';
          } else nota(`loja cancelar antes do Retirei: ${c.status} ${c.corpo?.erro?.codigo}`);
        }
      }
      avancar(8);
      if (onda === 6) {
        // Um pedido retirado é cancelado pela loja (o entregador ganha a taxa, o Taaki banca).
        const e = entregadores.find((x) => x.online);
        const meus = await aceitosDe(e);
        const alvo = meus.find((a) => !a.retiradoEm && !a.refacaoDesde);
        if (alvo) {
          await api('POST', `/entregador/chamados/${alvo.pedidoId}/retirei`, { token: e.token });
          const info = pedidos.get(alvo.pedidoId);
          const c = await api('PATCH', `/equipe/pedidos/${alvo.pedidoId}/cancelar`, { token: info.loja.dono });
          if (c.status === 200) {
            casos.lojaCancelaDepoisRetirei = alvo.pedidoId;
            info.desfecho = 'CANCELADO_LOJA_DEPOIS_RETIREI';
          } else nota(`loja cancelar depois do Retirei: ${c.status} ${c.corpo?.erro?.codigo}`);
        }
      }
      // Onda 7: um pedido perdido; onda 8: um cliente que não atende.
      let perder = null;
      let naoAtende = null;
      if (onda === 7) {
        const cand = [...pedidos.values()].find((i) => i.entregador && !i.desfecho && i.tipo === 'DINHEIRO');
        perder = cand?.id ?? null;
        if (!perder) anomalia('sem candidato para o pedido perdido', {});
        casos.perdido = perder;
      }
      if (onda === 8) {
        const cand = [...pedidos.values()].find((i) => i.entregador && !i.desfecho && i.tipo === 'DINHEIRO' && i.id !== casos.perdido);
        naoAtende = cand?.id ?? null;
        if (!naoAtende) anomalia('sem candidato para o cliente não atendeu', {});
        casos.naoAtendeu = naoAtende;
      }
      await entregarTudo({ perder, naoAtende });
      if (perder) {
        // A loja refaz: comanda REFAÇÃO na fila, Pronto de novo = alarme só para ele.
        const info = pedidos.get(perder);
        const ref = await prisma.trabalhoImpressao.count({ where: { pedidoId: perder, refacao: true } });
        if (!ref) anomalia('perdido sem comanda de refação', { perder });
        const antes = expo.mensagens().length;
        await api('PATCH', `/equipe/pedidos/${perder}/pronto`, { token: info.loja.dono });
        const novasMsgs = expo.mensagens().slice(antes);
        const paraQuem = new Set(novasMsgs.map((m) => m.to));
        info.refacaoPush = { mensagens: novasMsgs.length, paraQuem: [...paraQuem], titulo: novasMsgs[0]?.title };
        avancar(5);
        await entregarTudo();
      }
      if (naoAtende) {
        avancar(6);
        const info = pedidos.get(naoAtende);
        const na = await api('POST', `/entregador/chamados/${naoAtende}/nao-atendeu`, { token: info.entregador.token, rotulo: 'não atendeu' });
        if (na.status !== 200) anomalia('não atendeu falhou', na);
        const dev = await api('PATCH', `/equipe/pedidos/${naoAtende}/devolvido`, { token: info.loja.dono });
        if (dev.status !== 200) anomalia('devolvido falhou', dev);
        info.desfecho = 'DEVOLVIDO';
      }
      avancar(15);
      await rotinas();
      await quemCaiuVolta();
      // Quem ainda tem pedido parado (aceitos que sobraram) termina.
      await rodadaDeAceites();
      avancar(5);
      await entregarTudo();
      avancar(20);
      await rotinas();
    }

    // Noite: só o Entregador 6 online, um chamado novo e ninguém aceita: offline sozinho aos 15 min.
    for (const e of entregadores.slice(0, 5)) {
      await api('PUT', '/entregador/online', { token: e.token, corpo: { online: false } });
      e.online = false;
    }
    const e6 = entregadores[5];
    await api('PUT', '/entregador/online', { token: e6.token, corpo: { online: true } });
    e6.online = true;
    await entregarTudo(); // o que ele ainda tinha nas mãos
    const noite = await fazerPedido({ cli: clientes[0], loja: lojas[0], tipo: 'DINHEIRO' });
    if (noite.erro) anomalia('pedido da noite falhou', noite.erro);
    else {
      const info = pedidos.get(noite.pedido.id);
      await prontoTodos([info]);
      for (let m = 0; m < 16; m++) {
        avancar(1);
        await rotinas();
      }
      const estado = await prisma.entregador.findUnique({ where: { usuarioId: e6.id } });
      casos.offlineSozinho = { online: estado.online, motivo: estado.motivoOffline };
      if (estado.online) anomalia('Entregador 6 não ficou offline sozinho', estado);
      e6.online = estado.online;
      const ev = e6.s.eventos.filter((x) => x.evento === 'entregador:estado');
      casos.offlineSozinho.avisoNoSocket = ev.length > 0;
      const alerta = await prisma.alertaPlataforma.findFirst({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: info.id } });
      casos.alertaSemAceite = Boolean(alerta);
      // O Entregador 1 volta e leva.
      const e1 = entregadores[0];
      await api('PUT', '/entregador/online', { token: e1.token, corpo: { online: true } });
      e1.online = true;
      await rodadaDeAceites({ chanceRecusa: 0 });
      avancar(10);
      await entregarTudo();
    }

    // Correções da auditoria (fix/auditoria): chamado recusado por todos os online reabre na hora com
    // bônus (R$ 0,50 por vez, teto R$ 1,00) e o "Entregar com motoboy da loja" no PDV.
    for (const e of entregadores.slice(0, 3)) {
      await api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } });
      e.online = true;
    }
    await entregarTudo();
    const plat = lojas.find((l) => l.modo === 'PLATAFORMA');
    // Clientes sem a marca "só pagamento online" (as rodadas aleatórias podem ter marcado algum).
    const livres = [];
    for (const cli of clientes) {
      const b = await prisma.cliente.findUnique({ where: { id: cli.id ?? cli.cliente?.id }, select: { somenteOnline: true } });
      if (b && !b.somenteOnline) livres.push(cli);
    }
    const recusado = await fazerPedido({ cli: livres[0], loja: plat, tipo: 'DINHEIRO' });
    if (recusado.erro) anomalia('pedido da reabertura falhou', recusado.erro);
    else {
      const info = pedidos.get(recusado.pedido.id);
      await prontoTodos([info]);
      const elegiveis = entregadores.filter((e) => e.online);
      const rodadas = [];
      for (let vez = 0; vez < 3; vez++) {
        for (const e of elegiveis) {
          let rec = await api('POST', `/entregador/chamados/${info.id}/recusar`, { token: e.token, rotulo: 'recusar (reabertura)' });
          if (rec.status === 409 && rec.corpo?.erro?.codigo === 'LIMITE_RECUSAS') {
            // Já usou as recusas do dia nas rodadas aleatórias: zera só para o cenário e recusa de novo.
            await prisma.entregador.update({ where: { usuarioId: e.id }, data: { recusasNoDia: 0 } });
            rec = await api('POST', `/entregador/chamados/${info.id}/recusar`, { token: e.token, rotulo: 'recusar (reabertura)' });
          }
          if (rec.status !== 200) anomalia('recusa do cenário de reabertura falhou', rec);
        }
        const c = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: info.id } });
        rodadas.push({ reaberturas: c.reaberturas, bonusCentavos: c.bonusCentavos });
      }
      const card = (await api('GET', '/entregador/chamados', { token: elegiveis[0].token })).corpo.chamados.find((c) => c.pedidoId === info.id);
      casos.reabertura = { rodadas, valorNoCard: card?.valorEntregadorCentavos, bonusNoCard: card?.bonusCentavos };
      const ultima = rodadas.at(-1);
      if (!(ultima.reaberturas >= 3 && ultima.bonusCentavos === 100 && card?.bonusCentavos === 100)) anomalia('reabertura com bônus fora do esperado', casos.reabertura);
      const ac = await api('POST', `/entregador/chamados/${info.id}/aceitar`, { token: elegiveis[0].token });
      if (ac.status !== 200) anomalia('aceite depois da reabertura falhou', ac);
      else {
        if (!aceitesOk.has(info.id)) aceitesOk.set(info.id, new Set());
        aceitesOk.get(info.id).add(elegiveis[0].id);
        info.entregador = elegiveis[0];
      }
      avancar(5);
      await entregarTudo();
    }
    const pelaLoja = await fazerPedido({ cli: livres[1], loja: plat, tipo: 'DINHEIRO' });
    if (pelaLoja.erro) anomalia('pedido da entrega pela loja falhou', pelaLoja.erro);
    else {
      const info = pedidos.get(pelaLoja.pedido.id);
      await prontoTodos([info]);
      const el = await api('PATCH', `/equipe/pedidos/${info.id}/entrega-loja`, { token: info.loja.dono, rotulo: 'entregar com motoboy da loja' });
      const sai = await api('PATCH', `/equipe/pedidos/${info.id}/status`, { token: info.loja.dono, corpo: { status: 'SAIU_ENTREGA' } });
      const fin = await api('PATCH', `/equipe/pedidos/${info.id}/finalizar`, { token: info.loja.dono, corpo: { formaPagamento: 'DINHEIRO' } });
      const visivel = (await api('GET', '/entregador/chamados', { token: entregadores[0].token })).corpo.chamados.some((c) => c.pedidoId === info.id);
      casos.entregaPelaLoja = { botao: el.status, saiuParaEntrega: sai.status, finalizar: fin.status, aindaVisivelParaEntregador: visivel };
      if (el.status !== 200 || sai.status !== 200 || fin.status !== 200 || visivel) anomalia('entrega pela loja fora do esperado', casos.entregaPelaLoja);
      info.desfecho = 'ENTREGUE_PELA_LOJA';
    }

    // Fim do expediente: pedido que sobrou aberto = anomalia.
    avancar(30);
    await rotinas();
    const abertos = await prisma.pedido.findMany({
      where: { lojaId: { in: lojas.map((l) => l.id) }, status: { notIn: ['FINALIZADO', 'CANCELADO', 'EXPIRADO'] } },
      select: { id: true, status: true, chamado: { select: { status: true, entregadorId: true, retiradoEm: true, entregueEm: true, refacaoDesde: true } } },
    });

    const resumo = { feitos, casos, abertos, precoAlterado, voltasOnline };
    globalThis.__simulacao = { resumo };
    nota(`pedidos criados: ${feitos}; abertos no fim: ${abertos.length}`);
    assert.ok(feitos >= 110, `poucos pedidos criados: ${feitos}`);
  });

  // ───────── fechamentos e conferências ─────────
  test('fechamento das 3h, fechamento semanal e conferências', { timeout: 300_000 }, async () => {
    const { fecharDias } = await import('../src/services/fechamentoEntregador.service.js');
    const { fecharSemanas } = await import('../src/services/livroRazao.service.js');
    // 03:06 de sábado (fim do dia dos entregadores 11/12 às 03:00 + 5 min de folga).
    const fechou = await fecharDias(BRT('2026-12-12T03:06'));
    const repetiu = await fecharDias(BRT('2026-12-12T03:07'));
    // Semana de 07/12 a 14/12 (virada das lojas às 04:00): fecha depois de 14/12 04:10.
    const semanas = await fecharSemanas(BRT('2026-12-14T04:20'));

    const lojaIds = lojas.map((l) => l.id);
    const todos = await prisma.pedido.findMany({
      where: { lojaId: { in: lojaIds } },
      select: {
        id: true, lojaId: true, status: true, canal: true, formaPagamento: true, meioOnline: true, pagoEm: true, retirarNoBalcao: true,
        subtotalCentavos: true, descontoCentavos: true, taxaEntregaCentavos: true, taxaEntregaCheiaCentavos: true, totalCentavos: true,
        valorEntregadorCentavos: true, valorPlataformaEntregaCentavos: true, percentualEntregador: true, origemTaxaEntrega: true,
        cupomLancamentoCentavos: true, naoEntregueEm: true, clienteId: true, telefone: true, entregaPelaLojaEm: true, origemFreteGratis: true,
        chamado: true,
        pagamentos: { select: { metodo: true, status: true, valorTotalCentavos: true, valorPlataformaCentavos: true, mpPaymentId: true, mpPreferenceId: true } },
      },
    });

    // 1) Nenhum pedido com dois entregadores (respostas 200 de aceite por pedido).
    const doisEntregadores = [...aceitesOk].filter(([, s]) => s.size > 1).map(([id, s]) => ({ id, entregadores: [...s] }));

    // 2) Ganho de cada entregador: modelo à parte, pedido a pedido.
    const esperadoPorEntregador = new Map();
    const somar = (id, v) => esperadoPorEntregador.set(id, (esperadoPorEntregador.get(id) ?? 0) + v);
    const divergenciasGanho = [];
    for (const p of todos) {
      const c = p.chamado;
      if (!c?.entregadorId) continue;
      let ganho = 0;
      // A taxa do entregador + o bônus das reaberturas (pago pelo Taaki).
      const comBonus = p.valorEntregadorCentavos + (c.bonusCentavos ?? 0);
      if (c.entregueEm || c.naoAtendidoEm) ganho = comBonus;
      else if (p.status === 'CANCELADO' && c.retiradoEm) ganho = comBonus;
      const perda = c.descontoPerdaCentavos ?? 0;
      somar(c.entregadorId, ganho - perda);
      // A taxa do entregador com 100% = a taxa cheia da tabela do Taaki.
      if (p.valorEntregadorCentavos !== p.taxaEntregaCheiaCentavos) divergenciasGanho.push({ pedido: p.id, valorEntregador: p.valorEntregadorCentavos, taxaCheia: p.taxaEntregaCheiaCentavos });
    }
    const fechamentos = await prisma.fechamentoEntregador.findMany({ include: { lancamentos: true } });
    const lancamentosSoltos = await prisma.lancamentoEntregador.count({ where: { fechamentoId: null } });
    const entregadoresConf = [];
    for (const e of entregadores) {
      const fs = fechamentos.filter((f) => f.entregadorId === e.id);
      const somaFech = fs.reduce((t, f) => t + f.brutoCentavos - f.descontosCentavos, 0);
      const esperado = esperadoPorEntregador.get(e.id) ?? 0;
      const lista = await api('GET', `/plataforma/pagamentos-entregadores?dia=2026-12-11`, { token: tk.admin });
      const linha = lista.corpo.fechamentos.find((f) => f.entregador.id === e.id);
      entregadoresConf.push({ entregador: e.nome, esperadoCentavos: esperado, fechamentoCentavos: somaFech, aPagarNaTela: linha?.aPagarCentavos ?? null, status: linha?.status ?? null, bate: esperado === somaFech });
    }

    // 3) Lojas: modelo do fechamento semanal (débito da taxa em dinheiro; crédito da perda; o cupom NÃO entra).
    const lojasConf = [];
    for (const l of lojas) {
      const ps = todos.filter((p) => p.lojaId === l.id);
      let esperado = 0;
      const detalhe = { taxaEntregaDinheiro: 0, creditoPerda: 0, creditoTaxaEntregaPelaLoja: 0 };
      for (const p of ps) {
        const pelaTaaki = p.origemTaxaEntrega != null;
        // Auditoria: a taxa do Taaki só é devida quando um entregador do Taaki entregou; entregue pela
        // loja, a taxa fica com ela (pago online = crédito do que foi no split).
        if (pelaTaaki && p.status === 'FINALIZADO' && !p.retirarNoBalcao && p.entregaPelaLojaEm) {
          if (p.meioOnline && p.origemFreteGratis !== 'CAMPANHA') {
            esperado -= p.taxaEntregaCheiaCentavos;
            detalhe.creditoTaxaEntregaPelaLoja -= p.taxaEntregaCheiaCentavos;
          }
        } else if (pelaTaaki && p.status === 'FINALIZADO' && !p.meioOnline && !p.retirarNoBalcao) {
          esperado += p.taxaEntregaCheiaCentavos;
          detalhe.taxaEntregaDinheiro += p.taxaEntregaCheiaCentavos;
        }
        if (p.chamado?.descontoPerdaCentavos) {
          esperado -= p.chamado.descontoPerdaCentavos;
          detalhe.creditoPerda -= p.chamado.descontoPerdaCentavos;
        }
      }
      const fs = await prisma.fechamentoSemanal.findMany({ where: { lojaId: l.id } });
      const lancs = await prisma.lancamentoLoja.findMany({ where: { lojaId: l.id } });
      const tiposCupom = lancs.filter((x) => /CUPOM|CAMPANHA/.test(x.tipo));
      const cupomLoja = ps.filter((p) => p.cupomLancamentoCentavos && !['CANCELADO', 'EXPIRADO'].includes(p.status)).reduce((t, p) => t + p.cupomLancamentoCentavos, 0);
      lojasConf.push({
        loja: l.nome, modo: l.modo, esperadoCentavos: esperado, detalhe,
        fechamentoSemanalCentavos: fs.reduce((t, f) => t + f.saldoCentavos, 0), fechamentos: fs.length,
        lancamentosDeCupomOuCampanha: tiposCupom.length, cupomNaLojaCentavos: cupomLoja,
        bate: esperado === fs.reduce((t, f) => t + f.saldoCentavos, 0),
      });
    }
    const relCupom = await api('GET', '/plataforma/cupom-lancamento/relatorio?de=2026-12-11T00:00:00-03:00&ate=2026-12-13T00:00:00-03:00', { token: tk.admin });
    const cupomTotalBanco = todos.filter((p) => p.cupomLancamentoCentavos && !['CANCELADO', 'EXPIRADO'].includes(p.status)).reduce((t, p) => t + p.cupomLancamentoCentavos, 0);
    const cupomTotalRelatorio = JSON.stringify(relCupom.corpo);
    const cupomUsos = await prisma.usoCupomLancamento.count();
    const cupomConfig = await api('GET', '/plataforma/cupom-lancamento', { token: tk.admin });

    // 4) O que foi ao Mercado Pago em cada pagamento contra o pedido.
    const mpConf = [];
    for (const ch of mp.chamadas.filter((c) => c.metodo === 'POST' && (c.url.endsWith('/v1/payments') || c.url.endsWith('/checkout/preferences')))) {
      const pedidoId = Number(ch.corpo.external_reference);
      const p = todos.find((x) => x.id === pedidoId);
      const valor = Math.round((ch.corpo.transaction_amount ?? ch.corpo.items?.[0]?.unit_price) * 100);
      const fee = Math.round((ch.corpo.application_fee ?? ch.corpo.marketplace_fee ?? 0) * 100);
      const loja = lojas.find((l) => l.id === p.lojaId);
      const feeEsperada = loja.modo === 'PLATAFORMA' && !p.retirarNoBalcao ? Math.min(p.taxaEntregaCheiaCentavos ?? 0, Math.floor(p.totalCentavos / 2)) : 0;
      mpConf.push({
        pedido: pedidoId, loja: loja.modo, tipo: ch.url.endsWith('/v1/payments') ? 'PIX' : 'CARTAO', retirada: p.retirarNoBalcao,
        valorEnviado: valor, totalPedido: p.totalCentavos, feeEnviada: fee, taxaEntregaCobrada: p.taxaEntregaCentavos, taxaCheia: p.taxaEntregaCheiaCentavos,
        feeEsperada, cupom: p.cupomLancamentoCentavos ?? 0,
        bateValor: valor === p.totalCentavos, bateFee: fee === feeEsperada,
        notificationUrl: ch.corpo.notification_url,
      });
    }

    // 5) Pedidos presos e erros 500.
    const presos = todos.filter((p) => !['FINALIZADO', 'CANCELADO', 'EXPIRADO'].includes(p.status));
    const chamadosAbertos = todos.filter((p) => p.chamado && p.chamado.status !== 'ENCERRADO');

    // 6) Arredondamento: tudo inteiro, total = subtotal + taxa − desconto.
    const contas = todos.filter((p) => p.totalCentavos !== p.subtotalCentavos + p.taxaEntregaCentavos - p.descontoCentavos);
    const naoInteiros = todos.filter((p) => [p.totalCentavos, p.subtotalCentavos, p.descontoCentavos, p.taxaEntregaCentavos, p.cupomLancamentoCentavos ?? 0].some((v) => !Number.isInteger(v)));
    const cupomErrado = todos.filter((p) => p.cupomLancamentoCentavos && p.cupomLancamentoCentavos !== Math.min(300, Math.round((p.subtotalCentavos * 7) / 100))).map((p) => ({ id: p.id, subtotal: p.subtotalCentavos, cupom: p.cupomLancamentoCentavos }));

    // 7) Socket e push.
    const socketsResumo = entregadores.map((e) => ({
      entregador: e.nome,
      eventos: e.s.eventos.reduce((m, x) => ({ ...m, [`${x.evento}${x.dados?.motivo ? `:${x.dados.motivo}` : ''}`]: (m[`${x.evento}${x.dados?.motivo ? `:${x.dados.motivo}` : ''}`] ?? 0) + 1 }), {}),
    }));
    const msgs = expo.mensagens();
    const pushResumo = {
      lotes: expo.envios.length,
      mensagens: msgs.length,
      url: expo.envios[0]?.url,
      cabecalhos: expo.envios[0]?.headers,
      exemploChamadoAndroid: msgs.find((m) => m.data?.tipo === 'chamado' && !m.sound),
      exemploChamadoIos: msgs.find((m) => m.data?.tipo === 'chamado' && m.sound),
      exemploRemocao: msgs.find((m) => m.data?.tipo === 'chamado-removido'),
      exemploRefacao: msgs.find((m) => m.data?.tipo === 'refacao-pronta'),
      exemploCancelado: msgs.find((m) => m.data?.tipo === 'pedido-cancelado'),
    };

    const relatorio = {
      geradoEm: new Date().toISOString(),
      simulacao: globalThis.__simulacao?.resumo,
      fechamentosDiariosCriados: fechou.length,
      segundaPassadaCriou: repetiu.length,
      fechamentosSemanaisCriados: semanas.length ?? semanas,
      lancamentosEntregadorSemFechamento: lancamentosSoltos,
      doisEntregadores,
      divergenciasGanho,
      entregadores: entregadoresConf,
      lojas: lojasConf,
      cupom: { totalBanco: cupomTotalBanco, usos: cupomUsos, gastoNaTela: cupomConfig.corpo.gastoTotalCentavos, orcamento: 6000, relatorioBruto: cupomTotalRelatorio.slice(0, 3000) },
      cupomErrado,
      mercadoPago: { chamadas: mp.chamadas.length, porTipo: mp.chamadas.reduce((m, c) => ({ ...m, [`${c.metodo} ${new URL(c.url).pathname.replace(/\d+/g, ':id')}`]: (m[`${c.metodo} ${new URL(c.url).pathname.replace(/\d+/g, ':id')}`] ?? 0) + 1 }), {}), conferencia: mpConf, exemploPix: mp.chamadas.find((c) => c.url.endsWith('/v1/payments')), exemploCartao: mp.chamadas.find((c) => c.url.endsWith('/checkout/preferences')) },
      presos: presos.map((p) => ({ id: p.id, status: p.status, chamado: p.chamado?.status })),
      chamadosAbertos: chamadosAbertos.map((p) => p.pedidoId ?? p.id),
      contasErradas: contas.map((p) => p.id),
      naoInteiros: naoInteiros.map((p) => p.id),
      erros5xx,
      tempos: resumoTempos(),
      sockets: socketsResumo,
      push: pushResumo,
      anomalias,
      eventosNotaveis: eventosNotaveis.slice(-400),
      pedidosPorStatus: todos.reduce((m, p) => ({ ...m, [p.status]: (m[p.status] ?? 0) + 1 }), {}),
      pedidosPorTipo: [...pedidos.values()].reduce((m, p) => ({ ...m, [`${p.loja.modo}/${p.tipo}`]: (m[`${p.loja.modo}/${p.tipo}`] ?? 0) + 1 }), {}),
    };
    mkdirSync(path.join(PASTA, 'resultados'), { recursive: true });
    writeFileSync(path.join(PASTA, 'resultados', 'simulacao-dia.json'), JSON.stringify(relatorio, null, 2));
    console.log(JSON.stringify({
      pedidos: relatorio.pedidosPorStatus, presos: relatorio.presos.length, erros5xx: erros5xx.length, doisEntregadores: doisEntregadores.length,
      entregadoresBatem: entregadoresConf.every((e) => e.bate), lojasBatem: lojasConf.every((l) => l.bate),
      mpValoresBatem: mpConf.every((m) => m.bateValor), mpFeeBate: mpConf.every((m) => m.bateFee), anomalias: anomalias.length, tempos: relatorio.tempos,
    }, null, 2));
    await esperar(50);
  });
});
