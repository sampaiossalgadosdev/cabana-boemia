import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { criarAgente, montarDestinos } from '../src/main/agente-impressao/agente.js';
import { PADRAO_IMPRESSAO } from '../src/main/agente-impressao/configuracao.js';
import { ErroImpressora, criarImpressoraRede, interpretarStatusRede } from '../src/main/agente-impressao/impressoras.js';

const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperarAte(condicao, mensagem, limiteMs = 3000) {
  const fim = Date.now() + limiteMs;
  while (!condicao()) {
    if (Date.now() > fim) assert.fail(`tempo esgotado: ${mensagem}`);
    await esperar(5);
  }
}

const PASTEL = { id: 2, nome: 'Pastel' };
const LANCHE = { id: 3, nome: 'Lanche' };
const IMPRESSORA_PASTEL = { tipo: 'REDE', nomeWindows: null, ip: '192.168.0.50', porta: 9100, largura: 48, tabela: 'cp860', guilhotina: true, qrMapa: true };

/** API falsa: impressoras da loja, reserva (com ilha), confirmar, falha e "Imprimir na principal". */
function criarServidorFalso({ impressoras = { principal: null, ilhas: [{ ...PASTEL, padrao: false, impressora: IMPRESSORA_PASTEL }, { ...LANCHE, padrao: true, impressora: null }] } } = {}) {
  const trabalhos = new Map();
  let fora = false;
  let proximoId = 1;
  const confirmacoes = [];
  const reservas = [];
  const semConexao = () => Object.assign(new Error('Sem conexão com o servidor'), { status: 0 });
  return {
    trabalhos,
    confirmacoes,
    reservas,
    impressoras,
    derrubar: () => (fora = true),
    religar: () => (fora = false),
    novo(ilha = null) {
      const id = proximoId++;
      trabalhos.set(id, {
        id,
        tipo: 'PEDIDO',
        status: 'PENDENTE',
        criadoEm: '2026-11-14T23:15:00.000Z',
        ilha,
        naPrincipal: false,
        pedido: {
          id: 100 + id,
          numeroDia: id,
          canal: 'WHATSAPP',
          nomeCliente: `Cliente ${id}`,
          telefone: '43999990000',
          enderecoTexto: 'Rua A, 10',
          bairroNome: 'Centro',
          subtotalCentavos: 1200,
          taxaEntregaCentavos: 500,
          totalCentavos: 1700,
          formaPagamento: 'PIX',
          tempoEstimadoMin: 40,
          criadoEm: '2026-11-14T23:15:00.000Z',
          itens: [{ id, nome: ilha ? `Item da ${ilha.nome}` : 'Item', quantidade: 1, precoUnitarioCentavos: 1200, totalCentavos: 1200 }],
        },
      });
      return id;
    },
    ping: async () => {
      if (fora) throw semConexao();
    },
    api: {
      async requisitar(metodo, rota, corpo) {
        await esperar(1);
        if (fora) throw semConexao();
        if (metodo === 'GET' && rota === '/equipe/impressoras') return structuredClone(impressoras);
        if (metodo === 'POST' && rota === '/equipe/impressoes/reservar') {
          reservas.push(corpo);
          const lista = [...trabalhos.values()].filter((t) => t.status === 'PENDENTE').sort((a, b) => a.id - b.id);
          return { restaurante: { nome: 'Pastelaria' }, limite: 50, trabalhos: structuredClone(lista) };
        }
        const naPrincipal = /^\/equipe\/impressoes\/ilhas\/(\d+)\/na-principal$/.exec(rota);
        if (metodo === 'POST' && naPrincipal) {
          const ids = [...trabalhos.values()]
            .filter((t) => t.status === 'PENDENTE' && t.ilha?.id === Number(naPrincipal[1]) && !t.naPrincipal)
            .map((t) => t.id);
          for (const id of ids) trabalhos.get(id).naPrincipal = true;
          return { ids };
        }
        const m = /^\/equipe\/impressoes\/(\d+)\/(confirmar|falha)$/.exec(rota);
        if (metodo === 'POST' && m) {
          const t = trabalhos.get(Number(m[1]));
          if (m[2] === 'confirmar') {
            confirmacoes.push(t.id);
            const jaConfirmado = t.status === 'IMPRESSO';
            t.status = 'IMPRESSO';
            return { trabalho: t, jaConfirmado };
          }
          if (t.status !== 'PENDENTE') throw Object.assign(new Error('impresso'), { status: 409 });
          return { trabalho: t };
        }
        throw new Error(`rota inesperada ${metodo} ${rota}`);
      },
    },
  };
}

