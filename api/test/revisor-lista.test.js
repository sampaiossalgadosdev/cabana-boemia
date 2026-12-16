/**
 * PHONE_REVISOR com mais de um número (um revisor da Apple, outro do Google), cada um com o seu código
 * fixo: "numero:codigo;numero:codigo". O formato antigo (um número só) continua igual. Valor mal
 * formatado não derruba a API nem libera login sem código: o par ruim fica de fora com um aviso no log,
 * sem o número nem o código. Todas as proteções da conta de demonstração valem para cada número.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { semBancoDeTeste, resetarBancoDeTeste, raizApi } from './helpers/banco.js';
import {
  comRevisor,
  criarVerificadorTelefone,
  lerRevisores,
  problemasNoVerificador,
  verificadorDesligado,
} from '../src/lib/verificadorTelefone.js';

const APPLE = { telefone: '+5543999990009', codigo: '123456' };
const GOOGLE = { telefone: '+5543999990008', codigo: '654321' };
const DOIS = `${APPLE.telefone}:${APPLE.codigo};${GOOGLE.telefone}:${GOOGLE.codigo}`;

/** Nenhum número (com ou sem +55) nem código no texto. */
function semDadosDoRevisor(texto, pares = [APPLE, GOOGLE]) {
  for (const { telefone, codigo } of pares) {
    assert.ok(!texto.includes(telefone.slice(3)), `número no texto: ${texto}`);
    assert.ok(!texto.includes(codigo), `código no texto: ${texto}`);
  }
}

test('formato antigo (um número só) continua igual', async () => {
  const { revisores, avisos } = lerRevisores(`${APPLE.telefone}:${APPLE.codigo}`);
  assert.deepEqual([...revisores], [[APPLE.telefone, APPLE.codigo]]);
  assert.deepEqual(avisos, []);
  assert.deepEqual(problemasNoVerificador({ PHONE_REVISOR: `${APPLE.telefone}:${APPLE.codigo}` }), []);

  const v = criarVerificadorTelefone({ PHONE_REVISOR: `${APPLE.telefone}:${APPLE.codigo}` });
  assert.deepEqual(v.numerosDoRevisor, [APPLE.telefone]);
  await v.enviarCodigo(APPLE.telefone); // sem SMS, sem erro
  assert.equal(await v.conferirCodigo(APPLE.telefone, APPLE.codigo), true);
  assert.equal(await v.conferirCodigo(APPLE.telefone, '000000'), false);
  await assert.rejects(v.enviarCodigo(GOOGLE.telefone), { status: 503, codigo: 'SMS_INDISPONIVEL' });
});

test('dois números, cada um com o seu código (o código de um não vale no outro)', async () => {
  const { revisores, avisos } = lerRevisores(DOIS);
  assert.deepEqual([...revisores], [[APPLE.telefone, APPLE.codigo], [GOOGLE.telefone, GOOGLE.codigo]]);
  assert.deepEqual(avisos, []);

  const v = criarVerificadorTelefone({ PHONE_REVISOR: DOIS });
  assert.deepEqual([...v.numerosDoRevisor].sort(), [APPLE.telefone, GOOGLE.telefone].sort());
  assert.ok(Object.isFrozen(v.numerosDoRevisor));
  await v.enviarCodigo(APPLE.telefone);
  await v.enviarCodigo(GOOGLE.telefone);
  assert.equal(await v.conferirCodigo(APPLE.telefone, APPLE.codigo), true);
  assert.equal(await v.conferirCodigo(GOOGLE.telefone, GOOGLE.codigo), true);
  assert.equal(await v.conferirCodigo(APPLE.telefone, GOOGLE.codigo), false);
  assert.equal(await v.conferirCodigo(GOOGLE.telefone, APPLE.codigo), false);
  // Outro número segue para o verificador de baixo (aqui, desligado).
  await assert.rejects(v.conferirCodigo('+5543999990001', APPLE.codigo), { codigo: 'SMS_INDISPONIVEL' });
});

