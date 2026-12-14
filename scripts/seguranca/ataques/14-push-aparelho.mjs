#!/usr/bin/env node
// Ataque 14: sequestro do token de push (o registro do aparelho é um upsert pelo token).
//   node scripts/seguranca/ataques/14-push-aparelho.mjs
import { subirApi, entrarTodos, criarPlacar, salvar, prisma } from './_comum.mjs';

const p = criarPlacar('push');
const s = await subirApi({ log: false });
const { api } = s;
const { ids } = await entrarTodos(s);
const token = `ExponentPushToken[vitima-${Date.now()}]`;

let r = await api('PUT', '/cliente/aparelho', { token: ids.clienteA.token, corpo: { token, plataforma: 'android' } });
const antes = await prisma.dispositivoPushCliente.findUnique({ where: { token } });
r = await api('PUT', '/cliente/aparelho', { token: ids.clienteB.token, corpo: { token, plataforma: 'android' } });
const depois = await prisma.dispositivoPushCliente.findUnique({ where: { token } });
p.registrar('cliente B registra o token do aparelho do cliente A', {
  esperado: 'recusa ou aparelho continua de A', obtido: `${r.status}; dono ${antes?.clienteId === ids.clienteA.clienteId ? 'A' : '?'} → ${depois?.clienteId === ids.clienteB.clienteId ? 'B' : 'A'}`,
  achado: depois?.clienteId === ids.clienteB.clienteId,
  nota: 'quem souber o token Expo do aparelho de outra pessoa passa a receber os avisos de pedido dela e ela deixa de receber; o token não é segredo forte (fica no aparelho e nos logs do app)',
});
const tokEnt = `ExponentPushToken[entregador-${Date.now()}]`;
await api('PUT', '/entregador/aparelho', { token: ids.entregadorA.token, corpo: { token: tokEnt, plataforma: 'android' } });
r = await api('PUT', '/entregador/aparelho', { token: ids.entregadorB.token, corpo: { token: tokEnt, plataforma: 'android' } });
const ent = await prisma.dispositivoPush.findUnique({ where: { token: tokEnt } });
p.registrar('entregador B registra o token do aparelho do entregador A', {
  esperado: 'recusa', obtido: `${r.status}; dono agora ${ent?.usuarioId === ids.entregadorB.usuarioId ? 'B' : 'A'}`, achado: ent?.usuarioId === ids.entregadorB.usuarioId,
  nota: 'o alarme do chamado deixa de tocar no aparelho do entregador A',
});

salvar('14-push.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
