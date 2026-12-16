import { Router } from 'express';
import { healthRoutes } from './health.routes.js';
import { criarAuthRoutes } from './auth.routes.js';
import { criarUsuarioRoutes } from './usuario.routes.js';
import { criarPublicoRoutes } from './publico.routes.js';
import { criarClienteRoutes } from './cliente.routes.js';
import { criarEquipeRoutes } from './equipe.routes.js';
import { criarGarcomRoutes } from './garcom.routes.js';
import { criarRetaguardaRoutes } from './retaguarda.routes.js';
import { criarPlataformaRoutes } from './plataforma.routes.js';
import { criarMercadoPagoRoutes } from './mercadoPago.routes.js';
import { criarEntregadorRoutes } from './entregador.routes.js';
import { criarVerificadorTelefone } from '../lib/verificadorTelefone.js';

/**
 * Rotas montadas por app: cada criarApp() tem seu próprio rate limiter
 * (estado em memória), o que isola os testes.
 * @param {{ limiteLogin?: number, relogio?: () => Date, verificarIdTokenGoogle?: Function,
 *           verificarIdentityTokenApple?: Function, revogarApple?: Function, limiteAuthCliente?: number }} [opcoes]
 */
export function criarRotas(entrada = {}) {
  // Um verificador de telefone só: o login com celular (/cliente) e a vitrine (/publico, que mostra a
  // loja escondida à conta de demonstração do PHONE_REVISOR) usam os mesmos números do revisor.
  const opcoes = { ...entrada, verificadorTelefone: entrada.verificadorTelefone ?? criarVerificadorTelefone() };
  const routes = Router();
  routes.use('/health', healthRoutes);
  routes.use('/auth', criarAuthRoutes(opcoes));
  routes.use('/usuarios', criarUsuarioRoutes());
  routes.use('/publico', criarPublicoRoutes(opcoes));
  routes.use('/cliente', criarClienteRoutes(opcoes));
  routes.use('/equipe', criarEquipeRoutes(opcoes));
  routes.use('/garcom', criarGarcomRoutes(opcoes));
  routes.use('/retaguarda', criarRetaguardaRoutes(opcoes));
  routes.use('/plataforma', criarPlataformaRoutes(opcoes));
  routes.use('/mercadopago', criarMercadoPagoRoutes(opcoes));
  routes.use('/entregador', criarEntregadorRoutes(opcoes));
  return routes;
}