/** Uma impressora falsa por destino (pelo IP ou pelo nome do Windows). */
function criarImpressoras() {
  const porAlvo = new Map();
  const obter = (alvo) => {
    if (!porAlvo.has(alvo)) {
      const imp = {
        alvo,
        impressos: [],
        textos: [],
        problema: null,
        async status() {
          return this.problema ? { estado: this.problema.estado, mensagem: this.problema.message } : { estado: 'ok', mensagem: 'Impressora OK' };
        },
        async imprimir(doc) {
          await esperar(2);
          if (this.problema) throw this.problema;
          this.impressos.push(doc.trabalhoId);
          this.textos.push(doc.texto);
        },
      };
      porAlvo.set(alvo, imp);
    }
    return porAlvo.get(alvo);
  };
  return { obter, criarSaida: async (cfg) => obter(cfg.tipo === 'REDE' ? cfg.ip : cfg.impressora) };
}

const TEMPOS_RAPIDOS = {
  intervaloMs: 15,
  backoffInicialMs: 10,
  backoffMaxMs: 40,
  timeoutPingMs: 50,
  statusMs: 10_000,
  varreduraMs: 10_000,
  retentativaInicialMs: 10,
  retentativaMaxMs: 40,
};

const agentes = [];
function montar(servidor, impressoras) {
  const status = [];
  const agente = criarAgente({
    api: servidor.api,
    ping: servidor.ping,
    // Este computador: impressora do balcão (USB) = a principal enquanto o servidor não tiver uma.
    configuracao: () => ({ ...PADRAO_IMPRESSAO, modo: 'impressora', impressora: 'BALCAO' }),
    criarSaida: impressoras.criarSaida,
    aoStatus: (s) => status.push(s),
    tempos: TEMPOS_RAPIDOS,
    log: { error() {}, warn() {} },
  });
  agentes.push(agente);
  return { agente, ultimo: () => status.at(-1) };
}

afterEach(() => {
  while (agentes.length) agentes.pop().desligar();
});

