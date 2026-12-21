import { Router } from 'express';
import { assincrono } from '../lib/assincrono.js';
import { autenticar } from '../middlewares/autenticar.js';
import { exigirPapel } from '../middlewares/exigirPapel.js';
import { lojaDaEquipe } from '../middlewares/loja.js';
import { criarRetaguardaController } from '../controllers/retaguarda.controller.js';
import { corpoImagem } from './plataforma.routes.js';
import { corpoFotoAgora, criarAgoraLojaController } from '../controllers/agora.controller.js';
import { criarLimitadorMapa, criarMapaController } from '../controllers/mapa.controller.js';
import { criarPagamentoOnlineController } from '../controllers/pagamentoOnline.controller.js';
import { criarFinanceiroController } from '../controllers/financeiro.controller.js';

/**
 * Rotas da retaguarda (só DONO; ADMIN passa como DONO), na loja do usuário
 * (`req.lojaId`), nunca em cache. Catálogo, estoque, turnos,
 * bairros e configuração emitem `cardapio:atualizado` para o PDV recarregar.
 * @param {{ relogio?: () => Date, mapas?: object, conexaoMp?: object }} [opcoes]
 */
export function criarRetaguardaRoutes({ relogio, mapas, conexaoMp } = {}) {
  const c = criarRetaguardaController(relogio);
  const pagamento = criarPagamentoOnlineController(conexaoMp);
  const mapa = criarMapaController(mapas);
  const fin = criarFinanceiroController(relogio);
  const agora = criarAgoraLojaController(relogio);
  const r = Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  r.use(autenticar, exigirPapel('DONO'), lojaDaEquipe);
  r.get('/caixas', assincrono(c.caixas));
  r.get('/relatorios/dia', assincrono(c.relatorioDia));
  r.post('/relatorios/dia/imprimir', assincrono(c.imprimirRelatorioDia));

  r.get('/categorias', assincrono(c.listarCategorias));
  r.post('/categorias', assincrono(c.criarCategoria));
  r.patch('/categorias/:id', assincrono(c.alterarCategoria));
  r.put('/categorias/:id/ilha', assincrono(c.ilhaDaCategoria));
  r.get('/ilhas', assincrono(c.listarIlhas));
  r.get('/impressao', assincrono(c.opcoesImpressao));
  r.put('/impressao', assincrono(c.alterarOpcoesImpressao));
  r.post('/ilhas', assincrono(c.criarIlha));
  r.patch('/ilhas/:id', assincrono(c.alterarIlha));
  r.get('/adicionais', assincrono(c.listarAdicionais));
  r.post('/adicionais', assincrono(c.criarAdicional));
  r.patch('/adicionais/:id', assincrono(c.alterarAdicional));
  r.get('/pizza', assincrono(c.listarPizza));
  r.post('/pizza/tamanhos', assincrono(c.criarTamanhoPizza));
  r.patch('/pizza/tamanhos/:id', assincrono(c.alterarTamanhoPizza));
  r.post('/pizza/bordas', assincrono(c.criarBordaPizza));
  r.patch('/pizza/bordas/:id', assincrono(c.alterarBordaPizza));

  r.get('/produtos', assincrono(c.listarProdutos));
  r.post('/produtos', assincrono(c.criarProduto));
  r.post('/produtos/lote', assincrono(c.alterarEmLote));
  // Foto do produto enviada do computador (corpo = o arquivo) → { imagemUrl } para o campo da foto.
  r.post('/produtos/imagens', corpoImagem(), assincrono(c.enviarFotoDeProduto));
  // Banco de imagens: foto e descrição sugeridas pelo nome do produto (ex.: "Coca-Cola 2L").
  r.get('/catalogo-imagens/sugestao', assincrono(c.sugestaoDeImagem));
  r.get('/produtos/:id', assincrono(c.obterProduto));
  r.put('/produtos/:id', assincrono(c.alterarProduto));
  r.patch('/produtos/:id/disponivel-hoje', assincrono(c.definirDisponivelHoje));
  r.patch('/produtos/:id/descricao', assincrono(c.definirDescricao));

  r.get('/cardapio-do-dia', assincrono(c.cardapioDoDia));
  r.post('/cardapio-do-dia/liberar-tudo', assincrono(c.liberarTudo));

  r.get('/turnos', assincrono(c.listarTurnos));
  r.post('/turnos', assincrono(c.criarTurno));
  r.patch('/turnos/:id', assincrono(c.alterarTurno));
  r.put('/turnos/:id/horarios', assincrono(c.definirHorarios));
  r.get('/turnos/:id/exclusao', assincrono(c.previaExclusaoTurno));
  r.delete('/turnos/:id', assincrono(c.excluirTurno));

  // Frete da loja: todos os bairros das cidades dela, com a taxa da loja ou a do Taaki; `:id` = id do
  // bairro. POST = "Outro local" (motoboy próprio). Outras cidades: liga/desliga (`:id` = id da cidade).
  r.get('/bairros', assincrono(c.listarBairros));
  r.post('/bairros', assincrono(c.criarBairro));
  r.patch('/bairros/:id', assincrono(c.alterarBairro));
  r.put('/bairros/cidades/:id', assincrono(c.ligarCidade));
  // Taxas da área num turno (`:id` = id do turno).
  r.put('/bairros/turnos/:id', assincrono(c.taxasDoTurno));

  r.get('/estoque', assincrono(c.estoque));
  r.post('/estoque/entrada', assincrono(c.entrada));
  r.post('/estoque/ajuste', assincrono(c.ajuste));
  r.get('/estoque/movimentacoes', assincrono(c.movimentacoes));
  r.post('/insumos', assincrono(c.criarInsumo));
  r.put('/insumos/:id', assincrono(c.alterarInsumo));
  r.get('/insumos/pendentes', assincrono(c.insumosPendentes));
  r.post('/insumos/informes', assincrono(c.informarInsumos));

  // Perfil da loja: cor primária e logo (o ADMIN define o padrão).
  r.get('/perfil', assincrono(c.obterPerfil));
  r.put('/perfil/cor', assincrono(c.definirCor));
  r.put('/perfil/logo', corpoImagem(), assincrono(c.definirLogo));
  r.post('/perfil/padrao', assincrono(c.voltarAoPadrao));
  // Agora (stories): as fotos no ar da loja, postar (corpo = a foto) e apagar (área da loja no app).
  r.get('/agora', assincrono(agora.listar));
  r.post('/agora', corpoFotoAgora(), assincrono(agora.publicar));
  r.delete('/agora/:id', assincrono(agora.apagar));
  // Pino da loja (origem da distância até o cliente): busca + arrastar no mapa.
  r.put('/perfil/localizacao', assincrono(c.definirLocalizacao));
  r.get('/mapa/config', mapa.configWeb);
  r.post('/mapa/geocodificar', criarLimitadorMapa({ limite: 60, chave: (req) => `usuario:${req.usuario.id}` }), assincrono(mapa.geocodificarTexto));

  // Pagamento online: conexão da conta Mercado Pago da loja (OAuth) e o interruptor.
  r.get('/pagamento-online', assincrono(pagamento.situacao));
  r.post('/pagamento-online/conectar', assincrono(pagamento.conectar));
  r.post('/pagamento-online/desconectar', assincrono(pagamento.desconectar));
  r.put('/pagamento-online/ativo', assincrono(pagamento.definirAtivo));
  // Fechamento semanal com o Taaki (Etapa 6): semana atual (parcial) e as fechadas.
  r.get('/fechamento', assincrono(fin.daLoja));
  r.get('/fechamento/:id', assincrono(fin.detalheDaLoja));
  r.get('/salao-celular', assincrono(c.obterSalaoCelular));
  r.put('/salao-celular', assincrono(c.definirSalaoCelular));
  r.get('/retirada', assincrono(c.obterRetirada));
  // Modo HÍBRIDO: o termo que o dono aceita (o ADMIN com X-Loja só lê).
  r.get('/hibrido/termo', assincrono(c.obterTermoHibrido));
  r.post('/hibrido/termo', assincrono(c.aceitarTermoHibrido));
  r.put('/retirada', assincrono(c.definirRetirada));
  r.get('/config', assincrono(c.obterConfig));
  r.put('/config', assincrono(c.definirConfig));
  return r;
}
