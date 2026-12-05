/**
 * AUDITORIA B: aceite concorrente (200 rodadas, 6 entregadores ao mesmo tempo) e corridas em paralelo
 * pela API de verdade: aceite × cancelamento, Entregue × cancelamento, Perdi × cancelamento, dois
 * Pronto, duas baixas de dinheiro, dois "marcar como pago" e o teto total do cupom quase no fim.
 * Banco de TESTE. Resultado: auditoria/resultados/corridas.json
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste } from '../test/helpers/banco.js';
import { montarAmbiente } from './ambiente.js';
import { conectarSocket } from './apoio.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const resultados = {};

describe('AUDITORIA B: corridas', { skip: semBancoDeTeste }, () => {
  let A;
  let loja;

  before(async () => {
    A = await montarAmbiente({ entregadores: 6 });
    loja = A.lojas[0];
  });
  after(async () => {
    mkdirSync(path.join(PASTA, 'resultados'), { recursive: true });
    writeFileSync(path.join(PASTA, 'resultados', 'corridas.json'), JSON.stringify({ ...resultados, erros5xx: A.http.erros5xx, tempos: A.http.resumoTempos() }, null, 2));
    await A?.encerrar();
  });

  async function chamadoPronto(pagamento = 'DINHEIRO') {
    const cli = await A.novoCliente();
    const r = await A.pedir(cli, loja, { pagamento });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    if (pagamento === 'PIX') await A.aprovarPix(r.corpo.pedido.id, loja);
    const p = await A.api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/pronto`, { token: loja.dono });
    assert.equal(p.status, 200, JSON.stringify(p.corpo));
    return { id: r.corpo.pedido.id, cli };
  }

  test('aceite concorrente: 200 rodadas com os 6 entregadores ao mesmo tempo', { timeout: 900_000 }, async () => {
    let passou = 0;
    const falhas = [];
    const codigos = {};
    for (let i = 0; i < 200; i++) {
      const { id } = await chamadoPronto();
      const respostas = await Promise.all(A.entregadores.map((e) => A.api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token, rotulo: 'aceite concorrente' })));
      const ok = respostas.filter((x) => x.status === 200);
      for (const x of respostas.filter((y) => y.status !== 200)) codigos[x.corpo?.erro?.codigo ?? x.status] = (codigos[x.corpo?.erro?.codigo ?? x.status] ?? 0) + 1;
      const c = await A.prisma.chamadoEntrega.findUnique({ where: { pedidoId: id } });
      const vencedor = A.entregadores[respostas.findIndex((x) => x.status === 200)];
      const certo = ok.length === 1 && c.status === 'ACEITO' && c.entregadorId === vencedor?.id && respostas.every((x) => x.status === 200 || x.corpo?.erro?.codigo === 'CHAMADO_JA_ACEITO');
      if (certo) passou++;
      else falhas.push({ rodada: i, ok: ok.length, codigos: respostas.map((x) => x.corpo?.erro?.codigo ?? x.status), chamado: c?.status });
      // Limpa: a loja cancela antes do Retirei (ganho zero), o entregador fica livre.
      await A.api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: loja.dono });
    }
    resultados.aceiteConcorrente = { rodadas: 200, passou, falhas: falhas.slice(0, 20), codigosDosPerdedores: codigos };
    assert.equal(passou, 200, JSON.stringify(falhas.slice(0, 5)));
  });

  // Correção da auditoria (fix/auditoria): o cancelamento trava o chamado antes de ler. RODADAS_CORRIDA muda o número.
  const RODADAS = Number(process.env.RODADAS_CORRIDA) || 200;
  test(`aceite × cancelamento pela loja (${RODADAS} rodadas em paralelo)`, { timeout: 1_200_000 }, async () => {
    const desfechos = {};
    const inconsistentes = [];
    let semAviso = 0;
    // Socket de cada entregador (o aviso "entrega:cancelada" vai para a sala dele).
    for (const e of A.entregadores) {
      if (!e.s) {
        e.s = conectarSocket(A.origem, e.token);
        await e.s.pronto;
      }
    }
    for (let i = 0; i < RODADAS; i++) {
      const { id } = await chamadoPronto();
      const e = A.entregadores[i % 6];
      e.s.eventos.length = 0;
      const [ac, ca] = await Promise.all([
        A.api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token }),
        A.api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: loja.dono }),
      ]);
      const chave = `aceite ${ac.status}${ac.corpo?.erro ? ` ${ac.corpo.erro.codigo}` : ''} / cancelar ${ca.status}${ca.corpo?.erro ? ` ${ca.corpo.erro.codigo}` : ''}`;
      desfechos[chave] = (desfechos[chave] ?? 0) + 1;
      const p = await A.prisma.pedido.findUnique({ where: { id }, include: { chamado: true } });
      const ganhos = await A.prisma.lancamentoEntregador.count({ where: { pedidoId: id } });
      const ocorrencia = await A.prisma.ocorrenciaEntrega.count({ where: { pedidoId: id, tipo: 'CANCELADO_APOS_ACEITE' } });
      if (p.status !== 'CANCELADO' || p.chamado.status !== 'ENCERRADO' || ganhos !== 0) inconsistentes.push({ id, status: p.status, chamado: p.chamado.status, ganhos });
      if (ac.status === 200 && ocorrencia !== 1) inconsistentes.push({ id, motivo: 'aceite 200 + cancelado sem ocorrência CANCELADO_APOS_ACEITE', ganhoEntregador: p.chamado.ganhoEntregadorCentavos, entregadorId: p.chamado.entregadorId });
      if (ac.status !== 200 && ocorrencia !== 0) inconsistentes.push({ id, motivo: 'ocorrência sem aceite' });
      if (ac.status === 200) {
        // O entregador que ganhou o aceite recebe o aviso do cancelamento (socket).
        await new Promise((r) => setTimeout(r, 60));
        if (!e.s.eventos.some((x) => x.evento === 'entrega:cancelada' && x.dados?.pedidoId === id)) semAviso += 1;
      }
    }
    resultados.aceiteXCancelamento = { rodadas: RODADAS, desfechos, inconsistentes, aceitesSemAvisoDoCancelamento: semAviso };
    for (const e of A.entregadores) {
      e.s?.socket.close();
      e.s = null;
    }
    assert.deepEqual(inconsistentes, []);
    assert.equal(semAviso, 0);
  });

  test('Entregue × cancelamento, Perdi × cancelamento (depois do Retirei; 30 rodadas cada)', { timeout: 300_000 }, async () => {
    const corrida = async (passo) => {
      const desfechos = {};
      const inconsistentes = [];
      for (let i = 0; i < 30; i++) {
        const { id } = await chamadoPronto();
        const e = A.entregadores[i % 6];
        assert.equal((await A.api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token })).status, 200);
        assert.equal((await A.api('POST', `/entregador/chamados/${id}/retirei`, { token: e.token })).status, 200);
        if (passo === 'entregue') await A.api('POST', `/entregador/chamados/${id}/cheguei`, { token: e.token });
        const [pa, ca] = await Promise.all([
          A.api('POST', `/entregador/chamados/${id}/${passo}`, { token: e.token }),
          A.api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: loja.dono }),
        ]);
        const chave = `${passo} ${pa.status}${pa.corpo?.erro ? ` ${pa.corpo.erro.codigo}` : ''} / cancelar ${ca.status}${ca.corpo?.erro ? ` ${ca.corpo.erro.codigo}` : ''}`;
        desfechos[chave] = (desfechos[chave] ?? 0) + 1;
        const p = await A.prisma.pedido.findUnique({ where: { id }, include: { chamado: true } });
        const lancs = await A.prisma.lancamentoEntregador.findMany({ where: { pedidoId: id } });
        const ganhos = lancs.filter((l) => l.tipo === 'GANHO');
        const lancLoja = await A.prisma.lancamentoLoja.findMany({ where: { pedidoId: id } });
        // Regras: um GANHO no máximo; cancelado depois do Retirei = GANHO da taxa e o Taaki banca.
        if (ganhos.length > 1) inconsistentes.push({ id, motivo: 'dois GANHO', lancs });
        if (p.status === 'CANCELADO' && passo === 'entregue' && (ganhos.length !== 1 || p.chamado.taxaPagaPeloTaakiCentavos !== p.valorEntregadorCentavos)) {
          inconsistentes.push({ id, motivo: 'cancelado depois do Retirei sem o ganho bancado', ganhos: ganhos.length, bancado: p.chamado.taxaPagaPeloTaakiCentavos });
        }
        if (passo === 'entregue' && pa.status === 200 && ca.status === 200) inconsistentes.push({ id, motivo: 'entregue em dinheiro e cancelado pela loja ao mesmo tempo (deveria ser DINHEIRO_COM_ENTREGADOR)' });
        if (passo === 'perdi' && pa.status === 200) {
          const perdas = lancs.filter((l) => l.tipo === 'PERDA');
          const credito = lancLoja.filter((l) => l.tipo === 'CREDITO_PERDA_ENTREGA');
          if (perdas.length !== 1 || credito.length !== 1) inconsistentes.push({ id, motivo: 'perdi sem PERDA/crédito da loja', perdas: perdas.length, credito: credito.length });
          resultados.perdiDepoisCancelado ??= [];
          if (p.status === 'CANCELADO') resultados.perdiDepoisCancelado.push({ id, perdaEntregador: perdas[0]?.valorCentavos, creditoLoja: credito[0]?.valorCentavos, ganho: ganhos[0]?.valorCentavos ?? 0 });
        }
        // Limpa o dinheiro pendente (para o entregador continuar aceitando).
        if (p.status !== 'CANCELADO' && p.chamado.dinheiroCentavos != null) {
          await A.api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: loja.dono, corpo: { formaPagamento: 'DINHEIRO' } });
        }
        if (p.status !== 'CANCELADO' && passo === 'perdi') await A.api('PATCH', `/equipe/pedidos/${id}/cancelar`, { token: loja.dono });
      }
      return { desfechos, inconsistentes };
    };
    resultados.entregueXCancelamento = await corrida('entregue');
    resultados.perdiXCancelamento = await corrida('perdi');
  });

  test('dois Pronto ao mesmo tempo (20 rodadas) e duas baixas de dinheiro (20 rodadas)', { timeout: 300_000 }, async () => {
    const pronto = { rodadas: 20, chamadosPorPedido: [], respostas: {} };
    for (let i = 0; i < 20; i++) {
      const cli = await A.novoCliente();
      const r = await A.pedir(cli, loja);
      const rs = await Promise.all([1, 2, 3].map(() => A.api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/pronto`, { token: loja.dono })));
      for (const x of rs) pronto.respostas[x.status] = (pronto.respostas[x.status] ?? 0) + 1;
      pronto.chamadosPorPedido.push(await A.prisma.chamadoEntrega.count({ where: { pedidoId: r.corpo.pedido.id } }));
      await A.api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/cancelar`, { token: loja.dono });
    }
    pronto.pushPorChamado = 'ver push em chamado.test';
    resultados.doisPronto = pronto;

    const baixa = { rodadas: 20, respostas: {}, lancamentosTaxa: [] };
    for (let i = 0; i < 20; i++) {
      const { id } = await chamadoPronto();
      const e = A.entregadores[i % 6];
      await A.api('POST', `/entregador/chamados/${id}/aceitar`, { token: e.token });
      await A.api('POST', `/entregador/chamados/${id}/retirei`, { token: e.token });
      await A.api('POST', `/entregador/chamados/${id}/entregue`, { token: e.token });
      const rs = await Promise.all([A.api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: loja.dono, corpo: { formaPagamento: 'DINHEIRO' } }), A.api('PATCH', `/equipe/pedidos/${id}/finalizar`, { token: loja.atendente, corpo: { formaPagamento: 'DINHEIRO' } })]);
      for (const x of rs) baixa.respostas[`${x.status}${x.corpo?.erro ? ` ${x.corpo.erro.codigo}` : ''}`] = (baixa.respostas[`${x.status}${x.corpo?.erro ? ` ${x.corpo.erro.codigo}` : ''}`] ?? 0) + 1;
      baixa.lancamentosTaxa.push(await A.prisma.lancamentoLoja.count({ where: { pedidoId: id, tipo: 'TAXA_ENTREGA_DINHEIRO' } }));
    }
    resultados.duasBaixas = baixa;
    assert.ok(pronto.chamadosPorPedido.every((n) => n === 1));
    assert.ok(baixa.lancamentosTaxa.every((n) => n === 1));
  });

  test('dois "marcar como pago" ao mesmo tempo', async () => {
    const { fecharDias } = await import('../src/services/fechamentoEntregador.service.js');
    const criados = await fecharDias(new Date('2026-12-12T03:10:00-03:00'));
    const aguardando = criados.filter((f) => f.status === 'AGUARDANDO_PAGAMENTO');
    const r = { fechamentosCriados: criados.length, aguardando: aguardando.length, rodadas: [] };
    for (const f of aguardando.slice(0, 5)) {
      const rs = await Promise.all([1, 2].map(() => A.api('POST', `/plataforma/pagamentos-entregadores/${f.id}/pago`, { token: A.tk.admin, corpo: { observacao: 'Pix feito' } })));
      const banco = await A.prisma.fechamentoEntregador.findUnique({ where: { id: f.id } });
      r.rodadas.push({ respostas: rs.map((x) => `${x.status}${x.corpo?.erro ? ` ${x.corpo.erro.codigo}` : ''}`), status: banco.status });
    }
    resultados.doisMarcarPago = r;
  });

  test('cupom: teto total quase no fim com 12 primeiras compras ao mesmo tempo', { timeout: 120_000 }, async () => {
    const { gastoTotal } = await import('../src/services/cupomLancamento.service.js');
    const jaGasto = await gastoTotal();
    const orcamento = jaGasto + 500; // sobram R$ 5,00: dá para uns 2 cupons de R$ 2,00 e um pedaço
    const conf = await A.api('PUT', '/plataforma/cupom-lancamento', {
      token: A.tk.admin,
      corpo: { ativo: true, inicio: '2026-12-11T00:00:00-03:00', fim: '2026-12-13T00:00:00-03:00', percentual: 7, tetoCentavos: 300, exigirVerificado: true, orcamentoCentavos: orcamento },
    });
    assert.equal(conf.status, 200, JSON.stringify(conf.corpo));
    const clis = [];
    for (let i = 0; i < 12; i++) clis.push(await A.novoCliente());
    const res = await Promise.all(clis.map((c) => A.pedir(c, loja, { pagamento: 'RETIRADA' })));
    const depois = await gastoTotal();
    const cupons = await A.prisma.pedido.findMany({ where: { cupomLancamentoCentavos: { not: null }, clienteId: { in: clis.map((c) => c.cliente.id) } }, select: { cupomLancamentoCentavos: true } });
    resultados.cupomTetoTotal = {
      orcamento,
      gastoAntes: jaGasto,
      gastoDepois: depois,
      passouDoTeto: depois > orcamento,
      respostas: res.reduce((m, x) => ({ ...m, [`${x.status}${x.corpo?.erro ? ` ${x.corpo.erro.codigo}` : ''}`]: (m[`${x.status}${x.corpo?.erro ? ` ${x.corpo.erro.codigo}` : ''}`] ?? 0) + 1 }), {}),
      cupons: cupons.map((c) => c.cupomLancamentoCentavos),
      previasComCupom: res.filter((x) => x.previa?.cupom).length,
    };
    assert.ok(depois <= orcamento, `gasto ${depois} passou do teto ${orcamento}`);
  });
});
