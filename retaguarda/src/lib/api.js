import { criarSessao } from './sessao.js';
import { lojaEscolhida } from './lojaEscolhida.js';
import { mensagemDaApi } from './erros.js';

// Mesmo domínio da API (/admin); em dev, o proxy do Vite repassa.
// Rotas da API sob /api. Em produção a API serve esta página (mesmo domínio,
// VITE_API_URL vazio); em dev, o proxy do Vite repassa /api para a API local.
const BASE = `${(import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '')}/api`;

/** Erro HTTP da API: `{ erro: { mensagem, codigo, detalhes } }`. */
export class ErroApi extends Error {
  constructor(status, { mensagem, codigo, detalhes } = {}) {
    super(mensagemDaApi(status, { mensagem, codigo }));
    this.name = 'ErroApi';
    this.status = status;
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
}

/** Arquivo (logo) vai cru, com o tipo dele; o resto, JSON. */
const ehArquivo = (c) => typeof Blob !== 'undefined' && c instanceof Blob;

async function enviar(metodo, rota, { corpo, token } = {}) {
  const headers = {};
  if (corpo !== undefined) headers['content-type'] = ehArquivo(corpo) ? corpo.type || 'application/octet-stream' : 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  // ADMIN numa loja: a API usa a loja do cabeçalho (DONO: a do cadastro).
  if (token && lojaEscolhida()) headers['x-loja'] = lojaEscolhida();
  let res;
  try {
    res = await fetch(`${BASE}${rota}`, {
      method: metodo,
      headers,
      body: corpo === undefined ? undefined : ehArquivo(corpo) ? corpo : JSON.stringify(corpo),
      cache: 'no-store',
    });
  } catch {
    throw new ErroApi(0);
  }
  const texto = await res.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    // corpo não-JSON (ex.: proxy fora do ar)
  }
  if (!res.ok) throw new ErroApi(res.status, dados?.erro);
  return dados;
}

function armazenamento() {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem() {}, removeItem() {} };
  }
}

/** Serializa a renovação entre abas (Web Locks); sem suporte, só dentro da aba. */
const travar = (fn) => (navigator.locks ? navigator.locks.request('cabana-boemia:retaguarda:refresh', fn) : fn());

const ouvintesExpirou = new Set();
export const aoExpirarSessao = (fn) => {
  ouvintesExpirou.add(fn);
  return () => ouvintesExpirou.delete(fn);
};

export const sessao = criarSessao({
  armazenamento: armazenamento(),
  enviar,
  travar,
  aoExpirar: () => ouvintesExpirou.forEach((fn) => fn()),
});

const get = (rota) => sessao.chamar('GET', rota);
const post = (rota, corpo) => sessao.chamar('POST', rota, corpo);
const put = (rota, corpo) => sessao.chamar('PUT', rota, corpo);
const patch = (rota, corpo) => sessao.chamar('PATCH', rota, corpo);
const apagar = (rota) => sessao.chamar('DELETE', rota);

const consulta = (params) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''));
  return q.size ? `?${q}` : '';
};