describe('agente: ilhas de impressão', () => {
  test('destinos: principal do servidor ou do computador; só ilhas com impressora própria', () => {
    const local = { ...PADRAO_IMPRESSAO, modo: 'impressora', impressora: 'BALCAO' };
    let d = montarDestinos(local, { principal: null, ilhas: [{ ...PASTEL, impressora: IMPRESSORA_PASTEL }, { ...LANCHE, impressora: null }] });
    assert.deepEqual(d.map((x) => [x.chave, x.cfg.tipo, x.cfg.impressora || x.cfg.ip]), [['principal', 'USB', 'BALCAO'], ['ilha-2', 'REDE', '192.168.0.50']]);
    d = montarDestinos(local, { principal: { ...IMPRESSORA_PASTEL, ip: '10.0.0.9' }, ilhas: [] });
    assert.deepEqual(d.map((x) => [x.chave, x.cfg.ip]), [['principal', '10.0.0.9']]);
    assert.deepEqual(montarDestinos(local, null).map((x) => x.chave), ['principal'], 'sem servidor: como antes');
    assert.deepEqual(montarDestinos({ ...local, impressora: '' }, null), [], 'sem principal configurada');
  });

  test('roteamento: principal no balcão, ilha na impressora dela, ilha sem impressora na principal com destaque', async () => {
    const servidor = criarServidorFalso();
    const imp = criarImpressoras();
    const doBalcao = servidor.novo();
    const doPastel = servidor.novo(PASTEL);
    const doLanche = servidor.novo(LANCHE);
    const { agente } = montar(servidor, imp);
    agente.ligar();
    await esperarAte(() => servidor.confirmacoes.length === 3, 'os três confirmados');
    assert.deepEqual(imp.obter('BALCAO').impressos, [doBalcao, doLanche]);
    assert.deepEqual(imp.obter('192.168.0.50').impressos, [doPastel]);
    assert.ok(servidor.reservas.every((r) => r.ilhas === true), 'o agente avisa que entende ilhas');
    assert.ok(
      servidor.reservas.every((r) => r.documentos === 5),
      'e os layouts com o CANCELADO do item, a pré-conta (0.3.10), a refação (0.3.17) e a pizza (0.3.20)',
    );

    const [textoPastel] = imp.obter('192.168.0.50').textos;
    assert.match(textoPastel, /Ordem de produção - Pastel/);
    assert.doesNotMatch(textoPastel, /Total/);
    const textoLanche = imp.obter('BALCAO').textos[1];
    assert.match(textoLanche.split('\n')[0], /Ordem de produção - Lanche/, 'a ilha no topo, na principal');
  });

  test('ilha offline não trava a principal; o aviso diz qual ilha; ao voltar, sai uma vez só', async () => {
    const servidor = criarServidorFalso();
    const imp = criarImpressoras();
    imp.obter('192.168.0.50').problema = new ErroImpressora('offline', 'Impressora de rede não responde (192.168.0.50:9100)');
    const p1 = servidor.novo(PASTEL);
    const b1 = servidor.novo();
    const p2 = servidor.novo(PASTEL);
    const b2 = servidor.novo();
    const { agente, ultimo } = montar(servidor, imp);
    agente.ligar();
    await esperarAte(() => imp.obter('BALCAO').impressos.length === 2, 'principal imprime mesmo com a ilha fora');
    assert.deepEqual(imp.obter('BALCAO').impressos, [b1, b2]);
    await esperarAte(() => ultimo().destinos?.find((d) => d.chave === 'ilha-2')?.estado === 'offline', 'ilha offline no status');
    const ilha = ultimo().destinos.find((d) => d.chave === 'ilha-2');
    assert.equal(ilha.nome, 'Pastel');
    assert.equal(ilha.pendentes, 2);
    assert.equal(ultimo().estado, 'offline');
    assert.match(ultimo().mensagem, /^Ilha Pastel: /);

    imp.obter('192.168.0.50').problema = null;
    await esperarAte(() => servidor.confirmacoes.length === 4, 'ilha volta e imprime');
    for (let i = 0; i < 3; i++) await Promise.all([agente.aoReconectar(), agente.sincronizar()]);
    await esperar(40);
    assert.deepEqual(imp.obter('192.168.0.50').impressos, [p1, p2], 'em ordem, uma vez cada');
    assert.deepEqual(imp.obter('BALCAO').impressos, [b1, b2], 'nada repetido na principal');
  });

  test('queda da internet depois de imprimir na ilha: confirma ao voltar, sem reimprimir', async () => {
    const servidor = criarServidorFalso();
    const imp = criarImpressoras();
    const pastel = imp.obter('192.168.0.50');
    const original = pastel.imprimir.bind(pastel);
    pastel.imprimir = async (doc) => {
      await original(doc);
      servidor.derrubar();
    };
    const id = servidor.novo(PASTEL);
    const { agente, ultimo } = montar(servidor, imp);
    agente.ligar();
    await esperarAte(() => pastel.impressos.length === 1, 'imprimiu');
    await esperarAte(() => ultimo().conexao === 'offline', 'offline');
    assert.equal(servidor.trabalhos.get(id).status, 'PENDENTE');
    pastel.imprimir = original;
    servidor.religar();
    await esperarAte(() => servidor.trabalhos.get(id).status === 'IMPRESSO', 'confirmou ao voltar');
    await Promise.all([agente.aoReconectar(), agente.sincronizar()]);
    await esperar(30);
    assert.deepEqual(pastel.impressos, [id]);
  });

  test('"Imprimir na principal": sai no balcão com o destaque e não sai de novo quando a ilha volta', async () => {
    const servidor = criarServidorFalso();
    const imp = criarImpressoras();
    imp.obter('192.168.0.50').problema = new ErroImpressora('offline', 'Impressora de rede não responde');
    const ids = [servidor.novo(PASTEL), servidor.novo(PASTEL)];
    const { agente, ultimo } = montar(servidor, imp);
    agente.ligar();
    await esperarAte(() => ultimo().destinos?.find((d) => d.chave === 'ilha-2')?.estado === 'offline', 'ilha offline');
    assert.deepEqual(imp.obter('BALCAO').impressos, [], 'nada automático');

    assert.deepEqual(await agente.imprimirIlhaNaPrincipal(PASTEL.id), { quantidade: 2 });
    await esperarAte(() => servidor.confirmacoes.length === 2, 'impressos na principal');
    assert.deepEqual(imp.obter('BALCAO').impressos, ids);
    assert.ok(imp.obter('BALCAO').textos.every((t) => /^\s*Ordem de produção - Pastel/.test(t)), 'a OP abre com a ilha no topo');

    imp.obter('192.168.0.50').problema = null;
    await agente.sincronizar();
    await esperar(40);
    assert.deepEqual(imp.obter('192.168.0.50').impressos, [], 'a ilha não imprime de novo');
  });

  test('servidor sem impressoras configuradas (loja com uma impressora): tudo no balcão, como antes', async () => {
    const servidor = criarServidorFalso({ impressoras: { principal: null, ilhas: [{ id: 1, nome: 'Cozinha', padrao: true, impressora: null }] } });
    const imp = criarImpressoras();
    const ids = [servidor.novo(), servidor.novo()];
    const { agente } = montar(servidor, imp);
    agente.ligar();
    await esperarAte(() => servidor.confirmacoes.length === 2, 'confirmados');
    assert.deepEqual(imp.obter('BALCAO').impressos, ids);
    assert.doesNotMatch(imp.obter('BALCAO').textos.join('\n'), /ILHA/);
  });

  test('impressoras mudaram no servidor: o agente recarrega e passa a usar a nova', async () => {
    const servidor = criarServidorFalso({ impressoras: { principal: null, ilhas: [{ ...PASTEL, impressora: null }] } });
    const imp = criarImpressoras();
    const { agente } = montar(servidor, imp);
    agente.ligar();
    await esperar(30);
    servidor.impressoras.ilhas[0].impressora = IMPRESSORA_PASTEL;
    await agente.aoImpressorasAtualizadas();
    const id = servidor.novo(PASTEL);
    await agente.sincronizar();
    await esperarAte(() => imp.obter('192.168.0.50').impressos.length === 1, 'na impressora nova da ilha');
    assert.deepEqual(imp.obter('192.168.0.50').impressos, [id]);
  });

  test('"Imprimir teste" com a impressora do formulário (antes de salvar) e o nome da ilha', async () => {
    const servidor = criarServidorFalso();
    const imp = criarImpressoras();
    const { agente } = montar(servidor, imp);
    await agente.testar({ ...IMPRESSORA_PASTEL, ip: '10.1.1.1' }, { ilha: 'Pastel' });
    assert.match(imp.obter('10.1.1.1').textos[0], /Ordem de produção - Pastel/);
  });
});

