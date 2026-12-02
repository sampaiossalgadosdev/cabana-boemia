import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usarCofre } from '../src/logica/armazenamento.js';
import {
  CHAVE_SESSAO_ENTREGADOR,
  apagarSessaoEntregador,
  carregarSessaoEntregador,
  ehEntregador,
  errosDoLogin,
  mensagemDoLogin,
  precisaRenovarAcesso,
  salvarSessaoEntregador,
  situacaoDaTela,
} from '../src/logica/entregador.js';
import { ErroApi } from '../src/lib/api.js';
import { formasDaRetirada, interpretarErroDoEnvio, validarEndereco } from '../src/logica/checkout.js';
import { corpoDoPedido } from '../src/logica/pedido.js';

const jwt = (exp) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;

function cofreFalso() {
  const mapa = new Map();
  return {
    mapa,
    getItem: async (k) => mapa.get(k) ?? null,
    setItem: async (k, v) => void mapa.set(k, v),
    removeItem: async (k) => void mapa.delete(k),
  };
}

test('sessão do entregador no cofre, separada da do cliente; dado ruim = sem sessão', async () => {
  const cofre = cofreFalso();
  usarCofre(cofre);
  const s = { accessToken: jwt(2_000_000_000), refreshToken: 'r'.repeat(43) };
  await salvarSessaoEntregador(s, cofre);
  assert.ok(cofre.mapa.has(CHAVE_SESSAO_ENTREGADOR));
  assert.notEqual(CHAVE_SESSAO_ENTREGADOR, 'delivery-abatia.cliente.v1');
  assert.deepEqual(await carregarSessaoEntregador(cofre), s);
  cofre.mapa.set(CHAVE_SESSAO_ENTREGADOR, '{"accessToken":"lixo"}');
  assert.equal(await carregarSessaoEntregador(cofre), null);
  await apagarSessaoEntregador(cofre);
  assert.equal(await carregarSessaoEntregador(cofre), null);
});

test('renova o access 1 minuto antes de vencer; só papel ENTREGADOR abre a área', () => {
  const agora = 1_000_000_000_000;
  assert.equal(precisaRenovarAcesso(jwt(agora / 1000 + 120), agora), false);
  assert.equal(precisaRenovarAcesso(jwt(agora / 1000 + 30), agora), true);
  assert.equal(precisaRenovarAcesso('nada', agora), true);
  assert.equal(ehEntregador({ papel: 'ENTREGADOR' }), true);
  assert.equal(ehEntregador({ papel: 'DONO' }), false);
});

test('login: validação e mensagens (senha errada, desativado, sem rede)', () => {
  assert.deepEqual(Object.keys(errosDoLogin({ email: 'x', senha: '' })).sort(), ['email', 'senha']);
  assert.deepEqual(errosDoLogin({ email: 'a@b.co', senha: '12345678' }), {});
  assert.match(mensagemDoLogin(new ErroApi(401, { codigo: 'CREDENCIAIS_INVALIDAS' })), /incorretos/);
  assert.match(mensagemDoLogin(new ErroApi(403, { codigo: 'USUARIO_INATIVO' })), /desativado/);
  assert.match(mensagemDoLogin(new TypeError('fetch failed')), /Sem conexão/);
});

test('tela: botão e situação; motivo só quando o sistema deixou offline', () => {
  assert.equal(situacaoDaTela({ online: true }).rotuloBotao, 'Ficar offline');
  const off = situacaoDaTela({ online: false, textoMotivo: 'Você ficou offline porque recusou 5 pedidos seguidos.' });
  assert.equal(off.rotuloBotao, 'Ficar online');
  assert.match(off.motivo, /recusou 5/);
  assert.equal(situacaoDaTela({ online: true, textoMotivo: 'x' }).motivo, null);
  assert.equal(situacaoDaTela(null).online, false);
});

test('endereço: complemento e referência obrigatórios; a busca no mapa só pede rua, número e bairro', () => {
  const base = { rua: 'Rua A', numero: '1', bairroId: 3 };
  assert.deepEqual(Object.keys(validarEndereco(base)).sort(), ['complemento', 'referencia']);
  assert.deepEqual(validarEndereco({ ...base, complemento: 'Casa verde', referencia: 'Perto da igreja' }), {});
  assert.deepEqual(validarEndereco(base, { completo: false }), {});
  const r = interpretarErroDoEnvio(new ErroApi(422, { codigo: 'ENDERECO_INCOMPLETO', mensagem: 'Complete o endereço' }), {
    itens: [],
    taxaBairroCentavos: 0,
    taxaEntregaCentavos: 0,
  });
  assert.equal(r.acao, 'completar');
});

test('retirada no balcão: corpo sem endereço; qualquer forma no balcão (e as online da loja)', () => {
  const itens = [{ id: '1', produtoId: 1, quantidade: 1, observacao: '' }];
  const ret = corpoDoPedido(itens, { enderecoId: 9, retirarNoBalcao: true, formaPagamento: 'DEBITO' });
  assert.equal(ret.retirarNoBalcao, true);
  assert.equal('enderecoId' in ret, false);
  const ent = corpoDoPedido(itens, { enderecoId: 9, formaPagamento: 'DINHEIRO' });
  assert.equal(ent.enderecoId, 9);
  assert.equal('retirarNoBalcao' in ent, false);
  assert.deepEqual(formasDaRetirada({ naEntrega: ['DINHEIRO'], online: ['PIX'] }), {
    online: ['PIX'],
    naEntrega: ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'],
  });
});
