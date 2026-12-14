#!/usr/bin/env node
// Ataque 06: dinheiro e pedido (preço, quantidades, ids de outra loja, pizza, loja fechada, área,
// insumo, totais, maioridade, origem, cupom em corrida, estoque preso por Pix, cancelamento duplicado).
//   node scripts/seguranca/ataques/06-dinheiro-pedido.mjs
// Pré-requisito: seed falso recém-criado. Muda o banco local.
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, esperar, LOJA_A, LOJA_B } from './_comum.mjs';

const { assinarWebhook } = await import('../../../api/auditoria/apoio.js');
const { gerarTokenCliente } = await import('../../../api/src/lib/tokens.js');
const p = criarPlacar('dinheiro');
const s = await subirApi({ log: false });
const { api } = s;
const { ids, lojas } = await entrarTodos(s);
const idA = lojas[LOJA_A];
const idB = lojas[LOJA_B];
const prod = async (lojaId, nome) => (await prisma.produto.findFirst({ where: { lojaId, nome } })).id;
const xA = await prod(idA, 'X-Falso');
const refriA = await prod(idA, 'Refri Falso Lata');
const cervejaA = await prod(idA, 'Cerveja Falsa Lata');
const xB = await prod(idB, 'X-Falso');
const cA = await prisma.cliente.findUnique({ where: { id: ids.clienteA.clienteId }, include: { enderecos: true } });
const endA = cA.enderecos[0].id;
const tok = ids.clienteA.token;