describe('impressora de rede (TCP de verdade, em 127.0.0.1)', () => {
  const servidores = [];
  afterEach(async () => {
    while (servidores.length) await new Promise((r) => servidores.pop().close(r));
  });

  /** Impressora falsa na rede: guarda os bytes e responde (ou não) ao DLE EOT. */
  async function impressoraTcp({ resposta = 0x12 } = {}) {
    const recebido = [];
    const srv = net.createServer((sock) => {
      sock.on('data', (buf) => {
        for (let i = 0; i < buf.length; i++) {
          if (buf[i] === 0x10 && buf[i + 1] === 0x04) {
            if (resposta != null) sock.write(Uint8Array.of(typeof resposta === 'function' ? resposta(buf[i + 2]) : resposta));
            i += 2;
          } else recebido.push(buf[i]);
        }
      });
      sock.on('error', () => {});
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    servidores.push(srv);
    return { porta: srv.address().port, recebido };
  }

  const TEMPOS = { conectarMs: 500, respostaMs: 100, envioMs: 1000, fecharMs: 50 };

  test('imprime: os bytes chegam inteiros e o status diz OK', async () => {
    const tcp = await impressoraTcp();
    const imp = criarImpressoraRede({ ip: '127.0.0.1', porta: tcp.porta, tempos: TEMPOS });
    assert.deepEqual(await imp.status(), { estado: 'ok', mensagem: 'Impressora OK' });
    await imp.imprimir({ bytes: Uint8Array.of(0x1b, 0x40, 65, 66, 67) });
    await esperarAte(() => tcp.recebido.length === 5, 'bytes recebidos');
    assert.deepEqual(tcp.recebido, [0x1b, 0x40, 65, 66, 67]);
  });

  test('impressora que não responde ao DLE EOT imprime assim mesmo', async () => {
    const tcp = await impressoraTcp({ resposta: null });
    const imp = criarImpressoraRede({ ip: '127.0.0.1', porta: tcp.porta, tempos: TEMPOS });
    await imp.imprimir({ bytes: Uint8Array.of(70, 71) });
    await esperarAte(() => tcp.recebido.length === 2, 'bytes recebidos');
  });

  test('sem papel (sensor do rolo) não imprime e acusa', async () => {
    const tcp = await impressoraTcp({ resposta: (n) => (n === 4 ? 0x72 : 0x12) });
    const imp = criarImpressoraRede({ ip: '127.0.0.1', porta: tcp.porta, tempos: TEMPOS });
    await assert.rejects(imp.imprimir({ bytes: Uint8Array.of(1) }), (e) => e.estado === 'sem-papel');
    assert.equal((await imp.status()).estado, 'sem-papel');
    assert.deepEqual(tcp.recebido, []);
  });

  test('desligada (porta fechada): offline, com o IP na mensagem', async () => {
    const tcp = await impressoraTcp();
    const porta = tcp.porta;
    await new Promise((r) => servidores.pop().close(r));
    const imp = criarImpressoraRede({ ip: '127.0.0.1', porta, tempos: TEMPOS });
    await assert.rejects(imp.imprimir({ bytes: Uint8Array.of(1) }), (e) => e.estado === 'offline' && e.message.includes(`127.0.0.1:${porta}`));
    assert.equal((await imp.status()).estado, 'offline');
  });

  test('sem resposta ao conectar (rede caída): desiste no tempo limite', async () => {
    const preso = { createConnection: () => Object.assign(new (class extends (net.Socket) {})(), { connect() {} }) };
    const imp = criarImpressoraRede({ ip: '10.255.255.1', tempos: { ...TEMPOS, conectarMs: 60 }, rede: preso });
    const inicio = Date.now();
    await assert.rejects(imp.imprimir({ bytes: Uint8Array.of(1) }), (e) => e.estado === 'offline');
    assert.ok(Date.now() - inicio < 1000);
  });

  test('DLE EOT: tampa aberta e erro', () => {
    assert.equal(interpretarStatusRede(0x16, null).message, 'Tampa aberta');
    assert.equal(interpretarStatusRede(0x52, 0x12).message, 'Erro na impressora');
    assert.equal(interpretarStatusRede(0x12, 0x12), null);
    assert.equal(interpretarStatusRede(null, null), null);
  });
});
