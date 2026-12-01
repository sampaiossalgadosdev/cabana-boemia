import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { indexedDB as fakeIndexedDB } from 'fake-indexeddb';
import {
  ABRIR,
  LANCAR,
  PENDENTE,
  RECUSADO,
  aposRecusa,
  classificarErro,
  corpoDoEnvio,
  descartar,
  enviosDaComanda,
  esperaDoBackoff,
  novaEntrada,
  proximaParaEnviar,
  tentarDeNovo,
  descartarDoAutor,
  descartarDoUsuario,
  pendentesDeOutros,
  comandasLocais,
  pendentes,
} from '../src/lib/fila.js';
import { criarArmazemIndexedDB, criarArmazemMemoria } from '../src/lib/armazem.js';
import { criarSincronizador } from '../src/lib/sincronizador.js';

const erro = (status, extra = {}) => Object.assign(new Error(extra.message ?? `erro ${status}`), { status, ...extra });
const semRede = () => new TypeError('Failed to fetch');
const item = (produtoId, quantidade = 1, extra = {}) => ({ produtoId, nome: `P${produtoId}`, precoCentavos: 1000, quantidade, ...extra });

/** Relógio e timers falsos: nada espera de verdade. */
function cenario({ respostas = () => ({}) } = {}) {
  let t = 1_000_000;
  let n = 0;
  const armazem = criarArmazemMemoria();
  const chamadas = [];
  const timers = [];
  const sinc = criarSincronizador({
    armazem,
    gerarId: () => `id-${++n}`,
    agora: () => t,
    usuarioAtual: () => 1,
    enviar: async (metodo, rota, corpo) => {
      chamadas.push({ rota, corpo });
      return respostas(rota, corpo, chamadas.length);
    },
    agendar: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    cancelar: () => {},
  });
  return {
    armazem,
    sinc,
    chamadas,
    timers,
    avancar: (ms) => {
      t += ms;
    },
    agora: () => t,
    enfileirar: (id, tipo, dados) => armazem.enfileirar(novaEntrada({ id, tipo, dados, agora: t++ })),
  };
}

describe('fila de envios do celular (pura)', () => {
  test('erros: rede, 5xx, 408 e 429 repetem; 401 renova a sessão; os outros 4xx recusam', () => {
    assert.equal(classificarErro(semRede()), 'repetir');
    assert.equal(classificarErro(erro(0)), 'repetir');
    assert.equal(classificarErro(erro(503)), 'repetir');
    assert.equal(classificarErro(erro(429)), 'repetir');
    assert.equal(classificarErro(erro(408)), 'repetir');
    assert.equal(classificarErro(erro(401)), 'sessao');
    for (const s of [400, 403, 404, 409, 422]) assert.equal(classificarErro(erro(s)), 'recusar');
  });

  test('backoff: 2 s, 4 s, 8 s… até 60 s', () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 10].map(esperaDoBackoff), [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  });

  test('nunca fura a ordem: o mais antigo esperando o backoff segura os outros', () => {
    const a = { ...novaEntrada({ id: 'a', tipo: LANCAR, dados: {}, agora: 1 }), proximaTentativaEm: 500 };
    const b = novaEntrada({ id: 'b', tipo: LANCAR, dados: {}, agora: 2 });
    assert.equal(proximaParaEnviar([b, a], 100, 1), null);
    assert.equal(proximaParaEnviar([b, a], 500, 1).id, 'a');
    assert.equal(proximaParaEnviar([{ ...a, situacao: RECUSADO }, b], 100, 1).id, 'b', 'recusado não segura a fila');
    assert.equal(proximaParaEnviar([b], 100, null), null, 'ninguém logado: nada vai');
  });

  test('corpo do envio: sem preço nem nome (só ids, quantidades e textos)', () => {
    const e = novaEntrada({
      id: 'x',
      tipo: LANCAR,
      agora: 1,
      dados: { comandaIdEnvio: 'ab', itens: [item(3, 2, { observacao: 'sem cebola', adicionais: [{ adicionalId: 7, nome: 'Bacon', precoCentavos: 300, quantidade: 2 }] })] },
    });
    assert.deepEqual(corpoDoEnvio(e), {
      idEnvio: 'x',
      comandaIdEnvio: 'ab',
      itens: [{ produtoId: 3, quantidade: 2, observacao: 'sem cebola', adicionais: [{ adicionalId: 7, quantidade: 2 }] }],
    });
    assert.deepEqual(corpoDoEnvio(novaEntrada({ id: 'y', tipo: ABRIR, agora: 1, dados: { nomeCliente: 'Ana', mesaRotulo: '' } })), {
      idEnvio: 'y',
      nomeCliente: 'Ana',
      mesaRotulo: null,
    });
  });
});

