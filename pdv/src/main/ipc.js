/**
 * Canais IPC (renderer → main). Cada handler valida os argumentos, só fala
 * com rotas fixas da API e devolve `{ ok: true, dados }` ou
 * `{ ok: false, erro: { mensagem, codigo, status } }` (Error não atravessa
 * o IPC com campos extras).
 */

import { criarConsultaCep } from './cep.js';
import { recusaDoPapel } from './loja.js';
// Aceite manual: motivos que a loja escolhe ao recusar (o "Outro" sem texto).
import { MOTIVOS_DA_LOJA as MOTIVOS_RECUSA } from '@restaurante/shared/aceite';

export const FORMAS_PAGAMENTO = ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'];
export const TEMPO_MIN = 1;
export const TEMPO_MAX = 240;

class ErroEntrada extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.codigo = 'VALIDACAO';
    this.status = 400;
  }
}

function texto(valor, nome, max = 200) {
  if (typeof valor !== 'string' || !valor.trim() || valor.length > max) throw new ErroEntrada(`Informe ${nome}`);
  return valor;
}

function idValido(valor, nome = 'o registro') {
  if (!Number.isInteger(valor) || valor <= 0) throw new ErroEntrada(`${nome[0].toUpperCase()}${nome.slice(1)} inválido`);
  return valor;
}

function idDaIlha(valor) {
  if (!Number.isInteger(valor) || valor <= 0) throw new ErroEntrada('Ilha inválida');
  return valor;
}

/**
 * Impressora física (tela "Impressoras"): só os campos que a API aceita. USB = nome no Windows;
 * rede = IP e porta (padrão 9100). A API confere de novo.
 */
export function impressoraParaApi(d) {
  if (!d || typeof d !== 'object') throw new ErroEntrada('Informe a impressora');
  const tipo = d.tipo === 'REDE' ? 'REDE' : d.tipo === 'USB' ? 'USB' : null;
  if (!tipo) throw new ErroEntrada('Escolha USB ou rede');
  const largura = Number(d.largura ?? 48);
  if (![48, 32].includes(largura)) throw new ErroEntrada('Largura deve ser 48 ou 32 colunas');
  const tabela = ['cp860', 'cp850', 'cp437', 'ascii'].includes(d.tabela) ? d.tabela : 'cp860';
  const base = { tipo, largura, tabela, guilhotina: d.guilhotina !== false, qrMapa: d.qrMapa !== false };
  if (tipo === 'USB') {
    const nome = typeof d.nomeWindows === 'string' ? d.nomeWindows.trim() : '';
    if (!nome || nome.length > 256) throw new ErroEntrada('Escolha a impressora instalada no Windows');
    return { ...base, nomeWindows: nome };
  }
  const ip = typeof d.ip === 'string' ? d.ip.trim() : '';
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || ip.split('.').some((n) => Number(n) > 255)) {
    throw new ErroEntrada('IP inválido (ex.: 192.168.0.50)');
  }
  const porta = d.porta == null || d.porta === '' ? 9100 : Number(d.porta);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new ErroEntrada('Porta inválida');
  return { ...base, ip, porta };
}

/** Texto opcional: string (cortada em `max`) ou null. */
const opcional = (v, max) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : null);

/** Só os campos de endereço que a API aceita (o renderer não injeta outros). */
export function enderecoParaApi(e) {
  if (!e || typeof e !== 'object') throw new ErroEntrada('Informe o endereço');
  return {
    rua: String(e.rua ?? ''),
    numero: String(e.numero ?? ''),
    complemento: opcional(e.complemento, 120),
    referencia: opcional(e.referencia, 200),
    bairroId: Number(e.bairroId),
    cep: opcional(e.cep, 9),
    cidade: opcional(e.cidade, 60),
    estado: opcional(e.estado, 30),
  };
}

/** Nome, telefone, e-mail e observação do cliente (cadastro e edição). */
export function clienteParaApi(d) {
  return {
    nome: String(d?.nome ?? ''),
    telefone: String(d?.telefone ?? ''),
    email: opcional(d?.email, 120),
    observacao: opcional(d?.observacao, 300),
  };
}

/** Inteiro >= 0 ou null (centavos opcionais do pedido). */
const centavosOpcionais = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

/**
 * Adicionais de um item: só id e quantidade por unidade (1 a 10), até 20, sem
 * repetir. Nunca preço nem nome: a API usa os do banco.
 */
export function adicionaisParaApi(lista) {
  if (lista == null) return [];
  if (!Array.isArray(lista) || lista.length > 20) throw new ErroEntrada('Adicionais inválidos (até 20)');
  const saida = lista.map((a) => {
    const quantidade = a?.quantidade;
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 10) throw new ErroEntrada('Quantidade do adicional inválida (1 a 10)');
    return { adicionalId: idValido(a?.adicionalId, 'o adicional'), quantidade };
  });
  if (new Set(saida.map((a) => a.adicionalId)).size !== saida.length) throw new ErroEntrada('Adicional repetido');
  return saida;
}

