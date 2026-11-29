/**
 * Ponte mínima renderer → main (contextIsolation ligado, sandbox ligado).
 * Expõe funções com nome; nunca o ipcRenderer cru. Cada chamada devolve
 * `{ ok: true, dados } | { ok: false, erro: { mensagem, codigo, status } }`.
 */
import { contextBridge, ipcRenderer } from 'electron';

/** Eventos main → renderer que a página pode escutar. */
const EVENTOS = [
  'pedido:novo',
  'pedido:atualizado',
  'socket:status',
  'sessao:expirou',
  'impressao:status',
  'caixa:atualizado',
  'cardapio:atualizado', // a retaguarda mudou produtos, turnos, bairros, estoque ou configuração
  'loja:atualizada', // nome, logo ou cor da loja mudou (tema novo)
];

const chamar = (canal, ...args) => ipcRenderer.invoke(canal, ...args);

contextBridge.exposeInMainWorld('pdv', {
  config: {
    obter: () => chamar('config:obter'),
    definirApiUrl: (url) => chamar('config:definirApiUrl', String(url ?? '')),
  },
  loja: {
    // ADMIN: lojas para escolher e a escolha (null = voltar à lista).
    listar: () => chamar('lojas:listar'),
    escolher: (slug) => chamar('loja:escolher', slug == null ? null : String(slug)),
    atual: () => chamar('loja:atual'),
  },
  sessao: {
    restaurar: () => chamar('sessao:restaurar'),
    entrar: (email, senha) => chamar('sessao:entrar', String(email ?? ''), String(senha ?? '')),
    sair: () => chamar('sessao:sair'),
  },
  pedidos: {
    listarFila: () => chamar('pedidos:fila'),
    listar: (dataRef) => chamar('pedidos:listar', String(dataRef ?? 'hoje')),
    alterarStatus: (id, status) => chamar('pedidos:status', Number(id), String(status ?? '')),
    alterarAgendamento: (id, agendadoPara) => chamar('pedidos:agendamento', Number(id), String(agendadoPara ?? '')),
    finalizar: (id, formaPagamento) => chamar('pedidos:finalizar', Number(id), String(formaPagamento ?? '')),
    finalizarOnline: (id) => chamar('pedidos:finalizarOnline', Number(id)),
    aceitar: (id) => chamar('pedidos:aceitar', Number(id)),
    cancelar: (id) => chamar('pedidos:cancelar', Number(id)),
    criar: (dados) => chamar('pedidos:criar', dados),
    reimprimir: (id) => chamar('pedidos:reimprimir', Number(id)),
    nfce: (id, chave) => chamar('pedidos:nfce', Number(id), chave == null ? null : String(chave)),
  },
  caixa: {
    atual: () => chamar('caixa:atual'),
    abrir: (valorInicialCentavos) => chamar('caixa:abrir', Number(valorInicialCentavos)),
    movimento: (dados) =>
      chamar('caixa:movimento', {
        tipo: String(dados?.tipo ?? ''),
        valorCentavos: Number(dados?.valorCentavos),
        motivo: String(dados?.motivo ?? ''),
      }),
    fechar: (dados) =>
      chamar('caixa:fechar', {
        valorContadoCentavos: Number(dados?.valorContadoCentavos),
        observacao: String(dados?.observacao ?? ''),
      }),
  },
  comandas: {
    listar: () => chamar('comandas:listar'),
    obter: (id) => chamar('comandas:obter', Number(id)),
    abrir: (dados) =>
      chamar('comandas:abrir', { nomeCliente: String(dados?.nomeCliente ?? ''), mesaRotulo: String(dados?.mesaRotulo ?? '') }),
    lancarItem: (id, item) => chamar('comandas:lancarItem', Number(id), item),
    removerItem: (id, itemId) => chamar('comandas:removerItem', Number(id), Number(itemId)),
    observacao: (id, dados) =>
      chamar('comandas:observacao', Number(id), {
        itemIds: Array.isArray(dados?.itemIds) ? dados.itemIds.map(Number) : [],
        observacao: String(dados?.observacao ?? ''),
      }),
    quantidade: (id, dados) =>
      chamar('comandas:quantidade', Number(id), {
        itemIds: Array.isArray(dados?.itemIds) ? dados.itemIds.map(Number) : [],
        quantidade: Number(dados?.quantidade),
      }),
    adicionais: (id, dados) =>
      chamar('comandas:adicionais', Number(id), {
        itemIds: Array.isArray(dados?.itemIds) ? dados.itemIds.map(Number) : [],
        adicionais: Array.isArray(dados?.adicionais)
          ? dados.adicionais.map((a) => ({ adicionalId: Number(a?.adicionalId), quantidade: Number(a?.quantidade) }))
          : [],
      }),
    fechar: (id, dados) =>
      chamar('comandas:fechar', Number(id), {
        formaPagamento: String(dados?.formaPagamento ?? ''),
        imprimirConta: dados?.imprimirConta === true,
      }),
  },
  cardapio: {
    obter: (turnoId) => chamar('cardapio:obter', turnoId == null ? null : Number(turnoId)),
  },
  bairros: {
    listar: () => chamar('bairros:listar'),
  },
  clientes: {
    buscar: (busca) => chamar('clientes:buscar', String(busca ?? '')),
    criar: (dados) => chamar('clientes:criar', dados),
    atualizar: (clienteId, dados) => chamar('clientes:atualizar', Number(clienteId), dados),
    adicionarEndereco: (clienteId, endereco) => chamar('clientes:adicionarEndereco', Number(clienteId), endereco),
    atualizarEndereco: (clienteId, enderecoId, endereco) =>
      chamar('clientes:atualizarEndereco', Number(clienteId), Number(enderecoId), endereco),
  },
  cep: {
    consultar: (cep) => chamar('cep:consultar', String(cep ?? '')),
  },
  mapa: {
    abrir: (link) => chamar('mapa:abrir', String(link ?? '')),
  },
  tempo: {
    obter: () => chamar('tempo:obter'),
    definir: (minutos) => chamar('tempo:definir', minutos == null ? null : Number(minutos)),
  },
  tempoReal: {
    status: () => chamar('tempoReal:status'),
  },
  impressao: {
    status: () => chamar('impressao:status'),
    config: () => chamar('impressao:config'),
    definirConfig: (dados) =>
      chamar('impressao:definirConfig', {
        modo: String(dados?.modo ?? ''),
        impressora: String(dados?.impressora ?? ''),
        largura: Number(dados?.largura),
        tabela: String(dados?.tabela ?? ''),
        guilhotina: dados?.guilhotina === true,
      }),
    testar: () => chamar('impressao:testar'),
    tentarAgora: () => chamar('impressao:tentarAgora'),
  },
  /** @returns {() => void} para parar de escutar */
  aoEvento(nome, callback) {
    if (!EVENTOS.includes(nome)) throw new Error(`Evento não permitido: ${nome}`);
    const ouvinte = (_evento, dados) => callback(dados);
    ipcRenderer.on(nome, ouvinte);
    return () => ipcRenderer.removeListener(nome, ouvinte);
  },
});
