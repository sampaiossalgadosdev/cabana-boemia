import { Router } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ehHostTaaki, destinoDoApp } from '../lib/dominios.js';
import { createRequire } from 'node:module';
import {
  CAMINHO_COMPARTILHAR_TAAKI,
  CAMINHO_FAVICON_TAAKI,
  CAMINHO_ICONE_TAAKI,
  CAMINHO_LOGO_TAAKI,
  CAMINHO_MANIFESTO_TAAKI,
  CSP_LANDING,
  FAVICON_SVG,
  FONTES_TAAKI,
  lerConfigLanding,
  manifestoTaaki,
  paginaApp,
  paginaLanding,
  paginaNaoEncontradaTaaki,
  sitemapXml,
  textoLlms,
  textoRobots,
} from '../lib/landing.js';
import { CAMINHO_SCRIPT_CUPOM, CSP_CUPOM, SCRIPT_CUPOM, lerCupomDoQr, paginaCupom } from '../lib/paginaCupom.js';
import { cupomPublico } from '../services/cupom.service.js';
import { codigoValido, normalizarCodigo } from '@restaurante/shared/cupons';

/**
 * Raiz dos domínios do Taaki (TAAKI_HOSTS). Montado no app.js depois da API, de
 * /excluir-conta e das páginas legais do app e ANTES do site da Cabana: em host
 * do Taaki responde tudo que não é /api, /admin, /garcom ou /socket.io, então nada do
 * site da Cabana (index.html, /assets, manifest, sw.js, ícones, splash,
 * /privacidade, /termos, rotas da SPA) aparece ali. Em outro host não faz nada.
 *
 *   /           landing do Taaki (modo "Em breve" enquanto TAAKI_APP_LANCADO != "sim")
 *   /taaki/*    logo, favicon, ícone, imagem de compartilhamento e fonte da landing
 *   /app        destino FIXO do QR code impresso (banners, panfletos): não pode mudar de
 *               endereço. Antes do lançamento, página "Em breve nas lojas" (200, também
 *               em /app/ e com ?origem=…); com TAAKI_APP_LANCADO=sim, 302 para o app
 *               (TAAKI_APP_URL / TAAKI_APP_URL_IOS)
 *   /cupom      destino do QR code do cupom (o de TAAKI_CUPOM_QR); /cupom/<CÓDIGO> = aquele cupom
 *               (inexistente = 404). Copia o código e abre o app na aba Cupons (lib/paginaCupom.js)
 *   /parceiro   302 para a retaguarda (/admin/), com X-Robots-Tag noindex
 *   /robots.txt, /sitemap.xml, /llms.txt, /site.webmanifest  SEO (links no domínio principal)
 *   /privacidade, /termos  302 para as do app (as do site são da Cabana)
 *   /sw.js      service worker que se desfaz (se alguém abriu o site da Cabana
 *               por este host antes da separação, o worker antigo sai)
 *   resto       404 em HTML do Taaki
 */
const MARCA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'shared', 'assets', 'brand', 'png');
const ARQUIVOS = {
  [CAMINHO_LOGO_TAAKI]: path.join(MARCA, 'taaki-logo-circulo-640.png'),
  [CAMINHO_ICONE_TAAKI]: path.join(MARCA, 'taaki-icone-180.png'),
  [CAMINHO_COMPARTILHAR_TAAKI]: path.join(MARCA, 'taaki-compartilhar-1200x630.png'),
  // Fontes (Montserrat e Poppins, latim, OFL), dos pacotes @fontsource da API.
  ...Object.fromEntries(
    Object.entries(FONTES_TAAKI).map(([url, f]) => [url, createRequire(import.meta.url).resolve(`${f.pacote}/files/${f.arquivo}`)]),
  ),
};

/** Caminhos que continuam iguais em todos os hosts. */
const COMPARTILHADOS = /^\/(api|admin|garcom|socket\.io)(\/|$)/;

