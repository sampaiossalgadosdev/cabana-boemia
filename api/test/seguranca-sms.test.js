/**
 * Auditoria de segurança (M1): a cota global de SMS (60 por hora, 300 por dia) podia ser esgotada
 * por quem pede códigos para números quaisquer (10 por IP por hora; 6 IPs travavam a hora inteira
 * para todos). Ataque em scripts/seguranca/ataques/04-sms-telefone.mjs.
 *
 * Agora, sem aumentar o custo máximo:
 * - números que ainda não têm conta verificada (login com celular de número novo) só usam 2/3 da
 *   cota da hora e do dia; o terço restante fica para quem já tem conta (e para a conta logada
 *   confirmando o número), que continua recebendo o código durante o ataque;
 * - os limites por IP e por número ficam no banco (valem entre instâncias e depois de um deploy).
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { semBancoDeTeste, resetarBancoDeTeste } from './helpers/banco.js';

describe('segurança: cota de SMS e limites do login com celular', { skip: semBancoDeTeste }, () => {
  let prisma;
  const servidores = [];
  const avisos = console.warn;
  const logs = console.log;

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    console.warn = () => {};
    console.log = () => {};
  });
  beforeEach(async () => {
    await prisma.usoSms.deleteMany();
    await prisma.limiteTaxa.deleteMany();
  });
  after(async () => {
    console.warn = avisos;
    console.log = logs;
    for (const s of servidores) await new Promise((ok) => s.close(ok));
    await prisma.$disconnect();
  });

  function verificador(limiteHora, limiteDia, quando) {
    return import('../src/services/verificacaoSms.service.js').then(({ criarVerificadorSms }) => {
      const enviados = [];
      const v = criarVerificadorSms({
        segredo: 'x'.repeat(48),
        enviarSms: async (tel) => enviados.push(tel),
        limiteHora,
        limiteDia,
        relogio: () => quando,
        alertar: async () => {},
      });
      return { v, enviados };
    });
  }

  test('números novos esgotam só 2/3 da hora: quem já tem conta continua recebendo o código', async () => {
    const { v, enviados } = await verificador(6, 100, new Date('2026-12-15T10:10:00-03:00'));
    const ataque = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) => v.enviarCodigo(`+554399770${String(i).padStart(4, '0')}`, { numeroNovo: true })),
    );
    assert.equal(ataque.filter((r) => r.status === 'fulfilled').length, 4, '2/3 de 6');
    for (const r of ataque.filter((x) => x.status === 'rejected')) assert.equal(r.reason.codigo, 'SMS_INDISPONIVEL');
    await v.enviarCodigo('+5543997711111');
    await v.enviarCodigo('+5543997711112');
    assert.equal(enviados.length, 6);
    await assert.rejects(v.enviarCodigo('+5543997711113'), { codigo: 'SMS_INDISPONIVEL' }, 'o total da hora continua 6');
  });

  test('o mesmo vale para o dia (o custo máximo não muda)', async () => {
    const { v } = await verificador(100, 9, new Date('2026-12-15T15:00:00-03:00'));
    let novos = 0;
    for (let i = 0; i < 9; i++) {
      try {
        await v.enviarCodigo(`+554399660${String(i).padStart(4, '0')}`, { numeroNovo: true });
        novos++;
      } catch {}
    }
    assert.equal(novos, 6);
    for (let i = 0; i < 3; i++) await v.enviarCodigo(`+554399661000${i}`);
    await assert.rejects(v.enviarCodigo('+5543996619999'), { codigo: 'SMS_INDISPONIVEL' });
  });

  test('a rota marca como novo o número sem conta verificada; o da conta verificada e a conta logada, não', async () => {
    const chamadas = [];
    const falso = {
      nome: 'falso',
      async enviarCodigo(telefone, opcoes) {
        chamadas.push({ telefone, numeroNovo: Boolean(opcoes?.numeroNovo) });
      },
      async conferirCodigo() {
        return false;
      },
    };
    await prisma.cliente.create({
      data: { nome: 'Com conta', telefone: '43998880001', telefoneVerificado: true, telefoneVerificadoEm: new Date() },
    });
    const { criarApp } = await import('../src/app.js');
    const srv = await new Promise((ok) => {
      const s = criarApp({ log: false, verificadorTelefone: falso }).listen(0, '127.0.0.1', () => ok(s));
    });
    servidores.push(srv);
    const base = `http://127.0.0.1:${srv.address().port}/api`;
    const enviar = (telefone, ip) =>
      fetch(`${base}/cliente/auth/telefone/enviar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({ telefone }),
      });
    assert.equal((await enviar('(43) 99888-0001', '192.0.2.1')).status, 200);
    assert.equal((await enviar('(43) 99888-0002', '192.0.2.2')).status, 200);
    assert.deepEqual(chamadas, [
      { telefone: '+5543998880001', numeroNovo: false },
      { telefone: '+5543998880002', numeroNovo: true },
    ]);
  });

  test('limites do celular no banco: o 11º pedido do mesmo IP é recusado mesmo trocando de instância', async () => {
    const falso = { nome: 'falso', enviarCodigo: async () => {}, conferirCodigo: async () => false };
    globalThis.__limitesEmMemoriaNosTestes = false;
    try {
      const { criarApp } = await import('../src/app.js');
      const subir = () =>
        new Promise((ok) => {
          const s = criarApp({ log: false, verificadorTelefone: falso }).listen(0, '127.0.0.1', () => ok(s));
        });
      const [a, b] = [await subir(), await subir()];
      servidores.push(a, b);
      const enviar = (srv, i) =>
        fetch(`http://127.0.0.1:${srv.address().port}/api/cliente/auth/telefone/enviar`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.9' },
          body: JSON.stringify({ telefone: `4399555${String(i).padStart(4, '0')}` }),
        });
      for (let i = 0; i < 5; i++) assert.equal((await enviar(a, i)).status, 200);
      for (let i = 5; i < 10; i++) assert.equal((await enviar(b, i)).status, 200);
      const r = await enviar(b, 10);
      assert.equal(r.status, 429);
      assert.equal((await r.json()).erro.codigo, 'MUITAS_TENTATIVAS');
    } finally {
      globalThis.__limitesEmMemoriaNosTestes = true;
    }
  });
});