test('espaços em volta e ";" sobrando não atrapalham; "," também separa', () => {
  for (const texto of [
    ` ${APPLE.telefone} : ${APPLE.codigo} ; ${GOOGLE.telefone}:${GOOGLE.codigo} ; `,
    `${APPLE.telefone}:${APPLE.codigo};;${GOOGLE.telefone} :${GOOGLE.codigo}\n`,
    `${APPLE.telefone}:${APPLE.codigo}, ${GOOGLE.telefone}:${GOOGLE.codigo}`,
  ]) {
    const { revisores, avisos } = lerRevisores(texto);
    assert.equal(revisores.size, 2, texto);
    assert.equal(revisores.get(APPLE.telefone), APPLE.codigo);
    assert.equal(revisores.get(GOOGLE.telefone), GOOGLE.codigo);
    assert.deepEqual(avisos, []);
  }
});

test('mal formatado: a API sobe, o par ruim fica de fora com aviso sem número nem código, nada entra sem código', async () => {
  const ruins = [
    '43999990009:123456', // sem +55
    '+5543999990009', // sem código
    '+5543999990009:', // código vazio
    '+5543999990009:12345', // código curto
    '+5543999990009:1234567', // código longo
    '+5543999990009:abcdef',
    '+5543999990009:123456:7', // sobra
    '+554399999000:123456', // número curto
    '+5543399990009:123456', // fixo (sem o 9)
    '+1 5551234567:123456',
    'lixo',
    ':123456',
  ];
  for (const texto of ruins) {
    const { revisores, avisos } = lerRevisores(texto);
    assert.equal(revisores.size, 0, texto);
    assert.equal(avisos.length, 1, texto);
    semDadosDoRevisor(avisos[0], [{ telefone: '+5543999990009', codigo: '123456' }]);
    assert.deepEqual(problemasNoVerificador({ PHONE_REVISOR: texto }), [], `não derruba a API: ${texto}`);
    const v = criarVerificadorTelefone({ PHONE_REVISOR: texto });
    assert.equal(v, verificadorDesligado, 'sem revisor válido o verificador é o de sempre');
    await assert.rejects(v.enviarCodigo('+5543999990009'), { codigo: 'SMS_INDISPONIVEL' });
    await assert.rejects(v.conferirCodigo('+5543999990009', '123456'), { codigo: 'SMS_INDISPONIVEL' });
  }
  for (const vazio of ['', '   ', ';', ' ; ; ', undefined, null]) {
    assert.deepEqual(lerRevisores(vazio), { revisores: new Map(), avisos: [] });
  }
});

test('um par bom e um ruim: o bom continua valendo, o ruim não entra; número repetido fica de fora', async () => {
  const misto = `${APPLE.telefone}:${APPLE.codigo};${GOOGLE.telefone}:65432`;
  const { revisores, avisos } = lerRevisores(misto);
  assert.deepEqual([...revisores], [[APPLE.telefone, APPLE.codigo]]);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /2º par/);
  semDadosDoRevisor(avisos[0]);
  const v = criarVerificadorTelefone({ PHONE_REVISOR: misto });
  assert.deepEqual(v.numerosDoRevisor, [APPLE.telefone]);
  assert.equal(await v.conferirCodigo(APPLE.telefone, APPLE.codigo), true);
  await assert.rejects(v.conferirCodigo(GOOGLE.telefone, '65432'), { codigo: 'SMS_INDISPONIVEL' });

  const repetido = lerRevisores(`${APPLE.telefone}:${APPLE.codigo};${APPLE.telefone}:${GOOGLE.codigo}`);
  assert.deepEqual([...repetido.revisores], [[APPLE.telefone, APPLE.codigo]], 'vale o primeiro');
  assert.match(repetido.avisos[0], /repete/);
  semDadosDoRevisor(repetido.avisos[0]);
});

