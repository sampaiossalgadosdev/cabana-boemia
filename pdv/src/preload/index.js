/**
 * Ponte mínima renderer → main (contextIsolation ligado, sandbox ligado).
 * Expõe funções com nome; nunca o ipcRenderer cru. Cada chamada devolve
 * `{ ok: true, dados } | { ok: false, erro: { mensagem, codigo, status } }`.
 */
import { contextBridge, ipcRenderer } from 'electron';
import { configImpressaoDoFormulario } from './formularios.js';

/** Eventos main → renderer que a página pode escutar. */
const EVENTOS = [
  'pedido:novo',
  'pedido:atualizado',
  'socket:status',
  'sessao:expirou',
  'impressao:status',
  'impressoras:atualizadas', // ilhas ou impressoras da loja mudaram
  'caixa:atualizado',
  'cardapio:atualizado', // a retaguarda mudou produtos, turnos, bairros, estoque ou configuração
  'loja:atualizada', // nome, logo ou cor da loja mudou (tema novo)
];

const chamar = (canal, ...args) => ipcRenderer.invoke(canal, ...args);

/** Impressora do formulário: só campos simples (o main valida). */
const impressoraDoFormulario = (d) => ({
  tipo: String(d?.tipo ?? ''),
  nomeWindows: String(d?.nomeWindows ?? ''),
  ip: String(d?.ip ?? ''),
  porta: d?.porta === '' || d?.porta == null ? null : Number(d.porta),
  largura: Number(d?.largura ?? 48),
  tabela: String(d?.tabela ?? 'cp860'),
  guilhotina: d?.guilhotina !== false,
  qrMapa: d?.qrMapa !== false,
});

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
    recusar: (id, motivo) => chamar('pedidos:recusar', Number(id), String(motivo ?? '')),
    pronto: (id) => chamar('pedidos:pronto', Number(id)),
    devolvido: (id) => chamar('pedidos:devolvido', Number(id)),
    entregaLoja: (id) => chamar('pedidos:entregaLoja', Number(id)),
    previaChamarTaaki: (id) => chamar('pedidos:previaChamarTaaki', Number(id)),
    chamarTaaki: (id, ciente) => chamar('pedidos:chamarTaaki', Number(id), ciente === true),
    cancelar: (id) => chamar('pedidos:cancelar', Number(id)),
    criar: (dados) => chamar('pedidos:criar', dados),
    // Sem ilha = impressora principal; com ilha = o documento dela.
    reimprimir: (id, ilhaId = null) => chamar('pedidos:reimprimir', Number(id), ilhaId == null ? null : Number(ilhaId)),
    destinosImpressao: (id) => chamar('pedidos:destinosImpressao', Number(id)),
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
    enviar: (id) => chamar('comandas:enviar', Number(id)),
    documentos: (id) => chamar('comandas:documentos', Number(id)),
    reimprimir: (id, trabalhoId) => chamar('comandas:reimprimir', Number(id), Number(trabalhoId)),
    fechar: (id, dados) =>
      chamar('comandas:fechar', Number(id), {
        formaPagamento: String(dados?.formaPagamento ?? ''),
        imprimirConta: dados?.imprimirConta === true,
      }),
    receber: (id, dados) =>
      chamar('comandas:receber', Number(id), {
        itemIds: Array.isArray(dados?.itemIds) ? dados.itemIds.map(Number) : [],
        parteIds: Array.isArray(dados?.parteIds) ? dados.parteIds.map(Number) : [],
        formaPagamento: String(dados?.formaPagamento ?? ''),
        trocoParaCentavos: dados?.trocoParaCentavos == null ? null : Number(dados.trocoParaCentavos),
        valorEsperadoCentavos: dados?.valorEsperadoCentavos == null ? null : Number(dados.valorEsperadoCentavos),
      }),
    desfazerRecebimento: (id, recebimentoId) => chamar('comandas:desfazerRecebimento', Number(id), Number(recebimentoId)),
    dividir: (id, itemId, partes) => chamar('comandas:dividir', Number(id), Number(itemId), Number(partes)),
    desfazerDivisao: (id, itemId) => chamar('comandas:desfazerDivisao', Number(id), Number(itemId)),
    preConta: (id) => chamar('comandas:preConta', Number(id)),
  },
  salao: {
    opcoes: () => chamar('salao:opcoes'),
  },
  cardapio: {
    obter: (turnoId) => chamar('cardapio:obter', turnoId == null ? null : Number(turnoId)),
  },
  insumos: {
    pendentes: () => chamar('insumos:pendentes'),
    informar: (lista) =>
      chamar(
        'insumos:informar',
        Array.isArray(lista)
          ? lista.map((i) => ({ insumoId: Number(i?.insumoId), tipo: String(i?.tipo ?? ''), quantidade: Number(i?.quantidade) }))
          : [],
      ),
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
  contato: {
    abrir: (link) => chamar('contato:abrir', String(link ?? '')),
  },
  tempo: {
    obter: () => chamar('tempo:obter'),
    definir: (minutos) => chamar('tempo:definir', minutos == null ? null : Number(minutos)),
  },
  // Menu ☰: "Fechar loja agora" / "Abrir loja agora" (ajuste do turno que vence sozinho).
  horario: {
    obter: () => chamar('horario:obter'),
    fecharAgora: () => chamar('horario:fecharAgora'),
    abrirAgora: () => chamar('horario:abrirAgora'),
    voltarAoNormal: () => chamar('horario:voltarAoNormal'),
  },
  tempoReal: {
    status: () => chamar('tempoReal:status'),
  },
  impressao: {
    status: () => chamar('impressao:status'),
    config: () => chamar('impressao:config'),
    definirConfig: (dados) => chamar('impressao:definirConfig', configImpressaoDoFormulario(dados)),
    // Sem argumentos: a principal de agora; com a impressora do formulário (e o nome da ilha).
    testar: (impressora = null, ilha = null) =>
      chamar('impressao:testar', impressora == null ? null : impressoraDoFormulario(impressora), ilha == null ? null : String(ilha)),
    tentarAgora: () => chamar('impressao:tentarAgora'),
    // Tela "Impressoras" (só o dono muda; o main confere).
    loja: () => chamar('impressao:loja'),
    definirModo: (modo) => chamar('impressao:definirModo', String(modo ?? '')),
    salvarImpressora: (ilhaId, impressora) =>
      chamar('impressao:salvarImpressora', ilhaId == null ? null : Number(ilhaId), impressora == null ? null : impressoraDoFormulario(impressora)),
    ilhaNaPrincipal: (ilhaId) => chamar('impressao:ilhaNaPrincipal', Number(ilhaId)),
  },
  /** @returns {() => void} para parar de escutar */
  aoEvento(nome, callback) {
    if (!EVENTOS.includes(nome)) throw new Error(`Evento não permitido: ${nome}`);
    const ouvinte = (_evento, dados) => callback(dados);
    ipcRenderer.on(nome, ouvinte);
    return () => ipcRenderer.removeListener(nome, ouvinte);
  },
});
