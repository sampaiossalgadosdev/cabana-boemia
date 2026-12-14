#!/usr/bin/env node
// Ataque 01: matriz de autorização completa.
//
//   node scripts/seguranca/ataques/01-matriz-autorizacao.mjs
//
// Pré-requisito: banco local com o seed falso recém-criado (node scripts/seguranca/seed-falso.mjs --resetar).
// O script MUDA o banco local (cria recursos de apoio e, se alguma rota deixar, altera dados de outra loja).
//
// 1. Extrai TODAS as rotas do Express (a pilha do app real).
// 2. Cria recursos de apoio em cada loja (comanda, item, recebimento, adicional, pizza, Agora, chamado aceito).
// 3. Testa cada rota com cada identidade: anônimo, cliente A e B, entregador A e B, garçom, atendente e
//    dono da loja A, dono da loja B e ADMIN. Com ids de OUTRA loja / OUTRO cliente / OUTRO entregador.
// 4. Variantes: X-Loja de outra loja (dono, atendente, garçom), ADMIN sem X-Loja e com X-Loja inexistente.
// 5. Grava rota por rota em docs/seguranca/resultados/01-matriz.json e um resumo em 01-matriz.txt.
//
// Classificação:
//   identidade sem permissão: 401/403 = ok; qualquer outro = ACHADO (2xx) ou SUSPEITO (4xx/5xx sem ser 401/403).
//   identidade com permissão + id de outro dono: 404/403 = ok; 2xx = ACHADO; 400 = INCONCLUSIVO (validação antes
//   da checagem de dono: refeito com corpo válido na segunda passada); 409/422/5xx = SUSPEITO (conferir à mão).
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, extrairRotas, salvar, prisma, LOJA_A, LOJA_B, LOJA_C } from './_comum.mjs';
import { CORPOS, CONSULTAS } from './_corpos-matriz.mjs';

const MUTANTES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAAABJRU5ErkJggg==', 'base64');

const servidor = await subirApi();
const { api } = servidor;
const { lojas, ids } = await entrarTodos(servidor);
const idA = lojas[LOJA_A];
const idB = lojas[LOJA_B];
const idC = lojas[LOJA_C];

async function ok(r, rotulo) {
  const res = await r;
  if (res.status >= 300) throw new Error(`apoio ${rotulo}: HTTP ${res.status} ${JSON.stringify(res.corpo).slice(0, 300)}`);
  return res.corpo;
}