describe('sincronizador: enfileirar, reenviar, remover após sucesso e marcar recusado', () => {
  test('envia em ordem e remove da fila depois da confirmação', async () => {
    const c = cenario({ respostas: (rota) => (rota === '/garcom/comandas' ? { comanda: { id: 50 } } : { comanda: { id: 50 }, envio: { aceitos: [{}], recusados: [] } }) });
    await c.enfileirar('abre', ABRIR, { nomeCliente: 'João' });
    await c.enfileirar('lanca', LANCAR, { comandaIdEnvio: 'abre', itens: [item(1)] });
    await c.sinc.processar();
    assert.deepEqual(c.chamadas.map((x) => [x.rota, x.corpo.idEnvio]), [
      ['/garcom/comandas', 'abre'],
      ['/garcom/lancamentos', 'lanca'],
    ]);
    assert.deepEqual(await c.armazem.listarFila(), []);
    assert.deepEqual(await c.armazem.ler('comandasDoCelular'), { abre: 50 });
  });

  test('sem internet: fica pendente com espera crescente e reenvia o MESMO id quando a rede volta', async () => {
    let online = false;
    const c = cenario({
      respostas: () => {
        if (!online) throw semRede();
        return { comanda: { id: 9 }, envio: { aceitos: [{}], recusados: [] } };
      },
    });
    await c.enfileirar('l1', LANCAR, { comandaId: 9, itens: [item(1)] });
    await c.enfileirar('l2', LANCAR, { comandaId: 9, itens: [item(2)] });
    await c.sinc.processar();
    let fila = await c.armazem.listarFila();
    assert.deepEqual(fila.map((e) => [e.id, e.situacao, e.tentativas]), [['l1', PENDENTE, 1], ['l2', PENDENTE, 0]]);
    assert.equal(c.timers.at(-1).ms, 2000);
    assert.equal(c.chamadas.length, 1, 'o segundo não passou à frente');

    c.avancar(2000);
    await c.sinc.processar();
    assert.equal(c.timers.at(-1).ms, 4000, 'segunda espera maior');

    online = true;
    await c.sinc.agoraMesmo();
    fila = await c.armazem.listarFila();
    assert.deepEqual(fila, []);
    assert.deepEqual(c.chamadas.map((x) => x.corpo.idEnvio), ['l1', 'l1', 'l1', 'l2'], 'mesmo id em todas as tentativas');
  });

  test('5xx e 429 também repetem; 401 avisa a sessão e mantém o envio', async () => {
    let status = 503;
    let perdeu = 0;
    const armazem = criarArmazemMemoria();
    const sinc = criarSincronizador({
      armazem,
      gerarId: () => 'n',
      agora: () => 0,
      usuarioAtual: () => 1,
      enviar: async () => {
        throw erro(status);
      },
      aoSessaoPerdida: () => perdeu++,
      agendar: () => 1,
      cancelar: () => {},
    });
    await armazem.enfileirar(novaEntrada({ id: 'a', tipo: LANCAR, dados: { comandaId: 1, itens: [item(1)] }, agora: 0 }));
    await sinc.processar();
    status = 401;
    await sinc.agoraMesmo();
    const [e] = await armazem.listarFila();
    assert.equal(e.situacao, PENDENTE);
    assert.equal(e.tentativas, 2);
    assert.equal(perdeu, 1);
  });

  test('recusa da API: marca RECUSADO com o motivo, não tenta de novo sozinho e segue a fila', async () => {
    const c = cenario({
      respostas: (rota, corpo) => {
        if (corpo.idEnvio === 'l1') throw erro(409, { message: 'Comanda já está fechada', codigo: 'PEDIDO_ENCERRADO' });
        return { comanda: { id: 2 }, envio: { aceitos: [{}], recusados: [] } };
      },
    });
    await c.enfileirar('l1', LANCAR, { comandaId: 1, itens: [item(1)] });
    await c.enfileirar('l2', LANCAR, { comandaId: 2, itens: [item(2)] });
    await c.sinc.processar();
    const fila = await c.armazem.listarFila();
    assert.equal(fila.length, 1);
    assert.equal(fila[0].situacao, RECUSADO);
    assert.equal(fila[0].motivo, 'Comanda já está fechada');
    await c.sinc.agoraMesmo();
    assert.equal(c.chamadas.length, 2, 'o recusado não é reenviado');
  });

  test('lote com item esgotado: os aceitos saem, o esgotado fica recusado com o motivo', async () => {
    const c = cenario({
      respostas: () => ({
        comanda: { id: 5 },
        envio: { aceitos: [{ indice: 0 }], recusados: [{ indice: 1, produtoId: 2, codigo: 'ESTOQUE_INSUFICIENTE', motivo: 'Esgotado' }] },
      }),
    });
    await c.enfileirar('l1', LANCAR, { comandaId: 5, itens: [item(1), item(2, 3)] });
    await c.sinc.processar();
    const [r] = await c.armazem.listarFila();
    assert.equal(r.situacao, RECUSADO);
    assert.notEqual(r.id, 'l1', 'registro novo (o id do envio já foi usado)');
    assert.deepEqual(r.dados.itens.map((i) => [i.produtoId, i.quantidade, i.motivo]), [[2, 3, 'Esgotado']]);
    assert.equal(r.motivo, 'Esgotado');
  });

  test('lote todo recusado (409 LOTE_RECUSADO): o motivo de cada item', async () => {
    const c = cenario({
      respostas: () => {
        throw erro(409, {
          codigo: 'LOTE_RECUSADO',
          message: 'Nenhum item foi lançado',
          detalhes: { envio: { aceitos: [], recusados: [{ indice: 0, motivo: 'Esgotado' }, { indice: 1, motivo: 'Vendido por peso: só no balcão' }] } },
        });
      },
    });
    await c.enfileirar('l1', LANCAR, { comandaId: 5, itens: [item(1), item(2)] });
    await c.sinc.processar();
    const [r] = await c.armazem.listarFila();
    assert.equal(r.situacao, RECUSADO);
    assert.deepEqual(r.dados.itens.map((i) => i.motivo), ['Esgotado', 'Vendido por peso: só no balcão']);
  });

  test('guardado sem internet e reenviado com item bloqueado por insumo do dia: só ele volta recusado, com o motivo; o resto entra', async () => {
    let online = false;
    const motivo = 'Bloqueado: falta informar o estoque de hoje de Pão de lanche';
    const c = cenario({
      respostas: () => {
        if (!online) throw semRede();
        return {
          comanda: { id: 8 },
          envio: {
            aceitos: [{ indice: 0 }, { indice: 2 }],
            recusados: [{ indice: 1, produtoId: 2, codigo: 'INSUMO_PENDENTE', motivo, insumos: [{ id: 7, nome: 'Pão de lanche' }] }],
          },
        };
      },
    });
    await c.enfileirar('l1', LANCAR, { comandaId: 8, itens: [item(1), item(2, 2, { observacao: 'sem cebola' }), item(3)] });
    await c.sinc.processar();
    assert.equal((await c.armazem.listarFila())[0].situacao, PENDENTE, 'sem internet: fica guardado');
    online = true;
    await c.sinc.agoraMesmo();
    const fila = await c.armazem.listarFila();
    assert.equal(fila.length, 1, 'o envio aceito saiu; sobra só o registro do recusado');
    assert.equal(fila[0].situacao, RECUSADO);
    assert.equal(fila[0].motivo, motivo);
    assert.deepEqual(fila[0].dados.itens.map((i) => [i.produtoId, i.quantidade, i.observacao, i.motivo]), [[2, 2, 'sem cebola', motivo]]);
    assert.deepEqual(c.chamadas.map((ch) => ch.corpo.idEnvio), ['l1', 'l1'], 'o mesmo id no reenvio');
  });

  test('lote todo bloqueado por insumo (409 LOTE_RECUSADO): cada item com o motivo, nada se perde', async () => {
    const motivo = 'Bloqueado: falta informar o estoque de hoje de Pão de lanche';
    const c = cenario({
      respostas: () => {
        throw erro(409, {
          codigo: 'LOTE_RECUSADO',
          message: 'Nenhum item foi lançado',
          detalhes: { envio: { aceitos: [], recusados: [{ indice: 0, codigo: 'INSUMO_PENDENTE', motivo }, { indice: 1, codigo: 'INSUMO_PENDENTE', motivo }] } },
        });
      },
    });
    await c.enfileirar('l1', LANCAR, { comandaId: 5, itens: [item(1), item(2)] });
    await c.sinc.processar();
    const [r] = await c.armazem.listarFila();
    assert.equal(r.situacao, RECUSADO);
    assert.deepEqual(r.dados.itens.map((i) => [i.produtoId, i.motivo]), [[1, motivo], [2, motivo]]);
  });

  test('abertura recusada: os itens daquela comanda ficam recusados; "Tentar de novo" leva tudo com ids novos', async () => {
    let desligado = true;
    const c = cenario({
      respostas: (rota) => {
        if (desligado) throw erro(403, { message: 'O salão pelo celular está desligado nesta loja.', codigo: 'SALAO_CELULAR_DESLIGADO' });
        return rota === '/garcom/comandas' ? { comanda: { id: 77 } } : { comanda: { id: 77 }, envio: { aceitos: [{}], recusados: [] } };
      },
    });
    await c.enfileirar('abre', ABRIR, { nomeCliente: 'Mesa 3' });
    await c.enfileirar('lanca', LANCAR, { comandaIdEnvio: 'abre', itens: [item(1)] });
    await c.sinc.processar();
    let fila = await c.armazem.listarFila();
    assert.deepEqual(fila.map((e) => e.situacao), [RECUSADO, RECUSADO]);
    assert.match(fila.find((e) => e.id === 'lanca').motivo, /A comanda não foi aberta: O salão pelo celular está desligado/);
    assert.equal(c.chamadas.length, 1, 'os itens nem foram enviados');

    desligado = false;
    await c.armazem.atualizarFila((f) => tentarDeNovo(f, 'abre', { gerarId: () => `n${Math.random()}`, agora: c.agora() }));
    fila = await c.armazem.listarFila();
    const abre = fila.find((e) => e.tipo === ABRIR);
    assert.notEqual(abre.id, 'abre');
    assert.equal(fila.find((e) => e.tipo === LANCAR).dados.comandaIdEnvio, abre.id, 'os itens apontam para a abertura nova');
    assert.ok(fila.every((e) => e.situacao === PENDENTE));
    await c.sinc.processar();
    assert.deepEqual(await c.armazem.listarFila(), []);
  });

  test('descartar um recusado (a abertura leva os itens dela junto)', () => {
    const f = aposRecusa(
      [
        novaEntrada({ id: 'a', tipo: ABRIR, dados: { nomeCliente: 'X' }, agora: 1 }),
        novaEntrada({ id: 'b', tipo: LANCAR, dados: { comandaIdEnvio: 'a', itens: [item(1)] }, agora: 2 }),
        novaEntrada({ id: 'c', tipo: LANCAR, dados: { comandaId: 3, itens: [item(1)] }, agora: 3 }),
      ],
      'a',
      erro(403),
    );
    assert.deepEqual(descartar(f, 'a').map((e) => e.id), ['c']);
    assert.deepEqual(descartar(f, 'c'), f, 'pendente não se descarta');
  });

  test('envios da comanda: os pelo id do servidor e os da abertura offline', () => {
    const f = [
      novaEntrada({ id: 'a', tipo: LANCAR, dados: { comandaId: 3, itens: [] }, agora: 2 }),
      novaEntrada({ id: 'b', tipo: LANCAR, dados: { comandaIdEnvio: 'ab', itens: [] }, agora: 1 }),
      novaEntrada({ id: 'c', tipo: LANCAR, dados: { comandaId: 4, itens: [] }, agora: 3 }),
    ];
    assert.deepEqual(enviosDaComanda(f, { comandaId: 3, idAbertura: 'ab' }).map((e) => e.id), ['b', 'a']);
  });

  test('a tela pode enfileirar enquanto um envio está no ar: nada se perde', async () => {
    let soltar;
    const c = cenario({
      respostas: (rota, corpo) =>
        corpo.idEnvio === 'l1'
          ? new Promise((resolve) => {
              soltar = () => resolve({ comanda: { id: 1 }, envio: { aceitos: [{}], recusados: [] } });
            })
          : { comanda: { id: 1 }, envio: { aceitos: [{}], recusados: [] } },
    });
    await c.enfileirar('l1', LANCAR, { comandaId: 1, itens: [item(1)] });
    const rodada = c.sinc.processar();
    await new Promise((r) => setImmediate(r));
    await c.enfileirar('l2', LANCAR, { comandaId: 1, itens: [item(2)] });
    c.sinc.processar(); // marca outra rodada
    soltar();
    await rodada;
    assert.deepEqual(c.chamadas.map((x) => x.corpo.idEnvio), ['l1', 'l2']);
    assert.deepEqual(await c.armazem.listarFila(), []);
  });
});

