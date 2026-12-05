/**
 * AUDITORIA E e F: dinheiro (fechamento das 03:00 com o servidor em UTC, idempotência, servidor fora,
 * saldo negativo, marcar como pago, centavos, webhook duplicado/fora de ordem/depois de expirar) e o
 * cupom de lançamento (7% só nos produtos, tetos, um por telefone e por conta, devolução, limites do
 * período em Brasília, "exigir telefone verificado", nada no fechamento semanal).
 * Rodar com TZ=UTC (como o Railway). Resultado: auditoria/resultados/dinheiro-cupom.json
 */
import { test, describe, before, after } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste } from '../test/helpers/banco.js';
import { montarAmbiente } from './ambiente.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const R = { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, offsetMin: new Date().getTimezoneOffset(), verificacoes: [] };
const conferir = (item, nome, ok, visto) => R.verificacoes.push({ item, nome, ok: Boolean(ok), visto });
const BRT = (s) => new Date(`${s}-03:00`);

describe('AUDITORIA E/F: dinheiro e cupom', { skip: semBancoDeTeste }, () => {
  let A;
  let plat;
  const cod = (r) => `${r.status}${r.corpo?.erro?.codigo ? ` ${r.corpo.erro.codigo}` : ''}`;

  before(async () => {
    A = await montarAmbiente({ entregadores: 3, agoraInicial: BRT('2026-12-10T20:00') });
    plat = A.lojas[0];
  });
  after(async () => {
    mkdirSync(path.join(PASTA, 'resultados'), { recursive: true });
    R.erros5xx = A.http.erros5xx;
    R.avisosDoServidor = A.avisos.slice(0, 50);
    R.resumo = { total: R.verificacoes.length, falhas: R.verificacoes.filter((v) => !v.ok).map((v) => `${v.item}: ${v.nome}`) };
    writeFileSync(path.join(PASTA, 'resultados', 'dinheiro-cupom.json'), JSON.stringify(R, null, 2));
    await A?.encerrar();
  });

  /** Entrega completa (pagamento na entrega) feita por `e`, com a baixa da loja; devolve o pedido. */
  async function entregaEmDinheiro(e, { quando } = {}) {
    if (quando) A.relogio.agora = quando;
    const cli = await A.novoCliente();
    const r = await A.pedir(cli, plat);
    if (r.status !== 201) throw new Error(JSON.stringify(r.corpo));
    const id = r.corpo.pedido.id;
    await A.api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: plat.dono });
    await A.api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token });
    await A.api('POST', `/entregador/chamados/${id}/retirei`, { token: e.token });
    const en = await A.api('POST', `/entregador/chamados/${id}/entregue`, { token: e.token });
    if (en.status !== 200) throw new Error(JSON.stringify(en.corpo));
    await A.api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: plat.dono, corpo: { formaPagamento: 'DINHEIRO' } });
    return id;
  }

  test('E1 corte das 03:00 de Brasília com o processo em UTC (02:59 e 03:01), idempotência e marcar como pago', async () => {
    const [e1] = A.entregadores;
    const a = await entregaEmDinheiro(e1, { quando: BRT('2026-12-11T02:59') });
    const b = await entregaEmDinheiro(e1, { quando: BRT('2026-12-11T03:01') });
    const la = await A.prisma.lancamentoEntregador.findFirst({ where: { pedidoId: a } });
    const lb = await A.prisma.lancamentoEntregador.findFirst({ where: { pedidoId: b } });
    const { fecharDias } = await import('../src/services/fechamentoEntregador.service.js');
    // Duas passadas ao mesmo tempo às 03:06 do dia 11 (fecha o dia 10).
    const [f1, f2] = await Promise.all([fecharDias(BRT('2026-12-11T03:06')), fecharDias(BRT('2026-12-11T03:06'))]);
    const dia10 = await A.prisma.fechamentoEntregador.findMany({ where: { entregadorId: e1.id } });
    conferir('E', 'process.env.TZ / fuso do processo', R.tz === 'UTC' || R.offsetMin === 0, { tz: R.tz });
    conferir('E', '02:59 cai no dia 10 e 03:01 no dia 11 (dia dos entregadores)', la.criadoEm < lb.criadoEm && dia10.length === 1 && dia10[0].dia.toISOString().startsWith('2026-12-10') && dia10[0].quantidadeEntregas === 1, { fechamentos: dia10.map((f) => ({ dia: f.dia, n: f.quantidadeEntregas })) });
    conferir('E', 'duas passadas ao mesmo tempo criam um fechamento só', f1.length + f2.length === 1, { f1: f1.length, f2: f2.length });
    const f = dia10[0];
    const [p1, p2] = await Promise.all([1, 2].map(() => A.api('POST', `/plataforma/pagamentos-entregadores/${f.id}/pago`, { token: A.tk.admin, corpo: { observacao: 'Pix' } })));
    conferir('E', 'dois "marcar como pago" ao mesmo tempo: um 200 e um 409 FECHAMENTO_PAGO', [cod(p1), cod(p2)].sort().join('|') === '200|409 FECHAMENTO_PAGO', [cod(p1), cod(p2)]);
    const tela = await A.api('GET', '/plataforma/pagamentos-entregadores?dia=2026-12-10', { token: A.tk.admin });
    R.telaPagamento = tela.corpo.fechamentos?.[0];
  });

  test('E2 servidor fora às 3h (três dias de uma vez) e saldo negativo passando de dia', async () => {
    const [, e2] = A.entregadores;
    // Dia 11: uma entrega (R$ 6,00) e um pedido perdido (R$ 23,90): saldo −17,90.
    await entregaEmDinheiro(e2, { quando: BRT('2026-12-11T13:00') });
    A.relogio.agora = BRT('2026-12-11T14:00');
    const cli = await A.novoCliente();
    const r = await A.pedir(cli, plat);
    const id = r.corpo.pedido.id;
    await A.api('PATCH', `/equipe/pedidos/${id}/pronto`, { token: plat.dono });
    await A.api('POST', `/entregador/chamados/${id}/aceitar`, { token: e2.token });
    await A.api('POST', `/entregador/chamados/${id}/retirei`, { token: e2.token });
    await A.api('POST', `/entregador/chamados/${id}/perdi`, { token: e2.token });
    await A.api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: plat.dono }); // a loja desiste de refazer
    // Dia 12: duas entregas (R$ 12,00) → 12,00 − 17,90 = −5,90. Dia 13: quatro (R$ 24,00) → 18,10.
    for (const h of ['12:00', '12:30']) await entregaEmDinheiro(e2, { quando: BRT(`2026-12-12T${h}`) });
    for (const h of ['12:00', '12:30', '13:00', '13:30']) await entregaEmDinheiro(e2, { quando: BRT(`2026-12-13T${h}`) });
    const { fecharDias } = await import('../src/services/fechamentoEntregador.service.js');
    await fecharDias(BRT('2026-12-14T09:00')); // a rotina não rodou desde o dia 11
    const fs = await A.prisma.fechamentoEntregador.findMany({ where: { entregadorId: e2.id }, orderBy: { dia: 'asc' } });
    const visto = fs.map((f) => ({ dia: f.dia.toISOString().slice(0, 10), bruto: f.brutoCentavos, desc: f.descontosCentavos, anterior: f.saldoAnteriorCentavos, saldo: f.saldoCentavos, status: f.status }));
    R.saldoNegativo = visto;
    const ok =
      fs.length === 3 &&
      visto[0].saldo === 600 - 2390 && visto[0].status === 'SEM_PAGAMENTO' &&
      visto[1].anterior === -1790 && visto[1].saldo === 1200 - 1790 && visto[1].status === 'SEM_PAGAMENTO' &&
      visto[2].anterior === -590 && visto[2].saldo === 2400 - 590 && visto[2].status === 'AGUARDANDO_PAGAMENTO';
    conferir('E', 'três dias fechados de uma vez, em ordem, com o negativo passando dois dias', ok, visto);
    const ext = await A.api('GET', '/entregador/extrato', { token: e2.token });
    R.extrato = ext.corpo;
  });

  test('E3 centavos: percentual 95 com taxa ímpar, split, cupom meio para cima, perda', async () => {
    const { calcularSplit, dividirTaxaEntrega } = await import('@restaurante/shared/split');
    const casos = [];
    for (let taxa = 0; taxa <= 2000; taxa++) {
      for (const pct of [0, 1, 50, 95, 99, 100]) {
        const d = dividirTaxaEntrega(taxa, pct);
        const soma = (d.entregadorCentavos ?? d.valorEntregadorCentavos ?? d[0]) + (d.plataformaCentavos ?? d.valorPlataformaEntregaCentavos ?? d[1]);
        if (soma !== taxa || ![...Object.values(d)].every((v) => Number.isInteger(v))) casos.push({ taxa, pct, d });
      }
    }
    R.dividirTaxaExemplo = dividirTaxaEntrega(733, 95);
    conferir('E', 'divisão da taxa (0 a R$ 20,00 × 6 percentuais): sempre inteira e soma a taxa', casos.length === 0, casos.slice(0, 5));
    R.calcularSplitAssinatura = calcularSplit.length;
    const { descontoDoCupom } = await import('@restaurante/shared/cupomLancamento');
    const errados = [];
    for (let sub = 0; sub <= 10000; sub++) {
      const d = descontoDoCupom(sub, { percentual: 7, tetoCentavos: 300 }, null);
      const esperado = Math.min(300, Math.floor((sub * 7 + 50) / 100));
      if (d !== esperado || !Number.isInteger(d)) errados.push({ sub, d, esperado });
    }
    conferir('E', 'cupom 7% de R$ 0,00 a R$ 100,00: inteiro, meio para cima, teto R$ 3,00', errados.length === 0, errados.slice(0, 5));
    // Percentual 95 de verdade: pedido com a taxa do Taaki ímpar.
    await A.prisma.taxaBairroTaaki.update({ where: { bairroId: A.bairros.Centro.id }, data: { taxaCentavos: 733 } });
    await A.api('PUT', '/plataforma/configuracoes', { token: A.tk.admin, corpo: { percentualEntregador: 95 } });
    A.relogio.agora = BRT('2026-12-14T12:00');
    const cli = await A.novoCliente();
    const r = await A.pedir(cli, plat, { pagamento: 'PIX' });
    const p = await A.prisma.pedido.findUnique({ where: { id: r.corpo.pedido.id } });
    const mpPix = A.mp.chamadas.filter((c) => c.url.endsWith('/v1/payments')).at(-1);
    R.pix95 = { taxa: p.taxaEntregaCentavos, entregador: p.valorEntregadorCentavos, plataforma: p.valorPlataformaEntregaCentavos, pct: p.percentualEntregador, applicationFee: mpPix.corpo.application_fee, total: p.totalCentavos, enviado: mpPix.corpo.transaction_amount };
    conferir('E', '95%: entregador + plataforma = taxa; application_fee = taxa cheia (R$ 7,33); valor enviado = total', p.valorEntregadorCentavos + p.valorPlataformaEntregaCentavos === 733 && Math.round(mpPix.corpo.application_fee * 100) === 733 && Math.round(mpPix.corpo.transaction_amount * 100) === p.totalCentavos, R.pix95);
    await A.api('PUT', '/plataforma/configuracoes', { token: A.tk.admin, corpo: { percentualEntregador: 100 } });
    await A.prisma.taxaBairroTaaki.update({ where: { bairroId: A.bairros.Centro.id }, data: { taxaCentavos: 600 } });
  });

  test('E4 webhook: duplicado, fora de ordem, depois de expirar (estorno automático)', async () => {
    A.relogio.agora = BRT('2026-12-14T13:00');
    const cli = await A.novoCliente();
    const r = await A.pedir(cli, plat, { pagamento: 'PIX' });
    const id = r.corpo.pedido.id;
    const pg = await A.prisma.pagamento.findFirst({ where: { pedidoId: id } });
    A.mp.aprovarPix(pg.mpPaymentId);
    const w1 = await A.webhook(pg.mpPaymentId, plat, { requestId: 'req-dup', id: 777001 });
    const w2 = await A.webhook(pg.mpPaymentId, plat, { requestId: 'req-dup', id: 777001 });
    const n1 = await A.prisma.pedido.findUnique({ where: { id } });
    conferir('E', 'webhook duplicado: segundo reconhecido como duplicado; pedido aprovado uma vez (um número)', w1.status === 200 && w2.corpo?.duplicado === true && n1.status === 'CONFIRMADO' && n1.numeroDia != null, { w1: w1.corpo, w2: w2.corpo, status: n1.status });
    // Fora de ordem: o Mercado Pago diz "pending" depois (consulta "volta"): nada muda.
    A.mp.pagamentos.get(String(pg.mpPaymentId)).status = 'pending';
    await A.webhook(pg.mpPaymentId, plat);
    const n2 = await A.prisma.pedido.findUnique({ where: { id }, include: { pagamentos: true } });
    conferir('E', 'notificação "pending" depois da aprovada não desfaz nada', n2.status === 'CONFIRMADO' && n2.pagamentos[0].status === 'APROVADO', { status: n2.status, pagamento: n2.pagamentos[0].status });
    A.mp.pagamentos.get(String(pg.mpPaymentId)).status = 'approved';
    // Depois de expirar: o cliente não pagou em 15 min; a rotina expira; o pagamento chega depois.
    const cli2 = await A.novoCliente();
    const r2 = await A.pedir(cli2, plat, { pagamento: 'PIX' });
    const id2 = r2.corpo.pedido.id;
    const pg2 = await A.prisma.pagamento.findFirst({ where: { pedidoId: id2 } });
    A.avancar(16);
    await A.pagamentos.rodarRotina(A.relogio.agora);
    const exp = await A.prisma.pedido.findUnique({ where: { id: id2 } });
    const cancelouNoMp = A.mp.chamadas.some((c) => c.metodo === 'PUT' && c.url.endsWith(`/v1/payments/${pg2.mpPaymentId}`));
    // Simula o Mercado Pago aceitando o pagamento atrasado mesmo assim (o PUT cancelled chegou tarde).
    const mpP = A.mp.pagamentos.get(String(pg2.mpPaymentId));
    mpP.status = 'approved';
    mpP.fee_details = [{ type: 'application_fee', amount: mpP.application_fee }];
    const n = A.mp.chamadas.length;
    await A.webhook(pg2.mpPaymentId, plat);
    const depois = await A.prisma.pedido.findUnique({ where: { id: id2 }, include: { pagamentos: { include: { estornos: true } } } });
    const refund = A.mp.chamadas.slice(n).find((c) => c.url.includes('/refunds'));
    const alerta = await A.prisma.alertaPlataforma.findFirst({ where: { tipo: 'PAGO_APOS_EXPIRAR', pedidoId: id2 } });
    R.pagoDepoisDeExpirar = { statusAoExpirar: exp.status, cancelouNoMp, pedido: depois.status, pagamento: depois.pagamentos[0].status, estornos: depois.pagamentos[0].estornos.map((e) => e.status), refund: refund && { url: refund.url, corpo: refund.corpo }, alerta: Boolean(alerta) };
    conferir('E', 'pago depois de expirar: pedido continua EXPIRADO, estorno automático no Mercado Pago, alerta', exp.status === 'EXPIRADO' && depois.status === 'EXPIRADO' && refund && alerta, R.pagoDepoisDeExpirar);
  });

  // ───────── F ─────────

  test('F1 cupom: 7% só nos produtos, teto por pedido, um por telefone e por conta, devolução no cancelamento', async () => {
    A.relogio.agora = BRT('2026-12-11T12:00');
    const conf = await A.api('PUT', '/plataforma/cupom-lancamento', {
      token: A.tk.admin,
      corpo: { ativo: true, inicio: '2026-12-11T00:00:00-03:00', fim: '2026-12-13T00:00:00-03:00', percentual: 7, tetoCentavos: 300, exigirVerificado: true, orcamentoCentavos: null },
    });
    conferir('F', 'configurar o cupom', conf.status === 200, cod(conf));
    const a = await A.novoCliente();
    const refri = plat.produtos.find((p) => p.nome === 'Refri');
    const pv = await A.api('POST', '/cliente/pedidos/previa', { token: a.token, corpo: { itens: [{ produtoId: refri.id, quantidade: 1 }], enderecoId: a.endereco.id, origem: 'APP', lojaSlug: plat.slug } });
    const pr = pv.corpo.previa;
    conferir('F', 'Refri R$ 6,50: cupom R$ 0,46 (45,5 meio para cima), taxa R$ 6,00 intacta', pr.cupom?.descontoCentavos === 46 && pr.taxaEntregaCentavos === 600 && pr.totalCentavos === 650 + 600 - 46, pr);
    const xtudo = plat.produtos.find((p) => p.nome === 'X-Tudo');
    const pv10 = await A.api('POST', '/cliente/pedidos/previa', { token: a.token, corpo: { itens: [{ produtoId: xtudo.id, quantidade: 10 }], enderecoId: a.endereco.id, origem: 'APP', lojaSlug: plat.slug } });
    conferir('F', '10 X-Tudo (R$ 239,00): cupom no teto de R$ 3,00', pv10.corpo.previa.cupom?.descontoCentavos === 300, pv10.corpo.previa.cupom);
    const site = await A.api('POST', '/cliente/pedidos/previa', { token: a.token, corpo: { itens: [{ produtoId: refri.id, quantidade: 1 }], enderecoId: a.endereco.id, origem: 'SITE', lojaSlug: plat.slug } });
    conferir('F', 'site não tem cupom', !site.corpo.previa?.cupom, site.corpo.previa?.cupom ?? null);
    const pa = await A.pedir(a, plat, { itens: [{ produtoId: refri.id, quantidade: 1 }] });
    const segunda = await A.api('GET', '/cliente/cupom-lancamento', { token: a.token });
    conferir('F', 'depois da primeira compra a mesma conta não tem mais cupom', pa.status === 201 && segunda.corpo.cupom === null, segunda.corpo);
    // Telefone verificado é único entre contas: a 2ª conta tem o número sem verificar; a exigência
    // é desligada só para esta pergunta (senão a resposta seria "verifique o telefone").
    const b = await A.novoCliente({ telefone: a.cliente.telefone, verificado: false });
    await A.api('PUT', '/plataforma/cupom-lancamento', { token: A.tk.admin, corpo: { exigirVerificado: false } });
    const outra = await A.api('GET', '/cliente/cupom-lancamento', { token: b.token });
    await A.api('PUT', '/plataforma/cupom-lancamento', { token: A.tk.admin, corpo: { exigirVerificado: true } });
    conferir('F', 'outra conta com o mesmo telefone não tem cupom', outra.corpo.cupom === null, outra.corpo);
    await A.api('POST', `/cliente/pedidos/${pa.corpo.pedido.id}/cancelar`, { token: a.token });
    const devolvido = await A.api('GET', '/cliente/cupom-lancamento', { token: a.token });
    conferir('F', 'cancelado: o cupom volta para a conta', devolvido.corpo.cupom != null, devolvido.corpo);
    const lanc = await A.prisma.lancamentoLoja.count({ where: { pedidoId: pa.corpo.pedido.id } });
    conferir('F', 'nenhum lançamento no livro-razão da loja por causa do cupom', lanc === 0, lanc);
  });

  test('F2 limites do período no horário de Brasília e "exigir telefone verificado"', async () => {
    const c = await A.novoCliente();
    const ver = async (iso) => {
      A.relogio.agora = new Date(iso);
      return (await A.api('GET', '/cliente/cupom-lancamento', { token: c.token })).corpo;
    };
    const visto = {
      '10/12 23:59:59.999': (await ver('2026-12-10T23:59:59.999-03:00')).cupom != null,
      '11/12 00:00:00.000': (await ver('2026-12-11T00:00:00.000-03:00')).cupom != null,
      '12/12 23:59:59.999': (await ver('2026-12-12T23:59:59.999-03:00')).cupom != null,
      '13/12 00:00:00.000': (await ver('2026-12-13T00:00:00.000-03:00')).cupom != null,
    };
    R.periodo = visto;
    conferir('F', 'período [11/12 00:00, 13/12 00:00) de Brasília: fora, dentro, dentro, fora', !visto['10/12 23:59:59.999'] && visto['11/12 00:00:00.000'] && visto['12/12 23:59:59.999'] && !visto['13/12 00:00:00.000'], visto);
    A.relogio.agora = BRT('2026-12-11T12:00');
    const nv = await A.novoCliente({ verificado: false });
    const ligado = (await A.api('GET', '/cliente/cupom-lancamento', { token: nv.token })).corpo;
    await A.api('PUT', '/plataforma/cupom-lancamento', { token: A.tk.admin, corpo: { exigirVerificado: false } });
    const desligado = (await A.api('GET', '/cliente/cupom-lancamento', { token: nv.token })).corpo;
    conferir('F', 'exigir verificado ligado: sem cupom e com a faixa; desligado: cupom', ligado.cupom === null && ligado.verificarTelefone === true && desligado.cupom != null, { ligado, desligado });
    // Com a exigência desligada, uma 2ª conta NÃO verificada que digita o telefone de outra pessoa
    // "queima" o cupom do dono do número (o hash é do telefone digitado).
    const dono = await A.novoCliente({ verificado: false, telefone: '43991234567' });
    const intruso = await A.novoCliente({ verificado: false, telefone: '43991234567' });
    const pi = await A.pedir(intruso, plat, { pagamento: 'RETIRADA' });
    const doDono = (await A.api('GET', '/cliente/cupom-lancamento', { token: dono.token })).corpo;
    R.telefoneDigitadoQueimaCupom = { pedidoIntruso: cod(pi), cupomDoIntruso: pi.corpo?.pedido?.cupomLancamento?.descontoCentavos ?? null, donoAindaTem: doDono.cupom != null };
    conferir('F', '(registro) exigência desligada: telefone digitado por outra conta usa o cupom do dono do número', true, R.telefoneDigitadoQueimaCupom);
    await A.api('PUT', '/plataforma/cupom-lancamento', { token: A.tk.admin, corpo: { exigirVerificado: true } });
  });
});
