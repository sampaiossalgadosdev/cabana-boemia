/**
 * AUDITORIA H: tentativas de acesso indevido com o token de cada papel (entregador, cliente, dono,
 * atendente, ADMIN), entregador desativado com token antigo, socket do entregador sem eventos da
 * equipe, webhook sem assinatura e o log de acesso (morgan) com dados pessoais na URL.
 * Resultado: auditoria/resultados/seguranca.json
 */
import { test, describe, before, after } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste } from '../test/helpers/banco.js';
import { montarAmbiente } from './ambiente.js';
import { conectarSocket, esperar } from './apoio.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const R = { tentativas: [] };

describe('AUDITORIA H: segurança e permissões', { skip: semBancoDeTeste }, () => {
  let A;
  let la;
  let lb;
  const cod = (r) => `${r.status}${r.corpo?.erro?.codigo ? ` ${r.corpo.erro.codigo}` : ''}`;
  async function tentar(quem, oque, metodo, rota, { token, corpo, headers, esperado, vazou }) {
    const r = await A.api(metodo, rota, { token, corpo, headers });
    const bloqueado = esperado.some((e) => cod(r).startsWith(e));
    const texto = JSON.stringify(r.corpo ?? '');
    const vazamento = vazou ? vazou.filter((v) => v && texto.includes(v)) : [];
    R.tentativas.push({ quem, oque, rota: `${metodo} ${rota}`, resultado: cod(r), bloqueado: bloqueado && !vazamento.length, vazamento });
    return r;
  }

  before(async () => {
    A = await montarAmbiente({ lojas: [{ slug: 'loja-a', modo: 'PLATAFORMA', online: true }, { slug: 'loja-b', modo: 'PLATAFORMA', online: true }], entregadores: 2 });
    la = A.lojas[0];
    lb = A.lojas[1];
  });
  after(async () => {
    mkdirSync(path.join(PASTA, 'resultados'), { recursive: true });
    R.erros5xx = A.http.erros5xx;
    R.resumo = { total: R.tentativas.length, naoBloqueadas: R.tentativas.filter((t) => !t.bloqueado) };
    writeFileSync(path.join(PASTA, 'resultados', 'seguranca.json'), JSON.stringify(R, null, 2));
    await A?.encerrar();
  });

  test('H tentativas', { timeout: 300_000 }, async () => {
    const [e1, e2] = A.entregadores;
    const ca = await A.novoCliente();
    const cb = await A.novoCliente();
    // Pedido de cliente B na loja B, pronto, aceito pelo entregador 2.
    const pb = await A.pedir(cb, lb);
    const idB = pb.corpo.pedido.id;
    await A.api('PATCH', `/equipe/pedidos/${idB}/pronto`, { token: lb.dono });
    // Antes do aceite: o card não tem dados do cliente.
    const lista = await A.api('GET', '/entregador/chamados', { token: e1.token });
    const card = lista.corpo.chamados.find((c) => c.pedidoId === idB);
    R.tentativas.push({ quem: 'entregador 1', oque: 'ver dados do cliente antes do aceite (lista)', rota: 'GET /entregador/chamados', resultado: '200', bloqueado: !JSON.stringify(card).includes(cb.cliente.telefone) && !JSON.stringify(card).includes(cb.cliente.nome) && !JSON.stringify(card).includes('Rua'), vazamento: [] });
    await A.api('POST', `/entregador/chamados/${idB}/aceitar`, { token: e2.token });
    const dadosB = [cb.cliente.telefone, cb.cliente.nome];
    for (const p of ['retirei', 'cheguei', 'entregue', 'perdi', 'nao-atendeu']) {
      await tentar('entregador 1', `passo "${p}" no pedido do entregador 2`, 'POST', `/entregador/chamados/${idB}/${p}`, { token: e1.token, esperado: ['404'], vazou: dadosB });
    }
    await tentar('entregador 1', 'aceitar o pedido já aceito pelo entregador 2', 'POST', `/entregador/chamados/${idB}/aceitar`, { token: e1.token, esperado: ['409'], vazou: dadosB });
    await tentar('entregador 1', 'recusar o pedido do entregador 2', 'POST', `/entregador/chamados/${idB}/recusar`, { token: e1.token, esperado: ['409', '404'], vazou: dadosB });
    for (const [m, r] of [['GET', '/equipe/pedidos'], ['GET', `/equipe/pedidos/${idB}/destinos-impressao`], ['PATCH', `/equipe/pedidos/${idB}/finalizar`], ['GET', '/retaguarda/config'], ['GET', '/plataforma/entregadores'], ['GET', '/plataforma/pagamentos-entregadores'], ['GET', '/plataforma/clientes?busca=4399'], ['POST', `/plataforma/entregas/${idB}/finalizar`]]) {
      await tentar('entregador 1', 'rota da equipe/ADMIN', m, r, { token: e1.token, esperado: ['403', '401'], corpo: m === 'GET' ? undefined : {} });
    }
    await tentar('entregador 1', 'rota do cliente com token de entregador', 'GET', '/cliente/me', { token: e1.token, esperado: ['401'] });

    // Cliente A sobre o pedido do cliente B.
    await tentar('cliente A', 'situação do pagamento do pedido de B', 'GET', `/cliente/pedidos/${idB}/pagamento`, { token: ca.token, esperado: ['404'], vazou: dadosB });
    await tentar('cliente A', 'cancelar o pedido de B', 'POST', `/cliente/pedidos/${idB}/cancelar`, { token: ca.token, esperado: ['404'] });
    await tentar('cliente A', 'desistir do pagamento de B', 'POST', `/cliente/pedidos/${idB}/desistir-pagamento`, { token: ca.token, esperado: ['404', '409'] });
    const hist = await A.api('GET', '/cliente/pedidos', { token: ca.token });
    R.tentativas.push({ quem: 'cliente A', oque: 'histórico não mostra o pedido de B', rota: 'GET /cliente/pedidos', resultado: cod(hist), bloqueado: !hist.corpo.pedidos.some((p) => p.id === idB), vazamento: [] });
    await tentar('cliente A', 'endereço de B no PUT', 'PUT', `/cliente/enderecos/${cb.endereco.id}`, { token: ca.token, corpo: { rua: 'X', numero: '1', bairroId: A.bairros.Centro.id, complemento: 'xx', referencia: 'yy' }, esperado: ['404'] });
    await tentar('cliente A', 'rota do entregador', 'GET', '/entregador/chamados', { token: ca.token, esperado: ['401', '403'] });
    await tentar('cliente A', 'rota da equipe', 'GET', '/equipe/pedidos', { token: ca.token, esperado: ['401', '403'] });

    // Dono da loja A sobre a loja B.
    for (const [m, r, c] of [['PATCH', `/equipe/pedidos/${idB}/pronto`], ['PATCH', `/equipe/pedidos/${idB}/finalizar`, { formaPagamento: 'DINHEIRO' }], ['PATCH', `/equipe/pedidos/${idB}/cancelar`], ['PATCH', `/equipe/pedidos/${idB}/devolvido`], ['PATCH', `/equipe/pedidos/${idB}/status`, { status: 'EM_PREPARO' }], ['POST', `/equipe/pedidos/${idB}/reimprimir`]]) {
      await tentar('dono A', 'mexer em pedido da loja B', m, r, { token: la.dono, corpo: c ?? (m === 'GET' ? undefined : {}), esperado: ['404'] });
    }
    await tentar('dono A', 'X-Loja da loja B', 'GET', '/equipe/pedidos', { token: la.dono, headers: { 'x-loja': lb.slug }, esperado: ['403'] });
    const bairroB = await A.api('GET', '/retaguarda/bairros', { token: la.dono });
    R.bairrosDoDonoA = cod(bairroB);
    await tentar('dono A', 'alterar a tabela de bairros do Taaki', 'PUT', `/plataforma/bairros-taaki/${A.bairros.Centro.id}`, { token: la.dono, corpo: { taxaCentavos: 1 }, esperado: ['403'] });
    for (const [m, r] of [['GET', '/plataforma/lojas'], ['GET', '/plataforma/entregadores'], ['POST', '/plataforma/entregadores'], ['GET', '/plataforma/configuracoes'], ['PUT', '/plataforma/configuracoes'], ['GET', '/plataforma/entregas/em-andamento'], ['GET', '/plataforma/pagamentos-entregadores'], ['GET', '/plataforma/cupom-lancamento'], ['PUT', '/plataforma/cupom-lancamento'], ['GET', '/plataforma/clientes?busca=43'], ['GET', '/plataforma/financeiro'], ['GET', '/plataforma/alertas'], ['GET', '/plataforma/agora']]) {
      await tentar('dono A', 'tela da plataforma', m, r, { token: la.dono, corpo: m === 'GET' ? undefined : {}, esperado: ['403'] });
    }
    await tentar('atendente A', 'retaguarda (só dono)', 'GET', '/retaguarda/config', { token: la.atendente, esperado: ['403'] });
    await tentar('atendente A', 'plataforma', 'GET', '/plataforma/entregadores', { token: la.atendente, esperado: ['403'] });
    await tentar('ADMIN', 'equipe sem X-Loja', 'GET', '/equipe/pedidos', { token: A.tk.admin, esperado: ['400'] });

    // Entregador desativado com token antigo (HTTP e socket).
    const s = conectarSocket(A.origem, e1.token);
    await s.pronto;
    await A.api('POST', `/plataforma/entregadores/${e1.id}/desativar`, { token: A.tk.admin });
    await esperar(150);
    R.socketDesativadoCaiu = !s.socket.connected;
    R.tentativas.push({ quem: 'entregador desativado', oque: 'socket derrubado na hora', rota: 'socket', resultado: s.socket.connected ? 'conectado' : 'desconectado', bloqueado: !s.socket.connected, vazamento: [] });
    await tentar('entregador desativado', 'token antigo em /entregador/eu', 'GET', '/entregador/eu', { token: e1.token, esperado: ['401', '403'] });
    await tentar('entregador desativado', 'token antigo aceitando', 'POST', `/entregador/chamados/${idB}/aceitar`, { token: e1.token, esperado: ['401', '403'] });
    const relogin = await A.api('POST', '/auth/login', { corpo: { email: e1.email, senha: 'senha-do-entregador' } });
    R.tentativas.push({ quem: 'entregador desativado', oque: 'login de novo', rota: 'POST /auth/login', resultado: cod(relogin), bloqueado: relogin.status === 403, vazamento: [] });
    const s2 = conectarSocket(A.origem, e1.token);
    const recusado = await s2.pronto.then(() => false, () => true);
    R.tentativas.push({ quem: 'entregador desativado', oque: 'reconectar o socket com o token antigo', rota: 'socket', resultado: recusado ? 'recusado' : 'aceito', bloqueado: recusado, vazamento: [] });
    s.socket.close();
    s2.socket.close();

    // Socket do entregador não recebe eventos da equipe (pedido:novo com dados do cliente).
    const s3 = conectarSocket(A.origem, e2.token);
    await s3.pronto;
    await A.pedir(await A.novoCliente(), la);
    await esperar(150);
    const daEquipe = s3.eventos.filter((x) => x.evento.startsWith('pedido:') || x.evento.startsWith('impressao:'));
    R.tentativas.push({ quem: 'entregador 2', oque: 'socket recebe pedido:novo da loja', rota: 'socket', resultado: `${daEquipe.length} eventos da equipe`, bloqueado: daEquipe.length === 0, vazamento: [] });
    s3.socket.close();
    // Token de cliente no socket.
    const s4 = conectarSocket(A.origem, ca.token);
    const recusadoCliente = await s4.pronto.then(() => false, () => true);
    R.tentativas.push({ quem: 'cliente A', oque: 'socket com token de cliente', rota: 'socket', resultado: recusadoCliente ? 'recusado' : 'aceito', bloqueado: recusadoCliente, vazamento: [] });
    s4.socket.close();

    // Webhook sem assinatura / assinatura de outro segredo.
    await tentar('anônimo', 'webhook sem assinatura', 'POST', '/mercadopago/webhook?data.id=1&type=payment', { corpo: { type: 'payment', data: { id: '1' } }, esperado: ['401'] });
    await tentar('anônimo', 'webhook com assinatura falsa', 'POST', '/mercadopago/webhook?data.id=1&type=payment', { corpo: { type: 'payment', data: { id: '1' } }, headers: { 'x-signature': 'ts=1,v1=abc', 'x-request-id': 'x' }, esperado: ['401'] });
  });

  test('H log de acesso (morgan, produção) com dados pessoais na URL', async () => {
    const { criarApp } = await import('../src/app.js');
    const saidas = [];
    const escrever = process.stdout.write.bind(process.stdout);
    const ambienteAntes = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const app = criarApp({ log: true });
    const srv = http.createServer(app);
    await new Promise((res) => srv.listen(0, res));
    const base = `http://127.0.0.1:${srv.address().port}/api`;
    process.stdout.write = (chunk, ...resto) => {
      const t = String(chunk);
      if (t.includes('HTTP/1.1"')) {
        saidas.push(t);
        return true;
      }
      return escrever(chunk, ...resto);
    };
    try {
      await fetch(`${base}/equipe/clientes?busca=43999990001`, { headers: { authorization: `Bearer ${la.dono}` } });
      await fetch(`${base}/plataforma/clientes?busca=43999990001`, { headers: { authorization: `Bearer ${A.tk.admin}` } });
      await esperar(100);
    } finally {
      process.stdout.write = escrever;
      process.env.NODE_ENV = ambienteAntes;
      await new Promise((res) => srv.close(res));
    }
    const comTelefone = saidas.filter((l) => l.includes('43999990001'));
    R.logDeAcesso = { linhas: saidas.map((l) => l.replace(/\s+$/, '').slice(0, 220)), comTelefone: comTelefone.length };
    R.tentativas.push({ quem: 'log do Railway', oque: 'busca de cliente por telefone (PDV e ADMIN) escreve o telefone no log de acesso', rota: 'morgan combined', resultado: `${comTelefone.length} linhas com o telefone`, bloqueado: comTelefone.length === 0, vazamento: [] });
  });
});