/** Apaga os caches do site da Cabana e cancela o próprio registro. */
export const SW_QUE_SE_DESFAZ = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const chaves = await caches.keys();
    await Promise.all(chaves.filter((c) => c.startsWith('cabana-site-')).map((c) => caches.delete(c)));
    await self.registration.unregister();
  })());
});
`;

function html(res, status, corpo) {
  res.status(status).set({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': CSP_LANDING,
  });
  res.send(corpo);
}

/**
 * @param {{ hosts: string[], destinosApp: { padrao: string, ios: string | null }, email?: string | null,
 *   landing?: ReturnType<typeof lerConfigLanding> }} opcoes
 */
export function criarRotasTaaki({
  hosts,
  destinosApp,
  email = null,
  landing = lerConfigLanding(),
  cupomQr = lerCupomDoQr(),
  buscarCupom = cupomPublico,
}) {
  const rotas = Router();
  // Domínio principal (o primeiro de TAAKI_HOSTS; padrão taakidelivery.com.br): canonical,
  // sitemap e JSON-LD apontam sempre para ele, venha o acesso por www., api. ou ele mesmo.
  const origem = `https://${hosts[0]}`;
  const texto = (res, tipo, corpo) =>
    res.status(200).set({ 'Content-Type': tipo, 'Cache-Control': 'public, max-age=3600' }).send(corpo);

  rotas.use((req, res, next) => {
    if (!ehHostTaaki(req, hosts) || COMPARTILHADOS.test(req.path)) return next('router');
    if (req.method !== 'GET' && req.method !== 'HEAD') return next('router');
    return next();
  });

  // Gerada a cada pedido: o Open Graph usa o host (só hosts do Taaki chegam aqui) e o rodapé o ano.
  rotas.get('/', (req, res) => html(res, 200, paginaLanding({ ...landing, email, host: req.hostname, origem })));
  // /app é o destino do QR impresso: o endereço nunca muda (o Express aceita /app/ e a query).
  rotas.get('/app', (req, res) => {
    // Antes do lançamento (TAAKI_APP_LANCADO != "sim") o app não está na loja: página "Em breve".
    if (!landing.appLancado) return html(res, 200, paginaApp());
    res.set('Cache-Control', 'no-store').redirect(302, destinoDoApp(req.get('user-agent'), destinosApp));
  });
  // O painel não deve aparecer na busca (o /admin também tem <meta name="robots" content="noindex">).
  rotas.get('/parceiro', (req, res) =>
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }).redirect(302, '/admin/'),
  );
  rotas.get('/robots.txt', (req, res) => texto(res, 'text/plain; charset=utf-8', textoRobots(origem)));
  rotas.get('/sitemap.xml', (req, res) => texto(res, 'application/xml; charset=utf-8', sitemapXml(origem)));
  rotas.get('/llms.txt', (req, res) =>
    texto(res, 'text/plain; charset=utf-8', textoLlms({ origem, email, instagramUrl: landing.instagramUrl, appLancado: landing.appLancado })),
  );
  rotas.get(CAMINHO_MANIFESTO_TAAKI, (req, res) => texto(res, 'application/manifest+json; charset=utf-8', manifestoTaaki()));
  rotas.get('/privacidade', (req, res) => res.redirect(302, '/privacidade-app'));
  rotas.get('/termos', (req, res) => res.redirect(302, '/termos-app'));
  for (const [caminho, arquivo] of Object.entries(ARQUIVOS)) {
    rotas.get(caminho, (req, res, next) => {
      res.sendFile(arquivo, { headers: { 'Cache-Control': 'public, max-age=86400' } }, (erro) => erro && next(erro));
    });
  }
  rotas.get(CAMINHO_FAVICON_TAAKI, (req, res) => {
    res.set({ 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' }).send(FAVICON_SVG);
  });
  rotas.get('/sw.js', (req, res) => {
    res.status(200).set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }).send(SW_QUE_SE_DESFAZ);
  });
  // Página do cupom do QR. Banco fora do ar = mostra só o código (o resgate é no app de todo jeito).
  async function mostrarCupom(res, codigo, { exigirExistente }) {
    let cupom = null;
    let falhou = false;
    try {
      cupom = await buscarCupom(codigo);
    } catch (err) {
      falhou = true;
      console.warn(`[cupom] não deu para ler o cupom da página: ${err.message}`);
    }
    if (!cupom && !falhou && exigirExistente) {
      return html(res, 404, paginaNaoEncontradaTaaki({ email, appLancado: landing.appLancado }));
    }
    res.status(200).set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': CSP_CUPOM,
      'X-Robots-Tag': 'noindex',
    });
    return res.send(paginaCupom({ codigo, cupom, lojaAndroid: destinosApp.padrao, origem }));
  }
  rotas.get('/cupom', (req, res, next) => mostrarCupom(res, cupomQr, { exigirExistente: false }).catch(next));
  rotas.get('/cupom/:codigo', (req, res, next) => {
    const codigo = normalizarCodigo(req.params.codigo);
    if (!codigoValido(codigo)) return html(res, 404, paginaNaoEncontradaTaaki({ email, appLancado: landing.appLancado }));
    return mostrarCupom(res, codigo, { exigirExistente: true }).catch(next);
  });
  rotas.get(CAMINHO_SCRIPT_CUPOM, (req, res) => {
    // no-cache: o celular confere a cada abertura (304 sem mudança) e nunca fica com o script antigo.
    res.status(200).set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }).send(SCRIPT_CUPOM);
  });
  rotas.use((req, res) => html(res, 404, paginaNaoEncontradaTaaki({ email, appLancado: landing.appLancado })));
  return rotas;
}