describe('envios de outro usuário no mesmo celular', () => {
  const ana = { id: 7, nome: 'Ana', email: 'ana@loja.test' };
  const bia = { id: 8, nome: 'Bia', email: 'bia@loja.test' };
  const e = (id, autor, tipo = LANCAR, dados = { comandaId: 1, itens: [item(1)] }, agora = 1) => novaEntrada({ id, tipo, dados, agora, autor });

  test('só vão os de quem está logado; os da Ana ficam parados (sem tentativa) e aparecem como "de Ana"', async () => {
    let logado = bia.id;
    const armazem = criarArmazemMemoria();
    const chamadas = [];
    const sinc = criarSincronizador({
      armazem,
      gerarId: () => 'x',
      agora: () => 10,
      usuarioAtual: () => logado,
      enviar: async (m, rota, corpo) => {
        chamadas.push(corpo.idEnvio);
        return { comanda: { id: 1 }, envio: { aceitos: [{}], recusados: [] } };
      },
      agendar: () => 1,
      cancelar: () => {},
    });
    await armazem.enfileirar(e('a1', ana, LANCAR, { comandaId: 1, itens: [item(1)] }, 1));
    await armazem.enfileirar(e('a2', ana, ABRIR, { nomeCliente: 'Mesa da Ana' }, 2));
    await armazem.enfileirar(e('b1', bia, LANCAR, { comandaId: 1, itens: [item(2)] }, 3));
    await sinc.processar();
    assert.deepEqual(chamadas, ['b1'], 'nunca no nome da Bia');
    let fila = await armazem.listarFila();
    assert.deepEqual(fila.map((x) => [x.id, x.tentativas]), [['a1', 0], ['a2', 0]]);
    assert.deepEqual(pendentesDeOutros(fila, bia.id), [{ autor: { ...ana }, quantidade: 2 }]);
    assert.deepEqual(pendentes(fila, bia.id), []);
    assert.deepEqual(comandasLocais(fila, bia.id), [], 'a comanda aberta offline pela Ana não aparece para a Bia');
    // A Ana entra de novo: vão os dela, em ordem.
    logado = ana.id;
    await sinc.processar();
    assert.deepEqual(chamadas, ['b1', 'a1', 'a2']);
    fila = await armazem.listarFila();
    assert.deepEqual(fila, []);
  });

  test('descartar os da Ana tira só os dela; "Descartar e sair" tira só os de quem sai', () => {
    const f = [e('a1', ana), e('b1', bia), e('velho', null)];
    assert.deepEqual(descartarDoAutor(f, ana.id).map((x) => x.id), ['b1', 'velho']);
    assert.deepEqual(descartarDoUsuario(f, bia.id).map((x) => x.id), ['a1'], 'sem autor (fila antiga) vale como de quem está logado');
    assert.deepEqual(pendentesDeOutros(f, bia.id).map((g) => [g.autor.nome, g.quantidade]), [['Ana', 1]]);
  });
});

