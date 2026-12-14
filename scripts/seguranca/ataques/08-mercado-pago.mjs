#!/usr/bin/env node
// Ataque 08: Mercado Pago (webhook e OAuth) com o Mercado Pago FALSO.
//   node scripts/seguranca/ataques/08-mercado-pago.mjs
// Pré-requisito: seed falso. A conta falsa da loja seg-plataforma é a 9001.
import { randomUUID, createHmac } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, LOJA_B } from './_comum.mjs';

const { assinarWebhook } = await import('../../../api/auditoria/apoio.js');
const p = criarPlacar('mercadopago');
const s = await subirApi({ log: false });
const { api } = s;
const { ids, lojas } = await entrarTodos(s);
const idB = lojas[LOJA_B];
const SEG = process.env.MP_WEBHOOK_SECRET;
const xB = (await prisma.produto.findFirst({ where: { lojaId: idB, nome: 'X-Falso' } })).id;
const cB = await prisma.cliente.findUnique({ where: { id: ids.clienteB.clienteId }, include: { enderecos: true } });
await prisma.insumo.updateMany({ where: { lojaId: idB }, data: { estoque: 500 } });

const corpoPix = { itens: [{ produtoId: xB, quantidade: 1 }], enderecoId: cB.enderecos[0].id, lojaSlug: LOJA_B, origem: 'APP' };
const pv = await api('POST', '/cliente/pedidos/previa', { token: ids.clienteB.token, corpo: corpoPix });
const ped = (await api('POST', '/cliente/pedidos', { token: ids.clienteB.token, corpo: { ...corpoPix, pagamentoOnline: 'PIX', totalEsperadoCentavos: pv.corpo.previa.totalCentavos, chaveIdempotencia: randomUUID() } })).corpo.pedido;
const pg = await prisma.pagamento.findFirst({ where: { pedidoId: ped.id } });
s.mp.aprovarPix(pg.mpPaymentId);
const dataId = String(pg.mpPaymentId);

