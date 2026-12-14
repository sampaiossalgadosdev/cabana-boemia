import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { criarRotas } from './routes/index.js';
import { criarRotasExclusao } from './routes/exclusao.routes.js';
import { criarRotasLegais } from './routes/legal.routes.js';
import { criarRotasTaaki } from './routes/taaki.routes.js';
import { emailDoTitular } from './lib/controlador.js';
import { lerHostsTaaki, lerDestinosDoApp, origensPermitidas } from './lib/dominios.js';
import { lerConfigLanding } from './lib/landing.js';
import { naoEncontrado } from './middlewares/naoEncontrado.js';
import { tratarErro } from './middlewares/erro.js';
import { servirSpa, DIST_SITE, DIST_RETAGUARDA, DIST_GARCOM, CSP_SITE, CSP_RETAGUARDA, CSP_GARCOM } from './lib/estaticos.js';

export { DIST_SITE, DIST_RETAGUARDA, DIST_GARCOM };

/** Lê CORS_ORIGINS ("a,b,c") e devolve a lista sem espaços nem itens vazios. */
export function lerOrigensCors(valor = '') {
  return valor
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

/** Prefixo de todas as rotas da API (o site ocupa / e a retaguarda /admin). */
export const PREFIXO_API = '/api';

/**
 * Parâmetros de query que nunca vão inteiros para o log de acesso: a busca de cliente do PDV
 * (`/equipe/clientes?busca=`) e do ADMIN (`/plataforma/clientes?busca=`) leva telefone ou nome;
 * os outros ficam por segurança (hoje nenhuma rota lê telefone, código, e-mail ou chave Pix da
 * query: vão no corpo). Auditoria de 05/12/2026.
 */
const QUERY_SENSIVEL = new Set(['busca', 'telefone', 'codigo', 'code', 'state', 'email', 'chavepix', 'token', 'refreshtoken']);

/**
 * Caminho para o log de acesso: o retorno do OAuth do Mercado Pago traz o `code` (e o state)
 * na query, que nunca vai para o log; nas outras rotas, o valor dos parâmetros sensíveis vira `***`.
 */
export function urlParaLog(url) {
  const texto = String(url ?? '');
  if (texto.startsWith(`${PREFIXO_API}/mercadopago/`)) return texto.split('?')[0];
  const i = texto.indexOf('?');
  if (i < 0) return texto;
  const partes = texto
    .slice(i + 1)
    .split('&')
    .map((par) => {
      const igual = par.indexOf('=');
      const chave = igual < 0 ? par : par.slice(0, igual);
      let nome = chave;
      try {
        nome = decodeURIComponent(chave);
      } catch {
        // chave malformada: compara como veio
      }
      return QUERY_SENSIVEL.has(nome.toLowerCase()) ? `${chave}=***` : par;
    });
  return `${texto.slice(0, i)}?${partes.join('&')}`;
}

/**
 * Monta o app Express sem abrir porta; usado pelo server.js e pelos testes.
 * @param {{ corsOrigins?: string[], log?: boolean, limiteLogin?: number, relogio?: () => Date,
 *           verificarIdTokenGoogle?: (idToken: string) => Promise<object> }} [opcoes]
 *   `relogio`: fonte do "agora" das rotas públicas (injetável nos testes).
 *   `verificarIdTokenGoogle` / `verificarIdentityTokenApple` / `revogarApple`: trocam o Google e a
 *   Apple nos testes (chave própria, sem rede). `limiteAuthCliente`: rate limit de /cliente/auth/*.
 *   `verificadorTelefone` / `limitesTelefone`: login com celular (verificador e limites; testes).
 *   `limiteSolicitacoes`: envios por hora do formulário de /excluir-conta.
 *   `emailTitular`: e-mail do canal do titular nas páginas legais (padrão: CONTATO_TITULAR_EMAIL).
 *   `distSite` / `distRetaguarda` / `distGarcom`: builds servidos em /, /admin e /garcom (testes usam pastas próprias).
 *   `hostsTaaki`: hosts do Taaki (padrão: TAAKI_HOSTS; ver lib/dominios.js), onde / é a landing.
 *   `destinosApp`: destinos de /app nos hosts do Taaki (padrão: TAAKI_APP_URL / TAAKI_APP_URL_IOS).
 *   `mapas`: serviço de mapas (padrão: o do ambiente; os testes simulam o Google).
 *   `landingTaaki`: modo da landing (padrão: TAAKI_APP_LANCADO, TAAKI_FAQ_IPHONE, TAAKI_INSTAGRAM_URL).
 *   `conexaoMp`: serviço da conexão com o Mercado Pago (padrão: o do ambiente; os testes simulam).
 *   `pagamentos`: serviço do pagamento online (Pix, webhook; padrão: o do ambiente; os testes simulam).
 */
const TEXTO_INVALIDO = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
export function recusarTextoInvalido(chave, valor) {
  if (TEXTO_INVALIDO.test(chave) || (typeof valor === 'string' && TEXTO_INVALIDO.test(valor))) {
    throw new SyntaxError('Texto com caractere inválido');
  }
  return valor;
}

export function criarApp({
  corsOrigins = lerOrigensCors(process.env.CORS_ORIGINS),
  log = true,
  limiteLogin,
  relogio,
  verificarIdTokenGoogle,
  verificarIdentityTokenApple,
  revogarApple,
  verificadorTelefone,
  limitesTelefone,
  limiteAuthCliente,
  limiteSolicitacoes,
  emailTitular,
  distSite = DIST_SITE,
  distRetaguarda = DIST_RETAGUARDA,
  distGarcom = DIST_GARCOM,
  hostsTaaki = lerHostsTaaki(process.env.TAAKI_HOSTS),
  destinosApp = lerDestinosDoApp(),
  landingTaaki = lerConfigLanding(),
  mapas,
  conexaoMp,
  pagamentos,
} = {}) {
  const app = express();
  const origens = origensPermitidas(corsOrigins, hostsTaaki);

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Railway fica atrás de proxy

  app.use(
    helmet({
      // A API vai servir o site (deploy): o popup do login com Google precisa
      // conversar com a página que o abriu, o que `same-origin` (padrão) bloqueia.
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    }),
  );
  app.use(
    cors({
      // Sem Origin (PDV Electron, curl, health check do Railway): passa.
      // Do navegador: só as origens de CORS_ORIGINS + https dos hosts do Taaki.
      origin(origin, callback) {
        callback(null, !origin || origens.includes(origin));
      },
      credentials: true,
    }),
  );
  // Texto com \u0000 ou meio par de surrogates: o Postgres não grava (virava 500 no meio da
  // transação). Recusado já na leitura do corpo: 400 JSON_INVALIDO (auditoria de 14/12/2026).
  app.use(express.json({ limit: '100kb', reviver: recusarTextoInvalido }));
  if (log) {
    morgan.token('url', (req) => urlParaLog(req.originalUrl || req.url));
    app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  app.use(
    PREFIXO_API,
    criarRotas({
      limiteLogin,
      relogio,
      verificarIdTokenGoogle,
      verificarIdentityTokenApple,
      revogarApple,
      verificadorTelefone,
      limitesTelefone,
      limiteAuthCliente,
      emailTitular,
      mapas,
      conexaoMp,
      ...(pagamentos && { pagamentos }),
    }),
  );
  // Páginas públicas do app (exclusão de conta, privacidade e termos; links do Play Console
  // e do app): antes do site, que pegaria qualquer caminho.
  // Canonical delas no domínio principal do Taaki (o primeiro de TAAKI_HOSTS).
  const origemTaaki = `https://${hostsTaaki[0]}`;
  app.use(criarRotasExclusao({ limiteSolicitacoes, origem: origemTaaki }));
  app.use(criarRotasLegais({ email: emailTitular, origem: origemTaaki }));
  // Hosts do Taaki: landing em /, /app, /parceiro; o site da Cabana não aparece ali.
  app.use(criarRotasTaaki({ hosts: hostsTaaki, destinosApp, email: emailTitular ?? emailDoTitular(), landing: landingTaaki }));
  servirSpa(app, { prefixo: '/admin', dist: distRetaguarda, csp: CSP_RETAGUARDA });
  // App do garçom: em todos os hosts (no do Taaki, taakidelivery.com.br/garcom/).
  servirSpa(app, { prefixo: '/garcom', dist: distGarcom, csp: CSP_GARCOM });
  servirSpa(app, { prefixo: '/', dist: distSite, csp: CSP_SITE });

  app.use(naoEncontrado);
  app.use(tratarErro);

  return app;
}