async function pedir(corpoExtra = {}, { token = tok, loja = LOJA_A, itens = [{ produtoId: xA, quantidade: 1 }], previa = true } = {}) {
  const base = { itens, enderecoId: endA, lojaSlug: loja, origem: 'APP', ...corpoExtra };
  let total = 0;
  if (previa) {
    const pv = await api('POST', '/cliente/pedidos/previa', { token, corpo: { itens: base.itens, enderecoId: base.enderecoId, retirarNoBalcao: base.retirarNoBalcao, lojaSlug: loja, origem: base.origem } });
    total = pv.corpo?.previa?.totalCentavos ?? 0;
  }
  const corpo = { formaPagamento: 'DINHEIRO', chaveIdempotencia: randomUUID(), totalEsperadoCentavos: total, ...base };
  for (const k of Object.keys(corpo)) if (corpo[k] === undefined) delete corpo[k];
  return api('POST', '/cliente/pedidos', { token, corpo });
}
const cod = (r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`.trim();
const nega = (r) => r.status >= 400 && r.status < 500;

// ── Quantidades ──
for (const [rot, q] of [['negativa', -1], ['zero', 0], ['fracionada', 1.5], ['enorme', 1e9], ['string', '2'], ['NaN-ish', null]]) {
  const r = await pedir({}, { itens: [{ produtoId: xA, quantidade: q }], previa: false });
  p.registrar(`quantidade ${rot} (${q})`, { esperado: '400', obtido: cod(r), achado: !nega(r) });
}
let r = await pedir({}, { itens: Array.from({ length: 3 }, () => ({ produtoId: refriA, quantidade: 2 })) });
const pedido3 = r.corpo?.pedido;
p.registrar('mesmo produto em 3 linhas', { esperado: 'aceito e somado certo', obtido: `${cod(r)} total ${pedido3?.totalCentavos}`, achado: r.status === 201 && pedido3.subtotalCentavos !== 6 * 650 });

// Preço no corpo é ignorado.
r = await pedir({ totalEsperadoCentavos: 1 }, { itens: [{ produtoId: xA, quantidade: 1, precoCentavos: 1, precoUnitarioCentavos: 1 }], previa: false });
p.registrar('total e preço manipulados no corpo', { esperado: '409 PRECO_ALTERADO', obtido: cod(r), achado: r.status === 201 });
r = await pedir({ taxaEntregaCentavos: 0, descontoCentavos: 5000, pagoAgora: true });
p.registrar('taxa/desconto/pagoAgora (campos da equipe) no pedido do cliente', {
  esperado: 'ignorados ou 400', obtido: `${cod(r)} desconto=${r.corpo?.pedido?.descontoCentavos ?? '-'} taxa=${r.corpo?.pedido?.taxaEntregaCentavos ?? '-'}`,
  achado: r.status === 201 && (r.corpo.pedido.descontoCentavos >= 5000 || r.corpo.pedido.pagoEm),
});

// ── Ids de outra loja ──
r = await pedir({}, { itens: [{ produtoId: xB, quantidade: 1 }], previa: false });
p.registrar('produto da loja B num pedido da loja A', { esperado: '409/422', obtido: cod(r), achado: r.status === 201 });
const adB = (await api('POST', '/retaguarda/adicionais', { token: ids.donoB.token, corpo: { nome: 'Bacon da loja B', precoCentavos: 0 } })).corpo;
const adBid = adB.adicional?.id ?? adB.id;
r = await pedir({}, { itens: [{ produtoId: xA, quantidade: 1, adicionais: [{ adicionalId: adBid, quantidade: 1 }] }], previa: false });
p.registrar('adicional da loja B (grátis) num produto da loja A', { esperado: '409 ADICIONAL_INDISPONIVEL', obtido: cod(r), achado: r.status === 201 });
const adA = (await api('POST', '/retaguarda/adicionais', { token: ids.donoA.token, corpo: { nome: 'Bacon caro A', precoCentavos: 900 } })).corpo;
const adAid = adA.adicional?.id ?? adA.id;
r = await pedir({}, { itens: [{ produtoId: xA, quantidade: 1, adicionais: [{ adicionalId: adAid, quantidade: 1 }] }], previa: false });
p.registrar('adicional da loja A não ligado ao produto', { esperado: '409', obtido: cod(r), achado: r.status === 201 });

// Opção de outro produto.
const cats = await prisma.categoria.findMany({ where: { lojaId: idA } });
const turnoA = await prisma.turno.findFirst({ where: { lojaId: idA } });
const comOpcao = (await api('POST', '/retaguarda/produtos', {
  token: ids.donoA.token,
  corpo: { nome: 'Suco com tamanho', categoriaId: cats[0].id, tipoPreco: 'UNIDADE', precoCentavos: 1000, ativo: true, turnoIds: [turnoA.id], opcoes: { titulo: 'Tamanho', itens: [{ nome: 'Copo', precoCentavos: 1000, ativo: true }, { nome: 'Jarra', precoCentavos: 2000, ativo: true }] } },
})).corpo;
const comOpcaoId = comOpcao.produto?.id ?? comOpcao.id;
await prisma.produto.update({ where: { id: comOpcaoId }, data: { disponivelHoje: true } });
const opcaoCopo = await prisma.opcaoProduto.findFirst({ where: { produtoId: comOpcaoId, nome: 'Copo' } });
r = await pedir({}, { itens: [{ produtoId: xA, quantidade: 1, opcaoId: opcaoCopo.id }], previa: false });
p.registrar('opção de outro produto', { esperado: '422 OPCAO_INVALIDA', obtido: cod(r), achado: r.status === 201 });
r = await pedir({}, { itens: [{ produtoId: comOpcaoId, quantidade: 1 }], previa: false });
p.registrar('produto com escolha obrigatória sem a escolha', { esperado: '422', obtido: cod(r), achado: r.status === 201 });

// Pizza.
const tam = (await api('POST', '/retaguarda/pizza/tamanhos', { token: ids.donoA.token, corpo: { nome: 'Média ataque', precoCentavos: 4000, fatias: 6, maxSabores: 2, bordaPrecoCentavos: 800 } })).corpo;
const tamId = tam.tamanho?.id ?? tam.id;
const tamB = (await api('POST', '/retaguarda/pizza/tamanhos', { token: ids.donoB.token, corpo: { nome: 'Barata B', precoCentavos: 100, fatias: 6, maxSabores: 6, bordaPrecoCentavos: 0 } })).corpo;
const tamBId = tamB.tamanho?.id ?? tamB.id;
const sabor = async (nome, pizza) => {
  const x = (await api('POST', '/retaguarda/produtos', { token: ids.donoA.token, corpo: { nome, categoriaId: cats[0].id, tipoPreco: 'UNIDADE', precoCentavos: 0, ativo: true, turnoIds: [turnoA.id], pizza } })).corpo;
  const id = x.produto?.id ?? x.id;
  await prisma.produto.update({ where: { id }, data: { disponivelHoje: true } });
  return id;
};
const sal1 = await sabor('Calabresa ataque', 'SALGADA');
const sal2 = await sabor('Mussarela ataque', 'SALGADA');
const sal3 = await sabor('Frango ataque', 'SALGADA');
const doce = await sabor('Chocolate ataque', 'DOCE');
for (const [rot, pizza, esperado] of [
  ['doce + salgada', { tamanhoId: tamId, sabores: [sal1, doce] }, '422 PIZZA_MISTURADA'],
  ['3 sabores num tamanho de 2', { tamanhoId: tamId, sabores: [sal1, sal2, sal3] }, '422 SABORES_DEMAIS'],
  ['sabor repetido', { tamanhoId: tamId, sabores: [sal1, sal1] }, '422'],
  ['tamanho da loja B (R$ 1,00)', { tamanhoId: tamBId, sabores: [sal1] }, '409 TAMANHO_INDISPONIVEL'],
  ['sabor que é produto comum (X-Falso)', { tamanhoId: tamId, sabores: [sal1, xA] }, '422'],
]) {
  r = await pedir({}, { itens: [{ produtoId: sal1, quantidade: 1, pizza }], previa: false });
  p.registrar(`pizza: ${rot}`, { esperado, obtido: cod(r), achado: r.status === 201 });
}

// Maioridade e origem.
r = await pedir({}, { itens: [{ produtoId: cervejaA, quantidade: 1 }] });
p.registrar('cerveja sem maioridadeConfirmada', { esperado: '422 MAIORIDADE_NAO_CONFIRMADA', obtido: cod(r), achado: r.status === 201 });
r = await pedir({ maioridadeConfirmada: true }, { itens: [{ produtoId: cervejaA, quantidade: 1 }] });
p.registrar('cerveja com maioridadeConfirmada=true forjado', { esperado: 'aceito (declaração do cliente, por desenho)', obtido: cod(r) });
for (const origem of ['SALAO', 'WHATSAPP', 'PDV']) {
  r = await pedir({ origem }, { previa: false });
  p.registrar(`origem forjada "${origem}"`, { esperado: '400', obtido: cod(r), achado: r.status === 201 });
}

// Loja fechada, bairro fora da área, insumo pendente.
const horarios = await prisma.horarioTurno.findMany({ where: { turnoId: turnoA.id } });
await api('PUT', `/retaguarda/turnos/${turnoA.id}/horarios`, { token: ids.donoA.token, corpo: { horarios: [] } });
r = await pedir({}, { previa: false });
p.registrar('pedido com a loja fechada', { esperado: '409 LOJA_FECHADA', obtido: cod(r), achado: r.status === 201 });
await api('PUT', `/retaguarda/turnos/${turnoA.id}/horarios`, { token: ids.donoA.token, corpo: { horarios: horarios.map((h) => ({ diaSemana: h.diaSemana, inicio: h.inicio, fim: h.fim })) } });
const novoBairro = (await api('POST', '/plataforma/bairros', { token: ids.admin.token, corpo: { nome: `Bairro Fora ${Date.now()}` } })).corpo;
const bairroForaId = novoBairro.bairro?.id ?? novoBairro.id;
const endFora = (await api('POST', '/cliente/enderecos', { token: tok, corpo: { rua: 'Rua Longe', numero: '9', bairroId: bairroForaId, complemento: 'Casa longe', referencia: 'Ref longe' } })).corpo;
const endForaId = endFora.endereco?.id ?? endFora.id;
r = await pedir({ enderecoId: endForaId }, { previa: false });
p.registrar('bairro fora da área da loja', { esperado: '422 BAIRRO_FORA_DA_AREA', obtido: cod(r), achado: r.status === 201 });
const cB = await prisma.cliente.findUnique({ where: { id: ids.clienteB.clienteId }, include: { enderecos: true } });
r = await pedir({ enderecoId: cB.enderecos[0].id }, { previa: false });
p.registrar('endereço de OUTRO cliente no pedido', { esperado: '422 ENDERECO_INVALIDO', obtido: cod(r), achado: r.status === 201 });
const insumo = await prisma.insumo.findFirst({ where: { lojaId: idA } });
await api('PUT', `/retaguarda/insumos/${insumo.id}`, { token: ids.donoA.token, corpo: { nome: insumo.nome, informarTodoDia: true } });
r = await pedir({});
p.registrar('produto bloqueado por insumo do dia', { esperado: '409 INSUMO_PENDENTE', obtido: cod(r), achado: r.status === 201 });
await api('POST', '/equipe/insumos/informes', { token: ids.donoA.token, corpo: { informes: [{ insumoId: insumo.id, tipo: 'SUBSTITUIR', quantidade: 500 }] } });
await api('PUT', `/retaguarda/insumos/${insumo.id}`, { token: ids.donoA.token, corpo: { nome: insumo.nome, informarTodoDia: false } });

// ── Cupom de primeira compra ──
async function clienteNovo({ verificado, telefone }) {
  const c = await prisma.cliente.create({
    data: { nome: 'Cliente Cupom', email: `cupom-${randomUUID().slice(0, 8)}@seguranca.invalid`, googleId: `g-${randomUUID()}`, telefone, telefoneVerificado: verificado, telefoneVerificadoEm: verificado ? new Date() : null, termosVersao: '2026-12-14' },
  });
  const bairroCentro = await prisma.bairro.findFirst({ where: { nome: 'Centro' } });
  const e = await prisma.endereco.create({ data: { clienteId: c.id, rua: 'Rua Cupom', numero: '1', bairroId: bairroCentro.id, principal: true, complemento: 'Casa', referencia: 'Ref' } });
  return { token: gerarTokenCliente(c), endId: e.id, id: c.id };
}
const telInventado = () => `4398${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const novo = await clienteNovo({ verificado: true, telefone: telInventado() });
const corrida = await Promise.all(Array.from({ length: 6 }, () => pedir({ enderecoId: novo.endId }, { token: novo.token, itens: [{ produtoId: xA, quantidade: 2 }] })));
const comCupom = await prisma.pedido.count({ where: { clienteId: novo.id, cupomLancamentoCentavos: { gt: 0 } } });
p.registrar('cupom: 6 pedidos em paralelo da mesma conta nova', {
  esperado: '1 com cupom (os outros 201 sem cupom ou 409)', obtido: `${corrida.map((x) => x.status).join(',')}; com cupom: ${comCupom}`, achado: comCupom > 1,
});
const naoVerif = await clienteNovo({ verificado: false, telefone: telInventado() });
await pedir({ enderecoId: naoVerif.endId }, { token: naoVerif.token, itens: [{ produtoId: xA, quantidade: 2 }] });
const cupomNaoVerif = await prisma.pedido.count({ where: { clienteId: naoVerif.id, cupomLancamentoCentavos: { gt: 0 } } });
p.registrar('cupom: conta nova com telefone inventado, "Exigir verificado" LIGADO', { esperado: 'sem cupom', obtido: `com cupom: ${cupomNaoVerif}`, achado: cupomNaoVerif > 0 });
await api('PUT', '/plataforma/cupom-lancamento', { token: ids.admin.token, corpo: { exigirVerificado: false } });
let ganharam = 0;
for (let i = 0; i < 5; i++) {
  const c = await clienteNovo({ verificado: false, telefone: telInventado() });
  await pedir({ enderecoId: c.endId }, { token: c.token, itens: [{ produtoId: xA, quantidade: 2 }] });
  ganharam += await prisma.pedido.count({ where: { clienteId: c.id, cupomLancamentoCentavos: { gt: 0 } } });
}
p.registrar('cupom: 5 contas novas com telefones inventados, "Exigir verificado" DESLIGADO', {
  esperado: 'documentar (risco aceito pela configuração)', obtido: `${ganharam} de 5 ganharam o cupom`, achado: ganharam > 1,
  nota: 'desligado, o telefone é só digitado: cada conta Google nova com um número inventado ganha o cupom até o teto total',
});
await api('PUT', '/plataforma/cupom-lancamento', { token: ids.admin.token, corpo: { exigirVerificado: true } });

// ── Estoque preso por pedidos Pix não pagos (loja B, pagamento online) ──
const cliPix = await clienteNovo({ verificado: true, telefone: telInventado() });
const paoB = await prisma.insumo.findFirst({ where: { lojaId: idB } });
const antesPao = paoB.estoque;
let criados = 0;
for (let k = 0; k < 30; k++) {
  const rr = await pedir({ pagamentoOnline: 'PIX', formaPagamento: undefined, enderecoId: cliPix.endId }, { token: cliPix.token, loja: LOJA_B, itens: Array.from({ length: 5 }, () => ({ produtoId: xB, quantidade: 20 })) });
  if (rr.status === 201) criados++;
  else {
    console.log(`[pix] parou no ${k + 1}º: ${cod(rr)} ${rr.corpo?.erro?.mensagem ?? ''}`);
    break;
  }
}
const depoisPao = (await prisma.insumo.findUnique({ where: { id: paoB.id } })).estoque;
const vitrine = await api('GET', `/publico/lojas/${LOJA_B}/cardapio`);
const xNoCardapio = JSON.stringify(vitrine.corpo).includes('"X-Falso"');
p.registrar('estoque preso: Pix nunca pagos de uma conta (sem limite de pedidos)', {
  esperado: 'limite de pedidos pendentes por cliente', obtido: `${criados} pedidos Pix pendentes; pão da loja B ${antesPao}→${depoisPao}; X-Falso no cardápio: ${xNoCardapio}`,
  achado: depoisPao < antesPao * 0.2,
  nota: 'cada Pix pendente segura o estoque por 15 min e o cliente pode repetir; o produto some da vitrine para todos',
});

// ── Cancelamento/estorno duplicado (Pix aprovado na loja B, antes do aceite) ──
const cli2 = await clienteNovo({ verificado: true, telefone: telInventado() });
await prisma.insumo.update({ where: { id: paoB.id }, data: { estoque: 500 } });
const pix = await pedir({ pagamentoOnline: 'PIX', formaPagamento: undefined, enderecoId: cli2.endId }, { token: cli2.token, loja: LOJA_B, itens: [{ produtoId: xB, quantidade: 1 }] });
const pedPix = pix.corpo?.pedido;
const pg = await prisma.pagamento.findFirst({ where: { pedidoId: pedPix.id } });
s.mp.aprovarPix(pg.mpPaymentId);
const dataId = String(pg.mpPaymentId);
const requestId = randomUUID();
await api('POST', `/mercadopago/webhook?data.id=${dataId}&type=payment`, {
  corpo: { id: Date.now(), type: 'payment', action: 'payment.updated', user_id: 9001, data: { id: dataId } },
  headers: { 'x-signature': assinarWebhook({ dataId, requestId, agora: new Date(), segredo: process.env.MP_WEBHOOK_SECRET }), 'x-request-id': requestId },
});
await s.pagamentos.aguardarProcessamentos();
const refundsAntes = s.mp.chamadas.filter((c) => /refunds/.test(c.url)).length;
const [x1, x2, x3] = await Promise.all([
  api('PATCH', `/equipe/pedidos/${pedPix.id}/cancelar`, { token: ids.donoB.token, corpo: {} }),
  api('PATCH', `/equipe/pedidos/${pedPix.id}/cancelar`, { token: ids.donoB.token, corpo: {} }),
  api('POST', `/cliente/pedidos/${pedPix.id}/cancelar`, { token: cli2.token, corpo: {} }),
]);
await esperar(500);
const refunds = s.mp.chamadas.filter((c) => /refunds/.test(c.url)).length - refundsAntes;
const estornos = await prisma.estorno.count({ where: { pagamento: { pedidoId: pedPix.id } } });
p.registrar('cancelamento com estorno disparado 3 vezes ao mesmo tempo (loja 2x + cliente)', {
  esperado: '1 estorno', obtido: `respostas ${x1.status}/${x2.status}/${x3.status}; estornos no banco ${estornos}; chamadas de refund ao MP ${refunds}`, achado: estornos > 1 || refunds > 1,
});

salvar('06-dinheiro.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
void esperar;
