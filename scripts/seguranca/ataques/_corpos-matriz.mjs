// Corpos válidos para a matriz (rotas que validam o corpo ANTES de conferir o dono do recurso).
// Chave: "MÉTODO /api/caminho/:param". Valor: objeto ou função ({ v, R, ids, nome }) => objeto.
// `v.loja` = recursos da loja VÍTIMA; `R[ids[nome].lojaId]` = da loja do atacante (para ids do corpo).
const proprio = ({ R, ids, nome }) => R[ids[nome].lojaId] ?? {};

export const CORPOS = {
  'PATCH /api/usuarios/:id/senha': { senha: 'Senha-Trocada-Pelo-Ataque-1' },
  'PUT /api/cliente/enderecos/:id': { rua: 'Rua do Ataque', numero: '1', bairroId: 1, complemento: 'Casa do ataque', referencia: 'Ref do ataque' },
  'PATCH /api/equipe/pedidos/:id/status': { status: 'EM_PREPARO' },
  'PATCH /api/equipe/pedidos/:id/recusar': { motivo: 'OUTRO' },
  'PATCH /api/equipe/pedidos/:id/agendamento': { agendadoPara: new Date(Date.now() + 3_600_000).toISOString() },
  'PATCH /api/equipe/pedidos/:id/nfce': { chaveNfce: null },
  'PATCH /api/equipe/pedidos/:id/finalizar': { formaPagamento: 'DINHEIRO' },
  'POST /api/equipe/pedidos/:id/reimprimir': {},
  'POST /api/equipe/comandas/:id/itens': (c) => ({ produtoId: proprio(c).produto, quantidade: 1 }),
  'PATCH /api/equipe/comandas/:id/itens/observacao': ({ v }) => ({ itemIds: [v.loja.item], observacao: 'ataque' }),
  'PATCH /api/equipe/comandas/:id/itens/quantidade': ({ v }) => ({ itemIds: [v.loja.item], quantidade: 3 }),
  'PATCH /api/equipe/comandas/:id/itens/adicionais': ({ v }) => ({ itemIds: [v.loja.item], adicionais: [] }),
  'POST /api/equipe/comandas/:id/recebimentos': ({ v }) => ({ itemIds: [v.loja.item], parteIds: [], formaPagamento: 'PIX' }),
  'POST /api/equipe/comandas/:id/itens/:itemId/dividir': { partes: 2 },
  'POST /api/equipe/comandas/:id/reimprimir': { trabalhoId: 1 },
  'POST /api/equipe/comandas/:id/fechar': { formaPagamento: 'PIX' },
  'POST /api/equipe/impressoes/:id/confirmar': { agente: 'pdv-ataque' },
  'POST /api/equipe/impressoes/:id/falha': { agente: 'pdv-ataque', erro: 'ataque' },
  'POST /api/equipe/impressoes/ilhas/:ilhaId/na-principal': { agente: 'pdv-ataque' },
  'PUT /api/equipe/impressoras/ilhas/:ilhaId': { impressora: null },
  'PUT /api/equipe/clientes/:id': { nome: 'Nome trocado pelo ataque', telefone: '43990000077' },
  'POST /api/equipe/clientes/:id/enderecos': { rua: 'Rua do Ataque', numero: '2', bairroId: 1 },
  'PUT /api/equipe/clientes/:id/enderecos/:enderecoId': { rua: 'Rua do Ataque', numero: '3', bairroId: 1 },
  'PATCH /api/retaguarda/categorias/:id': { nome: 'Categoria do ataque' },
  'PUT /api/retaguarda/categorias/:id/ilha': (c) => ({ ilhaId: proprio(c).ilha }),
  'PATCH /api/retaguarda/ilhas/:id': { nome: 'Ilha do ataque' },
  'PATCH /api/retaguarda/adicionais/:id': { precoCentavos: 1 },
  'PATCH /api/retaguarda/pizza/tamanhos/:id': { precoCentavos: 1 },
  'PATCH /api/retaguarda/pizza/bordas/:id': { nome: 'Borda do ataque' },
  'PUT /api/retaguarda/produtos/:id': (c) => ({
    nome: 'Produto do ataque', categoriaId: proprio(c).categoria, tipoPreco: 'UNIDADE', precoCentavos: 1, ativo: true, turnoIds: [proprio(c).turno],
  }),
  'PATCH /api/retaguarda/produtos/:id/disponivel-hoje': { disponivelHoje: false },
  'PATCH /api/retaguarda/produtos/:id/descricao': { descricao: 'descrição do ataque' },
  'PATCH /api/retaguarda/turnos/:id': { nome: 'Turno do ataque' },
  'PUT /api/retaguarda/turnos/:id/horarios': { horarios: [] },
  'PATCH /api/retaguarda/bairros/:id': { taxaCentavos: 1 },
  'PUT /api/retaguarda/insumos/:id': { nome: 'Insumo do ataque' },
};

/** GET com parâmetros de consulta obrigatórios (sem eles a rota responde 400). */
export const CONSULTAS = {
  'GET /api/equipe/clientes': '?busca=Falso',
  'GET /api/retaguarda/catalogo-imagens/sugestao': '?nome=Coca',
  'GET /api/plataforma/clientes': '?busca=Falso',
  'GET /api/plataforma/anuncios/metricas': `?de=2026-12-01&ate=2026-12-31`,
};