describe('armazém no IndexedDB: a fila e a sacola sobrevivem a fechar o app', () => {
  test('grava, "fecha" e reabre: a fila e a sacola continuam; enfileirar apaga a sacola junto', async () => {
    const nome = `teste-${Date.now()}`;
    const a = criarArmazemIndexedDB({ indexedDB: fakeIndexedDB, nome });
    await a.gravarSacola('c:9', [item(1, 2)]);
    await a.enfileirar(novaEntrada({ id: 'e1', tipo: LANCAR, dados: { comandaId: 9, itens: [item(3)] }, agora: 1 }));
    await a.gravar('cardapio', { categorias: [{ id: 1 }] });

    const reaberto = criarArmazemIndexedDB({ indexedDB: fakeIndexedDB, nome });
    assert.deepEqual((await reaberto.listarFila()).map((e) => e.id), ['e1']);
    assert.deepEqual(await reaberto.lerSacola('c:9'), [item(1, 2)]);
    assert.deepEqual(await reaberto.ler('cardapio'), { categorias: [{ id: 1 }] });

    await reaberto.enfileirar(novaEntrada({ id: 'e2', tipo: LANCAR, dados: { comandaId: 9, itens: [item(1, 2)] }, agora: 2 }), { chaveSacola: 'c:9' });
    assert.deepEqual(await reaberto.lerSacola('c:9'), []);
    assert.deepEqual((await reaberto.atualizarFila((f) => f.filter((e) => e.id !== 'e1'))).map((e) => e.id), ['e2']);
    assert.deepEqual((await criarArmazemIndexedDB({ indexedDB: fakeIndexedDB, nome }).listarFila()).map((e) => e.id), ['e2']);

    await reaberto.gravarSacola('e:ab', [item(5)]);
    await reaberto.moverSacola('e:ab', 'c:12');
    assert.deepEqual(await reaberto.lerSacola('c:12'), [item(5)]);
    assert.deepEqual(await reaberto.lerSacola('e:ab'), []);

    // Sacolas por usuário: apagar as de um usuário não mexe nas do outro.
    await reaberto.gravarSacola('7|c:12', [item(1)]);
    await reaberto.gravarSacola('8|c:12', [item(2)]);
    await reaberto.apagarSacolas('8|');
    assert.deepEqual(await reaberto.lerSacola('7|c:12'), [item(1)]);
    assert.deepEqual(await reaberto.lerSacola('8|c:12'), []);
    // Trocar de loja: esquece o cardápio e as comandas guardados.
    await reaberto.gravar('comandas', [1]);
    await reaberto.esquecer(['cardapio', 'comandas']);
    assert.equal(await reaberto.ler('cardapio'), null);
    assert.equal(await reaberto.ler('comandas'), null);
  });
});
