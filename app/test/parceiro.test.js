import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAVE_SESSAO_ENTREGADOR, salvarSessaoEntregador } from '../src/logica/entregador.js';
import {
  CHAVE_SESSAO_PARCEIRO,
  apagarSessaoParceiro,
  areaDoPapel,
  carregarSessaoParceiro,
  mensagemDoLoginParceiro,
  recusaDoPapel,
  salvarSessaoParceiro,
  tempoDeEspera,
} from '../src/logica/parceiro.js';
import { ErroApi } from '../src/lib/api.js';

const jwt = (exp) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;
const R = 'r'.repeat(43);

function cofreFalso() {
  const mapa = new Map();
  return {
    mapa,
    getItem: async (k) => mapa.get(k) ?? null,
    setItem: async (k, v) => void mapa.set(k, v),
    removeItem: async (k) => void mapa.delete(k),
  };
}

test('papéis: entregador → área do entregador; dono e ADMIN → área da loja; atendente e garçom recusados com o motivo', () => {
  assert.equal(areaDoPapel('ENTREGADOR'), 'ENTREGADOR');
  assert.equal(areaDoPapel('DONO'), 'LOJA');
  assert.equal(areaDoPapel('ADMIN'), 'LOJA');
  assert.equal(areaDoPapel('ATENDENTE'), null);
  for (const p of ['ENTREGADOR', 'DONO', 'ADMIN']) assert.equal(recusaDoPapel(p), null);
  assert.match(recusaDoPapel('GARCOM'), /app Taaki Garçom/);
  assert.match(recusaDoPapel('ATENDENTE'), /só o dono/);
  assert.match(recusaDoPapel('OUTRO'), /não entra no app/);
});

test('sessão de parceiro no cofre: grava e lê; loja só para o ADMIN; dado ruim = sem sessão', async () => {
  const cofre = cofreFalso();
  const dono = { accessToken: jwt(2e9), refreshToken: R, papel: 'DONO', loja: { slug: 'x', nome: 'X' } };
  assert.equal(await salvarSessaoParceiro(dono, cofre), true);
  assert.deepEqual(await carregarSessaoParceiro(cofre), { ...dono, loja: null });
  const admin = { accessToken: jwt(2e9), refreshToken: R, papel: 'ADMIN', loja: { slug: 'lanchonete-teste', nome: 'Lanchonete Teste' } };
  await salvarSessaoParceiro(admin, cofre);
  assert.deepEqual(await carregarSessaoParceiro(cofre), admin);
  assert.equal(await salvarSessaoParceiro({ ...admin, papel: 'GARCOM' }, cofre), false);
  cofre.mapa.set(CHAVE_SESSAO_PARCEIRO, '{"accessToken":"lixo"}');
  assert.equal(await carregarSessaoParceiro(cofre), null);
  cofre.mapa.set(CHAVE_SESSAO_PARCEIRO, 'nem json');
  assert.equal(await carregarSessaoParceiro(cofre), null);
});

test('migração: a sessão antiga do entregador vira a de parceiro sem deslogar, e a chave antiga some', async () => {
  const cofre = cofreFalso();
  const antiga = { accessToken: jwt(2e9), refreshToken: R };
  await salvarSessaoEntregador(antiga, cofre);
  const s = await carregarSessaoParceiro(cofre);
  assert.deepEqual(s, { ...antiga, papel: 'ENTREGADOR', loja: null });
  assert.equal(cofre.mapa.has(CHAVE_SESSAO_ENTREGADOR), false);
  assert.deepEqual(JSON.parse(cofre.mapa.get(CHAVE_SESSAO_PARCEIRO)), s);
  // Lida de novo: a nova continua.
  assert.deepEqual(await carregarSessaoParceiro(cofre), s);
});

test('migração com falha ao gravar a nova: mantém a antiga (o entregador continua dentro na próxima abertura)', async () => {
  const cofre = cofreFalso();
  await salvarSessaoEntregador({ accessToken: jwt(2e9), refreshToken: R }, cofre);
  const setItem = cofre.setItem;
  cofre.setItem = async () => {
    throw new Error('cofre cheio');
  };
  assert.equal((await carregarSessaoParceiro(cofre)).papel, 'ENTREGADOR');
  assert.equal(cofre.mapa.has(CHAVE_SESSAO_ENTREGADOR), true);
  cofre.setItem = setItem;
});

test('sair apaga a nova e a antiga', async () => {
  const cofre = cofreFalso();
  await salvarSessaoEntregador({ accessToken: jwt(2e9), refreshToken: R }, cofre);
  await salvarSessaoParceiro({ accessToken: jwt(2e9), refreshToken: R, papel: 'DONO' }, cofre);
  await apagarSessaoParceiro(cofre);
  assert.equal(cofre.mapa.size, 0);
  assert.equal(await carregarSessaoParceiro(cofre), null);
});

test('mensagens do login de parceiro', () => {
  assert.equal(mensagemDoLoginParceiro(new ErroApi(401, {})), 'E-mail ou senha incorretos.');
  assert.equal(mensagemDoLoginParceiro(new ErroApi(403, { codigo: 'USUARIO_INATIVO', mensagem: 'Entregador desativado. Fale com o Taaki.' })), 'Entregador desativado. Fale com o Taaki.');
  assert.match(mensagemDoLoginParceiro(new ErroApi(429, {})), /Muitas tentativas/);
  assert.match(mensagemDoLoginParceiro(new TypeError('Network request failed')), /Sem conexão/);
  assert.equal(mensagemDoLoginParceiro(Object.assign(new Error('Use o app Taaki Garçom.'), { recusaDoPapel: true })), 'Use o app Taaki Garçom.');
});

test('segurança (M2): conta bloqueada mostra quanto falta para tentar de novo', () => {
  const bloqueada = (segundos) => new ErroApi(429, { codigo: 'CONTA_BLOQUEADA', mensagem: 'Muitas senhas erradas nesta conta.', detalhes: { segundos } });
  assert.equal(mensagemDoLoginParceiro(bloqueada(900)), 'Muitas senhas erradas nesta conta. Tente de novo em 15 minutos.');
  assert.equal(mensagemDoLoginParceiro(bloqueada(1790)), 'Muitas senhas erradas nesta conta. Tente de novo em 30 minutos.');
  assert.equal(mensagemDoLoginParceiro(bloqueada(7200)), 'Muitas senhas erradas nesta conta. Tente de novo em 2 horas.');
  assert.equal(mensagemDoLoginParceiro(bloqueada(40)), 'Muitas senhas erradas nesta conta. Tente de novo em 40 segundos.');
  // Sem o tempo (API antiga): o texto sem número.
  assert.equal(
    mensagemDoLoginParceiro(new ErroApi(429, { codigo: 'CONTA_BLOQUEADA' })),
    'Muitas senhas erradas nesta conta. Espere alguns minutos e tente de novo.',
  );
  // O limite por rede (sem a conta bloqueada) continua com o texto de antes.
  assert.equal(mensagemDoLoginParceiro(new ErroApi(429, { codigo: 'MUITAS_TENTATIVAS' })), 'Muitas tentativas. Espere alguns minutos e tente de novo.');
});

test('tempoDeEspera: segundos, minutos e horas', () => {
  assert.equal(tempoDeEspera(1), '1 segundo');
  assert.equal(tempoDeEspera(61), '2 minutos');
  assert.equal(tempoDeEspera(60), '1 minuto');
  assert.equal(tempoDeEspera(3600), '1 hora');
  assert.equal(tempoDeEspera(5400), '1 hora e 30 minutos');
  assert.equal(tempoDeEspera(3660), '1 hora e 1 minuto');
});
