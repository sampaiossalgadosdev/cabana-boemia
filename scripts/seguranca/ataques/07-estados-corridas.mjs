#!/usr/bin/env node
// Ataque 07: máquina de estados e corridas (chamado, entrega, cancelamento, aceite manual x prazo).
//   node scripts/seguranca/ataques/07-estados-corridas.mjs
// Pré-requisito: seed falso recém-criado. Muda o banco local.
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, esperar, LOJA_B } from './_comum.mjs';

const { assinarWebhook } = await import('../../../api/auditoria/apoio.js');
const p = criarPlacar('estados');
const s = await subirApi({ log: false });
const { api } = s;
const { ids, lojas } = await entrarTodos(s);
const idB = lojas[LOJA_B];
const xB = (await prisma.produto.findFirst({ where: { lojaId: idB, nome: 'X-Falso' } })).id;
const cB = await prisma.cliente.findUnique({ where: { id: ids.clienteB.clienteId }, include: { enderecos: true } });
const cod = (r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`.trim();
await prisma.insumo.updateMany({ where: { lojaId: idB }, data: { estoque: 5000 } });

async function pedidoB({ online } = {}) {
  const corpo = { itens: [{ produtoId: xB, quantidade: 1 }], enderecoId: cB.enderecos[0].id, lojaSlug: LOJA_B, origem: 'APP' };
  const pv = await api('POST', '/cliente/pedidos/previa', { token: ids.clienteB.token, corpo });
  const r = await api('POST', '/cliente/pedidos', {
    token: ids.clienteB.token,
    corpo: { ...corpo, ...(online ? { pagamentoOnline: 'PIX' } : { formaPagamento: 'DINHEIRO' }), totalEsperadoCentavos: pv.corpo.previa.totalCentavos, chaveIdempotencia: randomUUID() },
  });
  if (r.status !== 201) throw new Error(`pedido: ${cod(r)}`);
  return r.corpo.pedido.id;
}
async function aprovar(pedidoId) {
  const pg = await prisma.pagamento.findFirst({ where: { pedidoId } });
  s.mp.aprovarPix(pg.mpPaymentId);
  const dataId = String(pg.mpPaymentId);
  const requestId = randomUUID();
  await api('POST', `/mercadopago/webhook?data.id=${dataId}&type=payment`, {
    corpo: { id: Date.now(), type: 'payment', action: 'payment.updated', user_id: 9001, data: { id: dataId } },
    headers: { 'x-signature': assinarWebhook({ dataId, requestId, agora: new Date(), segredo: process.env.MP_WEBHOOK_SECRET }), 'x-request-id': requestId },
  });
  await s.pagamentos.aguardarProcessamentos();
}
const pronto = (id) => api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: ids.donoB.token });
const passo = (quem, id, nome) => api('POST', `/entregador/chamados/${id}/${nome}`, { token: ids[quem].token });

// 1. Aceite duplo em paralelo (10 rodadas).
let duplos = 0;
for (let i = 0; i < 10; i++) {
  const id = await pedidoB();
  await pronto(id);
  const [a, b] = await Promise.all([passo('entregadorA', id, 'aceitar'), passo('entregadorB', id, 'aceitar')]);
  if (a.status === 200 && b.status === 200) duplos++;
  const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
  if (!ch.entregadorId) duplos++;
  // libera os entregadores para a próxima rodada
  for (const q of ['retirei', 'cheguei', 'entregue']) await passo(ch.entregadorId === ids.entregadorA.usuarioId ? 'entregadorA' : 'entregadorB', id, q);
  await api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: ids.donoB.token, corpo: { formaPagamento: 'DINHEIRO' } });
}
p.registrar('aceite do mesmo chamado por 2 entregadores ao mesmo tempo (10 rodadas)', { esperado: '0 duplos', obtido: `${duplos} rodadas com problema`, achado: duplos > 0 });

// 2. Cancelamento pela loja x aceite ao mesmo tempo (10 rodadas): nunca aceito sem registro.
let semRegistro = 0;
for (let i = 0; i < 10; i++) {
  const id = await pedidoB();
  await pronto(id);
  const [ac, ca] = await Promise.all([passo('entregadorA', id, 'aceitar'), api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: ids.donoB.token, corpo: {} })]);
  const ped = await prisma.pedido.findUnique({ where: { id } });
  const ch = await prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
  const oc = await prisma.ocorrenciaEntrega.count({ where: { pedidoId: id, tipo: 'CANCELADO_APOS_ACEITE' } });
  if (ped.status === 'CANCELADO' && ac.status === 200 && oc === 0) semRegistro++;
  if (ped.status === 'CANCELADO' && ch.status !== 'ENCERRADO') semRegistro++;
  void ca;
}
p.registrar('cancelamento x aceite ao mesmo tempo (10 rodadas)', { esperado: 'sempre consistente', obtido: `${semRegistro} inconsistências`, achado: semRegistro > 0 });

// 3. Passos fora de ordem, finalizar com entrega em andamento, cancelar depois da retirada.
const id3 = await pedidoB();
await pronto(id3);
let r = await passo('entregadorA', id3, 'entregue');
p.registrar('"Entregue" antes de aceitar', { esperado: '404/409', obtido: cod(r), achado: r.status === 200 });
await passo('entregadorA', id3, 'aceitar');
r = await passo('entregadorA', id3, 'entregue');
p.registrar('"Entregue" antes do "Retirei"', { esperado: '409 PASSO_INVALIDO', obtido: cod(r), achado: r.status === 200 });
r = await passo('entregadorA', id3, 'nao-atendeu');
p.registrar('"Cliente não atendeu" antes do "Cheguei"', { esperado: '409', obtido: cod(r), achado: r.status === 200 });
r = await passo('entregadorB', id3, 'retirei');
p.registrar('"Retirei" pelo entregador que NÃO aceitou', { esperado: '404', obtido: cod(r), achado: r.status === 200 });
await passo('entregadorA', id3, 'retirei');
r = await api('PATCH', `/equipe/pedidos/${id3}/finalizar`, { token: ids.donoB.token, corpo: { formaPagamento: 'DINHEIRO' } });
p.registrar('loja finaliza com a entrega em andamento', { esperado: '409 ENTREGA_EM_ANDAMENTO', obtido: cod(r), achado: r.status === 200 });
r = await api('POST', `/cliente/pedidos/${id3}/cancelar`, { token: ids.clienteB.token, corpo: {} });
p.registrar('cliente cancela depois do "Retirei"', { esperado: '409', obtido: cod(r), achado: r.status === 200 });
r = await api('PATCH', `/equipe/pedidos/${id3}/status`, { token: ids.donoB.token, corpo: { status: 'ABERTO' } });
p.registrar('loja volta o status para ABERTO depois do "Retirei"', { esperado: '409', obtido: cod(r), achado: r.status === 200 });
await passo('entregadorA', id3, 'cheguei');
r = await passo('entregadorA', id3, 'nao-atendeu');
p.registrar('"Cliente não atendeu" logo depois do "Cheguei" (antes do tempo)', { esperado: '409 AINDA_NAO_PODE', obtido: cod(r), achado: r.status === 200 });
await passo('entregadorA', id3, 'entregue');
r = await api('POST', `/plataforma/entregas/${id3}/liberar-dinheiro`, { token: ids.donoB.token, corpo: {} });
p.registrar('dono libera o dinheiro pendente do entregador', { esperado: '403', obtido: cod(r), achado: r.status === 200 });
r = await passo('entregadorA', id3, 'entregue');
p.registrar('"Entregue" repetido', { esperado: 'idempotente', obtido: cod(r) });

// 4. Aceite manual: aceitar x prazo vencido, e recusa com estorno 2x ao mesmo tempo.
await api('PATCH', `/plataforma/lojas/${idB}`, { token: ids.admin.token, corpo: { aceitePedidos: 'MANUAL' } });
let ruins = 0;
for (let i = 0; i < 6; i++) {
  const id = await pedidoB();
  await prisma.pedido.update({ where: { id }, data: { aceiteAte: new Date(Date.now() - 1000) } });
  const [ac] = await Promise.all([api('PATCH', `/equipe/pedidos/${id}/aceitar`, { token: ids.donoB.token }), s.pagamentos.expirarAceitesVencidos?.(new Date())]);
  const ped = await prisma.pedido.findUnique({ where: { id } });
  if (ac.status === 200 && ped.status === 'CANCELADO') ruins++;
  if (ac.status !== 200 && ped.status !== 'CANCELADO' && ped.status !== 'AGUARDANDO_ACEITE') ruins++;
}
p.registrar('aceite x prazo de 15 min vencido (6 rodadas)', { esperado: 'um só vence, estado coerente', obtido: `${ruins} inconsistências`, achado: ruins > 0 });
const idPix = await pedidoB({ online: true });
await aprovar(idPix);
const antesRefund = s.mp.chamadas.filter((c) => /refunds/.test(c.url)).length;
const recs = await Promise.all([1, 2, 3].map(() => api('PATCH', `/equipe/pedidos/${idPix}/recusar`, { token: ids.donoB.token, corpo: { motivo: 'PRODUTO_EM_FALTA' } })));
await esperar(300);
const refunds = s.mp.chamadas.filter((c) => /refunds/.test(c.url)).length - antesRefund;
p.registrar('recusa com estorno disparada 3 vezes ao mesmo tempo', { esperado: '1 estorno', obtido: `${recs.map((x) => x.status).join('/')}; refunds ${refunds}`, achado: refunds > 1 });
await api('PATCH', `/plataforma/lojas/${idB}`, { token: ids.admin.token, corpo: { aceitePedidos: 'AUTOMATICO' } });

salvar('07-estados.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
