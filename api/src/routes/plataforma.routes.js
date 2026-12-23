import express, { Router } from 'express';
import { assincrono } from '../lib/assincrono.js';
import { autenticar } from '../middlewares/autenticar.js';
import { exigirPapel } from '../middlewares/exigirPapel.js';
import * as c from '../controllers/plataforma.controller.js';
import { criarLimitadorMapa, criarMapaController } from '../controllers/mapa.controller.js';
import { criarPagamentosController } from '../controllers/pagamentosAdmin.controller.js';
import { pagamentosPadrao } from '../services/pagamento.service.js';
import { criarFinanceiroController } from '../controllers/financeiro.controller.js';
import * as ent from '../controllers/entregador.controller.js';
import * as versaoApp from '../controllers/versaoApp.controller.js';
import { criarEntregaAdminController } from '../controllers/entrega.controller.js';
import { criarFechamentoEntregadorAdminController } from '../controllers/fechamentoEntregador.controller.js';
import { criarCupomAdminController } from '../controllers/cupomLancamento.controller.js';
import { criarCuponsAdminController } from '../controllers/cupom.controller.js';
import { criarDescontoFreteAdminController } from '../controllers/descontoFrete.controller.js';
import { criarClientesAdminController } from '../controllers/clienteAdmin.controller.js';

/**
 * Rotas da plataforma (Taaki Delivery): só ADMIN (o DONO leva 403), nunca em cache.
 * - Lojas: listar, criar (com turnos iniciais opcionais), editar e criar o DONO de cada uma.
 * - Bairros da cidade: a lista única que todas as lojas usam (o DONO só escolhe
 *   os da área de entrega dele, com a taxa, em /retaguarda/bairros).
 * - Anúncios do carrossel "Patrocinado" do app (registro da veiculação; sem excluir).
 * - Solicitações de exclusão de conta da página pública /excluir-conta (a
 *   plataforma é a controladora dos dados; atendidas à mão pelo ADMIN).
 * - Alertas para o ADMIN (renovação do Mercado Pago que falhou, pagamentos que pedem ação).
 * - Pagamentos online: cancelar com estorno (total ou parcial, motivo obrigatório), estornar
 *   pedido finalizado e os reembolsos pendentes (tentar de novo, resolvido por fora).
 * - Entregadores do Taaki (criar, editar, ativar/desativar, redefinir acesso), configurações
 *   globais da plataforma e a tabela de bairros do Taaki (lojas com entregador do Taaki).
 * - Pagamento dos entregadores: fechamento diário (03:00), visão do Taaki e "Marcar como pago".
 * - Cupom de lançamento: ligar, período, regra, teto total e o desconto por loja.
 * - Clientes: busca por telefone ou e-mail, desvincular telefone, desmarcar o número e o histórico.
 */
/** Corpo cru da imagem (até 500 KB; o tipo é conferido pelos bytes no service). */
import { criarAgoraAdminController } from '../controllers/agora.controller.js';

export const corpoImagem = () => express.raw({ type: () => true, limit: '520kb' });

