import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  adicionar,
  chaveDaLinha,
  filtrarComandas,
  filtrarProdutos,
  formatarDinheiro,
  linhasDaComanda,
  mudarQuantidade,
  tempoAberta,
  totalDaSacola,
  unidades,
  chaveDaSacola,
  juntarResumo,
  mostrarFaixaPdv,
  TEXTO_COZINHA,
} from '../src/lib/sacola.js';
import { CHAVE_REFRESH, CHAVE_USUARIO, criarSessao, podeEntrar } from '../src/lib/sessao.js';
import { gerarUuid } from '../src/lib/uuid.js';

const bacon = { adicionalId: 7, nome: 'Bacon', precoCentavos: 300, quantidade: 2 };
const x = (extra = {}) => ({ produtoId: 1, nome: 'X-Burguer', precoCentavos: 1200, quantidade: 1, ...extra });

describe('sacola do garçom', () => {
  test('linha igual soma; observação ou adicionais diferentes = outra linha; até 20', () => {
    let s = adicionar([], x({ quantidade: 2 }));
    s = adicionar(s, x({ quantidade: 1 }));
    s = adicionar(s, x({ observacao: ' sem cebola ' }));
    s = adicionar(s, x({ adicionais: [bacon] }));
    assert.deepEqual(s.map((l) => [l.quantidade, l.observacao, l.adicionais.length]), [[3, null, 0], [1, 'sem cebola', 0], [1, null, 1]]);
    assert.equal(adicionar(s, x({ quantidade: 30 }))[0].quantidade, 20);
    assert.equal(unidades(s), 5);
    assert.equal(totalDaSacola(s), 3 * 1200 + 1200 + (1200 + 600));
  });

  test('− e + na linha; 0 tira', () => {
    const s = adicionar([], x({ quantidade: 1 }));
    const k = chaveDaLinha(s[0]);
    assert.equal(mudarQuantidade(s, k, 1)[0].quantidade, 2);
    assert.deepEqual(mudarQuantidade(s, k, -1), []);
  });

  test('busca sem acento: comanda por nome, mesa ou número; produto por nome ou código', () => {
    const cs = [{ nomeCliente: 'João', mesaRotulo: '4', numeroDia: 12 }, { nomeCliente: 'Maria', mesaRotulo: null, numeroDia: 3 }];
    assert.equal(filtrarComandas(cs, 'joao').length, 1);
    assert.equal(filtrarComandas(cs, '4')[0].nomeCliente, 'João');
    assert.equal(filtrarComandas(cs, '3')[0].nomeCliente, 'Maria');
    const cats = [{ produtos: [{ id: 5, nome: 'Água sem gás' }, { id: 8, nome: 'X-Burguer' }] }];
    assert.deepEqual(filtrarProdutos(cats, 'agua').map((p) => p.id), [5]);
    assert.deepEqual(filtrarProdutos(cats, '8').map((p) => p.id), [8]);
  });

  test('linhas da comanda: não junta itens de quem lançou nem de situação na cozinha diferentes', () => {
    const item = (id, extra) => ({ id, produtoId: 1, nome: 'X', quantidade: 1, precoUnitarioCentavos: 1200, totalCentavos: 1200, adicionais: [], ...extra });
    const linhas = linhasDaComanda([
      item(1, { cozinha: 'IMPRESSO', origemLancamento: 'GARCOM', lancadoPor: 'Ana' }),
      item(2, { cozinha: 'IMPRESSO', origemLancamento: 'GARCOM', lancadoPor: 'Ana' }),
      item(3, { cozinha: 'AGUARDANDO_IMPRESSAO', origemLancamento: 'GARCOM', lancadoPor: 'Ana' }),
      item(4, { cozinha: 'NAO_ENVIADO', origemLancamento: 'PDV', lancadoPor: 'Bia' }),
    ]);
    assert.deepEqual(linhas.map((l) => l.ids), [[1, 2], [3], [4]]);
  });

  test('dinheiro e tempo aberta', () => {
    assert.equal(formatarDinheiro(123456), 'R$ 1.234,56');
    assert.equal(tempoAberta(new Date(0), 12 * 60_000), '12 min');
    assert.equal(tempoAberta(new Date(0), 65 * 60_000), '1 h 05');
  });

  test('id do envio: UUID v4 também fora de página segura (sem randomUUID)', () => {
    const id = gerarUuid({ getRandomValues: (a) => a.fill(171) });
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('avisos do PDV e da cozinha', () => {
  test('faixa "PDV desconectado": só em loja que usa impressão, com o PDV sem contato e o app online', () => {
    assert.equal(mostrarFaixaPdv({ usaImpressao: true, conectado: false }, true), true);
    assert.equal(mostrarFaixaPdv({ usaImpressao: true, conectado: true }, true), false);
    assert.equal(mostrarFaixaPdv({ usaImpressao: false, conectado: false }, true), false, 'loja sem impressão: nunca');
    assert.equal(mostrarFaixaPdv({ usaImpressao: true, conectado: false }, false), false, 'sem rede no celular: não dá para saber');
    assert.equal(mostrarFaixaPdv(null, true), false);
  });

  test('textos da cozinha e o "Não imprimiu" que não some com o resumo do socket', () => {
    assert.equal(TEXTO_COZINHA.NAO_IMPRIMIU, 'Não imprimiu — avise o balcão');
    assert.equal(TEXTO_COZINHA.ENVIADO, 'Enviado à cozinha');
    assert.equal(juntarResumo({ naoImprimiu: true }, { id: 1 }).naoImprimiu, true);
    assert.equal(juntarResumo({ naoImprimiu: true }, { id: 1, naoImprimiu: false }).naoImprimiu, false);
    assert.equal(juntarResumo(undefined, { id: 1 }).naoImprimiu, false);
  });

  test('sacola por usuário', () => {
    assert.equal(chaveDaSacola(7, 'c:12'), '7|c:12');
    assert.notEqual(chaveDaSacola(7, 'c:12'), chaveDaSacola(8, 'c:12'));
  });
});

describe('sessão do garçom', () => {
  const armazenamento = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m };
  };
  const token = (exp) => `x.${btoa(JSON.stringify({ exp }))}.y`;

  test('entram garçom, atendente e dono; ADMIN não (e a sessão aberta é encerrada)', async () => {
    assert.deepEqual(['GARCOM', 'ATENDENTE', 'DONO', 'ADMIN'].map(podeEntrar), [true, true, true, false]);
    const a = armazenamento();
    const saidas = [];
    const s = criarSessao({
      armazenamento: a,
      enviar: async (m, rota, { corpo } = {}) => {
        if (rota === '/auth/login') return { accessToken: token(9e9), refreshToken: 'r1', usuario: { id: 1, nome: 'Adm', papel: 'ADMIN' } };
        if (rota === '/auth/logout') saidas.push(corpo.refreshToken);
        return {};
      },
    });
    await assert.rejects(s.entrar('a@a', 'x'), /não tem acesso/);
    assert.deepEqual(saidas, ['r1']);
    assert.equal(a.m.has(CHAVE_REFRESH), false);
  });

  test('abrir sem internet: continua logado com o usuário salvo (o refresh fica)', async () => {
    const a = armazenamento();
    let online = true;
    const s = criarSessao({
      armazenamento: a,
      enviar: async (m, rota) => {
        if (!online) throw new Error('Sem conexão com o servidor.');
        if (rota === '/auth/login') return { accessToken: token(9e9), refreshToken: 'r1', usuario: { id: 2, nome: 'Ana', papel: 'GARCOM', email: 'ana@x', loja: { id: 3 } } };
        return {};
      },
    });
    await s.entrar('ana@x', 'senha');
    assert.ok(a.m.get(CHAVE_USUARIO));
    online = false;
    const reaberta = criarSessao({ armazenamento: a, enviar: async () => Promise.reject(new Error('Sem conexão com o servidor.')) });
    assert.deepEqual(await reaberta.restaurar(), { id: 2, nome: 'Ana', papel: 'GARCOM', email: 'ana@x', lojaId: 3 });
    assert.equal(a.m.get(CHAVE_REFRESH), 'r1');
  });

  test('refresh recusado (401): sai da conta', async () => {
    const a = armazenamento();
    a.setItem(CHAVE_REFRESH, 'velho');
    const s = criarSessao({ armazenamento: a, enviar: async () => Promise.reject(Object.assign(new Error('x'), { status: 401 })) });
    assert.equal(await s.restaurar(), null);
    assert.equal(a.m.has(CHAVE_REFRESH), false);
  });
});