/**
 * Pizza de um item: tamanho, sabores (ids, 1 a 6, sem repetir) e borda (id ou null). Nunca preço
 * nem nome: a API usa os do banco e confere o máximo do tamanho e a mistura doce/salgado.
 */
export function pizzaParaApi(p) {
  if (p == null) return null;
  if (typeof p !== 'object' || !Array.isArray(p.sabores) || p.sabores.length < 1 || p.sabores.length > 6) {
    throw new ErroEntrada('Pizza inválida (escolha de 1 a 6 sabores)');
  }
  const sabores = p.sabores.map((s) => idValido(s, 'o sabor'));
  if (new Set(sabores).size !== sabores.length) throw new ErroEntrada('Sabor repetido na pizza');
  return { tamanhoId: idValido(p.tamanhoId, 'o tamanho'), sabores, bordaId: p.bordaId == null ? null : idValido(p.bordaId, 'a borda') };
}

/**
 * Só os campos do pedido da equipe (delivery do WhatsApp ou encomenda); itens
 * só com produto, quantidade, observação e adicionais (id e quantidade). Nunca preço: o total sai da API.
 */
export function pedidoParaApi(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.itens)) throw new ErroEntrada('Pedido inválido');
  if (!FORMAS_PAGAMENTO.includes(d.formaPagamento)) throw new ErroEntrada('Escolha a forma de pagamento');
  const encomenda = d.encomenda === true;
  // Retirada no balcão: delivery ou encomenda (sem endereço e sem taxa).
  const retirarNoBalcao = d.retirarNoBalcao === true;
  if (encomenda && (typeof d.agendadoPara !== 'string' || Number.isNaN(Date.parse(d.agendadoPara)))) {
    throw new ErroEntrada('Informe a data e o horário da encomenda');
  }
  return {
    clienteId: idValido(d.clienteId, 'cliente'),
    enderecoId: retirarNoBalcao ? null : idValido(d.enderecoId, 'endereço'),
    itens: d.itens.slice(0, 50).map((i) => {
      const adicionais = adicionaisParaApi(i?.adicionais);
      const pizza = pizzaParaApi(i?.pizza);
      return {
        produtoId: Number(i?.produtoId),
        quantidade: Number(i?.quantidade),
        observacao: opcional(i?.observacao, 140),
        ...(adicionais.length && { adicionais }),
        ...(pizza && { pizza }),
        // Opção escolhida (ex.: Jarra): só o id; o preço é o da opção no banco.
        ...(i?.opcaoId != null && { opcaoId: idValido(i.opcaoId, 'a opção') }),
        // Outras escolhas: só ids (até 75, como a API).
        ...(Array.isArray(i?.escolhas) && i.escolhas.length && { escolhas: i.escolhas.slice(0, 75).map((e) => idValido(e, 'a escolha')) }),
      };
    }),
    formaPagamento: d.formaPagamento,
    trocoParaCentavos: Number.isInteger(d.trocoParaCentavos) ? d.trocoParaCentavos : null,
    chaveIdempotencia: typeof d.chaveIdempotencia === 'string' ? d.chaveIdempotencia : undefined,
    encomenda,
    agendadoPara: encomenda ? new Date(d.agendadoPara).toISOString() : null,
    retirarNoBalcao,
    descontoCentavos: centavosOpcionais(d.descontoCentavos) ?? 0,
    taxaEntregaCentavos: retirarNoBalcao ? null : centavosOpcionais(d.taxaEntregaCentavos),
    observacao: opcional(d.observacao, 200),
    pagoAgora: d.pagoAgora === true,
  };
}

/** Status que o painel pode escolher (o resto é finalizar/cancelar). */
export const STATUS_ANDAMENTO = ['ABERTO', 'EM_PREPARO', 'SAIU_ENTREGA'];

/** "hoje" ou AAAA-MM-DD (dia operacional do painel). */
function dataValida(valor) {
  if (valor === 'hoje' || (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor))) return valor;
  throw new ErroEntrada('Data inválida');
}

/** Peso máximo aceito pela API para o prato por kg (gramas). */
export const PESO_MAX_GRAMAS = 5000;

/** Comanda nova: só nome e mesa. */
export function comandaParaApi(d) {
  return {
    nomeCliente: texto(d?.nomeCliente, 'o nome do cliente', 60).trim(),
    mesaRotulo: opcional(d?.mesaRotulo, 10),
  };
}