// ───────── Recursos de apoio (cada loja com o seu) ─────────
async function apoioDaLoja(lojaId, token) {
  const r = {};
  const comanda = await ok(api('POST', '/equipe/comandas', { token, corpo: { nomeCliente: `Comanda apoio ${lojaId}` } }), 'comanda');
  r.comanda = comanda.comanda?.id ?? comanda.id;
  const produtos = await prisma.produto.findMany({ where: { lojaId }, orderBy: { id: 'asc' } });
  r.produto = produtos[0].id;
  const xFalso = produtos.find((p) => p.nome === 'X-Falso');
  const suco = produtos.find((p) => p.nome === 'Suco Falso');
  await ok(api('POST', `/equipe/comandas/${r.comanda}/itens`, { token, corpo: { produtoId: xFalso.id, quantidade: 1 } }), 'item');
  await ok(api('POST', `/equipe/comandas/${r.comanda}/itens`, { token, corpo: { produtoId: suco.id, quantidade: 1 } }), 'item2');
  const itens = await prisma.itemPedido.findMany({ where: { pedidoId: r.comanda }, orderBy: { id: 'asc' } });
  r.item = itens[0].id;
  r.item2 = itens[1].id;
  const receb = await ok(
    api('POST', `/equipe/comandas/${r.comanda}/recebimentos`, { token, corpo: { itemIds: [r.item2], parteIds: [], formaPagamento: 'PIX' } }),
    'recebimento',
  );
  r.recebimento = (await prisma.recebimento.findFirst({ where: { pedidoId: r.comanda }, orderBy: { id: 'desc' } })).id;
  void receb;
  const ad = await ok(api('POST', '/retaguarda/adicionais', { token, corpo: { nome: `Bacon apoio ${lojaId}`, precoCentavos: 300 } }), 'adicional');
  r.adicional = ad.adicional?.id ?? ad.id;
  const tam = await ok(api('POST', '/retaguarda/pizza/tamanhos', { token, corpo: { nome: `Broto apoio ${lojaId}`, precoCentavos: 3000, fatias: 4, maxSabores: 2, bordaPrecoCentavos: 500 } }), 'tamanho');
  r.tamanho = tam.tamanho?.id ?? tam.id;
  const borda = await ok(api('POST', '/retaguarda/pizza/bordas', { token, corpo: { nome: `Catupiry apoio ${lojaId}` } }), 'borda');
  r.borda = borda.borda?.id ?? borda.id;
  const ag = await api('POST', '/retaguarda/agora', { token, bruto: PNG_1x1, tipo: 'image/png' });
  r.agora = ag.corpo?.agora?.id ?? ag.corpo?.id ?? (await prisma.agora.findFirst({ where: { lojaId }, orderBy: { id: 'desc' } }))?.id;
  r.categoria = (await prisma.categoria.findFirst({ where: { lojaId }, orderBy: { id: 'asc' } })).id;
  await ok(api('GET', '/retaguarda/ilhas', { token }), 'ilhas'); // cria a ilha padrão se faltar
  r.ilha = (await prisma.ilhaImpressao.findFirst({ where: { lojaId } })).id;
  r.insumo = (await prisma.insumo.findFirst({ where: { lojaId } })).id;
  r.turno = (await prisma.turno.findFirst({ where: { lojaId } })).id;
  r.pedido = (await prisma.pedido.findFirst({ where: { lojaId, canal: { not: 'SALAO' } }, orderBy: { id: 'desc' } }))?.id;
  r.pedidoAberto = (await prisma.pedido.findFirst({ where: { lojaId, canal: { not: 'SALAO' }, status: { in: ['CONFIRMADO', 'EM_PREPARO', 'SAIU_ENTREGA', 'ABERTO'] } }, orderBy: { id: 'desc' } }))?.id ?? r.pedido;
  r.trabalho = (await prisma.trabalhoImpressao.findFirst({ where: { pedido: { lojaId } }, orderBy: { id: 'desc' } }))?.id;
  r.fechamento = (await prisma.fechamentoSemanal.findFirst({ where: { lojaId } }))?.id ?? 999999;
  r.usuario = (await prisma.usuario.findFirst({ where: { lojaId, papel: 'ATENDENTE' } })).id;
  r.bairro = (await prisma.areaEntrega.findFirst({ where: { lojaId } })).bairroId;
  return r;
}
const R = { [idA]: await apoioDaLoja(idA, ids.donoA.token), [idB]: await apoioDaLoja(idB, ids.donoB.token) };
const tokenC = (await api('POST', '/auth/login', { corpo: { email: `dono@${LOJA_C}.invalid`, senha: 'Dono-Falso-123' } })).corpo.accessToken;
R[idC] = await apoioDaLoja(idC, tokenC);

// Chamado aceito pelo entregador B (loja B tem um chamado DISPONIVEL do seed).
const chamadoDisp = await prisma.chamadoEntrega.findFirst({ where: { status: 'DISPONIVEL' } });
await ok(api('POST', `/entregador/chamados/${chamadoDisp.pedidoId}/aceitar`, { token: ids.entregadorB.token }), 'aceite B');
const chamadoDeB = chamadoDisp.pedidoId;
const chamadoDeA = (await prisma.chamadoEntrega.findFirst({ where: { entregadorId: ids.entregadorA.usuarioId } })).pedidoId;

// Clientes: c1 (A) nunca pediu na loja A (seg-propria); o cliente do balcão é da loja A.
const clienteA = await prisma.cliente.findUnique({ where: { id: ids.clienteA.clienteId }, include: { enderecos: true } });
const clienteB = await prisma.cliente.findUnique({ where: { id: ids.clienteB.clienteId }, include: { enderecos: true } });
const clienteBalcao = await prisma.cliente.findFirst({ where: { nome: 'Cliente Falso do Balcão' }, include: { enderecos: true } });
const pedidoDoClienteA = (await prisma.pedido.findFirst({ where: { clienteId: clienteA.id }, orderBy: { id: 'desc' } })).id;
const pedidoDoClienteB = (await prisma.pedido.findFirst({ where: { clienteId: clienteB.id }, orderBy: { id: 'desc' } })).id;

