import { Router } from 'express';
import { assincrono } from '../lib/assincrono.js';
import { autenticar } from '../middlewares/autenticar.js';
import { exigirPapel } from '../middlewares/exigirPapel.js';
import { lojaDaEquipe } from '../middlewares/loja.js';
import { criarEquipeController } from '../controllers/equipe.controller.js';
import { pagamentosPadrao } from '../services/pagamento.service.js';
import { criarEntregaEquipeController } from '../controllers/entrega.controller.js';

/**
 * Rotas do PDV (DONO e ATENDENTE; ADMIN passa como DONO), sempre na loja do
 * usuário (`req.lojaId`). Dados do dia: nunca em cache.
 * @param {{ relogio?: () => Date, mapas?: object, pagamentos?: object }} [opcoes]
 *   `pagamentos`: cancelar pedido pago online com estorno (padrão: o do ambiente).
 */
export function criarEquipeRoutes({ relogio, mapas, pagamentos = pagamentosPadrao() } = {}) {
  const c = criarEquipeController(relogio, mapas, pagamentos);
  const entrega = criarEntregaEquipeController(relogio);
  const r = Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  r.use(autenticar, exigirPapel('DONO', 'ATENDENTE'), lojaDaEquipe);
  r.get('/loja', assincrono(c.loja));
  r.get('/loja/horario', assincrono(c.horarioLoja));
  r.post('/loja/fechar-agora', assincrono(c.fecharLojaAgora));
  r.post('/loja/abrir-agora', assincrono(c.abrirLojaAgora));
  r.post('/loja/horario-normal', assincrono(c.horarioNormalLoja));
  r.get('/bairros', assincrono(c.bairros));
  // Insumos do dia: pendências agora e informe (o PDV usa; o garçom vê o bloqueio no cardápio).
  r.get('/insumos/pendentes', assincrono(c.insumosPendentes));
  r.post('/insumos/informes', assincrono(c.informarInsumos));
  r.get('/pedidos', assincrono(c.listarPedidos));
  r.post('/pedidos', assincrono(c.criarPedido));
  r.patch('/pedidos/:id/finalizar', assincrono(c.finalizarPedido));
  r.patch('/pedidos/:id/cancelar', assincrono(c.cancelarPedido));
  r.patch('/pedidos/:id/status', assincrono(c.alterarStatus));
  r.patch('/pedidos/:id/aceitar', assincrono(c.aceitarPedido));
  // Aceite manual: recusar o pedido que espera o aceite (motivo obrigatório).
  r.patch('/pedidos/:id/recusar', assincrono(c.recusarPedido));
  r.patch('/pedidos/:id/pronto', assincrono(c.marcarPronto));
  // Entregadores, Etapa 3: "Pedido devolvido: cliente não atendeu" (também com motoboy próprio).
  r.patch('/pedidos/:id/devolvido', assincrono(entrega.devolvido));
  // Auditoria: "Entregar com motoboy da loja" enquanto ninguém aceitou o chamado.
  r.patch('/pedidos/:id/entrega-loja', assincrono(entrega.entregaPelaLoja));
  // Modo HÍBRIDO: "Chamar entregador Taaki" (prévia: o que a loja deve, o aviso da maquininha).
  r.get('/pedidos/:id/chamar-taaki', assincrono(entrega.previaChamarTaaki));
  r.patch('/pedidos/:id/chamar-taaki', assincrono(entrega.chamarTaaki));
  r.patch('/pedidos/:id/agendamento', assincrono(c.alterarAgendamento));
  r.post('/pedidos/:id/reimprimir', assincrono(c.reimprimirPedido));
  r.get('/pedidos/:id/destinos-impressao', assincrono(c.destinosDeReimpressao));
  r.patch('/pedidos/:id/nfce', assincrono(c.definirNfce));
  r.get('/caixa/atual', assincrono(c.caixaAtual));
  r.post('/caixa/abrir', assincrono(c.abrirCaixa));
  r.post('/caixa/movimentos', assincrono(c.movimentoCaixa));
  r.post('/caixa/fechar', assincrono(c.fecharCaixa));
  r.get('/comandas', assincrono(c.listarComandas));
  r.post('/comandas', assincrono(c.abrirComanda));
  r.get('/comandas/:id', assincrono(c.obterComanda));
  r.post('/comandas/:id/itens', assincrono(c.lancarItemComanda));
  r.patch('/comandas/:id/itens/observacao', assincrono(c.observacaoItensComanda));
  r.patch('/comandas/:id/itens/quantidade', assincrono(c.quantidadeItensComanda));
  r.patch('/comandas/:id/itens/adicionais', assincrono(c.adicionaisItensComanda));
  r.delete('/comandas/:id/itens/:itemId', assincrono(c.removerItemComanda));
  r.post('/comandas/:id/fechar', assincrono(c.fecharComanda));
  r.post('/comandas/:id/recebimentos', assincrono(c.receberComanda));
  r.post('/comandas/:id/recebimentos/:recebimentoId/desfazer', assincrono(c.desfazerRecebimentoComanda));
  r.post('/comandas/:id/itens/:itemId/dividir', assincrono(c.dividirItemComanda));
  r.delete('/comandas/:id/itens/:itemId/divisao', assincrono(c.desfazerDivisaoComanda));
  r.post('/comandas/:id/pre-conta', assincrono(c.preContaComanda));
  r.get('/salao/opcoes', assincrono(c.opcoesDoSalao));
  r.post('/comandas/:id/enviar', assincrono(c.enviarComanda));
  r.get('/comandas/:id/documentos', assincrono(c.documentosComanda));
  r.post('/comandas/:id/reimprimir', assincrono(c.reimprimirComanda));
  // Agente de impressão: reserva atômica (dois PDVs da loja nunca pegam o mesmo cupom).
  r.post('/impressoes/reservar', assincrono(c.reservarImpressoes));
  r.post('/impressoes/:id/confirmar', assincrono(c.confirmarImpressao));
  r.post('/impressoes/:id/falha', assincrono(c.falhaImpressao));
  r.post('/impressoes/ilhas/:ilhaId/na-principal', assincrono(c.ilhaNaPrincipal));
  // Impressoras da loja: todos leem (agente e "Imprimir teste"); só o dono muda.
  r.get('/impressoras', assincrono(c.impressoras));
  r.put('/impressoras/principal', exigirPapel('DONO'), assincrono(c.definirImpressoraPrincipal));
  r.put('/impressoras/ilhas/:ilhaId', exigirPapel('DONO'), assincrono(c.definirImpressoraDaIlha));
  r.get('/clientes', assincrono(c.buscarClientes));
  r.post('/clientes', assincrono(c.criarCliente));
  r.put('/clientes/:id', assincrono(c.atualizarCliente));
  r.post('/clientes/:id/enderecos', assincrono(c.adicionarEndereco));
  r.put('/clientes/:id/enderecos/:enderecoId', assincrono(c.atualizarEndereco));
  r.get('/cardapio', assincrono(c.cardapio));
  r.get('/config/tempo-estimado', assincrono(c.obterTempo));
  r.put('/config/tempo-estimado', assincrono(c.definirTempo));
  return r;
}
