import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { semBancoDeTeste, resetarBancoDeTeste, criarBairro } from './helpers/banco.js';

/**
 * Ilhas de impressão: cadastro e vínculos (retaguarda), impressoras da loja (PDV, só o dono
 * muda), roteamento dos documentos por ilha, controle "impresso" por documento, compatibilidade
 * com o PDV antigo, cancelamento, reimprimir por destino e "Imprimir na principal".
 */
describe('ilhas de impressão: roteamento e controle por documento', { skip: semBancoDeTeste }, () => {
  let prisma;
  let servidor;
  let base;
  let tokenDono;
  let tokenAtendente;
  let cliente;
  let endereco;
  /** Três produtos por unidade de categorias diferentes: A (Pastel), B (Lanche) e C (padrão). */
  let A;
  let B;
  let C;
  const ilha = {};

  async function api(metodo, rota, { corpo, token = tokenDono } = {}) {
    const headers = {};
    if (corpo !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${rota}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await res.text();
    return { status: res.status, corpo: texto ? JSON.parse(texto) : null };
  }

  const pedir = (produtos) =>
    api('POST', '/equipe/pedidos', {
      corpo: {
        clienteId: cliente.id,
        enderecoId: endereco.id,
        formaPagamento: 'PIX',
        itens: produtos.map((p) => ({ produtoId: p.id, quantidade: 1 })),
      },
    });
  const reservar = (agente = 'pdv-a', extra = { ilhas: true }) => api('POST', '/equipe/impressoes/reservar', { corpo: { agente, ...extra } });
  const confirmar = (id, agente = 'pdv-a') => api('POST', `/equipe/impressoes/${id}/confirmar`, { corpo: { agente } });
  const trabalhosDo = (pedidoId) => prisma.trabalhoImpressao.findMany({ where: { pedidoId }, orderBy: { id: 'asc' } });
  /** Esvazia a fila (cupons de outros testes não atrapalham a contagem). */
  const limparFila = () => prisma.trabalhoImpressao.updateMany({ where: { status: 'PENDENTE' }, data: { status: 'IMPRESSO' } });

  before(async () => {
    resetarBancoDeTeste();
    ({ prisma } = await import('../src/lib/prisma.js'));
    const { seed } = await import('../prisma/seed.js');
    await seed(prisma, { log: () => {} });
    const { criarApp } = await import('../src/app.js');
    const { criarDono, criarAtendente } = await import('../src/services/usuario.service.js');

    const produtos = await prisma.produto.findMany({ where: { lojaId: 1, tipoPreco: 'UNIDADE' }, orderBy: { id: 'asc' } });
    const porCategoria = new Map();
    for (const p of produtos) if (!porCategoria.has(p.categoriaId)) porCategoria.set(p.categoriaId, p);
    [A, B, C] = [...porCategoria.values()];
    assert.ok(C, 'o seed tem pelo menos três categorias com produtos por unidade');
    await prisma.produto.updateMany({ where: { id: { in: [A.id, B.id, C.id] } }, data: { ativo: true, precoCentavos: 1000 } });

    const centro = await criarBairro(prisma, { nome: 'Centro', taxaCentavos: 500 });
    // Cadastro feito no PDV da loja (a equipe só lança para os clientes da loja; auditoria de 14/12/2026).
    cliente = await prisma.cliente.create({ data: { nome: 'Ana', telefone: '43999990001', criadoPorLojaId: 1, lojasVinculadas: { create: { lojaId: 1 } } } });
    endereco = await prisma.endereco.create({ data: { complemento: 'Casa verde', referencia: 'Perto da igreja', clienteId: cliente.id, rua: 'Rua A', numero: '1', bairroId: centro.id, principal: true } });
    await criarDono({ nome: 'Dono', email: 'dono-ilha@teste.com', senha: 'senha-do-dono' });
    await criarAtendente({ lojaId: 1, nome: 'Atendente', email: 'atendente-ilha@teste.com', senha: 'senha-da-atendente' });

    servidor = http.createServer(criarApp({ log: false }));
    await new Promise((resolve) => servidor.listen(0, resolve));
    base = `http://127.0.0.1:${servidor.address().port}/api`;
    const login = async (email, senha) => (await api('POST', '/auth/login', { corpo: { email, senha }, token: null })).corpo.accessToken;
    tokenDono = await login('dono-ilha@teste.com', 'senha-do-dono');
    tokenAtendente = await login('atendente-ilha@teste.com', 'senha-da-atendente');
  });

  beforeEach(async () => {
    await prisma.produto.updateMany({ where: { controlaEstoque: true }, data: { estoque: 50 } });
    await prisma.insumo.updateMany({ data: { estoque: 50 } });
    await limparFila();
  });

  after(async () => {
    await new Promise((resolve) => servidor?.close(resolve));
    await prisma?.$disconnect();
  });

  test('loja sem configuração: a ilha padrão "Cozinha" existe e cada pedido gera UM cupom, como antes', async () => {
    const { ilhas } = (await api('GET', '/retaguarda/ilhas')).corpo;
    assert.deepEqual(ilhas.map((i) => [i.nome, i.padrao, i.ativa, i.impressora]), [['Cozinha', true, true, null]]);
    ilha.cozinha = ilhas[0];

    const r = await pedir([A, B, C]);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const trabalhos = await trabalhosDo(r.corpo.pedido.id);
    assert.deepEqual(trabalhos.map((t) => [t.tipo, t.ilhaId]), [['PEDIDO', null]]);
    const itens = await prisma.itemPedido.findMany({ where: { pedidoId: r.corpo.pedido.id } });
    assert.ok(itens.every((i) => i.ilhaId === ilha.cozinha.id), 'item grava a ilha padrão');

    const fila = (await reservar()).corpo.trabalhos;
    assert.equal(fila.length, 1);
    assert.equal(fila[0].ilha, null);
    assert.equal(fila[0].naPrincipal, false);
    assert.equal(fila[0].pedido.itens.length, 3, 'principal leva o cupom completo');
  });

  test('retaguarda: cria ilhas, recusa nome repetido, padrão não se desativa e pode ser trocada', async () => {
    const criar = (nome) => api('POST', '/retaguarda/ilhas', { corpo: { nome } });
    const pastel = await criar('Pastel');
    assert.equal(pastel.status, 201, JSON.stringify(pastel.corpo));
    ilha.pastel = pastel.corpo.ilha;
    ilha.lanche = (await criar('Lanche')).corpo.ilha;
    assert.equal((await criar('Pastel')).corpo.erro.codigo, 'NOME_EM_USO');
    assert.equal((await criar('  ')).status, 400);

    const desativarPadrao = await api('PATCH', `/retaguarda/ilhas/${ilha.cozinha.id}`, { corpo: { ativa: false } });
    assert.equal(desativarPadrao.corpo.erro.codigo, 'ILHA_PADRAO');

    const trocou = await api('PATCH', `/retaguarda/ilhas/${ilha.lanche.id}`, { corpo: { padrao: true } });
    assert.equal(trocou.corpo.ilha.padrao, true);
    let lista = (await api('GET', '/retaguarda/ilhas')).corpo.ilhas;
    assert.deepEqual(lista.filter((i) => i.padrao).map((i) => i.nome), ['Lanche'], 'uma padrão só');
    await api('PATCH', `/retaguarda/ilhas/${ilha.cozinha.id}`, { corpo: { padrao: true } });
    lista = (await api('GET', '/retaguarda/ilhas')).corpo.ilhas;
    assert.deepEqual(lista.filter((i) => i.padrao).map((i) => i.nome), ['Cozinha']);

    const renomeada = await api('PATCH', `/retaguarda/ilhas/${ilha.lanche.id}`, { corpo: { nome: 'Lanches' } });
    assert.equal(renomeada.corpo.ilha.nome, 'Lanches');
    assert.equal((await api('GET', '/retaguarda/ilhas', { token: tokenAtendente })).status, 403);
  });

  test('vínculos: por categoria, em lote e no cadastro do produto (ilha de outra loja recusada)', async () => {
    const cat = await api('PUT', `/retaguarda/categorias/${A.categoriaId}/ilha`, { corpo: { ilhaId: ilha.pastel.id } });
    assert.equal(cat.status, 200, JSON.stringify(cat.corpo));
    const lote = await api('POST', '/retaguarda/produtos/lote', { corpo: { produtoIds: [B.id], alteracao: { campo: 'ILHA', ilhaId: ilha.lanche.id } } });
    assert.deepEqual(lote.corpo, { alterados: 1, total: 1 });
    // Rota antiga removida: cai no PUT /produtos/:id com id inválido ("ilha") e não mexe em nada.
    assert.equal((await api('PUT', '/retaguarda/produtos/ilha', { corpo: { produtoIds: [B.id], ilhaId: null } })).status, 400);

    const categorias = (await api('GET', '/retaguarda/categorias')).corpo.categorias;
    assert.equal(categorias.find((c) => c.id === A.categoriaId).ilhaId, ilha.pastel.id);
    const produtoB = (await api('GET', `/retaguarda/produtos/${B.id}`)).corpo.produto;
    assert.equal(produtoB.ilhaId, ilha.lanche.id);

    // Unitário no formulário do produto: ida e volta (null = segue a categoria).
    const form = (p, mudancas) => ({
      nome: p.nome,
      descricao: p.descricao,
      categoriaId: p.categoria.id,
      tipoPreco: p.tipoPreco,
      precoCentavos: p.precoCentavos,
      ativo: p.ativo,
      vendidoNoSite: p.vendidoNoSite,
      sugerirNaSacola: p.sugerirNaSacola,
      controlaEstoque: p.controlaEstoque,
      estoqueMinimo: p.estoqueMinimo,
      ordem: p.ordem,
      turnoIds: p.turnos.map((t) => t.id),
      insumos: p.insumos.map((i) => ({ insumoId: i.insumoId, quantidade: i.quantidade })),
      ...mudancas,
    });
    const produtoC = (await api('GET', `/retaguarda/produtos/${C.id}`)).corpo.produto;
    let put = await api('PUT', `/retaguarda/produtos/${C.id}`, { corpo: form(produtoC, { ilhaId: ilha.lanche.id }) });
    assert.equal(put.corpo.produto.ilhaId, ilha.lanche.id);
    put = await api('PUT', `/retaguarda/produtos/${C.id}`, { corpo: form(produtoC) });
    assert.equal(put.corpo.produto.ilhaId, ilha.lanche.id, 'ilhaId ausente no PUT não mexe');
    put = await api('PUT', `/retaguarda/produtos/${C.id}`, { corpo: form(produtoC, { ilhaId: null }) });
    assert.equal(put.corpo.produto.ilhaId, null);

    const outra = await prisma.loja.create({ data: { slug: 'outra-ilha', nome: 'Outra' } });
    const ilhaDeOutra = await prisma.ilhaImpressao.create({ data: { lojaId: outra.id, nome: 'Fora', padrao: true } });
    put = await api('PUT', `/retaguarda/produtos/${C.id}`, { corpo: form(produtoC, { ilhaId: ilhaDeOutra.id }) });
    assert.equal(put.corpo.erro.codigo, 'ILHA_INVALIDA');
    const loteIlha = (produtoIds, ilhaId) => api('POST', '/retaguarda/produtos/lote', { corpo: { produtoIds, alteracao: { campo: 'ILHA', ilhaId } } });
    assert.equal((await loteIlha([B.id], ilhaDeOutra.id)).corpo.erro.codigo, 'ILHA_INVALIDA');
    assert.equal((await loteIlha([999999], null)).corpo.erro.codigo, 'PRODUTO_INVALIDO');
  });

  test('impressoras: só o dono muda; USB e rede (porta 9100 por padrão); IP inválido recusado', async () => {
    const principal = { impressora: { tipo: 'USB', nomeWindows: 'EPSON TM-T20' } };
    assert.equal((await api('PUT', '/equipe/impressoras/principal', { corpo: principal, token: tokenAtendente })).status, 403);
    let r = await api('PUT', '/equipe/impressoras/principal', { corpo: principal });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal(r.corpo.impressora.largura, 48);

    const ipRuim = await api('PUT', `/equipe/impressoras/ilhas/${ilha.pastel.id}`, { corpo: { impressora: { tipo: 'REDE', ip: '999.1.1.1' } } });
    assert.equal(ipRuim.status, 400);
    r = await api('PUT', `/equipe/impressoras/ilhas/${ilha.pastel.id}`, { corpo: { impressora: { tipo: 'REDE', ip: '192.168.0.50', largura: 32 } } });
    assert.deepEqual(r.corpo.impressora, {
      tipo: 'REDE', nomeWindows: null, ip: '192.168.0.50', porta: 9100, largura: 32, tabela: 'cp860', guilhotina: true, qrMapa: true,
    });

    const lida = (await api('GET', '/equipe/impressoras', { token: tokenAtendente })).corpo;
    assert.equal(lida.principal.nomeWindows, 'EPSON TM-T20');
    assert.deepEqual(lida.ilhas.map((i) => [i.nome, i.impressora?.tipo ?? null]), [['Cozinha', null], ['Lanches', null], ['Pastel', 'REDE']]);

    // Tabelas "Sem acentos" (ascii) e cp437: aceitas e gravadas (CHECK das migrations tabela_sem_acentos e tabela_cp437); outra = 400.
    r = await api('PUT', '/equipe/impressoras/principal', { corpo: { impressora: { ...principal.impressora, tabela: 'ascii' } } });
    assert.equal(r.corpo.impressora.tabela, 'ascii');
    assert.equal((await prisma.impressoraLoja.findFirst({ where: { ilhaId: null } })).tabela, 'ascii');
    r = await api('PUT', '/equipe/impressoras/principal', { corpo: { impressora: { ...principal.impressora, tabela: 'cp437' } } });
    assert.equal(r.corpo.impressora.tabela, 'cp437');
    assert.equal((await prisma.impressoraLoja.findFirst({ where: { ilhaId: null } })).tabela, 'cp437');
    assert.equal((await api('PUT', '/equipe/impressoras/principal', { corpo: { impressora: { ...principal.impressora, tabela: 'utf8' } } })).status, 400);
    await assert.rejects(prisma.$executeRawUnsafe(`UPDATE "ImpressoraLoja" SET "tabela" = 'utf8' WHERE "ilhaId" IS NULL`), /ImpressoraLoja_tabela/);
    await api('PUT', '/equipe/impressoras/principal', { corpo: principal });
  });

  test('roteamento: principal com o cupom completo e um documento só para a ilha com impressora própria', async () => {
    const r = await pedir([A, B, C]);
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    const itens = await prisma.itemPedido.findMany({ where: { pedidoId: r.corpo.pedido.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(itens.map((i) => i.ilhaId), [ilha.pastel.id, ilha.lanche.id, ilha.cozinha.id], 'categoria, produto, padrão');
    // Lanches e Cozinha não têm impressora própria: estão só no cupom completo.
    assert.deepEqual((await trabalhosDo(r.corpo.pedido.id)).map((t) => [t.tipo, t.ilhaId]), [['PEDIDO', null], ['PEDIDO', ilha.pastel.id]]);

    const fila = (await reservar()).corpo.trabalhos;
    const principal = fila.find((t) => t.ilha === null);
    const doPastel = fila.find((t) => t.ilha?.id === ilha.pastel.id);
    assert.equal(principal.pedido.itens.length, 3);
    assert.deepEqual(doPastel.ilha, { id: ilha.pastel.id, nome: 'Pastel' });
    assert.deepEqual(doPastel.pedido.itens.map((i) => i.produtoId), [A.id], 'documento da ilha só com os itens dela');
    assert.equal(doPastel.pedido.itens[0].ilhaId, undefined, 'a ilha do item não vai na resposta');
  });

  test('PDV antigo (sem "ilhas" na reserva) só recebe os cupons da principal', async () => {
    const r = await pedir([A]);
    const fila = (await reservar('pdv-antigo', {})).corpo.trabalhos;
    assert.deepEqual(fila.map((t) => t.ilha), [null]);
    assert.equal(fila[0].pedidoId, r.corpo.pedido.id);
    // O documento da ilha continua pendente para o PDV novo.
    const pendentes = await prisma.trabalhoImpressao.findMany({ where: { status: 'PENDENTE', pedidoId: r.corpo.pedido.id } });
    assert.deepEqual(pendentes.map((t) => t.ilhaId).sort(), [ilha.pastel.id, null].sort());
  });

  test('controle por documento: falha na ilha não mexe na principal; reconexão não repete o que foi confirmado', async () => {
    const r = await pedir([A, C]);
    const [principal, doPastel] = await trabalhosDo(r.corpo.pedido.id);
    await reservar();
    assert.equal((await confirmar(principal.id)).corpo.jaConfirmado, false);
    const falha = await api('POST', `/equipe/impressoes/${doPastel.id}/falha`, { corpo: { agente: 'pdv-a', erro: 'Impressora desligada' } });
    assert.equal(falha.status, 200);

    // "Reconexão": reserva de novo. Só o documento da ilha volta.
    let fila = (await reservar()).corpo.trabalhos;
    assert.deepEqual(fila.map((t) => t.id), [doPastel.id]);
    assert.equal((await confirmar(doPastel.id)).corpo.jaConfirmado, false);
    assert.equal((await confirmar(doPastel.id)).corpo.jaConfirmado, true, 'confirmar de novo não muda nada');
    fila = (await reservar()).corpo.trabalhos;
    assert.deepEqual(fila, [], 'nada sai de novo');
  });

  test('cancelamento vai à principal e às ilhas que receberam o pedido, só com os itens delas', async () => {
    const r = await pedir([A, B]);
    const id = r.corpo.pedido.id;
    assert.equal((await api('PATCH', `/equipe/pedidos/${id}/cancelar`)).status, 200);
    const cancelamentos = (await trabalhosDo(id)).filter((t) => t.tipo === 'CANCELAMENTO');
    assert.deepEqual(cancelamentos.map((t) => t.ilhaId), [null, ilha.pastel.id]);
    const fila = (await reservar()).corpo.trabalhos.filter((t) => t.tipo === 'CANCELAMENTO');
    assert.deepEqual(fila.find((t) => t.ilha).pedido.itens.map((i) => i.produtoId), [A.id]);
  });

  test('reimprimir: destinos (principal + ilhas com impressora e itens), por ilha e sem corpo = principal', async () => {
    const r = await pedir([A, B]);
    const id = r.corpo.pedido.id;
    const destinos = (await api('GET', `/equipe/pedidos/${id}/destinos-impressao`)).corpo.destinos;
    assert.deepEqual(destinos, [{ ilhaId: null, nome: 'Impressora principal' }, { ilhaId: ilha.pastel.id, nome: 'Pastel' }]);

    const semCorpo = await api('POST', `/equipe/pedidos/${id}/reimprimir`);
    assert.equal(semCorpo.status, 201);
    const naIlha = await api('POST', `/equipe/pedidos/${id}/reimprimir`, { corpo: { ilhaId: ilha.pastel.id } });
    assert.equal(naIlha.status, 201);
    const novos = await prisma.trabalhoImpressao.findMany({ where: { id: { in: [semCorpo.corpo.trabalho.id, naIlha.corpo.trabalho.id] } }, orderBy: { id: 'asc' } });
    assert.deepEqual(novos.map((t) => t.ilhaId), [null, ilha.pastel.id]);

    const semItens = await api('POST', `/equipe/pedidos/${id}/reimprimir`, { corpo: { ilhaId: ilha.cozinha.id } });
    assert.equal(semItens.corpo.erro.codigo, 'ILHA_SEM_ITENS');
  });

  test('"Imprimir na principal": pendentes da ilha saem na principal com o destaque, uma vez só', async () => {
    const r1 = await pedir([A]);
    const r2 = await pedir([A, C]);
    await reservar(); // o PDV já tinha reservado os da ilha (ela está offline)
    const mandar = (agente = 'pdv-a') => api('POST', `/equipe/impressoes/ilhas/${ilha.pastel.id}/na-principal`, { corpo: { agente } });

    assert.equal((await mandar('pdv-outro')).corpo.ids.length, 0, 'reservados por outro computador não mudam');
    const { ids } = (await mandar()).corpo;
    const daIlha = (await prisma.trabalhoImpressao.findMany({ where: { pedidoId: { in: [r1.corpo.pedido.id, r2.corpo.pedido.id] }, ilhaId: ilha.pastel.id } })).map((t) => t.id);
    assert.deepEqual(ids, daIlha.sort((a, b) => a - b));
    assert.deepEqual((await mandar()).corpo.ids, [], 'apertar de novo não duplica');

    const todos = (await reservar()).corpo.trabalhos;
    const fila = todos.filter((t) => t.ilha);
    assert.ok(fila.length === 2 && fila.every((t) => t.naPrincipal), 'saem marcados para a principal');
    for (const t of todos) await confirmar(t.id);
    assert.deepEqual((await reservar()).corpo.trabalhos, [], 'a ilha, ao voltar, não imprime de novo');
  });

  test('ilha desativada: o produto vai para a da categoria e depois para a padrão', async () => {
    await api('PATCH', `/retaguarda/ilhas/${ilha.lanche.id}`, { corpo: { ativa: false } });
    const r = await pedir([B]);
    const [item] = await prisma.itemPedido.findMany({ where: { pedidoId: r.corpo.pedido.id } });
    assert.equal(item.ilhaId, ilha.cozinha.id);
    assert.equal(
      (await api('GET', '/equipe/impressoras')).corpo.ilhas.some((i) => i.id === ilha.lanche.id),
      false,
      'desativada some da tela Impressoras',
    );
    await api('PATCH', `/retaguarda/ilhas/${ilha.lanche.id}`, { corpo: { ativa: true } });
  });

  test('loja nova nasce com a ilha padrão "Cozinha"', async () => {
    const { criarLoja } = await import('../src/services/loja.service.js');
    const loja = await criarLoja({ slug: 'nova-com-ilha', nome: 'Nova' });
    const ilhas = await prisma.ilhaImpressao.findMany({ where: { lojaId: loja.id } });
    assert.deepEqual(ilhas.map((i) => [i.nome, i.padrao]), [['Cozinha', true]]);
  });

  test('impressora da ilha removida: o pendente sai na principal (o PDV decide pela configuração de agora)', async () => {
    const r = await pedir([A]);
    assert.equal((await api('PUT', `/equipe/impressoras/ilhas/${ilha.pastel.id}`, { corpo: { impressora: null } })).corpo.impressora, null);
    const { ilhas } = (await api('GET', '/equipe/impressoras')).corpo;
    assert.equal(ilhas.find((i) => i.id === ilha.pastel.id).impressora, null);
    // O documento já criado continua na fila, marcado com a ilha (o agente manda para a principal).
    const fila = (await reservar()).corpo.trabalhos.filter((t) => t.pedidoId === r.corpo.pedido.id);
    assert.deepEqual(fila.map((t) => t.ilha?.nome ?? null).sort(), [null, 'Pastel'].sort());
    // Pedido novo, sem impressora na ilha: só o cupom completo.
    const r2 = await pedir([A]);
    assert.deepEqual((await trabalhosDo(r2.corpo.pedido.id)).map((t) => t.ilhaId), [null]);
  });
});