test('o revisor por cima do verificador de teste: os números da lista de teste seguem para ele', async () => {
  const env = { PHONE_VERIFIER: 'test', PHONE_TEST_NUMBERS: '+5543999990001:111111', PHONE_REVISOR: DOIS };
  const v = criarVerificadorTelefone(env);
  assert.equal(v.nome, 'test');
  assert.equal(await v.conferirCodigo('+5543999990001', '111111'), true);
  assert.equal(await v.conferirCodigo(GOOGLE.telefone, GOOGLE.codigo), true);
  assert.equal(comRevisor(verificadorDesligado, new Map()), verificadorDesligado, 'lista vazia = verificador de baixo');
});

/** Roda o server.js até ouvir (ou sair) e devolve o código de saída e a saída. */
function rodarServidor(envExtra) {
  return new Promise((resolve) => {
    const filho = spawn(process.execPath, [path.join(raizApi, 'src', 'server.js')], { env: { ...process.env, PORT: '0', ...envExtra } });
    let saida = '';
    const ler = (d) => {
      saida += d;
      if (/API ouvindo/.test(saida)) filho.kill();
    };
    filho.stdout.on('data', ler);
    filho.stderr.on('data', ler);
    const timer = setTimeout(() => filho.kill(), 30_000);
    filho.on('exit', (codigo) => {
      clearTimeout(timer);
      resolve({ codigo, saida });
    });
  });
}

test('server.js: log de início só com a quantidade; mal formatado sobe com aviso', async () => {
  const dois = await rodarServidor({ PHONE_VERIFIER: '', PHONE_REVISOR: DOIS });
  assert.match(dois.saida, /API ouvindo/);
  assert.match(dois.saida, /2 números do revisor das lojas \(PHONE_REVISOR\) ativos/);
  semDadosDoRevisor(dois.saida);

  const um = await rodarServidor({ PHONE_VERIFIER: '', PHONE_REVISOR: `${APPLE.telefone}:${APPLE.codigo}` });
  assert.match(um.saida, /1 número do revisor das lojas \(PHONE_REVISOR\) ativo/);
  semDadosDoRevisor(um.saida);

  const ruim = await rodarServidor({ PHONE_VERIFIER: '', PHONE_REVISOR: `${APPLE.telefone}:${APPLE.codigo};${GOOGLE.telefone}:65432` });
  assert.match(ruim.saida, /API ouvindo/, 'valor mal formatado não derruba a API');
  assert.match(ruim.saida, /Aviso: PHONE_REVISOR: o 2º par/);
  assert.match(ruim.saida, /1 número do revisor/);
  semDadosDoRevisor(ruim.saida, [APPLE, { telefone: GOOGLE.telefone, codigo: '65432' }]);
});

// ───────────── Com banco: as proteções valem para cada número ─────────────