/** Item da comanda: produto e quantidade, ou peso (por kg). Nunca preço. */
export function itemComandaParaApi(d) {
  if (!d || typeof d !== 'object') throw new ErroEntrada('Item inválido');
  const item = { produtoId: idValido(d.produtoId, 'produto') };
  if (d.pesoGramas != null) {
    if (!Number.isInteger(d.pesoGramas) || d.pesoGramas <= 0 || d.pesoGramas > PESO_MAX_GRAMAS) {
      throw new ErroEntrada(`Peso inválido (1 a ${PESO_MAX_GRAMAS} g)`);
    }
    item.pesoGramas = d.pesoGramas;
  } else {
    item.quantidade = Number.isInteger(d.quantidade) ? d.quantidade : 1;
  }
  const observacao = opcional(d.observacao, 140);
  if (observacao) item.observacao = observacao;
  const adicionais = adicionaisParaApi(d.adicionais);
  if (adicionais.length) item.adicionais = adicionais;
  const pizza = pizzaParaApi(d.pizza);
  if (pizza) item.pizza = pizza;
  if (d.opcaoId != null) item.opcaoId = idValido(d.opcaoId, 'a opção');
  if (Array.isArray(d.escolhas) && d.escolhas.length) item.escolhas = d.escolhas.slice(0, 75).map((e) => idValido(e, 'a escolha'));
  return item;
}

/** Itens de uma linha da comanda: ids do banco, sem repetir (até 100, como a API). */
function idsDeItens(lista) {
  if (!Array.isArray(lista) || lista.length === 0 || lista.length > 100) throw new ErroEntrada('Itens inválidos');
  const ids = lista.map((v) => idValido(v, 'o item'));
  if (new Set(ids).size !== ids.length) throw new ErroEntrada('Item repetido');
  return ids;
}

/** Observação das unidades escolhidas de uma linha (vazia = apaga). */
export function observacaoItensParaApi(d) {
  return { itemIds: idsDeItens(d?.itemIds), observacao: opcional(d?.observacao, 140)?.trim() ?? null };
}

/** Adicionais das unidades escolhidas de uma linha (lista vazia = tira todos). */
export function adicionaisItensParaApi(d) {
  return { itemIds: idsDeItens(d?.itemIds), adicionais: adicionaisParaApi(d?.adicionais ?? []) };
}

/** Quantidade de uma linha (0 = remove a linha). */
export function quantidadeItensParaApi(d) {
  const q = d?.quantidade;
  if (!Number.isInteger(q) || q < 0 || q > 99) throw new ErroEntrada('Quantidade inválida (0 a 99)');
  return { itemIds: idsDeItens(d?.itemIds), quantidade: q };
}

/** Tipos do informe de insumo do dia (contagem ou chegou mais). */
export const TIPOS_INFORME = ['SUBSTITUIR', 'SOMAR'];
export const INFORMES_MAX = 50;
export const QUANTIDADE_INFORME_MAX = 1_000_000;

/**
 * Informe dos insumos do dia: só id, tipo e quantidade inteira (0 a 1.000.000), sem repetir o
 * insumo, de 1 a 50 de uma vez. A API confere de novo (e se o insumo é desta loja).
 */
export function informesParaApi(lista) {
  if (!Array.isArray(lista) || !lista.length) throw new ErroEntrada('Informe o estoque de pelo menos um insumo');
  if (lista.length > INFORMES_MAX) throw new ErroEntrada(`No máximo ${INFORMES_MAX} insumos de uma vez`);
  const vistos = new Set();
  const informes = lista.map((i) => {
    const insumoId = idValido(i?.insumoId, 'insumo');
    if (vistos.has(insumoId)) throw new ErroEntrada('Insumo repetido no informe');
    vistos.add(insumoId);
    if (!TIPOS_INFORME.includes(i?.tipo)) throw new ErroEntrada('Escolha substituir ou somar');
    const q = i?.quantidade;
    if (!Number.isInteger(q) || q < 0 || q > QUANTIDADE_INFORME_MAX) throw new ErroEntrada('Quantidade inválida (número inteiro, 0 ou mais)');
    return { insumoId, tipo: i.tipo, quantidade: q };
  });
  return { informes };
}

/**
 * Finalizar a comanda. Sem a forma (vazia ou ausente): a API só finaliza com tudo recebido.
 * Com ela (atalho do fechamento do caixa): recebe o que falta nela antes.
 */
export function fechamentoParaApi(d) {
  const forma = d?.formaPagamento ?? '';
  if (forma !== '' && !FORMAS_PAGAMENTO.includes(forma)) throw new ErroEntrada('Escolha a forma de pagamento');
  return { ...(forma && { formaPagamento: forma }), imprimirConta: d?.imprimirConta === true };
}

/** Ids opcionais (itens ou partes) para receber: lista, sem repetir, até 200. */
function idsOpcionais(lista, nome) {
  if (lista == null) return [];
  if (!Array.isArray(lista) || lista.length > 200) throw new ErroEntrada(`${nome} inválidos`);
  const ids = lista.map((v) => idValido(v, nome.toLowerCase()));
  if (new Set(ids).size !== ids.length) throw new ErroEntrada(`${nome} repetidos`);
  return ids;
}