async function webhook({ assinatura, requestId = randomUUID(), corpo }) {
  const r = await api('POST', `/mercadopago/webhook?data.id=${dataId}&type=payment`, {
    corpo: corpo ?? { id: Date.now(), type: 'payment', action: 'payment.updated', user_id: 9001, data: { id: dataId } },
    headers: { ...(assinatura !== null && { 'x-signature': assinatura ?? assinarWebhook({ dataId, requestId, agora: new Date(), segredo: SEG }) }), 'x-request-id': requestId },
  });
  await s.pagamentos.aguardarProcessamentos();
  return r;
}
const cod = (r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`.trim();

let r = await webhook({ assinatura: null });
p.registrar('webhook sem assinatura', { esperado: '401', obtido: cod(r), achado: r.status === 200 });
r = await webhook({ assinatura: `ts=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` });
p.registrar('webhook com assinatura errada', { esperado: '401', obtido: cod(r), achado: r.status === 200 });
const rid = randomUUID();
const velho = assinarWebhook({ dataId, requestId: rid, agora: new Date(Date.now() - 11 * 60_000), segredo: SEG });
r = await webhook({ assinatura: velho, requestId: rid });
p.registrar('webhook com ts de 11 min atrás', { esperado: '401', obtido: cod(r), achado: r.status === 200 });
const outroId = '99999999';
const assinOutro = (() => {
  const ts = String(Math.floor(Date.now() / 1000));
  const v1 = createHmac('sha256', SEG).update(`id:${outroId};request-id:${rid};ts:${ts};`).digest('hex');
  return `ts=${ts},v1=${v1}`;
})();
r = await webhook({ assinatura: assinOutro, requestId: rid });
p.registrar('assinatura válida de OUTRO data.id aplicada a este', { esperado: '401', obtido: cod(r), achado: r.status === 200 });

// Válido: aprova.
const reqValido = randomUUID();
const assinValida = assinarWebhook({ dataId, requestId: reqValido, agora: new Date(), segredo: SEG });
const corpoValido = { id: Date.now(), type: 'payment', action: 'payment.updated', user_id: 9001, data: { id: dataId } };
r = await webhook({ assinatura: assinValida, requestId: reqValido, corpo: corpoValido });
const depois1 = await prisma.pedido.findUnique({ where: { id: ped.id } });
const trabalhos1 = await prisma.trabalhoImpressao.count({ where: { pedidoId: ped.id } });
p.registrar('webhook válido aprova o Pix', { esperado: 'CONFIRMADO', obtido: `${cod(r)} ${depois1.status}` });

// Reenvio: mesmos cabeçalhos, mesmo corpo → duplicado.
r = await webhook({ assinatura: assinValida, requestId: reqValido, corpo: corpoValido });
p.registrar('reenvio idêntico (dedupe)', { esperado: 'duplicado', obtido: `${cod(r)} duplicado=${r.corpo?.duplicado}` });
// Reenvio com outro body.id (corpo não assinado): processa de novo.
const consultasAntes = s.mp.chamadas.length;
for (let i = 0; i < 20; i++) {
  await webhook({ assinatura: assinValida, requestId: reqValido, corpo: { id: Date.now() + i, type: 'payment', action: 'payment.updated', user_id: 9001, data: { id: dataId } } });
}
const consultas = s.mp.chamadas.length - consultasAntes;
const depois2 = await prisma.pedido.findUnique({ where: { id: ped.id } });
const trabalhos2 = await prisma.trabalhoImpressao.count({ where: { pedidoId: ped.id } });
p.registrar('20 reenvios trocando body.id (corpo não assinado)', {
  esperado: 'nenhum efeito duplicado', obtido: `chamadas ao MP: ${consultas}; status ${depois2.status}; impressões ${trabalhos1}→${trabalhos2}; número do dia ${depois1.numeroDia}→${depois2.numeroDia}`,
  achado: trabalhos2 !== trabalhos1 || depois2.numeroDia !== depois1.numeroDia,
  nota: consultas > 0 ? 'cada reenvio gera consultas ao Mercado Pago com o token da loja (amplificação, sem efeito no pedido)' : '',
});
// Trocar o user_id e o tipo (mp-connect "deauthorized") com a assinatura válida.
const alertasAntes = await prisma.alertaPlataforma.count();
r = await webhook({ assinatura: assinValida, requestId: reqValido, corpo: { id: Date.now() + 99, type: 'mp-connect', action: 'application.deauthorized', user_id: 9001, data: { id: dataId } } });
const conexao = await prisma.conexaoMercadoPago.findFirst({ where: { lojaId: idB } });
p.registrar('reenvio como "mp-connect deauthorized" (tipo e ação não assinados)', {
  esperado: 'loja continua conectada', obtido: `${cod(r)} conexão ${conexao.status}`, achado: conexao.status !== 'CONECTADA',
});
r = await webhook({ assinatura: assinValida, requestId: reqValido, corpo: { id: Date.now() + 98, type: 'payment', action: 'payment.updated', user_id: 123456, data: { id: dataId } } });
const alertasDepois = await prisma.alertaPlataforma.count();
p.registrar('reenvio com user_id de conta desconhecida', { esperado: 'ignorado', obtido: `${cod(r)} alertas ${alertasAntes}→${alertasDepois}` });

// OAuth: state reutilizável e origem.
const con = await api('POST', '/retaguarda/pagamento-online/conectar', { token: ids.donoB.token, corpo: { origem: 'https://evil.example' } });
const url = con.corpo?.url ?? con.corpo?.urlAutorizacao ?? '';
const state = url ? new URL(url).searchParams.get('state') : null;
p.registrar('conectar com origem de outro site', { esperado: 'origem trocada pela padrão', obtido: `${cod(con)} state=${state ? 'sim' : 'não'}` });
const ret1 = await api('GET', `/api/mercadopago/oauth/retorno?code=code-falso-1&state=${encodeURIComponent(state ?? '')}`);
const ret2 = await api('GET', `/api/mercadopago/oauth/retorno?code=code-falso-2&state=${encodeURIComponent(state ?? '')}`);
const trocas = s.mp.chamadas.filter((c) => /oauth\/token/.test(c.url)).length;
p.registrar('retorno do OAuth com o mesmo state 2 vezes', {
  esperado: 'segundo uso recusado', obtido: `destinos: ${ret1.headers.get('location')?.split('?')[0]} / ${ret2.headers.get('location')?.split('?')[0]}; trocas de code com o MP: ${trocas}`,
  achado: trocas > 1, nota: 'state assinado mas não é de uso único; dentro de 10 min serve de novo',
});
const ret3 = await api('GET', `/api/mercadopago/oauth/retorno?code=x&state=${encodeURIComponent((state ?? 'a.b').replace(/.$/, 'A'))}`);
p.registrar('retorno com state adulterado', { esperado: 'erro, sem troca de code', obtido: `${ret3.status} ${ret3.headers.get('location')}` });

salvar('08-mercadopago.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