/** @param {{ relogio?: () => Date, mapas?: object, pagamentos?: object }} [opcoes] */
export function criarPlataformaRoutes({ relogio, mapas, pagamentos = pagamentosPadrao() } = {}) {
  const anuncios = c.criarAnunciosController(relogio);
  const pag = criarPagamentosController(pagamentos, relogio);
  const fin = criarFinanceiroController(relogio);
  const mapa = criarMapaController(mapas);
  const entregadores = ent.criarEntregadoresAdminController(relogio);
  const entregas = criarEntregaAdminController(relogio);
  const pagEntregadores = criarFechamentoEntregadorAdminController(relogio);
  const cupom = criarCupomAdminController();
  const cuponsAdmin = criarCuponsAdminController(relogio);
  const descontoFrete = criarDescontoFreteAdminController();
  const clientes = criarClientesAdminController(relogio);
  const agora = criarAgoraAdminController(relogio);
  const r = Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  r.use(autenticar, exigirPapel('ADMIN'));
  r.get('/lojas', assincrono(c.listarLojas));
  r.post('/lojas', assincrono(c.criarLoja));
  r.patch('/lojas/:id', assincrono(c.editarLoja));
  r.put('/lojas/:id/logo-padrao', corpoImagem(), assincrono(c.definirLogoPadrao));
  r.post('/lojas/:id/dono', assincrono(c.criarDono));
  r.get('/lojas/:id/donos', assincrono(c.listarDonos));
  r.put('/lojas/:id/donos/:usuarioId/senha', assincrono(c.redefinirSenhaDoDono));
  // Agora (stories das lojas): moderação das denúncias (lista, a foto e remover com motivo).
  r.get('/agora', assincrono(agora.listar));
  r.get('/agora/:id/imagem', assincrono(agora.imagem));
  r.post('/agora/:id/remover', assincrono(agora.remover));
  // Mapas: pino da loja (busca no mapa) e o uso diário do Google.
  r.get('/mapas/config', mapa.configWeb);
  r.post('/mapas/geocodificar', criarLimitadorMapa({ limite: 60, chave: (req) => `usuario:${req.usuario.id}` }), assincrono(mapa.geocodificarTexto));
  r.get('/mapas/uso', assincrono(mapa.uso));
  r.get('/cidades', assincrono(c.listarCidades));
  r.post('/cidades', assincrono(c.criarCidade));
  r.patch('/cidades/:id', assincrono(c.alterarCidade));
  r.get('/bairros', assincrono(c.listarBairros));
  r.post('/bairros', assincrono(c.criarBairro));
  r.patch('/bairros/:id', assincrono(c.alterarBairro));
  // Tabela de bairros do Taaki: a taxa de todas as lojas com entregador do Taaki.
  r.get('/bairros-taaki', assincrono(c.listarBairrosTaaki));
  r.put('/bairros-taaki/padrao', assincrono(c.definirPadraoTaaki));
  r.put('/bairros-taaki/:id', assincrono(c.definirBairroTaaki));
  r.delete('/bairros-taaki/:id', assincrono(c.removerBairroTaaki));
  // Entregadores do Taaki e configurações globais.
  r.get('/entregadores', assincrono(entregadores.listar));
  r.post('/entregadores', assincrono(entregadores.criar));
  r.patch('/entregadores/:id', assincrono(entregadores.editar));
  r.post('/entregadores/:id/desativar', assincrono(entregadores.desativar));
  r.post('/entregadores/:id/reativar', assincrono(entregadores.reativar));
  r.put('/entregadores/:id/senha', assincrono(entregadores.redefinirAcesso));
  // Entrega e exceções (Etapa 3): dinheiro pendente, finalizar pelo entregador, ocorrências e clientes marcados.
  r.get('/entregas/em-andamento', assincrono(entregas.emAndamento));
  // Auditoria: chamados esperando entregador e o "Reabrir chamado" (sem bônus).
  r.get('/entregas/esperando', assincrono(entregas.esperando));
  r.post('/entregas/:pedidoId/reabrir', assincrono(entregas.reabrir));
  r.get('/entregas/dinheiro-pendente', assincrono(entregas.dinheiroPendente));
  r.post('/entregas/:pedidoId/liberar-dinheiro', assincrono(entregas.liberarDinheiro));
  r.post('/entregas/:pedidoId/finalizar', assincrono(entregas.finalizar));
  r.get('/entregas/ocorrencias', assincrono(entregas.ocorrencias));
  r.get('/clientes-marcados', assincrono(entregas.clientesMarcados));
  r.post('/clientes/:id/desmarcar', assincrono(entregas.desmarcarCliente));
  // Clientes (verificação por SMS): busca, desvincular telefone, desmarcar o número e o histórico.
  r.get('/clientes', assincrono(clientes.buscar));
  r.get('/clientes/desvinculos', assincrono(clientes.historico));
  r.post('/clientes/:id/desvincular-telefone', assincrono(clientes.desvincularTelefone));
  r.post('/telefones/desmarcar', assincrono(clientes.desmarcarTelefone));
  // Fechamento diário dos entregadores (Etapa 4; Pix manual).
  r.get('/pagamentos-entregadores', assincrono(pagEntregadores.listar));
  r.get('/pagamentos-entregadores/:id', assincrono(pagEntregadores.detalhe));
  r.post('/pagamentos-entregadores/:id/pago', assincrono(pagEntregadores.pago));
  // Cupom de lançamento (Etapa 5): configuração e o relatório por loja.
  r.get('/cupom-lancamento', assincrono(cupom.obter));
  r.put('/cupom-lancamento', assincrono(cupom.salvar));
  r.get('/cupom-lancamento/relatorio', assincrono(cupom.relatorio));
  // Cupons da aba "Cupons" do app: cadastro, quem pegou e onde foi usado (pago pelo Taaki).
  r.get('/cupons', assincrono(cuponsAdmin.listar));
  r.post('/cupons', assincrono(cuponsAdmin.criar));
  r.get('/cupons/relatorio', assincrono(cuponsAdmin.relatorio));
  r.get('/cupons/:id', assincrono(cuponsAdmin.detalhe));
  r.patch('/cupons/:id', assincrono(cuponsAdmin.atualizar));
  // Desconto no frete de outra cidade (Lote B): ligado, valor e número de compras.
  r.get('/desconto-frete', assincrono(descontoFrete.obter));
  r.put('/desconto-frete', assincrono(descontoFrete.salvar));
  // Controle de atualizações do app (modo, build mínimo e mais recente por plataforma).
  r.get('/versoes-app', assincrono(versaoApp.listar));
  r.put('/versoes-app/:plataforma', assincrono(versaoApp.salvar));
  r.get('/configuracoes', assincrono(ent.obterConfiguracao));
  r.put('/configuracoes', assincrono(ent.salvarConfiguracao));
  r.get('/anuncios', assincrono(anuncios.listar));
  r.get('/anuncios/metricas', assincrono(anuncios.metricas));
  r.post('/anuncios/imagens', corpoImagem(), assincrono(anuncios.enviarImagem));
  r.get('/anuncios/imagens/:id', assincrono(anuncios.imagem));
  r.post('/anuncios', assincrono(anuncios.criar));
  r.patch('/anuncios/:id', assincrono(anuncios.alterar));
  r.get('/alertas', assincrono(c.listarAlertas));
  r.get('/alertas/contagem', assincrono(c.contarAlertas));
  r.patch('/alertas/:id/resolvido', assincrono(c.resolverAlerta));
  // Pagamentos online (Etapa 5): lista, cancelar/estornar e os reembolsos pendentes.
  r.get('/pagamentos', assincrono(pag.listar));
  r.post('/pedidos/:id/estornar', assincrono(pag.estornar));
  r.post('/pagamentos/:id/tentar-estorno', assincrono(pag.tentarDeNovo));
  r.post('/pagamentos/:id/resolvido', assincrono(pag.resolvidoPorFora));
  // Financeiro (Etapa 6): fechamentos semanais das lojas, quitar, ajuste manual e a campanha.
  r.get('/financeiro', assincrono(fin.listar));
  r.get('/financeiro/campanha', assincrono(fin.campanha));
  r.get('/financeiro/lojas/:id/semana-atual', assincrono(fin.semanaAtual));
  r.get('/financeiro/fechamentos/:id', assincrono(fin.detalhe));
  r.post('/financeiro/fechamentos/:id/quitar', assincrono(fin.quitar));
  r.post('/financeiro/ajustes', assincrono(fin.ajuste));
  r.get('/solicitacoes-exclusao', assincrono(c.listarSolicitacoesExclusao));
  r.patch('/solicitacoes-exclusao/:id/atendida', assincrono(c.marcarSolicitacaoAtendida));
  return r;
}
