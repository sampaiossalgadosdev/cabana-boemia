/**
 * AUDITORIA I: API de verdade na porta 3000 (banco de TESTE) com dados para as telas: entregadores,
 * entregas em andamento, dinheiro pendente, ocorrências, fechamentos de ontem, cupom com pedidos e
 * clientes. Grava em `--saida` um JSON com os tokens (só deste banco de teste) e os ids.
 * Rodar: node --env-file-if-exists=.env --import ./test/setup.js auditoria/servidor-telas.mjs --saida <arquivo>
 * Fica no ar até ser encerrado (pelo PID).
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { montarAmbiente } from './ambiente.js';

const { values } = parseArgs({ options: { saida: { type: 'string' } } });
const agora = new Date();
const ontem = new Date(agora.getTime() - 24 * 3600_000);
ontem.setUTCHours(23, 0, 0, 0); // 20:00 de Brasília de ontem

const A = await montarAmbiente({
  lojas: [{ slug: 'cabana-boemia', nome: 'Cabana Boemia', modo: 'PLATAFORMA', online: true }, { slug: 'loja-b', nome: 'Loja B', modo: 'PROPRIO', online: false }],
  entregadores: 3,
  agoraInicial: ontem,
  porta: 3000,
});
const plat = A.lojas[0];
const [e1, e2, e3] = A.entregadores;
const passo = (id, p, e) => A.api('POST', `/entregador/chamados/${id}/${p}`, { token: e.token });
async function pronto(cli) {
  const r = await A.pedir(cli ?? (await A.novoCliente()), plat);
  await A.api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/pronto`, { token: plat.dono });
  return r.corpo.pedido.id;
}
async function entrega(e, { perder = false } = {}) {
  const id = await pronto();
  await passo(id, 'aceitar', e);
  await passo(id, 'retirei', e);
  if (perder) {
    await passo(id, 'perdi', e);
    await A.api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: plat.dono });
    return id;
  }
  await passo(id, 'entregue', e);
  await A.api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: plat.dono, corpo: { formaPagamento: 'DINHEIRO' } });
  return id;
}
// Cupom do mês (pedidos de ontem já com o cupom).
await A.api('PUT', '/plataforma/cupom-lancamento', {
  token: A.tk.admin,
  corpo: { ativo: true, inicio: new Date(agora.getTime() - 10 * 86400_000).toISOString(), fim: new Date(agora.getTime() + 20 * 86400_000).toISOString(), percentual: 7, tetoCentavos: 300, exigirVerificado: true, orcamentoCentavos: 70000 },
});
// Ontem: Entregador 1 com 3 entregas, Entregador 2 com 1 entrega e 1 perdida (saldo negativo).
for (let i = 0; i < 3; i++) await entrega(e1);
await entrega(e2);
await entrega(e2, { perder: true });
const { fecharDias } = await import('../src/services/fechamentoEntregador.service.js');
A.relogio.agora = agora;
await fecharDias(agora);
// Hoje: uma a caminho (e1), um dinheiro pendente (e2), um cliente não atendeu (e3).
const caminho = await pronto();
await passo(caminho, 'aceitar', e1);
await passo(caminho, 'retirei', e1);
const pendente = await pronto();
await passo(pendente, 'aceitar', e2);
await passo(pendente, 'retirei', e2);
await passo(pendente, 'entregue', e2);
const naoAtendeu = await pronto();
await passo(naoAtendeu, 'aceitar', e3);
await passo(naoAtendeu, 'retirei', e3);
await passo(naoAtendeu, 'cheguei', e3);
A.relogio.agora = new Date(agora.getTime() + 6 * 60_000);
await passo(naoAtendeu, 'nao-atendeu', e3);
await A.api('PATCH', `/equipe/pedidos/${naoAtendeu}/devolvido`, { token: plat.dono });
A.relogio.agora = new Date();
// Um chamado disponível (para a lista do entregador) e um cliente não verificado para o site.
const disponivel = await pronto();
const naoVerificado = await A.novoCliente({ verificado: false });
const verificado = await A.novoCliente();
const refreshAdmin = (await A.api('POST', '/auth/login', { corpo: { email: 'admin@auditoria.test', senha: 'senha-do-admin' } })).corpo.refreshToken;
const { gerarTokenCliente } = await import('../src/lib/tokens.js');
const dados = {
  pid: process.pid,
  refreshAdmin,
  emailAdmin: 'admin@auditoria.test',
  entregadores: A.entregadores.map((e) => ({ email: e.email, senha: 'senha-do-entregador' })),
  clienteNaoVerificado: { token: gerarTokenCliente(naoVerificado.cliente), id: naoVerificado.cliente.id },
  clienteVerificado: { token: gerarTokenCliente(verificado.cliente), id: verificado.cliente.id },
  produto: { id: plat.produtos[0].id, nome: plat.produtos[0].nome, precoCentavos: plat.produtos[0].precoCentavos },
  ids: { caminho, pendente, naoAtendeu, disponivel },
};
writeFileSync(values.saida, JSON.stringify(dados, null, 2));
console.log(`PRONTO pid=${process.pid}`);
process.on('SIGTERM', async () => {
  await A.encerrar();
  process.exit(0);
});