/** "Receber": itens e partes escolhidos, forma, troco (só dinheiro) e o valor que a tela mostrou. */
export function recebimentoParaApi(d) {
  const itemIds = idsOpcionais(d?.itemIds, 'Itens');
  const parteIds = idsOpcionais(d?.parteIds, 'Partes');
  if (!itemIds.length && !parteIds.length) throw new ErroEntrada('Escolha o que receber');
  if (!FORMAS_PAGAMENTO.includes(d?.formaPagamento)) throw new ErroEntrada('Escolha a forma de pagamento');
  const corpo = { itemIds, parteIds, formaPagamento: d.formaPagamento };
  const troco = d?.trocoParaCentavos;
  if (troco != null) {
    if (d.formaPagamento !== 'DINHEIRO' || !Number.isInteger(troco) || troco <= 0 || troco > 10_000_000) {
      throw new ErroEntrada('Valor recebido inválido');
    }
    corpo.trocoParaCentavos = troco;
  }
  const esperado = d?.valorEsperadoCentavos;
  if (esperado != null) {
    if (!Number.isInteger(esperado) || esperado < 0) throw new ErroEntrada('Valor inválido');
    corpo.valorEsperadoCentavos = esperado;
  }
  return corpo;
}

/** "Dividir em N partes": de 2 a 20. */
export function divisaoParaApi(partes) {
  if (!Number.isInteger(partes) || partes < 2 || partes > 20) throw new ErroEntrada('Divida em 2 a 20 partes');
  return { partes };
}

/** Teto de sanidade para valores do caixa (R$ 100.000,00), igual ao da API. */
export const VALOR_CAIXA_MAX = 10_000_000;
export const TIPOS_MOVIMENTO_CAIXA = ['SANGRIA', 'SUPRIMENTO'];

function centavosCaixa(valor, { minimo = 0, nome = 'o valor' } = {}) {
  if (!Number.isInteger(valor) || valor < minimo || valor > VALOR_CAIXA_MAX) throw new ErroEntrada(`Informe ${nome}`);
  return valor;
}

export const aberturaCaixaParaApi = (valor) => ({
  valorInicialCentavos: centavosCaixa(valor, { nome: 'o valor inicial' }),
});

export function movimentoCaixaParaApi(d) {
  if (!TIPOS_MOVIMENTO_CAIXA.includes(d?.tipo)) throw new ErroEntrada('Escolha sangria ou suprimento');
  return {
    tipo: d.tipo,
    valorCentavos: centavosCaixa(d.valorCentavos, { minimo: 1 }),
    motivo: texto(d.motivo, 'o motivo', 140).trim(),
  };
}

/** Fechamento cego: só o contado e a observação (nada de esperado vindo do renderer). */
export function fechamentoCaixaParaApi(d) {
  return {
    valorContadoCentavos: centavosCaixa(d?.valorContadoCentavos, { nome: 'o valor contado' }),
    observacao: opcional(d?.observacao, 500),
  };
}

/** Slug de loja (o mesmo formato da API). */
function slugValido(valor) {
  if (typeof valor !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(valor) || valor.length > 60) throw new ErroEntrada('Loja inválida');
  return valor;
}

/** Chave da NFC-e: 44 números (espaços e pontos são tirados); vazio = apagar. A API confere o dígito. */
export function chaveNfceParaApi(valor) {
  if (valor == null) return { chaveNfce: null };
  const digitos = String(valor).replace(/[\s.]/g, '');
  if (!digitos) return { chaveNfce: null };
  if (!/^\d{44}$/.test(digitos)) throw new ErroEntrada('A chave da NFC-e tem 44 números');
  return { chaveNfce: digitos };
}

/** Só o link do Google Maps com o pino ("Abrir no mapa"); qualquer outro endereço é recusado. */
const LINK_MAPA = /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=-?\d{1,2}(\.\d{1,6})?,-?\d{1,3}(\.\d{1,6})?$/;
export function linkMapaValido(valor) {
  if (typeof valor !== 'string' || !LINK_MAPA.test(valor)) throw new ErroEntrada('Link do mapa inválido');
  return valor;
}