describe('dois números de revisor: cada um preso à sua conta de demonstração', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;

  const chamar = (metodo, caminho, { corpo, token, ip = '192.0.2.20' } = {}) =>
    fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(token && { authorization: `Bearer ${token}` }) },
      body: corpo && JSON.stringify(corpo),
    }).then(async (r) => ({ status: r.status, corpo: r.status === 204 ? null : await r.json() }));

  const entrar = ({ telefone, codigo }) => chamar('POST', '/cliente/auth/telefone/entrar', { corpo: { telefone, codigo } });
  const pedido = (lojaSlug) => ({ itens: [{ produtoId: 1, quantidade: 1 }], enderecoId: 1, formaPagamento: 'DINHEIRO', totalEsperadoCentavos: 100, lojaSlug });
  const slugs = async (token) => (await chamar('GET', '/publico/lojas', { token })).corpo.lojas.map((l) => l.slug).sort();

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { criarApp } = await import('../src/app.js');
    // O mesmo caminho de produção: a variável lida pelo criarVerificadorTelefone.
    const verificadorTelefone = criarVerificadorTelefone({
      PHONE_VERIFIER: 'test',
      PHONE_TEST_NUMBERS: '+5543999990001:111111',
      PHONE_REVISOR: ` ${APPLE.telefone}:${APPLE.codigo} ; ${GOOGLE.telefone}:${GOOGLE.codigo} `,
    });
    await new Promise((ok) => {
      servidor = criarApp({ log: false, verificadorTelefone }).listen(0, '127.0.0.1', ok);
    });
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    await prisma.loja.create({ data: { slug: 'loja-dos-revisores', nome: 'Loja dos revisores', oculta: true } });
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    await prisma.$disconnect();
  });

  test('os dois entram com o próprio código, veem a loja escondida e só pedem nela', async () => {
    for (const [revisor, nome] of [[APPLE, 'Revisor Apple'], [GOOGLE, 'Revisor Google']]) {
      const outroCodigo = revisor === APPLE ? GOOGLE.codigo : APPLE.codigo;
      assert.equal((await entrar({ telefone: revisor.telefone, codigo: outroCodigo })).status, 401, 'código do outro revisor');
      const login = await entrar(revisor);
      assert.equal(login.status, 200, JSON.stringify(login.corpo));
      const { token } = login.corpo;
      await chamar('PUT', '/cliente/me', { token, corpo: { nome, telefone: revisor.telefone.slice(3) } });

      assert.deepEqual(await slugs(token), ['cabana-boemia', 'loja-dos-revisores']);
      const real = await chamar('POST', '/cliente/pedidos', { token, corpo: pedido('cabana-boemia') });
      assert.equal(real.status, 422);
      assert.equal(real.corpo.erro.codigo, 'CONTA_DEMONSTRACAO');
      const demo = await chamar('POST', '/cliente/pedidos', { token, corpo: pedido('loja-dos-revisores') });
      assert.notEqual(demo.corpo?.erro?.codigo, 'CONTA_DEMONSTRACAO');
    }
    const contas = await prisma.cliente.findMany({ where: { telefoneVerificado: true, telefone: { in: ['43999990009', '43999990008'] } } });
    assert.equal(contas.length, 2, 'uma conta de demonstração por número');
  });

  test('nenhum dos dois pode ser ligado a outra conta pelo "Verificar"', async () => {
    const login = await entrar({ telefone: '+5543999990001', codigo: '111111' });
    assert.equal(login.status, 200);
    assert.deepEqual(await slugs(login.corpo.token), ['cabana-boemia'], 'conta comum não vê a loja escondida');
    for (const revisor of [APPLE, GOOGLE]) {
      const enviar = await chamar('POST', '/cliente/telefone/enviar', { token: login.corpo.token, corpo: { telefone: revisor.telefone } });
      assert.equal(enviar.corpo.erro.codigo, 'NUMERO_RESERVADO');
      const r = await chamar('POST', '/cliente/telefone/verificar', { token: login.corpo.token, corpo: revisor });
      assert.equal(r.status, 422);
      assert.equal(r.corpo.erro.codigo, 'NUMERO_RESERVADO');
    }
  });

  test('o código de cada um não entra numa conta que já pediu numa loja da vitrine', async () => {
    const cabana = await prisma.loja.findUnique({ where: { slug: 'cabana-boemia' } });
    for (const [revisor, numero] of [[APPLE, 998], [GOOGLE, 999]]) {
      const conta = await prisma.cliente.findFirst({ where: { telefone: revisor.telefone.slice(3), telefoneVerificado: true } });
      await prisma.pedido.create({
        data: {
          lojaId: cabana.id, clienteId: conta.id, canal: 'SITE', status: 'FINALIZADO', dataRef: new Date('2026-12-10'), numeroDia: numero,
          nomeCliente: 'Revisor', subtotalCentavos: 100, taxaEntregaCentavos: 0, totalCentavos: 100, formaPagamento: 'DINHEIRO',
        },
      });
      const r = await entrar(revisor);
      assert.equal(r.status, 403);
      assert.equal(r.corpo.erro.codigo, 'CONTA_DEMONSTRACAO_INVALIDA');
    }
  });
});
