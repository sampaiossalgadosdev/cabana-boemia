/**
 * Correções da auditoria (fix/auditoria): API de verdade na porta 3000 (banco de TESTE) com os dados
 * para as telas que ficaram de fora da auditoria: o app (área do entregador e checkout do cliente) e
 * o PDV (cada situação do pedido e o botão "Entregar com motoboy da loja").
 * - Entregador 1: um chamado reaberto 2 vezes (bônus de R$ 1,00, o mais antigo, pulsando), um chamado
 *   novo, um aceito para "Retirei", um retirado para "Entregue", 3 recusas usadas no dia (restam 2) e
 *   um ganho de hoje com bônus no extrato.
 * - Entregador 2: dinheiro pendente (faixa vermelha). Entregador 3: livre.
 * - PDV (Cabana, PLATAFORMA): chamado disponível (botão novo), entregue pela loja, aceito, saiu,
 *   cliente não atendeu, refação, dinheiro pendente.
 * - Cupom de lançamento ligado; um cliente verificado (com o cupom) e um não verificado (faixa).
 * Grava em `--saida` um JSON com os tokens (só deste banco de teste) e os ids.
 * Rodar: node --env-file-if-exists=.env --import ./test/setup.js auditoria/servidor-telas-correcoes.mjs --saida <arquivo>
 * Fica no ar até ser encerrado (pelo PID).
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { montarAmbiente } from './ambiente.js';

const { values } = parseArgs({ options: { saida: { type: 'string' } } });
const agora = new Date();

const A = await montarAmbiente({
  lojas: [{ slug: 'cabana-boemia', nome: 'Cabana Boemia', modo: 'PLATAFORMA', online: true }],
  entregadores: 3,
  agoraInicial: new Date(agora.getTime() - 40 * 60_000),
  porta: 3000,
});
const plat = A.lojas[0];
const [e1, e2, e3] = A.entregadores;
const ok = async (r, rotulo) => {
  if (r.status >= 300) throw new Error(`${rotulo}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r;
};
const passo = (id, p, e) => ok(A.api('POST', `/entregador/chamados/${id}/${p}`, { token: e.token }), `${p} ${id}`);
async function pedido(cli) {
  const r = await ok(A.pedir(cli ?? (await A.novoCliente()), plat), 'pedido');
  return r.corpo.pedido.id;
}
async function pronto(cli) {
  const id = await pedido(cli);
  await ok(A.api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: plat.dono }), 'pronto');
  return id;
}
const recusarTodos = async (id) => {
  for (const e of A.entregadores) await A.api('POST', `/entregador/chamados/${id}/recusar`, { token: e.token });
};

// Cupom do mês, sem exigir verificado desligado (a faixa aparece para o não verificado).
await ok(
  A.api('PUT', '/plataforma/cupom-lancamento', {
    token: A.tk.admin,
    corpo: { ativo: true, inicio: new Date(agora.getTime() - 86400_000).toISOString(), fim: new Date(agora.getTime() + 20 * 86400_000).toISOString(), percentual: 7, tetoCentavos: 300, exigirVerificado: true, orcamentoCentavos: 70000 },
  }),
  'cupom',
);

// Extrato do Entregador 1: um pedido reaberto 1 vez (bônus de R$ 0,50), entregue em dinheiro, baixa da loja.
const comBonus = await pronto();
await recusarTodos(comBonus);
await passo(comBonus, 'aceitar', e1);
await passo(comBonus, 'retirei', e1);
await passo(comBonus, 'entregue', e1);
await ok(A.api('PATCH', `/equipe/pedidos/${comBonus}/finalizar`, { token: plat.dono, corpo: { formaPagamento: 'DINHEIRO' } }), 'baixa');

// Entregador 2 com dinheiro pendente.
const pendente = await pronto();
await passo(pendente, 'aceitar', e2);
await passo(pendente, 'retirei', e2);
A.relogio.agora = new Date(agora.getTime() - 30 * 60_000);
await passo(pendente, 'entregue', e2);

// Situações do PDV (cliente não atendeu e refação com o Entregador 3).
const naoAtendeu = await pronto();
await passo(naoAtendeu, 'aceitar', e3);
await passo(naoAtendeu, 'retirei', e3);
await passo(naoAtendeu, 'cheguei', e3);
A.relogio.agora = new Date(agora.getTime() - 22 * 60_000);
await passo(naoAtendeu, 'nao-atendeu', e3);
const refacao = await pronto();
await passo(refacao, 'aceitar', e3);
await passo(refacao, 'retirei', e3);
await passo(refacao, 'perdi', e3);
const pelaLoja = await pronto();
await ok(A.api('PATCH', `/equipe/pedidos/${pelaLoja}/entrega-loja`, { token: plat.dono }), 'entrega pela loja');

// Entregador 1: chamado reaberto 2 vezes (o mais antigo; só ele e o 3 são elegíveis), um saiu para
// entrega, um aceito para o "Retirei".
A.relogio.agora = new Date(agora.getTime() - 15 * 60_000);
const reaberto = await pronto();
await recusarTodos(reaberto);
await recusarTodos(reaberto);
const saiu = await pronto();
await passo(saiu, 'aceitar', e1);
await passo(saiu, 'retirei', e1);
A.relogio.agora = new Date(agora.getTime() - 8 * 60_000);
const paraRetirar = await pronto();
await passo(paraRetirar, 'aceitar', e1);
// Um chamado novo, que ninguém aceita (o botão "Entregar com motoboy da loja" no PDV).
A.relogio.agora = new Date(agora.getTime() - 3 * 60_000);
const disponivel = await pronto();
// Um pedido ainda sem "Pronto" (Em preparo) para o PDV.
const emPreparo = await pedido();
await ok(A.api('PATCH', `/equipe/pedidos/${emPreparo}/status`, { token: plat.dono, corpo: { status: 'EM_PREPARO' } }), 'em preparo');
A.relogio.agora = agora;

// Clientes do checkout.
const naoVerificado = await A.novoCliente({ verificado: false });
const verificado = await A.novoCliente();
const { gerarTokenCliente } = await import('../src/lib/tokens.js');
// Os dois já aceitaram os termos da versão atual (senão o app abre a tela de aceite por cima).
const versao = (await A.api('GET', '/publico/app')).corpo.documentos.versao;
for (const cli of [naoVerificado, verificado]) await ok(A.api('POST', '/cliente/aceite', { token: gerarTokenCliente(cli.cliente), corpo: { versao } }), 'aceite');
const login = async (email, senha) => (await A.api('POST', '/auth/login', { corpo: { email, senha } })).corpo;
const sessao = async (e) => {
  const l = await login(e.email, 'senha-do-entregador');
  return { accessToken: l.accessToken, refreshToken: l.refreshToken, papel: 'ENTREGADOR' };
};
const estado = await A.prisma.entregador.findMany({ select: { usuarioId: true, recusasNoDia: true } });
const idsTela = { comBonus, pendente, naoAtendeu, refacao, pelaLoja, reaberto, saiu, paraRetirar, disponivel, emPreparo };
const numeros = Object.fromEntries(
  await Promise.all(Object.entries(idsTela).map(async ([k, id]) => [k, (await A.prisma.pedido.findUnique({ where: { id }, select: { numeroDia: true } })).numeroDia])),
);
const dados = {
  pid: process.pid,
  dono: { email: plat.emailDono, senha: 'senha-do-dono' },
  entregadores: { e1: await sessao(e1), e2: await sessao(e2), e3: await sessao(e3) },
  recusas: estado,
  clienteNaoVerificado: { token: gerarTokenCliente(naoVerificado.cliente), id: naoVerificado.cliente.id },
  clienteVerificado: { token: gerarTokenCliente(verificado.cliente), id: verificado.cliente.id },
  produto: { id: plat.produtos[0].id, nome: plat.produtos[0].nome },
  ids: idsTela,
  numeros,
};
writeFileSync(values.saida, JSON.stringify(dados, null, 2));
console.log(`PRONTO pid=${process.pid}`);
process.on('SIGTERM', async () => {
  await A.encerrar();
  process.exit(0);
});
