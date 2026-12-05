/**
 * AUDITORIA C e D: chamado e tempo real; entrega e exceções. API de verdade (HTTP + socket), banco
 * de TESTE, Expo falso no nível do fetch. Cada verificação grava o que viu em
 * auditoria/resultados/chamado-entrega.json (o teste não para no primeiro problema: registra).
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste } from '../test/helpers/banco.js';
import { montarAmbiente } from './ambiente.js';
import { conectarSocket, esperar } from './apoio.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const R = { verificacoes: [] };
/** Registra uma verificação: ok = comportamento esperado. */
const conferir = (item, nome, ok, visto) => R.verificacoes.push({ item, nome, ok: Boolean(ok), visto });

describe('AUDITORIA C/D: chamado, tempo real, entrega e exceções', { skip: semBancoDeTeste }, () => {
  let A;
  let plat;
  let prop;
  const cod = (r) => `${r.status}${r.corpo?.erro?.codigo ? ` ${r.corpo.erro.codigo}` : ''}`;

  before(async () => {
    A = await montarAmbiente({ entregadores: 0 });
    plat = A.lojas[0];
    prop = A.lojas[1];
    for (let i = 0; i < 3; i++) await A.novoEntregador({ socket: true, plataforma: i === 2 ? 'ios' : 'android' });
  });
  after(async () => {
    mkdirSync(path.join(PASTA, 'resultados'), { recursive: true });
    R.erros5xx = A.http.erros5xx;
    R.resumo = { total: R.verificacoes.length, falhas: R.verificacoes.filter((v) => !v.ok).map((v) => `${v.item}: ${v.nome}`) };
    writeFileSync(path.join(PASTA, 'resultados', 'chamado-entrega.json'), JSON.stringify(R, null, 2));
    await A?.encerrar();
  });
  beforeEach(async () => {
    A.relogio.agora = new Date('2026-12-11T12:00:00-03:00');
    await A.prisma.chamadoEntrega.updateMany({ where: { status: { not: 'ENCERRADO' } }, data: { status: 'ENCERRADO', encerradoEm: new Date() } });
    // Libera dinheiro pendente de testes anteriores.
    await A.prisma.chamadoEntrega.updateMany({ where: { dinheiroCentavos: { not: null }, dinheiroRecebidoEm: null, dinheiroLiberadoEm: null }, data: { dinheiroLiberadoEm: new Date(), dinheiroLiberadoPorId: (await A.prisma.usuario.findFirst({ where: { papel: 'ADMIN' } })).id } });
    for (const e of A.entregadores) await A.api('PUT', '/entregador/online', { token: e.token, corpo: { online: true } });
    await A.prisma.entregador.updateMany({ data: { recusasNoDia: 0, chamadoDisponivelDesde: null } });
    A.expo.envios.length = 0;
  });

  async function pronto(loja = plat, { bairro = 'Centro', pagamento = 'DINHEIRO' } = {}) {
    const cli = await A.novoCliente({ bairro });
    const r = await A.pedir(cli, loja, { pagamento });
    if (r.status !== 201) throw new Error(JSON.stringify(r.corpo));
    if (pagamento === 'PIX') await A.aprovarPix(r.corpo.pedido.id, loja);
    const p = await A.api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/pronto`, { token: loja.dono });
    return { id: r.corpo.pedido.id, cli, pronto: p };
  }
  const lista = (e) => A.api('GET', '/entregador/chamados', { token: e.token });

  // ───────── C ─────────

  test('C1 o chamado nasce só no Pronto e só em loja PLATAFORMA com entrega', async () => {
    const [e1] = A.entregadores;
    const cli = await A.novoCliente();
    const r = await A.pedir(cli, plat);
    const antes = (await lista(e1)).corpo.chamados.some((c) => c.pedidoId === r.corpo.pedido.id);
    conferir('C', 'antes do Pronto o pedido não aparece para o entregador', !antes, { antes });
    const p = await A.api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/pronto`, { token: plat.dono });
    const depois = (await lista(e1)).corpo.chamados.find((c) => c.pedidoId === r.corpo.pedido.id);
    conferir('C', 'depois do Pronto aparece, sem dados do cliente', p.status === 200 && depois && !('cliente' in depois) && !JSON.stringify(depois).includes(cli.cliente.telefone), { pronto: p.status, card: depois });
    const rp = await A.pedir(await A.novoCliente(), prop);
    const pp = await A.api('PATCH', `/equipe/pedidos/${rp.corpo.pedido.id}/pronto`, { token: prop.dono });
    conferir('C', 'loja com motoboy próprio: Pronto = 409 SEM_ENTREGADOR_TAAKI', cod(pp) === '409 SEM_ENTREGADOR_TAAKI', cod(pp));
    const rr = await A.pedir(await A.novoCliente(), plat, { pagamento: 'RETIRADA' });
    const pr = await A.api('PATCH', `/equipe/pedidos/${rr.corpo.pedido.id}/pronto`, { token: plat.dono });
    conferir('C', 'retirada em loja PLATAFORMA: Pronto = 409', cod(pr) === '409 SEM_ENTREGADOR_TAAKI', cod(pr));
  });

  test('C2 regra dos 10 minutos e agrupamento por bairro', async () => {
    const [e1, e2] = A.entregadores;
    const a = await pronto(plat, { bairro: 'Centro' });
    A.avancar(1);
    const b = await pronto(plat, { bairro: 'Vila Nova' });
    A.avancar(4); // A tem 5 min
    const cedo = (await lista(e2)).corpo.chamados.find((c) => c.pedidoId === b.id);
    conferir('C', 'com o mais antigo a 5 min, o mais novo pode ser aceito', cedo?.podeAceitar === true, cedo);
    A.avancar(6); // A tem 11 min (> 10)
    const tarde = await A.api('POST', `/entregador/chamados/${b.id}/aceitar`, { token: e2.token });
    conferir('C', 'mais antigo com mais de 10 min: aceitar o mais novo = 409 CHAMADO_MAIS_ANTIGO_PRIMEIRO', cod(tarde) === '409 CHAMADO_MAIS_ANTIGO_PRIMEIRO', cod(tarde));
    A.relogio.agora = new Date(A.relogio.agora.getTime() - 60_000); // A com exatamente 10 min
    const dez = (await lista(e2)).corpo.chamados.find((c) => c.pedidoId === b.id);
    conferir('C', 'exatamente 10 min ainda não bloqueia (estritamente mais de 10)', dez?.podeAceitar === true, { podeAceitar: dez?.podeAceitar, motivo: dez?.motivo });
    A.avancar(1);
    const ac = await A.api('POST', `/entregador/chamados/${a.id}/aceitar`, { token: e1.token });
    const c = await pronto(plat, { bairro: 'Vila Nova' });
    const outroBairro = await A.api('POST', `/entregador/chamados/${c.id}/aceitar`, { token: e1.token });
    conferir('C', 'com pedido aceito no Centro (sem Retirei): Vila Nova = 409 SO_MESMO_BAIRRO', ac.status === 200 && cod(outroBairro) === '409 SO_MESMO_BAIRRO', cod(outroBairro));
    const d = await pronto(plat, { bairro: 'Centro' });
    const mesmo = await A.api('POST', `/entregador/chamados/${d.id}/aceitar`, { token: e1.token });
    conferir('C', 'mesmo bairro (Centro) pode agrupar', mesmo.status === 200, cod(mesmo));
    await A.api('POST', `/entregador/chamados/${a.id}/retirei`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${d.id}/retirei`, { token: e1.token });
    const depoisRetirei = await A.api('POST', `/entregador/chamados/${c.id}/aceitar`, { token: e1.token });
    // b ainda está lá (mais antigo que c): o c pode ser bloqueado pela prioridade; aceita o b.
    const depoisRetireiB = depoisRetirei.status === 200 ? depoisRetirei : await A.api('POST', `/entregador/chamados/${b.id}/aceitar`, { token: e1.token });
    conferir('C', 'depois do Retirei o agrupamento deixa de valer (aceita outro bairro)', depoisRetireiB.status === 200, { c: cod(depoisRetirei), b: cod(depoisRetireiB) });
  });

  test('C3 recusa some só para quem recusou; todos recusam = reabre na hora com bônus (até o teto), alerta só na 1ª; 15 min = alerta', async () => {
    const [e1, e2, e3] = A.entregadores;
    const p = await pronto();
    await A.api('POST', `/entregador/chamados/${p.id}/recusar`, { token: e1.token });
    const v1 = (await lista(e1)).corpo.chamados.some((c) => c.pedidoId === p.id);
    const v2 = (await lista(e2)).corpo.chamados.some((c) => c.pedidoId === p.id);
    conferir('C', 'recusado some só para quem recusou', !v1 && v2, { e1: v1, e2: v2 });
    // Os outros online (só e1..e6 aqui, todos elegíveis) também recusam.
    const resto = A.entregadores.slice(1);
    const todosRecusam = async () => {
      for (const e of A.entregadores) await A.api('POST', `/entregador/chamados/${p.id}/recusar`, { token: e.token });
    };
    for (const e of resto) await A.api('POST', `/entregador/chamados/${p.id}/recusar`, { token: e.token });
    const c1 = await A.prisma.chamadoEntrega.findUnique({ where: { pedidoId: p.id } });
    const visiveis = await Promise.all(A.entregadores.map(async (e) => (await lista(e)).corpo.chamados.find((c) => c.pedidoId === p.id)));
    const alertas1 = await A.prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: p.id } });
    conferir('C', 'todos recusaram: reabre na hora, todos veem de novo com o bônus de R$ 0,50 no valor', c1.reaberturas === 1 && c1.bonusCentavos === 50 && visiveis.every((v) => v && v.bonusCentavos === 50), {
      reaberturas: c1.reaberturas,
      bonus: c1.bonusCentavos,
      valores: visiveis.map((v) => v?.valorEntregadorCentavos),
    });
    conferir('C', 'alerta CHAMADO_SEM_ACEITE na primeira reabertura', alertas1 === 1, alertas1);
    await todosRecusam();
    await todosRecusam();
    const c3 = await A.prisma.chamadoEntrega.findUnique({ where: { pedidoId: p.id } });
    const alertas3 = await A.prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: p.id } });
    conferir('C', 'reabre de novo até o teto de R$ 1,00 e continua reabrindo sem aumentar; alerta não repete', c3.reaberturas === 3 && c3.bonusCentavos === 100 && alertas3 === 1, { reaberturas: c3.reaberturas, bonus: c3.bonusCentavos, alertas3 });
    // Limite de recusas por dia: e3 já recusou 3 vezes hoje; com o limite em 3, a 4ª é 409.
    await A.prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { recusasPorDiaMax: 3 } });
    const limite = await A.api('POST', `/entregador/chamados/${p.id}/recusar`, { token: e3.token });
    await A.prisma.configuracaoPlataforma.update({ where: { id: 1 }, data: { recusasPorDiaMax: 5 } });
    R.todosRecusaram = { reaberturas: c3.reaberturas, bonus: c3.bonusCentavos, recusaAlemDoLimite: `${limite.status} ${limite.corpo?.erro?.codigo ?? ''}` };
    conferir('C', 'recusa além do limite do dia = 409 LIMITE_RECUSAS (recusa não deixa offline)', limite.status === 409 && limite.corpo.erro.codigo === 'LIMITE_RECUSAS', R.todosRecusaram);
    // Aceito e entregue: ganho com o bônus; a loja não paga o bônus.
    await A.api('POST', `/entregador/chamados/${p.id}/aceitar`, { token: e3.token });
    await A.api('POST', `/entregador/chamados/${p.id}/retirei`, { token: e3.token });
    await A.api('POST', `/entregador/chamados/${p.id}/entregue`, { token: e3.token });
    await A.api('PATCH', `/equipe/pedidos/${p.id}/finalizar`, { token: plat.dono, corpo: { formaPagamento: 'DINHEIRO' } });
    const ganho = await A.prisma.lancamentoEntregador.findFirst({ where: { pedidoId: p.id, tipo: 'GANHO' } });
    const ped = await A.prisma.pedido.findUnique({ where: { id: p.id }, include: { chamado: true } });
    const lancLoja = await A.prisma.lancamentoLoja.findMany({ where: { pedidoId: p.id } });
    const taxaCheia = ped.valorEntregadorCentavos + ped.valorPlataformaEntregaCentavos;
    R.ganhoComBonus = { ganho: ganho?.valorCentavos, taxaDoEntregador: ped.valorEntregadorCentavos, bancado: ped.chamado.taxaPagaPeloTaakiCentavos, lancamentosLoja: lancLoja.map((l) => `${l.tipo} ${l.valorCentavos}`) };
    conferir(
      'C',
      'ganho = taxa + R$ 1,00 de bônus (bancado pelo Taaki); a loja deve só a taxa',
      ganho?.valorCentavos === ped.valorEntregadorCentavos + 100 && ped.chamado.taxaPagaPeloTaakiCentavos === 100 && lancLoja.length === 1 && lancLoja[0].valorCentavos === taxaCheia,
      R.ganhoComBonus,
    );
    await A.prisma.entregador.updateMany({ data: { recusasNoDia: 0 } });

    const q = await pronto();
    A.avancar(14);
    await (await import('../src/services/chamado.service.js')).rodarRotina(A.relogio.agora);
    const aos14 = await A.prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: q.id } });
    A.avancar(1);
    await (await import('../src/services/chamado.service.js')).rodarRotina(A.relogio.agora);
    const aos15 = await A.prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: q.id } });
    conferir('C', 'alerta do tempo máximo: não aos 14 min, sim aos 15', aos14 === 0 && aos15 === 1, { aos14, aos15 });
    const estados = await A.prisma.entregador.findMany({ where: { usuarioId: { in: A.entregadores.map((e) => e.id) } }, select: { online: true, motivoOffline: true } });
    R.offlineAos15 = estados;
  });

  test('C4 socket: chamado novo chega aos 3; o aceite de um avisa os outros (com o tempo)', async () => {
    const [e1, e2, e3] = A.entregadores;
    for (const e of A.entregadores) e.s.eventos.length = 0;
    const t0 = Date.now();
    const p = await pronto();
    await esperar(150);
    const novos = A.entregadores.map((e) => e.s.eventos.find((x) => x.evento === 'chamados:mudou' && x.dados.pedidoId === p.id && x.dados.motivo === 'novo'));
    conferir('C', 'chamados:mudou {motivo:"novo"} chegou aos 3 entregadores', novos.every(Boolean), novos.map((n) => (n ? `${n.em - t0} ms` : 'não chegou')));
    const t1 = Date.now();
    await A.api('POST', `/entregador/chamados/${p.id}/aceitar`, { token: e1.token });
    await esperar(150);
    const aceitos = [e2, e3].map((e) => e.s.eventos.find((x) => x.evento === 'chamados:mudou' && x.dados.pedidoId === p.id && x.dados.motivo === 'aceito'));
    conferir('C', 'chamados:mudou {motivo:"aceito"} chegou aos outros 2', aceitos.every(Boolean), aceitos.map((n) => (n ? `${n.em - t1} ms` : 'não chegou')));
    R.nomesDosEventos = [...new Set(e2.s.eventos.map((x) => `${x.evento}${x.dados?.motivo ? `:${x.dados.motivo}` : ''}`))];
    R.payloadAceito = aceitos[0]?.dados;
  });

  test('C5 push: corpo exato e para quem vai (online, sem recusa, sem dinheiro pendente; refação só dele)', async () => {
    const [e1, e2, e3] = A.entregadores;
    // e3 offline; e2 com dinheiro pendente.
    await A.api('PUT', '/entregador/online', { token: e3.token, corpo: { online: false } });
    const din = await pronto();
    await A.api('POST', `/entregador/chamados/${din.id}/aceitar`, { token: e2.token });
    await A.api('POST', `/entregador/chamados/${din.id}/retirei`, { token: e2.token });
    await A.api('POST', `/entregador/chamados/${din.id}/entregue`, { token: e2.token });
    A.expo.envios.length = 0;
    const p = await pronto();
    const msgs = A.expo.mensagens().filter((m) => m.data?.tipo === 'chamado' && m.data.pedidoId === p.id);
    const para = msgs.map((m) => m.to);
    R.pushChamadoNovo = { para, exemplo: msgs[0], urlEcabecalhos: { url: A.expo.envios[0]?.url, headers: A.expo.envios[0]?.headers } };
    conferir('C', 'push do chamado novo vai para o online sem pendência (aparelho-1)', para.includes('ExponentPushToken[aparelho-1]'), para);
    conferir('C', 'push do chamado novo NÃO vai para o offline (aparelho-3)', !para.includes('ExponentPushToken[aparelho-3]'), para);
    conferir('C', 'push do chamado novo NÃO vai para quem está com dinheiro pendente (aparelho-2)', !para.includes('ExponentPushToken[aparelho-2]'), para);
    const listaE2 = (await lista(e2)).corpo.chamados.find((c) => c.pedidoId === p.id);
    R.dinheiroPendenteNaLista = listaE2 && { podeAceitar: listaE2.podeAceitar, motivo: listaE2.motivo };
    // Todos os online "livres" recusam: o com dinheiro pendente não recusa (nem pode aceitar).
    const antes = await A.prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: p.id } });
    await A.api('POST', `/entregador/chamados/${p.id}/recusar`, { token: e1.token });
    const depois = await A.prisma.alertaPlataforma.count({ where: { tipo: 'CHAMADO_SEM_ACEITE', pedidoId: p.id } });
    const reaberto = await A.prisma.chamadoEntrega.findUnique({ where: { pedidoId: p.id } });
    conferir('C', 'único livre recusou (o outro online está com dinheiro pendente): reabre na hora com o alerta', depois === antes + 1 && reaberto.reaberturas === 1, { antes, depois, reaberturas: reaberto.reaberturas });
    // Aceito por alguém: remoção (só dados) vai para os outros Android.
    await A.api('PATCH', `/equipe/pedidos/${din.id}/finalizar`, { token: plat.dono, corpo: { formaPagamento: 'DINHEIRO' } });
    await A.api('PUT', '/entregador/online', { token: e3.token, corpo: { online: true } });
    const q = await pronto();
    A.expo.envios.length = 0;
    await A.api('POST', `/entregador/chamados/${q.id}/aceitar`, { token: e1.token });
    const rem = A.expo.mensagens().filter((m) => m.data?.tipo === 'chamado-removido');
    R.pushRemocao = { para: rem.map((m) => m.to), exemplo: rem[0] };
    conferir('C', 'remoção só de dados para os outros Android (não para quem aceitou, não para iPhone)', rem.length > 0 && rem.every((m) => m.to !== 'ExponentPushToken[aparelho-1]' && m.to !== 'ExponentPushToken[aparelho-3]' && !m.title), R.pushRemocao);
    // Refação: só o entregador dele.
    await A.api('POST', `/entregador/chamados/${q.id}/retirei`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${q.id}/perdi`, { token: e1.token });
    A.expo.envios.length = 0;
    await A.api('PATCH', `/equipe/pedidos/${q.id}/pronto`, { token: plat.dono });
    const ref = A.expo.mensagens();
    R.pushRefacao = ref;
    conferir('C', 'refação pronta: push só para o entregador dele, no canal de alarme', ref.length === 1 && ref[0].to === 'ExponentPushToken[aparelho-1]' && ref[0].channelId === 'chamados', ref.map((m) => m.to));
    await A.api('PATCH', `/equipe/pedidos/${q.id}/pronto`, { token: plat.dono });
    conferir('C', 'refação pronta repetida não toca de novo', A.expo.mensagens().length === 1, A.expo.mensagens().length);
    // Cancelamento avisa o entregador: canal do push.
    A.expo.envios.length = 0;
    await A.api('PATCH', `/equipe/pedidos/${q.id}/cancelar`, { token: plat.dono });
    await esperar(100);
    const canc = A.expo.mensagens().find((m) => m.data?.tipo === 'pedido-cancelado');
    R.pushCancelado = canc;
    conferir('C', 'push "Pedido cancelado" (sem alarme) não usa o canal de alarme do Android', canc && canc.channelId !== 'chamados', canc);
  });

  test('C6 sem entregadores disponíveis: app e site bloqueiam, retirada passa, PDV lança', async () => {
    for (const e of A.entregadores) await A.api('PUT', '/entregador/online', { token: e.token, corpo: { online: false } });
    const cli = await A.novoCliente();
    const app = await A.pedir(cli, plat);
    conferir('C', 'app: 422 SEM_ENTREGADORES', cod(app) === '422 SEM_ENTREGADORES', cod(app));
    const pvSite = await A.api('POST', '/cliente/pedidos/previa', { token: cli.token, corpo: { itens: [{ produtoId: plat.produtos[0].id, quantidade: 1 }], enderecoId: cli.endereco.id, origem: 'SITE', lojaSlug: plat.slug } });
    const site = await A.api('POST', '/cliente/pedidos', { token: cli.token, corpo: { itens: [{ produtoId: plat.produtos[0].id, quantidade: 1 }], enderecoId: cli.endereco.id, origem: 'SITE', lojaSlug: plat.slug, formaPagamento: 'DINHEIRO', totalEsperadoCentavos: pvSite.corpo?.previa?.totalCentavos ?? 3000 } });
    conferir('C', 'site: 422 SEM_ENTREGADORES', cod(site) === '422 SEM_ENTREGADORES', { previa: cod(pvSite), site: cod(site) });
    const ret = await A.pedir(cli, plat, { pagamento: 'RETIRADA' });
    conferir('C', 'retirada passa', ret.status === 201, cod(ret));
    const pdv = await A.api('POST', '/equipe/pedidos', { token: plat.dono, corpo: { clienteId: cli.cliente.id, enderecoId: cli.endereco.id, itens: [{ produtoId: plat.produtos[0].id, quantidade: 1 }], formaPagamento: 'DINHEIRO' } });
    conferir('C', 'PDV lança mesmo sem entregadores', pdv.status === 201, cod(pdv));
    const cfg = await A.api('GET', `/publico/lojas/${plat.slug}/config`);
    conferir('C', '/publico/lojas/:slug/config diz entregadoresDisponiveis: false', cfg.corpo?.entregadoresDisponiveis === false || cfg.corpo?.config?.entregadoresDisponiveis === false, cfg.corpo?.entregadoresDisponiveis ?? cfg.corpo?.config?.entregadoresDisponiveis);
    // Só um online, e com dinheiro pendente: também não conta.
    const [e1] = A.entregadores;
    await A.api('PUT', '/entregador/online', { token: e1.token, corpo: { online: true } });
    const p = await pronto();
    await A.api('POST', `/entregador/chamados/${p.id}/aceitar`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${p.id}/retirei`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${p.id}/entregue`, { token: e1.token });
    const comPendente = await A.pedir(await A.novoCliente(), plat);
    conferir('C', 'único online com dinheiro pendente: app = 422 SEM_ENTREGADORES', cod(comPendente) === '422 SEM_ENTREGADORES', cod(comPendente));
  });

  // ───────── D ─────────

  test('D1 Retirei, Cheguei, Entregue (pago e dinheiro), dinheiro pendente, baixa e liberação pelo ADMIN', async () => {
    const [e1, e2] = A.entregadores;
    const pix = await pronto(plat, { pagamento: 'PIX' });
    const ac = await A.api('POST', `/entregador/chamados/${pix.id}/aceitar`, { token: e1.token });
    conferir('D', 'aceito: o entregador recebe nome, telefone e endereço do cliente', ac.status === 200 && ac.corpo.pedido.cliente.telefone === pix.cli.cliente.telefone, ac.corpo.pedido?.cliente);
    const semRetirei = await A.api('POST', `/entregador/chamados/${pix.id}/entregue`, { token: e1.token });
    conferir('D', 'Entregue antes do Retirei = 409 PASSO_INVALIDO', cod(semRetirei) === '409 PASSO_INVALIDO', cod(semRetirei));
    const fin = await A.api('PATCH', `/equipe/pedidos/${pix.id}/finalizar`, { token: plat.dono, corpo: {} });
    conferir('D', 'loja finalizar com entregador a caminho = 409 ENTREGA_EM_ANDAMENTO', cod(fin) === '409 ENTREGA_EM_ANDAMENTO', cod(fin));
    const saiu = await A.api('PATCH', `/equipe/pedidos/${pix.id}/status`, { token: plat.dono, corpo: { status: 'SAIU_ENTREGA' } });
    conferir('D', '"Saiu para entrega" no PDV com entregador do Taaki = 409 SAIU_PELO_ENTREGADOR', cod(saiu) === '409 SAIU_PELO_ENTREGADOR', cod(saiu));
    await A.api('POST', `/entregador/chamados/${pix.id}/retirei`, { token: e1.token });
    const status = await A.api('PATCH', `/equipe/pedidos/${pix.id}/status`, { token: plat.dono, corpo: { status: 'EM_PREPARO' } });
    conferir('D', 'alterar status depois do Retirei = 409 PEDIDO_COM_ENTREGADOR', cod(status) === '409 PEDIDO_COM_ENTREGADOR', cod(status));
    await A.api('POST', `/entregador/chamados/${pix.id}/cheguei`, { token: e1.token });
    const en = await A.api('POST', `/entregador/chamados/${pix.id}/entregue`, { token: e1.token });
    const bp = await A.prisma.pedido.findUnique({ where: { id: pix.id }, include: { chamado: true } });
    conferir('D', 'Pix: Entregue finaliza na hora, sem caixa, sem dinheiro pendente', en.status === 200 && bp.status === 'FINALIZADO' && bp.caixaId == null && bp.chamado.dinheiroCentavos == null, { status: bp.status, caixaId: bp.caixaId });

    const din = await pronto();
    await A.api('POST', `/entregador/chamados/${din.id}/aceitar`, { token: e2.token });
    await A.api('POST', `/entregador/chamados/${din.id}/retirei`, { token: e2.token });
    const enD = await A.api('POST', `/entregador/chamados/${din.id}/entregue`, { token: e2.token });
    const outro = await pronto();
    const bloqueado = await A.api('POST', `/entregador/chamados/${outro.id}/aceitar`, { token: e2.token });
    conferir('D', 'dinheiro pendente: aceite de outro pedido = 409 DINHEIRO_PENDENTE', enD.corpo?.pedido?.dinheiroPendente === true && cod(bloqueado) === '409 DINHEIRO_PENDENTE', { pendente: enD.corpo?.pedido?.dinheiroPendente, aceite: cod(bloqueado) });
    const cancelaLoja = await A.api('PATCH', `/equipe/pedidos/${din.id}/cancelar`, { token: plat.dono });
    conferir('D', 'loja não cancela com o dinheiro com o entregador: 409 DINHEIRO_COM_ENTREGADOR', cod(cancelaLoja) === '409 DINHEIRO_COM_ENTREGADOR', cod(cancelaLoja));
    const lib = await A.api('POST', `/plataforma/entregas/${din.id}/liberar-dinheiro`, { token: A.tk.admin });
    const aceitaDepois = await A.api('POST', `/entregador/chamados/${outro.id}/aceitar`, { token: e2.token });
    const aberto = await A.prisma.pedido.findUnique({ where: { id: din.id } });
    conferir('D', 'ADMIN libera: entregador volta a aceitar; o pedido continua aberto até a baixa', lib.status === 200 && aceitaDepois.status === 200 && aberto.status !== 'FINALIZADO', { lib: cod(lib), aceite: cod(aceitaDepois), status: aberto.status });
    const baixa = await A.api('PATCH', `/equipe/pedidos/${din.id}/finalizar`, { token: plat.dono, corpo: { formaPagamento: 'DINHEIRO' } });
    const lanc = await A.prisma.lancamentoLoja.findMany({ where: { pedidoId: din.id } });
    conferir('D', 'baixa no PDV finaliza e lança TAXA_ENTREGA_DINHEIRO (taxa cheia) para a loja', baixa.status === 200 && lanc.length === 1 && lanc[0].tipo === 'TAXA_ENTREGA_DINHEIRO' && lanc[0].valorCentavos === 600, lanc.map((l) => `${l.tipo} ${l.valorCentavos}`));
    await A.api('PATCH', `/equipe/pedidos/${outro.id}/cancelar`, { token: plat.dono });
  });

  test('D2 cliente não atendeu: tempo mínimo, online finaliza sem estorno, dinheiro cancela, taxa bancada, marca pelo telefone', async () => {
    const [e1] = A.entregadores;
    const din = await pronto();
    await A.api('POST', `/entregador/chamados/${din.id}/aceitar`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${din.id}/retirei`, { token: e1.token });
    const devCedo = await A.api('PATCH', `/equipe/pedidos/${din.id}/devolvido`, { token: plat.dono });
    conferir('D', 'devolvido antes do entregador marcar = 409 ENTREGADOR_NAO_MARCOU', cod(devCedo) === '409 ENTREGADOR_NAO_MARCOU', cod(devCedo));
    await A.api('POST', `/entregador/chamados/${din.id}/cheguei`, { token: e1.token });
    A.avancar(4);
    const cedo = await A.api('POST', `/entregador/chamados/${din.id}/nao-atendeu`, { token: e1.token });
    conferir('D', 'não atendeu aos 4 min = 409 AINDA_NAO_PODE com os segundos', cod(cedo) === '409 AINDA_NAO_PODE' && cedo.corpo.erro.detalhes.segundos === 60, cedo.corpo?.erro);
    A.avancar(1);
    const na = await A.api('POST', `/entregador/chamados/${din.id}/nao-atendeu`, { token: e1.token });
    const dev = await A.api('PATCH', `/equipe/pedidos/${din.id}/devolvido`, { token: plat.dono });
    const bp = await A.prisma.pedido.findUnique({ where: { id: din.id }, include: { chamado: true } });
    const ganho = await A.prisma.lancamentoEntregador.findMany({ where: { pedidoId: din.id } });
    const lojaL = await A.prisma.lancamentoLoja.findMany({ where: { pedidoId: din.id } });
    const cli = await A.prisma.cliente.findUnique({ where: { id: din.cli.cliente.id } });
    conferir('D', 'dinheiro: CANCELADO, ganho da taxa (bancado pelo Taaki), a loja não deve, cliente marcado', na.status === 200 && dev.status === 200 && bp.status === 'CANCELADO' && bp.chamado.taxaPagaPeloTaakiCentavos === 600 && ganho.length === 1 && ganho[0].valorCentavos === 600 && lojaL.length === 0 && cli.somenteOnline, { status: bp.status, bancado: bp.chamado.taxaPagaPeloTaakiCentavos, ganho: ganho.map((g) => g.valorCentavos), loja: lojaL.length, marcado: cli.somenteOnline });
    // A marca pelo telefone: outra conta que verificar o mesmo número herda.
    const outra = await A.novoCliente({ telefone: din.cli.cliente.telefone, verificado: false });
    await A.prisma.cliente.update({ where: { id: din.cli.cliente.id }, data: { telefoneVerificado: false, telefoneVerificadoEm: null } });
    await A.prisma.cliente.update({ where: { id: outra.cliente.id }, data: { telefoneVerificado: true, telefoneVerificadoEm: new Date() } });
    const tenta = await A.pedir(outra, plat);
    conferir('D', 'outra conta com o mesmo número verificado: pagar na entrega = 422 SOMENTE_PAGAMENTO_ONLINE', cod(tenta) === '422 SOMENTE_PAGAMENTO_ONLINE', cod(tenta));
    const desm = await A.api('POST', `/plataforma/clientes/${din.cli.cliente.id}/desmarcar`, { token: A.tk.admin });
    const tenta2 = await A.pedir(outra, plat);
    R.desmarcarContaOriginal = { desmarcar: cod(desm), outraContaDepois: cod(tenta2) };
    conferir('D', '"Desmarcar" da conta original desmarca também o número (a outra conta volta a pagar na entrega)', tenta2.status === 201, R.desmarcarContaOriginal);

    // Pago online: finaliza sem estorno.
    const pix = await pronto(plat, { pagamento: 'PIX' });
    await A.api('POST', `/entregador/chamados/${pix.id}/aceitar`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${pix.id}/retirei`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${pix.id}/cheguei`, { token: e1.token });
    A.avancar(5);
    await A.api('POST', `/entregador/chamados/${pix.id}/nao-atendeu`, { token: e1.token });
    const refundsAntes = A.mp.chamadas.filter((c) => c.url.includes('/refunds')).length;
    const devPix = await A.api('PATCH', `/equipe/pedidos/${pix.id}/devolvido`, { token: plat.dono });
    const bpix = await A.prisma.pedido.findUnique({ where: { id: pix.id } });
    conferir('D', 'pago online: devolvido = FINALIZADO sem estorno no Mercado Pago', devPix.status === 200 && bpix.status === 'FINALIZADO' && A.mp.chamadas.filter((c) => c.url.includes('/refunds')).length === refundsAntes, { status: bpix.status });
  });

  test('D3 cancelamento: até o Pronto o cliente cancela; depois 409; a caminho: aviso e ganho antes/depois do Retirei', async () => {
    const [e1, e2] = A.entregadores;
    const cli = await A.novoCliente();
    const r = await A.pedir(cli, plat);
    const c1 = await A.api('POST', `/cliente/pedidos/${r.corpo.pedido.id}/cancelar`, { token: cli.token });
    conferir('D', 'cliente cancela pedido em dinheiro antes do Pronto', c1.status === 200, cod(c1));
    const p = await pronto();
    const c2 = await A.api('POST', `/cliente/pedidos/${p.id}/cancelar`, { token: p.cli.token });
    conferir('D', 'depois do Pronto: 409 PEDIDO_PRONTO', cod(c2) === '409 PEDIDO_PRONTO', cod(c2));
    // A loja cancela antes do Retirei: ganho zero, aviso "não precisa ir à loja".
    await A.api('POST', `/entregador/chamados/${p.id}/aceitar`, { token: e1.token });
    e1.s.eventos.length = 0;
    A.expo.envios.length = 0;
    await A.api('PATCH', `/equipe/pedidos/${p.id}/cancelar`, { token: plat.dono });
    await esperar(150);
    const aviso = e1.s.eventos.find((x) => x.evento === 'entrega:cancelada');
    const g1 = await A.prisma.lancamentoEntregador.count({ where: { pedidoId: p.id } });
    const oc1 = await A.prisma.ocorrenciaEntrega.findFirst({ where: { pedidoId: p.id } });
    conferir('D', 'loja cancela antes do Retirei: aviso no socket e push, ganho zero, ocorrência', aviso && /não precisa ir à loja/.test(aviso.dados.mensagem) && g1 === 0 && oc1?.tipo === 'CANCELADO_APOS_ACEITE' && A.expo.mensagens().some((m) => m.data?.tipo === 'pedido-cancelado'), { aviso: aviso?.dados?.mensagem, ganhos: g1, ocorrencia: oc1?.tipo });
    const q = await pronto();
    await A.api('POST', `/entregador/chamados/${q.id}/aceitar`, { token: e2.token });
    await A.api('POST', `/entregador/chamados/${q.id}/retirei`, { token: e2.token });
    e2.s.eventos.length = 0;
    await A.api('PATCH', `/equipe/pedidos/${q.id}/cancelar`, { token: plat.dono });
    await esperar(150);
    const aviso2 = e2.s.eventos.find((x) => x.evento === 'entrega:cancelada');
    const g2 = await A.prisma.lancamentoEntregador.findMany({ where: { pedidoId: q.id } });
    const ch2 = await A.prisma.chamadoEntrega.findUnique({ where: { pedidoId: q.id } });
    conferir('D', 'loja cancela depois do Retirei: "Devolva o pedido à loja", ganho da taxa bancado pelo Taaki', aviso2 && /Devolva/.test(aviso2.dados.mensagem) && g2.length === 1 && g2[0].valorCentavos === 600 && ch2.taxaPagaPeloTaakiCentavos === 600, { aviso: aviso2?.dados?.mensagem, ganho: g2.map((g) => g.valorCentavos), bancado: ch2.taxaPagaPeloTaakiCentavos });
    // Pix pago: cliente cancela antes do aceite = estorno no Mercado Pago (corpo conferido).
    const cliPix = await A.novoCliente();
    const rp = await A.pedir(cliPix, plat, { pagamento: 'PIX' });
    await A.aprovarPix(rp.corpo.pedido.id, plat);
    const n = A.mp.chamadas.length;
    const cp = await A.api('POST', `/cliente/pedidos/${rp.corpo.pedido.id}/cancelar`, { token: cliPix.token });
    const refund = A.mp.chamadas.slice(n).find((c) => c.url.includes('/refunds'));
    R.estornoEnviado = refund;
    conferir('D', 'Pix pago cancelado pelo cliente antes do aceite: estorno total no Mercado Pago com chave de idempotência', cp.status === 200 && refund && refund.metodo === 'POST' && refund.headers['x-idempotency-key'] && JSON.stringify(refund.corpo) === '{}', { status: cod(cp), refund });
  });

  test('D4 pedido perdido: desconto, crédito da loja, comanda REFAÇÃO, mesmo entregador; ADMIN finaliza; ADMIN cancela com dinheiro', async () => {
    const [e1, e2, e3] = A.entregadores;
    const p = await pronto();
    await A.api('POST', `/entregador/chamados/${p.id}/aceitar`, { token: e1.token });
    const perdiCedo = await A.api('POST', `/entregador/chamados/${p.id}/perdi`, { token: e1.token });
    conferir('D', 'Perdi antes do Retirei = 409', perdiCedo.status === 409, cod(perdiCedo));
    await A.api('POST', `/entregador/chamados/${p.id}/retirei`, { token: e1.token });
    const pd = await A.api('POST', `/entregador/chamados/${p.id}/perdi`, { token: e1.token });
    const perda = await A.prisma.lancamentoEntregador.findFirst({ where: { pedidoId: p.id, tipo: 'PERDA' } });
    const cred = await A.prisma.lancamentoLoja.findFirst({ where: { pedidoId: p.id, tipo: 'CREDITO_PERDA_ENTREGA' } });
    const trab = await A.prisma.trabalhoImpressao.findMany({ where: { pedidoId: p.id, refacao: true } });
    const ped = await A.prisma.pedido.findUnique({ where: { id: p.id }, include: { chamado: true } });
    conferir('D', 'Perdi: PERDA = subtotal − desconto, crédito igual da loja, REFAÇÃO na fila, pedido em preparo preso ao mesmo entregador', pd.status === 200 && perda?.valorCentavos === -2390 && cred?.valorCentavos === -2390 && trab.length >= 1 && ped.status === 'EM_PREPARO' && ped.chamado.entregadorId === e1.id, { perda: perda?.valorCentavos, credito: cred?.valorCentavos, refacao: trab.length, status: ped.status });
    const outroPega = await A.api('POST', `/entregador/chamados/${p.id}/aceitar`, { token: e2.token });
    conferir('D', 'outro entregador não pega o pedido refeito', outroPega.status !== 200, cod(outroPega));
    await A.api('PATCH', `/equipe/pedidos/${p.id}/pronto`, { token: plat.dono });
    await A.api('POST', `/entregador/chamados/${p.id}/retirei`, { token: e1.token });
    // ADMIN finaliza pelo entregador (celular sem bateria): em dinheiro, a baixa no nome do ADMIN.
    const adm = await A.api('POST', `/plataforma/entregas/${p.id}/finalizar`, { token: A.tk.admin });
    const fim = await A.prisma.pedido.findUnique({ where: { id: p.id }, include: { chamado: true } });
    conferir('D', 'ADMIN finaliza: Entregue e baixa registrados, pedido FINALIZADO', adm.status === 200 && fim.status === 'FINALIZADO' && fim.chamado.entregueEm && fim.chamado.dinheiroRecebidoEm, { status: cod(adm), pedido: fim.status });
    // ADMIN cancela pelo PDV (X-Loja) com o dinheiro com o entregador: ocorrência CANCELADO_COM_DINHEIRO.
    const d = await pronto();
    await A.api('POST', `/entregador/chamados/${d.id}/aceitar`, { token: e3.token });
    await A.api('POST', `/entregador/chamados/${d.id}/retirei`, { token: e3.token });
    await A.api('POST', `/entregador/chamados/${d.id}/entregue`, { token: e3.token });
    const admCancela = await A.api('PATCH', `/equipe/pedidos/${d.id}/cancelar`, { token: A.tk.admin, headers: { 'x-loja': plat.slug } });
    const oc = await A.prisma.ocorrenciaEntrega.findFirst({ where: { pedidoId: d.id } });
    const ganho = await A.prisma.lancamentoEntregador.findMany({ where: { pedidoId: d.id } });
    const ch = await A.prisma.chamadoEntrega.findUnique({ where: { pedidoId: d.id } });
    conferir('D', 'ADMIN cancela com o dinheiro com o entregador: CANCELADO_COM_DINHEIRO, ganho fica, Taaki banca', admCancela.status === 200 && oc?.tipo === 'CANCELADO_COM_DINHEIRO' && ganho.length === 1 && ch.taxaPagaPeloTaakiCentavos === 600, { status: cod(admCancela), ocorrencia: oc?.tipo, ganho: ganho.map((g) => g.valorCentavos) });
    const pendente = (await lista(e3)).corpo;
    R.dinheiroPendenteDepoisDoCancelamento = { dinheiroPendente: pendente.dinheiroPendente, aceitos: pendente.aceitos.map((a) => a.pedidoId) };
    conferir('D', 'depois do cancelamento pelo ADMIN o entregador não fica bloqueado para sempre por "dinheiro pendente"', !pendente.dinheiroPendente, R.dinheiroPendenteDepoisDoCancelamento);
  });
});