export const api = {
  pizza: {
    listar: () => get('/retaguarda/pizza'),
    criarTamanho: (dados) => post('/retaguarda/pizza/tamanhos', dados),
    alterarTamanho: (id, dados) => patch(`/retaguarda/pizza/tamanhos/${id}`, dados),
    criarBorda: (dados) => post('/retaguarda/pizza/bordas', dados),
    alterarBorda: (id, dados) => patch(`/retaguarda/pizza/bordas/${id}`, dados),
  },
  adicionais: {
    listar: () => get('/retaguarda/adicionais'),
    criar: (dados) => post('/retaguarda/adicionais', dados),
    alterar: (id, dados) => patch(`/retaguarda/adicionais/${id}`, dados),
  },
  ilhas: {
    listar: () => get('/retaguarda/ilhas'),
    criar: (dados) => post('/retaguarda/ilhas', dados),
    alterar: (id, dados) => patch(`/retaguarda/ilhas/${id}`, dados),
    // null = volta à ilha padrão. A ilha de vários produtos de uma vez: produtos.emLote.
    daCategoria: (categoriaId, ilhaId) => put(`/retaguarda/categorias/${categoriaId}/ilha`, { ilhaId }),
    // Opção da loja: ordem de produção também nas ilhas sem impressora própria.
    opcoes: () => get('/retaguarda/impressao'),
    definirOpcoes: (dados) => put('/retaguarda/impressao', dados),
  },
  categorias: {
    listar: () => get('/retaguarda/categorias'),
    criar: (dados) => post('/retaguarda/categorias', dados),
    alterar: (id, dados) => patch(`/retaguarda/categorias/${id}`, dados),
  },
  produtos: {
    listar: () => get('/retaguarda/produtos'),
    criar: (dados) => post('/retaguarda/produtos', dados),
    alterar: (id, dados) => put(`/retaguarda/produtos/${id}`, dados),
    disponivelHoje: (id, disponivelHoje) => patch(`/retaguarda/produtos/${id}/disponivel-hoje`, { disponivelHoje }),
    descricao: (id, descricao) => patch(`/retaguarda/produtos/${id}/descricao`, { descricao }),
    // Alterar em lote: { produtoIds, alteracao } (tudo ou nada).
    emLote: (corpo) => post('/retaguarda/produtos/lote', corpo),
    // Banco de imagens da plataforma: foto e descrição sugeridas pelo nome ({ sugestao | null }).
    sugestaoDeImagem: (nome) => get(`/retaguarda/catalogo-imagens/sugestao${consulta({ nome })}`),
    // Foto enviada do computador (corpo = o arquivo) → { imagemUrl } para o campo da foto.
    enviarFoto: (arquivo) => post('/retaguarda/produtos/imagens', arquivo),
  },
  cardapioDoDia: {
    obter: (turnoId) => get(`/retaguarda/cardapio-do-dia${consulta({ turnoId })}`),
    liberarTudo: (turnoId) => post('/retaguarda/cardapio-do-dia/liberar-tudo', { turnoId }),
  },
  turnos: {
    listar: () => get('/retaguarda/turnos'),
    criar: (nome) => post('/retaguarda/turnos', { nome }),
    alterar: (id, dados) => patch(`/retaguarda/turnos/${id}`, dados),
    definirHorarios: (id, horarios) => put(`/retaguarda/turnos/${id}/horarios`, { horarios }),
    // O que a exclusão muda ({ turno, produtos }: os produtos que só estão neste turno).
    previaExclusao: (id) => get(`/retaguarda/turnos/${id}/exclusao`),
    excluir: (id) => apagar(`/retaguarda/turnos/${id}`),
  },
  // Frete da loja (`id` = id do bairro): todos os bairros das cidades dela, com a taxa da loja ou a do Taaki.
  bairros: {
    listar: () => get('/retaguarda/bairros'),
    // "Outro local" (só motoboy próprio): { nome, taxaCentavos }.
    criar: (dados) => post('/retaguarda/bairros', dados),
    // { taxaCentavos } (null = volta ao valor do Taaki) e, só no local da loja, { ativo }.
    alterar: (id, dados) => patch(`/retaguarda/bairros/${id}`, dados),
    // Liga/desliga uma outra cidade (a loja entrega em todos os bairros dela).
    ligarCidade: (cidadeId, ligada) => put(`/retaguarda/bairros/cidades/${cidadeId}`, { ligada }),
    // Taxas num turno: os bairros com taxa própria (os de fora voltam à taxa normal).
    taxasDoTurno: (turnoId, taxas) => put(`/retaguarda/bairros/turnos/${turnoId}`, { taxas }),
  },
  // Perfil da loja (cor e logo; o ADMIN define o padrão).
  perfil: {
    obter: () => get('/retaguarda/perfil'),
    cor: (corPrimaria) => put('/retaguarda/perfil/cor', { corPrimaria }),
    logo: (arquivo) => put('/retaguarda/perfil/logo', arquivo),
    voltarAoPadrao: () => post('/retaguarda/perfil/padrao'),
    localizacao: (pino) => put('/retaguarda/perfil/localizacao', pino),
  },
  // Pagamento online: conta Mercado Pago da loja (OAuth) e o interruptor.
  pagamentoOnline: {
    obter: () => get('/retaguarda/pagamento-online'),
    conectar: (origem) => post('/retaguarda/pagamento-online/conectar', { origem }),
    desconectar: (confirmar) => post('/retaguarda/pagamento-online/desconectar', { confirmar }),
    ativo: (ativo) => put('/retaguarda/pagamento-online/ativo', { ativo }),
  },
  // Fechamento semanal com o Taaki (livro-razão da loja).
  fechamento: {
    obter: () => get('/retaguarda/fechamento'),
    detalhe: (id) => get(`/retaguarda/fechamento/${id}`),
  },
  // Mapa do pino da loja (chave web e busca pelo servidor).
  mapa: {
    config: () => get('/retaguarda/mapa/config'),
    buscar: (texto) => post('/retaguarda/mapa/geocodificar', { texto }),
  },
  // Só ADMIN (plataforma).
  plataforma: {
    mapas: {
      config: () => get('/plataforma/mapas/config'),
      buscar: (texto) => post('/plataforma/mapas/geocodificar', { texto }),
    },
    lojas: {
      listar: () => get('/plataforma/lojas'),
      criar: (dados) => post('/plataforma/lojas', dados),
      alterar: (id, dados) => patch(`/plataforma/lojas/${id}`, dados),
      logoPadrao: (id, arquivo) => put(`/plataforma/lojas/${id}/logo-padrao`, arquivo),
      criarDono: (id, dados) => post(`/plataforma/lojas/${id}/dono`, dados),
      donos: (id) => get(`/plataforma/lojas/${id}/donos`),
      redefinirSenhaDoDono: (id, usuarioId, senha) => put(`/plataforma/lojas/${id}/donos/${usuarioId}/senha`, { senha }),
    },
    anuncios: {
      listar: () => get('/plataforma/anuncios'),
      enviarImagem: (arquivo) => post('/plataforma/anuncios/imagens', arquivo),
      imagem: (id) => get(`/plataforma/anuncios/imagens/${id}`),
      criar: (dados) => post('/plataforma/anuncios', dados),
      alterar: (id, dados) => patch(`/plataforma/anuncios/${id}`, dados),
      metricas: ({ de, ate, anuncioId } = {}) => get(`/plataforma/anuncios/metricas${consulta({ de, ate, anuncioId })}`),
    },
    // Entregadores do Taaki, Etapa 3: entregas em andamento, dinheiro pendente, ocorrências e clientes marcados.
    entregas: {
      emAndamento: () => get('/plataforma/entregas/em-andamento'),
      esperando: () => get('/plataforma/entregas/esperando'),
      reabrir: (pedidoId) => post(`/plataforma/entregas/${pedidoId}/reabrir`),
      liberarDinheiro: (pedidoId) => post(`/plataforma/entregas/${pedidoId}/liberar-dinheiro`),
      finalizar: (pedidoId) => post(`/plataforma/entregas/${pedidoId}/finalizar`),
      ocorrencias: (tipo) => get(`/plataforma/entregas/ocorrencias${consulta({ tipo })}`),
      clientesMarcados: () => get('/plataforma/clientes-marcados'),
      desmarcarCliente: (id) => post(`/plataforma/clientes/${id}/desmarcar`),
    },
    pagamentosEntregadores: {
      listar: ({ dia, status } = {}) => get(`/plataforma/pagamentos-entregadores${consulta({ dia, status })}`),
      detalhe: (id) => get(`/plataforma/pagamentos-entregadores/${id}`),
      pagar: (id, dados) => post(`/plataforma/pagamentos-entregadores/${id}/pago`, dados),
    },
    // Agora (stories das lojas): moderação das denúncias.
    agora: {
      listar: (filtro) => get(`/plataforma/agora${consulta({ filtro })}`),
      imagem: (id) => get(`/plataforma/agora/${id}/imagem`),
      remover: (id, motivo) => post(`/plataforma/agora/${id}/remover`, { motivo }),
    },
    alertas: {
      listar: () => get('/plataforma/alertas'),
      contagem: () => get('/plataforma/alertas/contagem'),
      resolver: (id) => patch(`/plataforma/alertas/${id}/resolvido`),
    },
    pagamentos: {
      listar: ({ acao, pedidoId } = {}) =>
        get(`/plataforma/pagamentos?acao=${acao ? 'sim' : 'nao'}${pedidoId ? `&pedidoId=${pedidoId}` : ''}`),
      estornar: (pedidoId, dados) => post(`/plataforma/pedidos/${pedidoId}/estornar`, dados),
      tentarEstorno: (id) => post(`/plataforma/pagamentos/${id}/tentar-estorno`),
      resolvido: (id, observacao) => post(`/plataforma/pagamentos/${id}/resolvido`, { observacao }),
    },
    financeiro: {
      listar: ({ status, lojaId } = {}) => get(`/plataforma/financeiro${consulta({ status, lojaId })}`),
      campanha: () => get('/plataforma/financeiro/campanha'),
      semanaAtual: (lojaId) => get(`/plataforma/financeiro/lojas/${lojaId}/semana-atual`),
      detalhe: (id) => get(`/plataforma/financeiro/fechamentos/${id}`),
      quitar: (id, dados) => post(`/plataforma/financeiro/fechamentos/${id}/quitar`, dados),
      ajuste: (dados) => post('/plataforma/financeiro/ajustes', dados),
    },
    solicitacoes: {
      listar: () => get('/plataforma/solicitacoes-exclusao'),
      atender: (id) => patch(`/plataforma/solicitacoes-exclusao/${id}/atendida`),
    },
    cidades: {
      listar: () => get('/plataforma/cidades'),
      criar: (dados) => post('/plataforma/cidades', dados),
      alterar: (id, dados) => patch(`/plataforma/cidades/${id}`, dados),
    },
    bairros: {
      listar: () => get('/plataforma/bairros'),
      criar: (dados) => post('/plataforma/bairros', dados),
      alterar: (id, dados) => patch(`/plataforma/bairros/${id}`, dados),
    },
    /** Tabela de bairros do Taaki, por cidade (o valor das lojas com entregador do Taaki e o padrão das outras). */
    bairrosTaaki: {
      listar: () => get('/plataforma/bairros-taaki'),
      definir: (bairroId, dados) => put(`/plataforma/bairros-taaki/${bairroId}`, dados),
      remover: (bairroId) => apagar(`/plataforma/bairros-taaki/${bairroId}`),
      definirPadrao: (cidadeId, taxaCentavos) => put('/plataforma/bairros-taaki/padrao', { cidadeId, taxaCentavos }),
    },
    entregadores: {
      listar: () => get('/plataforma/entregadores'),
      criar: (dados) => post('/plataforma/entregadores', dados),
      alterar: (id, dados) => patch(`/plataforma/entregadores/${id}`, dados),
      desativar: (id) => post(`/plataforma/entregadores/${id}/desativar`),
      reativar: (id) => post(`/plataforma/entregadores/${id}/reativar`),
      redefinirAcesso: (id, senha) => put(`/plataforma/entregadores/${id}/senha`, { senha }),
    },
    // Desconto no frete de outra cidade (Lote B): ligado, valor e número de compras.
    descontoFrete: {
      obter: () => get('/plataforma/desconto-frete'),
      salvar: (dados) => put('/plataforma/desconto-frete', dados),
    },
    // Cupons da aba "Cupons" do app: cadastro, quem pegou e onde foi usado.
    cupons: {
      listar: () => get('/plataforma/cupons'),
      criar: (dados) => post('/plataforma/cupons', dados),
      salvar: (id, dados) => patch(`/plataforma/cupons/${id}`, dados),
      detalhe: (id) => get(`/plataforma/cupons/${id}`),
      relatorio: ({ de, ate, cupomId } = {}) => get(`/plataforma/cupons/relatorio${consulta({ de, ate, cupomId })}`),
    },
    cupomLancamento: {
      obter: () => get('/plataforma/cupom-lancamento'),
      salvar: (dados) => put('/plataforma/cupom-lancamento', dados),
      relatorio: ({ de, ate } = {}) => get(`/plataforma/cupom-lancamento/relatorio${consulta({ de, ate })}`),
    },
    // Controle de atualizações do app (modo e builds por plataforma).
    versoesApp: {
      listar: () => get('/plataforma/versoes-app'),
      salvar: (plataforma, dados) => put(`/plataforma/versoes-app/${plataforma}`, dados),
    },
    configuracoes: {
      obter: () => get('/plataforma/configuracoes'),
      salvar: (dados) => put('/plataforma/configuracoes', dados),
    },
    // Tela "Clientes": busca, desvincular telefone, desmarcar o número e o histórico.
    clientes: {
      buscar: (busca) => get(`/plataforma/clientes${consulta({ busca })}`),
      desvincularTelefone: (id, motivo) => post(`/plataforma/clientes/${id}/desvincular-telefone`, { motivo }),
      desmarcarTelefone: (telefone) => post('/plataforma/telefones/desmarcar', { telefone }),
      historico: () => get('/plataforma/clientes/desvinculos'),
    },
  },
  estoque: {
    obter: () => get('/retaguarda/estoque'),
    entrada: (dados) => post('/retaguarda/estoque/entrada', dados),
    ajuste: (dados) => post('/retaguarda/estoque/ajuste', dados),
    movimentacoes: (filtro) => get(`/retaguarda/estoque/movimentacoes${consulta(filtro)}`),
    criarInsumo: (dados) => post('/retaguarda/insumos', dados),
    alterarInsumo: (id, dados) => put(`/retaguarda/insumos/${id}`, dados),
  },
  /** Modo HÍBRIDO: o termo que o dono aceita (o ADMIN só lê). */
  hibrido: {
    termo: () => get('/retaguarda/hibrido/termo'),
    aceitar: (versao) => post('/retaguarda/hibrido/termo', { versao }),
  },
  /** "Aceita retirada no balcão" (app e site) da loja. */
  retirada: {
    obter: () => get('/retaguarda/retirada'),
    definir: (ativo) => put('/retaguarda/retirada', { ativo }),
  },
  /** "Salão pelo celular" (app Taaki Garçom) da loja. */
  salaoCelular: {
    obter: () => get('/retaguarda/salao-celular'),
    definir: (ativo) => put('/retaguarda/salao-celular', { ativo }),
  },
  usuarios: {
    listar: () => get('/usuarios'),
    criar: (dados) => post('/usuarios', dados),
    desativar: (id) => patch(`/usuarios/${id}/desativar`),
    reativar: (id) => patch(`/usuarios/${id}/reativar`),
    trocarSenha: (id, senha) => patch(`/usuarios/${id}/senha`, { senha }),
  },
  relatorios: {
    dia: (data) => get(`/retaguarda/relatorios/dia${consulta({ data })}`),
    imprimir: (data) => post('/retaguarda/relatorios/dia/imprimir', { data }),
    caixas: (data) => get(`/retaguarda/caixas${consulta({ data })}`),
  },
  config: {
    obter: () => get('/retaguarda/config'),
    salvar: (dados) => put('/retaguarda/config', dados),
  },
};
