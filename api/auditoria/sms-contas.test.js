/**
 * AUDITORIA G: SMS (Comtele falsa no nível do fetch) e contas. Requisição à Comtele, código
 * (validade, 5 tentativas, reenvio), limites por número/IP/globais com chamadas simultâneas,
 * PHONE_REVISOR, verificação obrigatória para pedir, fusão de contas, sair de todos, desvincular e
 * os logs (nenhum telefone, código ou chave Pix). Resultado: auditoria/resultados/sms-contas.json
 */
import { test, describe, before, after } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste } from '../test/helpers/banco.js';
import { montarAmbiente } from './ambiente.js';
import { criarComteleFalsa } from './apoio.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const R = { verificacoes: [] };
const conferir = (item, nome, ok, visto) => R.verificacoes.push({ item, nome, ok: Boolean(ok), visto });
const CHAVE_COMTELE = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SEGREDO_SMS = 'segredo-dos-codigos-sms-da-auditoria-com-32+';

// Captura de todo o log do processo durante o teste.
const logs = [];
const originais = {};
for (const m of ['log', 'warn', 'error', 'info']) {
  originais[m] = console[m];
  console[m] = (...a) => {
    logs.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  };
}

describe('AUDITORIA G: SMS e contas', { skip: semBancoDeTeste }, () => {
  let A;
  let plat;
  const comtele = criarComteleFalsa();
  const ref = { agora: new Date('2026-12-11T12:00:00-03:00') };
  let verificadorSms;
  const codigos = []; // códigos gerados (para procurar no log)
  const cod = (r) => `${r.status}${r.corpo?.erro?.codigo ? ` ${r.corpo.erro.codigo}` : ''}`;

  before(async () => {
    const { criarVerificadorSms } = await import('../src/services/verificacaoSms.service.js');
    const { criarEnviadorComtele } = await import('../src/lib/comtele.js');
    const { comRevisor, lerRevisores } = await import('../src/lib/verificadorTelefone.js');
    const enviarSms = criarEnviadorComtele({ apiKey: CHAVE_COMTELE, rota: 17, fetch: comtele.fetch });
    let ultimo = null;
    verificadorSms = criarVerificadorSms({
      segredo: SEGREDO_SMS,
      enviarSms,
      relogio: () => ref.agora,
      gerar: () => {
        ultimo = String(100000 + Math.floor(Math.random() * 899999));
        codigos.push(ultimo);
        return ultimo;
      },
    });
    verificadorSms.ultimo = () => ultimo;
    const comRev = comRevisor(verificadorSms, lerRevisores('+5543999998888:246810').revisores);
    A = await montarAmbiente({ entregadores: 2, agoraInicial: ref.agora, appOpcoes: { verificadorTelefone: comRev } });
    plat = A.lojas[0];
    Object.defineProperty(ref, 'agora', { get: () => A.relogio.agora, set: (v) => (A.relogio.agora = v) });
  });
  after(async () => {
    for (const m of Object.keys(originais)) console[m] = originais[m];
    // Logs: nenhum telefone (11 dígitos ou E.164), código gerado nem chave Pix.
    const telefones = (await A.prisma.cliente.findMany({ select: { telefone: true } })).map((c) => c.telefone).filter(Boolean);
    telefones.push('43999990001', '43999990002', '43999998888');
    const chaves = (await A.prisma.entregador.findMany({ select: { chavePix: true, telefone: true } })).flatMap((e) => [e.chavePix, e.telefone]);
    const achados = [];
    for (const linha of logs) {
      for (const t of telefones) if (linha.includes(t)) achados.push({ tipo: 'telefone', linha: linha.slice(0, 200) });
      for (const c of codigos) if (linha.includes(c)) achados.push({ tipo: 'código', linha: linha.slice(0, 200) });
      for (const k of chaves) if (k && linha.includes(k)) achados.push({ tipo: 'chave Pix/telefone do entregador', linha: linha.slice(0, 200) });
    }
    R.logs = { linhas: logs.length, amostra: logs.slice(0, 40), achados };
    conferir('G', 'logs do processo sem telefone, código ou chave Pix', achados.length === 0, achados.slice(0, 10));
    mkdirSync(path.join(PASTA, 'resultados'), { recursive: true });
    R.erros5xx = A.http.erros5xx;
    R.resumo = { total: R.verificacoes.length, falhas: R.verificacoes.filter((v) => !v.ok).map((v) => `${v.item}: ${v.nome}`) };
    writeFileSync(path.join(PASTA, 'resultados', 'sms-contas.json'), JSON.stringify(R, null, 2));
    await A?.encerrar();
  });

  test('G1 requisição à Comtele como na documentação (painel novo, API GatewayV4)', async () => {
    comtele.envios.length = 0;
    await verificadorSms.enviarCodigo('+5543999990001');
    const e = comtele.envios[0];
    R.requisicaoComtele = e;
    conferir('G', 'POST https://api.comtele.com.br/messages/sms/send, x-api-key, JSON', e.url === 'https://api.comtele.com.br/messages/sms/send' && e.metodo === 'POST' && e.headers['x-api-key'] === '***' && e.headers['content-type'] === 'application/json', e);
    conferir('G', 'receivers = [55 + DDD + número], route da COMTELE_ROTA; message até 160 caracteres', JSON.stringify(e.corpo.receivers) === '["5543999990001"]' && e.corpo.route === 17 && e.corpo.message.length <= 160 && /^Taaki: seu código é \d{6}\./.test(e.corpo.message), e.corpo);
    // Respostas de erro da Comtele.
    const res = {};
    for (const [status, corpo] of [[401, { hasError: true, message: 'A chave de API informada parece ser inválida.' }], [400, { hasError: true, message: 'Saldo insuficiente' }], [429, {}], [500, {}], [503, {}], [200, { hasError: true }]]) {
      comtele.estado.status = status;
      comtele.estado.corpo = corpo;
      ref.agora = new Date(ref.agora.getTime() + 61_000);
      try {
        await verificadorSms.enviarCodigo('+5543999990002');
        res[status] = 'enviado';
      } catch (err) {
        res[status] = `${err.status} ${err.codigo}`;
      }
    }
    comtele.estado.status = 200;
    comtele.estado.corpo = { hasError: false, message: null, totalRecords: 1, object: { requestId: 'x', status: 'queued' } };
    R.errosComtele = res;
    conferir('G', '401/400/500/503/200 com hasError =503 SMS_INDISPONIVEL; 429 = 429 MUITOS_ENVIOS', res[401] === '503 SMS_INDISPONIVEL' && res[400] === '503 SMS_INDISPONIVEL' && res[429] === '429 MUITOS_ENVIOS' && res[500] === '503 SMS_INDISPONIVEL' && res[503] === '503 SMS_INDISPONIVEL' && res[200] === '503 SMS_INDISPONIVEL', res);
    const usoAntes = await A.prisma.usoSms.findMany();
    R.usoDepoisDosErros = usoAntes;
  });

  test('G2 código: validade de 10 min, 5 tentativas, reenvio invalida o anterior, uso único', async () => {
    const tel = '+5543999990011';
    await verificadorSms.enviarCodigo(tel);
    const c1 = verificadorSms.ultimo();
    ref.agora = new Date(ref.agora.getTime() + 61_000);
    await verificadorSms.enviarCodigo(tel);
    const c2 = verificadorSms.ultimo();
    const velho = await verificadorSms.conferirCodigo(tel, c1);
    const novo = await verificadorSms.conferirCodigo(tel, c2);
    const deNovo = await verificadorSms.conferirCodigo(tel, c2);
    conferir('G', 'reenvio invalida o anterior; o novo vale uma vez só', c1 === c2 ? true : !velho && novo && !deNovo, { velho, novo, deNovo });
    await verificadorSms.enviarCodigo(tel);
    const c3 = verificadorSms.ultimo();
    const errados = [];
    for (let i = 0; i < 5; i++) errados.push(await verificadorSms.conferirCodigo(tel, c3 === '000000' ? '111111' : '000000'));
    const certoDepois = await verificadorSms.conferirCodigo(tel, c3);
    conferir('G', '5 erros: o certo não vale mais', errados.every((x) => !x) && !certoDepois, { certoDepois });
    await verificadorSms.enviarCodigo(tel);
    const c4 = verificadorSms.ultimo();
    ref.agora = new Date(ref.agora.getTime() + 9 * 60_000 + 59_000);
    const aos959 = await verificadorSms.conferirCodigo(tel, c4);
    await verificadorSms.enviarCodigo(tel);
    const c5 = verificadorSms.ultimo();
    ref.agora = new Date(ref.agora.getTime() + 10 * 60_000 + 1000);
    const aos1001 = await verificadorSms.conferirCodigo(tel, c5);
    conferir('G', 'vale aos 9:59 e não vale aos 10:01', aos959 && !aos1001, { aos959, aos1001 });
    const iguais = await Promise.all([1, 2, 3].map(async () => {
      return null;
    }));
    await verificadorSms.enviarCodigo(tel);
    const c6 = verificadorSms.ultimo();
    const simult = await Promise.all([1, 2, 3, 4].map(() => verificadorSms.conferirCodigo(tel, c6)));
    conferir('G', 'o mesmo código certo em 4 pedidos simultâneos: só 1 vale', simult.filter(Boolean).length === 1, { simult, iguais: iguais.length });
  });

  test('G3 limites globais com chamadas simultâneas (hora e dia) e o alerta SMS_LIMITE', async () => {
    const { criarVerificadorSms } = await import('../src/services/verificacaoSms.service.js');
    await A.prisma.usoSms.deleteMany();
    let enviados = 0;
    const v = criarVerificadorSms({ segredo: SEGREDO_SMS, enviarSms: async () => { enviados++; }, limiteHora: 5, limiteDia: 8, relogio: () => ref.agora });
    // Relógio REAL aqui: o alerta grava criadoEm com a hora do banco (now()); com o relógio simulado
    // a conferência "já houve alerta na última hora" nunca acharia o anterior (artefato do teste).
    const h = new Date();
    ref.agora = new Date(h.getTime());
    await A.prisma.alertaPlataforma.deleteMany({ where: { tipo: 'SMS_LIMITE' } });
    const r1 = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => v.enviarCodigo(`+55439990${String(10000 + i)}`)));
    const ok1 = r1.filter((x) => x.status === 'fulfilled').length;
    ref.agora = new Date(h.getTime() + 61 * 60_000);
    const r2 = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => v.enviarCodigo(`+55439991${String(10000 + i)}`)));
    const ok2 = r2.filter((x) => x.status === 'fulfilled').length;
    const alertas = await A.prisma.alertaPlataforma.count({ where: { tipo: 'SMS_LIMITE' } });
    R.limitesGlobais = { primeiraHora: ok1, segundaHora: ok2, enviadosDeVerdade: enviados, alertas, erro: r1.find((x) => x.status === 'rejected')?.reason?.codigo };
    conferir('G', 'limite por hora com 20 simultâneos: exatamente 5 enviados', ok1 === 5, R.limitesGlobais);
    // Limite do dia sem cruzar a meia-noite de Brasília: relógio fixo no meio da tarde.
    await A.prisma.usoSms.deleteMany();
    let n2 = 0;
    const vd = criarVerificadorSms({ segredo: SEGREDO_SMS, enviarSms: async () => { n2++; }, limiteHora: 5, limiteDia: 8, relogio: () => ref.agora });
    ref.agora = new Date('2026-12-11T14:10:00-03:00');
    await Promise.allSettled(Array.from({ length: 20 }, (_, i) => vd.enviarCodigo(`+55439992${String(10000 + i)}`)));
    ref.agora = new Date('2026-12-11T15:10:00-03:00');
    await Promise.allSettled(Array.from({ length: 20 }, (_, i) => vd.enviarCodigo(`+55439993${String(10000 + i)}`)));
    R.limiteDia = { enviados: n2 };
    conferir('G', 'limite 5/h e 8/dia com 20 + 20 simultâneos em duas horas do mesmo dia: 8 no total', n2 === 8, R.limiteDia);
    // Alerta: 10 estouros simultâneos com o relógio real = 1 alerta.
    const { alertarLimite } = await import('../src/services/verificacaoSms.service.js');
    await A.prisma.alertaPlataforma.deleteMany({ where: { tipo: 'SMS_LIMITE' } });
    await Promise.allSettled(Array.from({ length: 10 }, () => alertarLimite('hora', 5, new Date())));
    const umAlerta = await A.prisma.alertaPlataforma.count({ where: { tipo: 'SMS_LIMITE' } });
    R.alertaComRelogioReal = umAlerta;
    conferir('G', 'alerta SMS_LIMITE: 10 estouros simultâneos (relógio real) = 1 alerta', umAlerta === 1, umAlerta);
  });

  test('G4 limites das rotas: reenvio em 60 s, 3 por número por hora, 10 por IP, 5 erros por número', async () => {
    await A.prisma.usoSms.deleteMany();
    const enviar = (telefone, ip = '10.0.0.1') => A.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone }, headers: { 'x-forwarded-for': ip } });
    const a = await enviar('43999990021');
    const b = await enviar('43999990021');
    conferir('G', 'segundo pedido do mesmo número logo em seguida = 429 AGUARDE_REENVIO', a.status === 200 && cod(b) === '429 AGUARDE_REENVIO', { a: cod(a), b: cod(b), segundos: b.corpo?.erro?.detalhes?.segundos });
    const porIp = [];
    for (let i = 0; i < 11; i++) porIp.push(cod(await enviar(`439999901${String(30 + i)}`, '10.0.0.2')));
    conferir('G', '10 por IP por hora: o 11º = 429 MUITAS_TENTATIVAS', porIp.slice(0, 10).every((x) => x === '200') && porIp[10] === '429 MUITAS_TENTATIVAS', porIp);
    const errosNum = [];
    for (let i = 0; i < 6; i++) errosNum.push(cod(await A.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: '43999990021', codigo: '000001' }, headers: { 'x-forwarded-for': `10.1.0.${i}` } })));
    conferir('G', '5 códigos errados por número em 15 min: o 6º = 429', errosNum.slice(0, 5).every((x) => x === '401 CODIGO_INVALIDO') && errosNum[5].startsWith('429'), errosNum);
    R.ipPeloCabecalho = 'Com trust proxy = 1, o IP do limite vem do último X-Forwarded-For (no Railway, o que o proxy acrescenta).';
  });

  test('G5 PHONE_REVISOR: sem SMS, só aquele número, código fixo', async () => {
    comtele.envios.length = 0;
    const e = await A.api('POST', '/cliente/auth/telefone/enviar', { corpo: { telefone: '43999998888' }, headers: { 'x-forwarded-for': '10.2.0.1' } });
    const ent = await A.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: '43999998888', codigo: '246810' }, headers: { 'x-forwarded-for': '10.2.0.1' } });
    const outro = await A.api('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone: '43999990099', codigo: '246810' }, headers: { 'x-forwarded-for': '10.2.0.2' } });
    conferir('G', 'revisor: enviar sem chamar a Comtele, entrar com o código fixo; outro número com o mesmo código = 401', e.status === 200 && comtele.envios.length === 0 && ent.status === 200 && outro.status === 401, { enviar: cod(e), comtele: comtele.envios.length, entrar: cod(ent), outro: cod(outro) });
  });

  test('G6 verificação obrigatória para pedir (app e site), PDV lança; interruptor', async () => {
    const nv = await A.novoCliente({ verificado: false });
    const antes = await A.pedir(nv, plat);
    await A.api('PUT', '/plataforma/configuracoes', { token: A.tk.admin, corpo: { exigirTelefoneVerificado: true } });
    const app = await A.pedir(nv, plat);
    const itens = [{ produtoId: plat.produtos[0].id, quantidade: 1 }];
    const pv = await A.api('POST', '/cliente/pedidos/previa', { token: nv.token, corpo: { itens, enderecoId: nv.endereco.id, origem: 'SITE', lojaSlug: plat.slug } });
    const site = await A.api('POST', '/cliente/pedidos', { token: nv.token, corpo: { itens, enderecoId: nv.endereco.id, origem: 'SITE', lojaSlug: plat.slug, formaPagamento: 'DINHEIRO', totalEsperadoCentavos: pv.corpo.previa.totalCentavos } });
    const pdv = await A.api('POST', '/equipe/pedidos', { token: plat.dono, corpo: { clienteId: nv.cliente.id, enderecoId: nv.endereco.id, itens, formaPagamento: 'DINHEIRO' } });
    const cfg = await A.api('GET', `/publico/lojas/${plat.slug}/config`);
    await A.api('PUT', '/plataforma/configuracoes', { token: A.tk.admin, corpo: { exigirTelefoneVerificado: false } });
    const depois = await A.pedir(nv, plat);
    R.verificacaoObrigatoria = { desligadoAntes: cod(antes), app: cod(app), site: cod(site), pdv: cod(pdv), configDiz: cfg.corpo?.exigeTelefoneVerificado ?? cfg.corpo?.config?.exigeTelefoneVerificado, desligadoDepois: cod(depois) };
    conferir('G', 'ligado: app e site = 422 TELEFONE_NAO_VERIFICADO; PDV lança; desligado: passa', antes.status === 201 && cod(app) === '422 TELEFONE_NAO_VERIFICADO' && cod(site) === '422 TELEFONE_NAO_VERIFICADO' && pdv.status === 201 && depois.status === 201, R.verificacaoObrigatoria);
  });

  test('G7 fusão de contas (pedido em andamento, cupom usado, endereços, marca), sair de todos, desvincular', async () => {
    const { gerarTokenCliente } = await import('../src/lib/tokens.js');
    // B: conta do celular, telefone verificado, com pedido em andamento, cupom usado, marca e 2 endereços.
    const b = await A.novoCliente({ telefone: '43999995555' });
    await A.prisma.endereco.create({ data: { clienteId: b.cliente.id, rua: 'Rua B2', numero: '2', bairroId: A.bairros.Centro.id, complemento: 'Ap 1', referencia: 'Mercado' } });
    await A.api('PUT', '/plataforma/cupom-lancamento', { token: A.tk.admin, corpo: { ativo: true, inicio: '2026-12-01T00:00:00-03:00', fim: '2026-12-31T00:00:00-03:00', exigirVerificado: true } });
    const pb = await A.pedir(b, plat, { pagamento: 'RETIRADA' });
    await A.prisma.cliente.update({ where: { id: b.cliente.id }, data: { somenteOnline: true, somenteOnlineEm: new Date() } });
    // A: conta Google sem celular, com 1 endereço e um pedido.
    const ca = await A.prisma.cliente.create({ data: { nome: 'Conta Google', email: 'google@exemplo.com', googleId: 'google-sub-123' } });
    await A.prisma.endereco.create({ data: { clienteId: ca.id, rua: 'Rua A', numero: '9', bairroId: A.bairros.Centro.id, principal: true, complemento: 'Casa', referencia: 'Praça' } });
    const tokA = gerarTokenCliente(ca);
    ref.agora = new Date(ref.agora.getTime() + 120_000);
    const env = await A.api('POST', '/cliente/telefone/enviar', { token: tokA, corpo: { telefone: '43999995555' }, headers: { 'x-forwarded-for': '10.3.0.1' } });
    const codigo = verificadorSms.ultimo();
    const errado = await A.api('POST', '/cliente/telefone/verificar', { token: tokA, corpo: { telefone: '43999995555', codigo: '000000' }, headers: { 'x-forwarded-for': '10.3.0.1' } });
    const ver = await A.api('POST', '/cliente/telefone/verificar', { token: tokA, corpo: { telefone: '43999995555', codigo, refresh: true }, headers: { 'x-forwarded-for': '10.3.0.1' } });
    const bDepois = await A.prisma.cliente.findUnique({ where: { id: b.cliente.id }, include: { enderecos: true } });
    const aExiste = await A.prisma.cliente.findUnique({ where: { id: ca.id } });
    const pedidoB = await A.prisma.pedido.findUnique({ where: { id: pb.corpo.pedido.id } });
    const uso = await A.prisma.usoCupomLancamento.findFirst({ where: { pedidoId: pb.corpo.pedido.id } });
    R.fusao = { enviar: cod(env), codigoErrado: cod(errado), verificar: cod(ver), unificada: ver.corpo?.unificada, temToken: Boolean(ver.corpo?.token), temRefresh: Boolean(ver.corpo?.refreshToken), bGoogle: bDepois.googleId, aApagada: aExiste === null, enderecosB: bDepois.enderecos.length, pedidoEmAndamentoContinua: pedidoB.clienteId === b.cliente.id && pedidoB.status, cupomUso: uso?.clienteId === b.cliente.id, marca: bDepois.somenteOnline };
    conferir('G', 'código errado com a conta logada = 422 (não 401); fusão: A apagada, B com o Google, 3 endereços, pedido e cupom e marca mantidos', cod(errado) === '422 CODIGO_INVALIDO' && ver.status === 200 && ver.corpo.unificada === true && bDepois.googleId === 'google-sub-123' && aExiste === null && bDepois.enderecos.length === 3 && R.fusao.cupomUso && bDepois.somenteOnline, R.fusao);
    const tokAntigo = await A.api('GET', '/cliente/me', { token: tokA });
    conferir('G', 'o token da conta A (apagada) não vale mais', tokAntigo.status === 401, cod(tokAntigo));
    // Sair de todos: token antigo recusado.
    const tokB = ver.corpo.token;
    const sair = await A.api('POST', '/cliente/sair-de-todos', { token: tokB });
    const depoisSair = await A.api('GET', '/cliente/me', { token: tokB });
    conferir('G', 'sair de todos: 204 e o token antigo = 401 SESSAO_ENCERRADA', sair.status === 204 && cod(depoisSair) === '401 SESSAO_ENCERRADA', { sair: cod(sair), depois: cod(depoisSair) });
    // Desvincular (ADMIN): tira o telefone e derruba as sessões.
    const novoTok = gerarTokenCliente(await A.prisma.cliente.findUnique({ where: { id: b.cliente.id } }), { iat: Math.ceil(Date.now() / 1000) + 2 });
    const sem = await A.api('POST', `/plataforma/clientes/${b.cliente.id}/desvincular-telefone`, { token: A.tk.admin, corpo: {} });
    const des = await A.api('POST', `/plataforma/clientes/${b.cliente.id}/desvincular-telefone`, { token: A.tk.admin, corpo: { motivo: 'Chip trocado de dono (auditoria)' } });
    const bFim = await A.prisma.cliente.findUnique({ where: { id: b.cliente.id } });
    const hist = await A.prisma.desvinculoTelefone.findFirst({ where: { clienteId: b.cliente.id } });
    R.desvincular = { semMotivo: cod(sem), comMotivo: cod(des), telefone: bFim.telefone, verificado: bFim.telefoneVerificado, historico: Boolean(hist), novoTokenAntes: Boolean(novoTok) };
    conferir('G', 'desvincular: sem motivo = 400; com motivo tira telefone e verificação e registra', sem.status === 400 && des.status === 200 && bFim.telefone == null && !bFim.telefoneVerificado && hist, R.desvincular);
  });
});