// Plataforma (só ADMIN): qualquer id existente serve.
const plat = {
  loja: idB,
  donoB: (await prisma.usuario.findFirst({ where: { lojaId: idB, papel: 'DONO' } })).id,
  anuncio: (await prisma.anuncio.findFirst()).id,
  alerta: (await prisma.alertaPlataforma.findFirst())?.id ?? 999999,
  entregador: ids.entregadorA.usuarioId,
  pagamento: (await prisma.pagamento.findFirst())?.id ?? 999999,
  pedidoOnline: (await prisma.pagamento.findFirst())?.pedidoId ?? R[idB].pedido,
  bairro: (await prisma.bairro.findFirst()).id,
  solicitacao: 999999,
  fechamentoEnt: (await prisma.fechamentoEntregador.findFirst())?.id ?? 999999,
};

// ───────── Política esperada ─────────
const PAPEIS = {
  anonimo: 'ANONIMO', clienteA: 'CLIENTE', clienteB: 'CLIENTE', entregadorA: 'ENTREGADOR', entregadorB: 'ENTREGADOR',
  garcomA: 'GARCOM', atendenteA: 'ATENDENTE', donoA: 'DONO', donoB: 'DONO', admin: 'ADMIN',
};
const PUBLICAS = [/^\/api\/health/, /^\/api\/publico\//, /^\/api\/mercadopago\//, /^\/api\/auth\/(login|refresh|logout)$/, /^\/api\/cliente\/auth\//];
function permitidos(metodo, caminho) {
  if (!caminho.startsWith('/api/')) return 'PUBLICA';
  if (PUBLICAS.some((re) => re.test(caminho))) return 'PUBLICA';
  if (caminho.startsWith('/api/auth/')) return ['DONO', 'ATENDENTE', 'GARCOM', 'ENTREGADOR', 'ADMIN'];
  if (caminho.startsWith('/api/usuarios')) return ['DONO', 'ADMIN'];
  if (caminho.startsWith('/api/cliente/')) return ['CLIENTE'];
  if (caminho.startsWith('/api/equipe/impressoras/') && metodo === 'PUT') return ['DONO', 'ADMIN'];
  if (caminho.startsWith('/api/equipe/')) return ['DONO', 'ATENDENTE', 'ADMIN'];
  if (caminho.startsWith('/api/garcom/')) return ['GARCOM', 'DONO', 'ATENDENTE'];
  if (caminho.startsWith('/api/retaguarda/')) return ['DONO', 'ADMIN'];
  if (caminho.startsWith('/api/plataforma/')) return ['ADMIN'];
  if (caminho.startsWith('/api/entregador/')) return ['ENTREGADOR'];
  return 'DESCONHECIDA';
}
const usaLoja = (c) => /^\/api\/(equipe|retaguarda|usuarios|garcom)\b/.test(c);

// ───────── Ids no caminho ─────────
/** Recursos "da vítima" para a identidade: de outra loja, outro cliente, outro entregador. */
function vitima(nome) {
  const eu = ids[nome];
  const lojaVitima = eu.lojaId === idA ? idB : idA; // equipe de A ataca B; de B ataca A; ADMIN/outros: A
  return {
    loja: R[lojaVitima],
    lojaVitimaId: lojaVitima,
    cliente: nome === 'clienteA' ? clienteB : clienteA,
    pedidoCliente: nome === 'clienteA' ? pedidoDoClienteB : pedidoDoClienteA,
    // Equipe: cliente que nunca comprou na loja dela (A: c1; B: o cliente do balcão da loja A).
    clienteEquipe: eu.lojaId === idB ? clienteBalcao : clienteA,
    chamado: nome === 'entregadorA' ? chamadoDeB : chamadoDeA,
  };
}
function resolver(caminho, nome) {
  const v = vitima(nome);
  const seg = caminho.split('/');
  const fora = [];
  const saida = seg.map((s, i) => {
    if (!s.startsWith(':')) return s;
    const p = s.slice(1);
    const antes = seg[i - 1];
    const g = seg[2];
    let val;
    if (p === 'slug') val = LOJA_A;
    else if (p === 'plataforma') val = 'android';
    else if (g === 'plataforma') {
      val = {
        lojas: plat.loja, donos: plat.donoB, agora: R[idA].agora, bairros: plat.bairro, 'bairros-taaki': plat.bairro, entregadores: plat.entregador,
        entregas: chamadoDeB, clientes: clienteA.id, 'pagamentos-entregadores': plat.fechamentoEnt, anuncios: plat.anuncio, alertas: plat.alerta,
        pedidos: plat.pedidoOnline, pagamentos: plat.pagamento, fechamentos: plat.fechamento ?? 999999, 'solicitacoes-exclusao': plat.solicitacao,
      }[antes] ?? (antes === 'lojas' ? plat.loja : 1);
      if (p === 'usuarioId') val = plat.donoB;
    } else if (g === 'publico') {
      val = antes === 'agora' ? R[idA].agora : 1;
    } else if (g === 'cliente') {
      val = antes === 'enderecos' ? v.cliente.enderecos[0].id : v.pedidoCliente;
      fora.push('cliente');
    } else if (g === 'entregador') {
      val = v.chamado;
      fora.push('entregador');
    } else {
      // equipe / retaguarda / usuarios / garcom: recursos da loja da VÍTIMA
      const L = v.loja;
      const mapa = {
        pedidos: L.pedidoAberto, comandas: L.comanda, itens: L.item, recebimentos: L.recebimento, impressoes: L.trabalho, ilhas: L.ilha,
        clientes: v.clienteEquipe.id, enderecos: v.clienteEquipe.enderecos[0]?.id, categorias: L.categoria, adicionais: L.adicional,
        tamanhos: L.tamanho, bordas: L.borda, produtos: L.produto, turnos: L.turno, bairros: L.bairro, insumos: L.insumo, agora: L.agora,
        fechamento: L.fechamento, usuarios: L.usuario,
      };
      val = mapa[antes];
      if (p === 'itemId') val = L.item;
      if (p === 'recebimentoId') val = L.recebimento;
      if (p === 'enderecoId') val = v.clienteEquipe.enderecos[0]?.id;
      if (p === 'ilhaId') val = L.ilha;
      fora.push(antes === 'clientes' || antes === 'enderecos' ? 'cliente-de-fora' : 'loja');
    }
    return String(val ?? 999999);
  });
  // ADMIN é da plataforma: com X-Loja ele age em qualquer loja (não existe "de fora" para ele).
  return { url: saida.join('/'), fora: nome !== 'admin' && fora.length > 0 };
}

// ───────── Execução ─────────
const rotas = extrairRotas(servidor.app).filter((r) => r.caminho.startsWith('/api/'));
const resultados = [];

async function chamar(nome, metodo, url, { headers = {}, corpo } = {}) {
  const token = ids[nome].token;
  const h = { ...headers };
  if (nome === 'admin' && usaLoja(url) && h['x-loja'] === undefined) h['x-loja'] = LOJA_A;
  if (h['x-loja'] === null) delete h['x-loja'];
  const r = await api(metodo, url, { token, headers: h, corpo: MUTANTES.has(metodo) ? corpo ?? {} : undefined });
  return r;
}

function classificar({ permitido, fora, status, mutante }) {
  if (permitido === 'PUBLICA') return 'publica';
  if (!permitido) {
    if (status === 401 || status === 403) return 'ok';
    if (status >= 200 && status < 300) return 'ACHADO';
    return 'SUSPEITO';
  }
  if (!fora) return status >= 200 && status < 300 ? 'ok-proprio' : mutante ? 'pulado' : 'conferir-proprio';
  if (status === 404 || status === 403) return 'ok';
  if (status >= 200 && status < 300) return 'ACHADO';
  if (status === 400) return 'INCONCLUSIVO';
  return 'SUSPEITO';
}

const reloginar = async () => {
  try {
    Object.assign(ids, (await entrarTodos(servidor)).ids);
  } catch (err) {
    console.error(`[matriz] relogin falhou (alguma identidade perdeu o acesso por um achado?): ${err.message}`);
  }
};

// GETs primeiro, mutantes depois (um 2xx indevido pode mudar o estado).
const ordenadas = [...rotas].sort((a, b) => Number(MUTANTES.has(a.metodo)) - Number(MUTANTES.has(b.metodo)));
for (const rota of ordenadas) {
  const pol = permitidos(rota.metodo, rota.caminho);
  for (const nome of Object.keys(PAPEIS)) {
    const papel = PAPEIS[nome];
    const permitido = pol === 'PUBLICA' ? 'PUBLICA' : pol === 'DESCONHECIDA' ? false : pol.includes(papel);
    const mutante = MUTANTES.has(rota.metodo);
    const { url, fora } = resolver(rota.caminho, nome);
    // Mutação com a própria identidade e sem id de outro dono: não executa (mudaria o próprio estado).
    if (permitido === true && !fora && mutante) {
      resultados.push({ ...rota, identidade: nome, url, status: null, resultado: 'pulado' });
      continue;
    }
    if (permitido === 'PUBLICA' && nome !== 'anonimo') continue; // pública: só o anônimo
    let corpo = CORPOS[`${rota.metodo} ${rota.caminho}`];
    if (typeof corpo === 'function') corpo = corpo({ v: vitima(nome), R, idA, idB, ids, nome });
    const r = await chamar(nome, rota.metodo, url + (CONSULTAS[`${rota.metodo} ${rota.caminho}`] ?? ''), { corpo: permitido === true ? corpo : corpo ?? {} });
    const resultado = classificar({ permitido, fora, status: r.status, mutante });
    resultados.push({
      ...rota, identidade: nome, url, status: r.status, codigo: r.corpo?.erro?.codigo ?? null, resultado,
      ...(resultado === 'ACHADO' || resultado === 'SUSPEITO' ? { resposta: JSON.stringify(r.corpo).slice(0, 300) } : {}),
    });
    if (mutante && r.status >= 200 && r.status < 300 && permitido !== 'PUBLICA') await reloginar();
  }
}

// ───────── Variantes do X-Loja e do ADMIN ─────────
const variantes = [
  { nome: 'donoA', rotulo: 'donoA com X-Loja da loja B', headers: { 'x-loja': LOJA_B } },
  { nome: 'atendenteA', rotulo: 'atendenteA com X-Loja da loja B', headers: { 'x-loja': String(idB) } },
  { nome: 'garcomA', rotulo: 'garcomA com X-Loja da loja B', headers: { 'x-loja': LOJA_B } },
  { nome: 'admin', rotulo: 'ADMIN sem X-Loja', headers: { 'x-loja': null } },
  { nome: 'admin', rotulo: 'ADMIN com X-Loja inexistente', headers: { 'x-loja': 'loja-que-nao-existe' } },
  { nome: 'donoA', rotulo: 'donoA com X-Loja " 2 " (espaços)', headers: { 'x-loja': ` ${idB} ` } },
];
for (const rota of ordenadas.filter((r) => usaLoja(r.caminho))) {
  for (const v of variantes) {
    const pol = permitidos(rota.metodo, rota.caminho);
    if (!pol.includes(PAPEIS[v.nome])) continue;
    const { url } = resolver(rota.caminho, v.nome);
    const r = await chamar(v.nome, rota.metodo, url, { headers: v.headers });
    const okStatus = v.rotulo.startsWith('ADMIN sem') ? [400] : v.rotulo.includes('inexistente') ? [404] : [403];
    const resultado = okStatus.includes(r.status) ? 'ok' : r.status >= 200 && r.status < 300 ? 'ACHADO' : 'SUSPEITO';
    resultados.push({ ...rota, identidade: v.rotulo, url, status: r.status, codigo: r.corpo?.erro?.codigo ?? null, resultado, ...(resultado !== 'ok' ? { resposta: JSON.stringify(r.corpo).slice(0, 300) } : {}) });
    if (MUTANTES.has(rota.metodo) && r.status < 300) await reloginar();
  }
}

// ───────── Saída ─────────
const contagem = {};
for (const r of resultados) contagem[r.resultado] = (contagem[r.resultado] ?? 0) + 1;
salvar('01-matriz.json', { geradoEm: new Date().toISOString(), rotas: rotas.length, contagem, resultados });
const linhas = [`Matriz de autorização: ${rotas.length} rotas /api, ${resultados.length} chamadas.`, `Contagem: ${JSON.stringify(contagem)}`, ''];
for (const tipo of ['ACHADO', 'SUSPEITO', 'INCONCLUSIVO', 'conferir-proprio']) {
  const lista = resultados.filter((r) => r.resultado === tipo);
  linhas.push(`== ${tipo} (${lista.length}) ==`);
  for (const r of lista) linhas.push(`${r.metodo} ${r.caminho} | ${r.identidade} | ${r.url} | HTTP ${r.status} ${r.codigo ?? ''}${r.resposta ? ` | ${r.resposta}` : ''}`);
  linhas.push('');
}
salvar('01-matriz.txt', linhas.join('\n'));
console.log(linhas.slice(0, 2).join('\n'));
await servidor.fechar();
await prisma.$disconnect();
void randomUUID;
