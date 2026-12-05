import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aoSocketCair, criarTravaDeRenovacao, DERRUBADO_PELO_SERVIDOR } from '../src/logica/tempoReal.js';

const acoes = (conferir) => {
  const feito = { conferiu: 0, reconectou: 0 };
  return {
    feito,
    conferirSessao: async () => {
      feito.conferiu++;
      return conferir();
    },
    reconectar: () => feito.reconectou++,
  };
};

test('socket derrubado pelo servidor com a sessão recusada: confere na hora e não reconecta (o chamar já tirou da área)', async () => {
  for (const status of [401, 403]) {
    const a = acoes(() => Promise.reject(Object.assign(new Error('Sessão encerrada'), { status })));
    assert.equal(await aoSocketCair(DERRUBADO_PELO_SERVIDOR, a), 'saiu');
    assert.deepEqual(a.feito, { conferiu: 1, reconectou: 0 });
  }
});

test('socket derrubado pelo servidor com a sessão ainda válida (senha trocada neste aparelho): reconecta', async () => {
  const a = acoes(() => Promise.resolve({ loja: {} }));
  assert.equal(await aoSocketCair(DERRUBADO_PELO_SERVIDOR, a), 'reconectou');
  assert.deepEqual(a.feito, { conferiu: 1, reconectou: 1 });
});

test('socket derrubado pelo servidor e a conferência sem rede (ou 5xx): tenta conectar de novo', async () => {
  for (const err of [new TypeError('Network request failed'), Object.assign(new Error('x'), { status: 503 })]) {
    const a = acoes(() => Promise.reject(err));
    assert.equal(await aoSocketCair(DERRUBADO_PELO_SERVIDOR, a), 'reconectou');
    assert.deepEqual(a.feito, { conferiu: 1, reconectou: 1 });
  }
});

test('outros motivos (rede, segundo plano, desligado pelo app) não fazem nada: o cliente reconecta sozinho', async () => {
  for (const motivo of ['transport close', 'ping timeout', 'transport error', 'io client disconnect']) {
    const a = acoes(() => Promise.resolve());
    assert.equal(await aoSocketCair(motivo, a), 'ignorado');
    assert.deepEqual(a.feito, { conferiu: 0, reconectou: 0 });
  }
});

test('trava: uma renovação por vez; as chamadas juntas esperam a mesma', async () => {
  const trava = criarTravaDeRenovacao();
  let renovacoes = 0;
  const fn = async () => {
    renovacoes++;
    await new Promise((r) => setTimeout(r, 10));
  };
  await Promise.all([trava.renovar(fn), trava.renovar(fn), trava.renovar(fn)]);
  assert.equal(renovacoes, 1);
  await trava.renovar(fn); // terminou: a próxima renova de novo
  assert.equal(renovacoes, 2);
});

test('trava: renovação que falha solta a vez e devolve o erro a quem esperava', async () => {
  const trava = criarTravaDeRenovacao();
  const erro = Object.assign(new Error('recusado'), { status: 401 });
  await assert.rejects(trava.renovar(() => Promise.reject(erro)), erro);
  let renovou = false;
  await trava.renovar(async () => {
    renovou = true;
  });
  assert.equal(renovou, true);
});

test('trava: durante a troca de senha, quem precisa renovar espera a sessão nova e NÃO renova', async () => {
  const trava = criarTravaDeRenovacao();
  const ordem = [];
  let soltarTroca;
  const troca = trava.segurar(async () => {
    ordem.push('troca começou');
    await new Promise((r) => (soltarTroca = r));
    ordem.push('sessão nova guardada');
    return { accessToken: 'novo' };
  });
  // O socket caiu no meio da troca: a conferência da sessão pede para renovar.
  await new Promise((r) => setImmediate(r));
  let renovou = false;
  const espera = trava.renovar(async () => {
    renovou = true;
  }).then(() => ordem.push('conferência seguiu'));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(ordem, ['troca começou']);
  soltarTroca();
  assert.deepEqual(await troca, { accessToken: 'novo' });
  await espera;
  assert.equal(renovou, false);
  assert.deepEqual(ordem, ['troca começou', 'sessão nova guardada', 'conferência seguiu']);
});

test('trava: troca de senha recusada (senha atual errada) devolve o erro a quem trocou e solta quem esperava', async () => {
  const trava = criarTravaDeRenovacao();
  const erro = Object.assign(new Error('Senha atual incorreta'), { status: 422 });
  const troca = trava.segurar(() => Promise.reject(erro));
  const esperou = trava.renovar(async () => {
    throw new Error('não devia renovar');
  });
  await assert.rejects(troca, erro);
  await esperou; // resolve sem renovar
  let renovou = false;
  await trava.renovar(async () => {
    renovou = true;
  });
  assert.equal(renovou, true);
});

test('trava: a troca de senha espera a renovação que já estava em andamento', async () => {
  const trava = criarTravaDeRenovacao();
  const ordem = [];
  const renovacao = trava.renovar(async () => {
    await new Promise((r) => setTimeout(r, 15));
    ordem.push('renovou');
  });
  await trava.segurar(async () => ordem.push('trocou'));
  await renovacao;
  assert.deepEqual(ordem, ['renovou', 'trocou']);
});