/** Contato do pedido: só `tel:` com o número ou o WhatsApp (wa.me) com o número e um texto. */
const LINK_TEL = /^tel:\d{10,13}$/;
const LINK_WHATS = /^https:\/\/wa\.me\/\d{12,13}(\?text=[A-Za-z0-9%._~!*'()-]{0,600})?$/;
export function linkContatoValido(valor) {
  if (typeof valor !== 'string' || !(LINK_TEL.test(valor) || LINK_WHATS.test(valor))) throw new ErroEntrada('Link de contato inválido');
  return valor;
}

export function validarMinutos(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (!Number.isInteger(valor) || valor < TEMPO_MIN || valor > TEMPO_MAX) {
    throw new ErroEntrada(`Use um número inteiro de ${TEMPO_MIN} a ${TEMPO_MAX}`);
  }
  return valor;
}

/**
 * @param {{
 *   config: ReturnType<typeof import('./config.js').criarConfig>,
 *   api: ReturnType<typeof import('./clienteApi.js').criarClienteApi>,
 *   tempoReal: ReturnType<typeof import('./tempoReal.js').criarTempoReal>,
 *   agente: ReturnType<typeof import('./agente-impressao/agente.js').criarAgente>,
 *   listarImpressoras: () => Promise<string[]>,
 *   versao: string,
 *   loja: ReturnType<typeof import('./loja.js').criarEstadoLoja>,
 *   abrirExterno?: (url: string) => Promise<void>,  // shell.openExternal (navegador/app do Maps)
 * }} deps
 * @returns {Record<string, (...args: any[]) => Promise<unknown>>}
 */
export function criarHandlers({ config, api, tempoReal, agente, listarImpressoras, versao, loja, consultarCep = criarConsultaCep(), abrirExterno = async () => {} }) {
  function parar() {
    tempoReal.desligar();
    agente.desligar();
  }

  /** Busca a identidade da loja (nome, logo, cor) e liga o tempo real e a impressão nela. */
  async function entrarNaLoja() {
    const { loja: identidade } = await api.requisitar('GET', '/equipe/loja');
    const comLogo = await loja.definirIdentidade(identidade);
    tempoReal.ligar();
    agente.ligar();
    return comLogo;
  }

  /**
   * Depois do login/restauração: DONO e ATENDENTE entram na loja deles; o
   * ADMIN, na loja que escolheu da última vez (se ainda existir), senão
   * `loja: null` e o renderer mostra a escolha.
   */
  async function aposLogin(usuario) {
    if (!usuario) return usuario;
    // Garçom entra só no app do celular: encerra a sessão e avisa na tela de login.
    const recusa = recusaDoPapel(usuario.papel);
    if (recusa) {
      await api.sair();
      throw Object.assign(new ErroEntrada(recusa), { status: 403, codigo: 'SEM_PERMISSAO' });
    }
    parar();
    loja.iniciar(usuario, usuario.papel === 'ADMIN' ? config.lojaAdmin() : null);
    if (loja.precisaEscolher()) return { ...usuario, loja: null };
    try {
      return { ...usuario, loja: await entrarNaLoja() };
    } catch (err) {
      // Loja lembrada do ADMIN que sumiu ou ficou proibida: escolhe de novo.
      if (loja.ehAdmin() && [400, 403, 404].includes(err?.status)) {
        loja.escolher(null);
        config.definirLojaAdmin(null);
        return { ...usuario, loja: null };
      }
      throw err;
    }
  }

  function exigirAdmin() {
    if (!loja.ehAdmin()) throw Object.assign(new ErroEntrada('Só o administrador escolhe a loja'), { status: 403, codigo: 'SEM_PERMISSAO' });
  }

  return {
    'config:obter': async () => ({ ...config.obter(), versao }),

    'config:definirApiUrl': async (url) => {
      // Trocar de servidor com sessão aberta misturaria tokens de servidores diferentes.
      if (api.logado()) throw new ErroEntrada('Saia da conta antes de trocar o servidor');
      try {
        return { apiUrl: config.definirApiUrl(url) };
      } catch (err) {
        throw new ErroEntrada(err.message);
      }
    },

    'sessao:restaurar': async () => aposLogin(await api.restaurar()),

    'sessao:entrar': async (email, senha) =>
      aposLogin(await api.entrar(texto(email, 'o email').trim(), texto(senha, 'a senha', 72))),

    'sessao:sair': async () => {
      parar();
      loja.limpar();
      await api.sair();
      return null;
    },

    /** ADMIN: lojas para escolher (as inativas também: a equipe pode estar montando). */
    'lojas:listar': async () => {
      exigirAdmin();
      const { lojas } = await api.requisitar('GET', '/plataforma/lojas');
      return lojas.map((l) => ({ slug: l.slug, nome: l.nome, ativa: l.ativa, corPrimaria: l.corPrimaria ?? null }));
    },

    /** ADMIN: trabalha nesta loja (null = volta para a escolha). */
    'loja:escolher': async (slug) => {
      exigirAdmin();
      parar();
      if (slug == null) {
        loja.escolher(null);
        await loja.definirIdentidade(null);
        return null;
      }
      loja.escolher(slugValido(slug));
      try {
        const identidade = await entrarNaLoja();
        config.definirLojaAdmin(slug);
        return identidade;
      } catch (err) {
        loja.escolher(null);
        throw err;
      }
    },

    /** Identidade atual (relida da API: a retaguarda pode ter trocado logo ou cor). */
    'loja:atual': async () => {
      if (!loja.identidade()) return null;
      const { loja: identidade } = await api.requisitar('GET', '/equipe/loja');
      return loja.definirIdentidade(identidade);
    },

    'tempoReal:status': async () => tempoReal.status(),

    // Sem filtro de canal: a API já tira os pedidos que esperam o pagamento online (e os expirados),
    // e o renderer tira as comandas do salão. Assim um canal novo nunca fica invisível no painel.
    'pedidos:fila': async () => api.requisitar('GET', '/equipe/pedidos?dataRef=hoje'),

    /** Painel: todos os pedidos do dia operacional (o PDV filtra status, tipo e busca). */
    'pedidos:listar': async (dataRef) =>
      // Aceite manual: os que esperam o aceite vêm mesmo sendo de outro dia operacional.
      api.requisitar('GET', `/equipe/pedidos?dataRef=${dataValida(dataRef)}&status=todos&aguardando=todos`),

    'pedidos:status': async (id, status) => {
      if (!STATUS_ANDAMENTO.includes(status)) throw new ErroEntrada('Status inválido');
      return api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/status`, { status });
    },

    'pedidos:agendamento': async (id, agendadoPara) => {
      if (typeof agendadoPara !== 'string' || Number.isNaN(Date.parse(agendadoPara))) {
        throw new ErroEntrada('Informe a data e o horário');
      }
      return api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/agendamento`, {
        agendadoPara: new Date(agendadoPara).toISOString(),
      });
    },

    'pedidos:finalizar': async (id, formaPagamento) => {
      if (!Number.isInteger(id) || id <= 0) throw new ErroEntrada('Pedido inválido');
      if (!FORMAS_PAGAMENTO.includes(formaPagamento)) throw new ErroEntrada('Escolha a forma de pagamento');
      return api.requisitar('PATCH', `/equipe/pedidos/${id}/finalizar`, { formaPagamento });
    },

    /** Pedido pago online: finaliza sem forma e sem caixa (a API confere que é online). */
    'pedidos:finalizarOnline': async (id) => api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/finalizar`, {}),

    /** Aceite da loja de um pedido pago online (Etapa 5). */
    'pedidos:aceitar': async (id) => api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/aceitar`),
    /** Aceite manual: recusar o pedido que espera o aceite (motivo da lista; pago online = estorno). */
    'pedidos:recusar': async (id, motivo) => {
      if (!MOTIVOS_RECUSA.includes(motivo)) throw new ErroEntrada('Escolha o motivo da recusa');
      return api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/recusar`, { motivo });
    },
    // "Pronto (chamar entregador)": o chamado dos entregadores do Taaki.
    'pedidos:pronto': async (id) => api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/pronto`),
    // Entregadores, Etapa 3: "Pedido devolvido: cliente não atendeu".
    'pedidos:devolvido': async (id) => api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/devolvido`),
    // Auditoria: "Entregar com motoboy da loja" (só com o chamado disponível).
    'pedidos:entregaLoja': async (id) => api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/entrega-loja`),
    // Modo HÍBRIDO: prévia (pode chamar, o motivo, o que a loja deve, o aviso) e a chamada do Taaki.
    'pedidos:previaChamarTaaki': async (id) => api.requisitar('GET', `/equipe/pedidos/${idValido(id, 'pedido')}/chamar-taaki`),
    'pedidos:chamarTaaki': async (id, ciente) =>
      api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/chamar-taaki`, { cientePagamentoNaEntrega: ciente === true }),

    'pedidos:cancelar': async (id) => api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/cancelar`),

    /** Reimprimir: sem ilha = impressora principal (cupom completo); com ilha = o documento dela. */
    'pedidos:reimprimir': async (id, ilhaId = null) => {
      const rota = `/equipe/pedidos/${idValido(id, 'pedido')}/reimprimir`;
      return ilhaId == null ? api.requisitar('POST', rota) : api.requisitar('POST', rota, { ilhaId: idDaIlha(ilhaId) });
    },

    /** Para onde dá para reimprimir: a principal e as ilhas com impressora e itens no pedido. */
    'pedidos:destinosImpressao': async (id) => api.requisitar('GET', `/equipe/pedidos/${idValido(id, 'pedido')}/destinos-impressao`),

    /** Chave da NFC-e emitida para o pedido (null/vazio apaga). */
    'pedidos:nfce': async (id, chave) =>
      api.requisitar('PATCH', `/equipe/pedidos/${idValido(id, 'pedido')}/nfce`, chaveNfceParaApi(chave)),

    'pedidos:criar': async (dados) => api.requisitar('POST', '/equipe/pedidos', pedidoParaApi(dados)),

    'caixa:atual': async () => api.requisitar('GET', '/equipe/caixa/atual'),

    'caixa:abrir': async (valor) => api.requisitar('POST', '/equipe/caixa/abrir', aberturaCaixaParaApi(valor)),

    'caixa:movimento': async (dados) => api.requisitar('POST', '/equipe/caixa/movimentos', movimentoCaixaParaApi(dados)),

    'caixa:fechar': async (dados) => api.requisitar('POST', '/equipe/caixa/fechar', fechamentoCaixaParaApi(dados)),

    'comandas:listar': async () => api.requisitar('GET', '/equipe/comandas'),

    'comandas:obter': async (id) => api.requisitar('GET', `/equipe/comandas/${idValido(id, 'comanda')}`),

    'comandas:abrir': async (dados) => api.requisitar('POST', '/equipe/comandas', comandaParaApi(dados)),

    'comandas:lancarItem': async (id, item) =>
      api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/itens`, itemComandaParaApi(item)),

    'comandas:removerItem': async (id, itemId) =>
      api.requisitar('DELETE', `/equipe/comandas/${idValido(id, 'comanda')}/itens/${idValido(itemId, 'item')}`),

    'comandas:observacao': async (id, dados) =>
      api.requisitar('PATCH', `/equipe/comandas/${idValido(id, 'comanda')}/itens/observacao`, observacaoItensParaApi(dados)),

    'comandas:quantidade': async (id, dados) =>
      api.requisitar('PATCH', `/equipe/comandas/${idValido(id, 'comanda')}/itens/quantidade`, quantidadeItensParaApi(dados)),

    'comandas:adicionais': async (id, dados) =>
      api.requisitar('PATCH', `/equipe/comandas/${idValido(id, 'comanda')}/itens/adicionais`, adicionaisItensParaApi(dados)),

    // "Enviar à cozinha e sair": os itens ainda não enviados vão para as ilhas (ordem de produção).
    'comandas:enviar': async (id) => api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/enviar`),

    // "Reimprimir" da comanda: o que dá para reimprimir (OPs por envio e ilha, conta) e o escolhido.
    'comandas:documentos': async (id) => api.requisitar('GET', `/equipe/comandas/${idValido(id, 'comanda')}/documentos`),
    'comandas:reimprimir': async (id, trabalhoId) =>
      api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/reimprimir`, { trabalhoId: idValido(trabalhoId, 'documento') }),

    'comandas:fechar': async (id, dados) =>
      api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/fechar`, fechamentoParaApi(dados)),

    // Receber por item, divisão e pré-conta (PDV 0.3.10).
    'comandas:receber': async (id, dados) =>
      api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/recebimentos`, recebimentoParaApi(dados)),
    'comandas:desfazerRecebimento': async (id, recebimentoId) =>
      api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/recebimentos/${idValido(recebimentoId, 'recebimento')}/desfazer`),
    'comandas:dividir': async (id, itemId, partes) =>
      api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/itens/${idValido(itemId, 'item')}/dividir`, divisaoParaApi(partes)),
    'comandas:desfazerDivisao': async (id, itemId) =>
      api.requisitar('DELETE', `/equipe/comandas/${idValido(id, 'comanda')}/itens/${idValido(itemId, 'item')}/divisao`),
    'comandas:preConta': async (id) => api.requisitar('POST', `/equipe/comandas/${idValido(id, 'comanda')}/pre-conta`),
    'salao:opcoes': async () => api.requisitar('GET', '/equipe/salao/opcoes'),

    'cardapio:obter': async (turnoId) =>
      api.requisitar('GET', turnoId == null ? '/equipe/cardapio' : `/equipe/cardapio?turnoId=${idValido(turnoId, 'turno')}`),

    // Insumos do dia: pendências (e todos os marcados) e o informe (contagem ou chegou mais).
    'insumos:pendentes': async () => api.requisitar('GET', '/equipe/insumos/pendentes'),
    'insumos:informar': async (lista) => api.requisitar('POST', '/equipe/insumos/informes', informesParaApi(lista)),

    // Bairros da área de entrega DESTA loja (com a taxa dela).
    'bairros:listar': async () => api.requisitar('GET', '/equipe/bairros'),

    'clientes:buscar': async (busca) =>
      api.requisitar('GET', `/equipe/clientes?busca=${encodeURIComponent(texto(busca, 'o nome ou telefone', 60).trim())}`),

    // Endereço opcional: encomenda retirada no balcão não precisa.
    'clientes:criar': async (dados) =>
      api.requisitar('POST', '/equipe/clientes', {
        ...clienteParaApi(dados),
        endereco: dados?.endereco == null ? null : enderecoParaApi(dados.endereco),
      }),

    'clientes:atualizar': async (clienteId, dados) =>
      api.requisitar('PUT', `/equipe/clientes/${idValido(clienteId, 'cliente')}`, clienteParaApi(dados)),

    'clientes:adicionarEndereco': async (clienteId, endereco) =>
      api.requisitar('POST', `/equipe/clientes/${idValido(clienteId, 'cliente')}/enderecos`, enderecoParaApi(endereco)),

    'clientes:atualizarEndereco': async (clienteId, enderecoId, endereco) =>
      api.requisitar(
        'PUT',
        `/equipe/clientes/${idValido(clienteId, 'cliente')}/enderecos/${idValido(enderecoId, 'endereço')}`,
        enderecoParaApi(endereco),
      ),

    'cep:consultar': async (cep) => consultarCep(String(cep ?? '')),

    // "Abrir no mapa" do pedido: só o link do Google Maps com o pino, no navegador do Windows.
    'mapa:abrir': async (link) => {
      await abrirExterno(linkMapaValido(link));
      return true;
    },

    // "Ligar" e "WhatsApp" do cliente e do entregador: só tel: e wa.me, no app do Windows.
    'contato:abrir': async (link) => {
      await abrirExterno(linkContatoValido(link));
      return true;
    },

    'tempo:obter': async () => api.requisitar('GET', '/equipe/config/tempo-estimado'),

    'tempo:definir': async (minutos) =>
      api.requisitar('PUT', '/equipe/config/tempo-estimado', { minutos: validarMinutos(minutos) }),

    // Menu ☰: abrir/fechar a loja agora (DONO e ATENDENTE; a API decide o turno e até quando).
    'horario:obter': async () => (await api.requisitar('GET', '/equipe/loja/horario')).horario,
    'horario:fecharAgora': async () => (await api.requisitar('POST', '/equipe/loja/fechar-agora')).horario,
    'horario:abrirAgora': async () => (await api.requisitar('POST', '/equipe/loja/abrir-agora')).horario,
    'horario:voltarAoNormal': async () => (await api.requisitar('POST', '/equipe/loja/horario-normal')).horario,

    'impressao:status': async () => agente.status(),

    'impressao:config': async () => ({
      config: config.impressao(),
      impressoras: await listarImpressoras().catch(() => []),
    }),

    'impressao:definirConfig': async (dados) => {
      let impressao;
      try {
        impressao = config.definirImpressao(dados);
      } catch (err) {
        throw new ErroEntrada(err.message);
      }
      agente.reconfigurar();
      return impressao;
    },

    /** "Imprimir teste": a impressora do formulário (antes de salvar) ou, sem ela, a principal. */
    'impressao:testar': async (impressora = null, ilha = null) =>
      agente.testar(impressora == null ? null : impressoraParaApi(impressora), {
        ilha: typeof ilha === 'string' && ilha.trim() ? ilha.trim().slice(0, 40) : null,
      }),

    /** Tela "Impressoras": as da loja (servidor), a deste computador e a lista do Windows. */
    'impressao:loja': async () => {
      const [servidor, impressoras] = await Promise.all([
        api.requisitar('GET', '/equipe/impressoras'),
        listarImpressoras().catch(() => []),
      ]);
      return { servidor, local: config.impressao(), impressoras, podeEditar: loja.podeEditarImpressoras?.() ?? false };
    },

    /** Só o dono: modo deste computador (imprime / modo teste / não imprime). */
    'impressao:definirModo': async (modo) => {
      if (!loja.podeEditarImpressoras?.()) throw new ErroEntrada('Só o dono da loja muda as impressoras');
      let impressao;
      try {
        impressao = config.definirModoImpressao(String(modo ?? ''));
      } catch (err) {
        throw new ErroEntrada(err.message);
      }
      agente.reconfigurar();
      return impressao;
    },

    /** Só o dono: impressora da principal (`ilhaId` null) ou de uma ilha; `impressora` null apaga. */
    'impressao:salvarImpressora': async (ilhaId, impressora) => {
      const corpo = { impressora: impressora == null ? null : impressoraParaApi(impressora) };
      const rota = ilhaId == null ? '/equipe/impressoras/principal' : `/equipe/impressoras/ilhas/${idDaIlha(ilhaId)}`;
      const r = await api.requisitar('PUT', rota, corpo);
      await agente.aoImpressorasAtualizadas?.();
      return r;
    },

    /** Botão "Imprimir na principal" do aviso de ilha offline (nunca automático). */
    'impressao:ilhaNaPrincipal': async (ilhaId) => agente.imprimirIlhaNaPrincipal(idDaIlha(ilhaId)),

    'impressao:tentarAgora': async () => {
      await agente.sincronizar();
      return agente.status();
    },
  };
}

/** Envelope `{ ok, dados | erro }` para o renderer. */
export async function executar(handler, args) {
  try {
    return { ok: true, dados: (await handler(...args)) ?? null };
  } catch (err) {
    return {
      ok: false,
      erro: {
        mensagem: err?.message || 'Erro inesperado',
        codigo: err?.codigo ?? 'ERRO',
        status: err?.status ?? 0,
        // JSON puro vindo da API (ex.: cliente existente, itens esgotados).
        detalhes: err?.detalhes ?? null,
      },
    };
  }
}
