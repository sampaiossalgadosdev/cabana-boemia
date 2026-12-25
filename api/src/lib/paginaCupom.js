/**
 * Página do cupom do QR code (taakidelivery.com.br/cupom e /cupom/<CÓDIGO>; só nos hosts do Taaki).
 *
 * Quem escaneia o QR cai aqui pelo navegador: a página mostra o cupom, copia o código e abre o app
 * na aba Cupons (o cliente cola e toca em "Adicionar"). O navegador não consegue entregar nada ao
 * app nem identificar o aparelho: o resgate continua sendo feito no app, logado (com o celular
 * confirmado, se o cupom exige), pelas regras de sempre.
 *
 * Abrir o app sem build novo: o app já tem o esquema `deliveryabatia://` e o Expo Router transforma
 * a tela (abas)/cupons em `deliveryabatia://cupons`. No Android vai como `intent://` com o pacote e
 * a Play Store de reserva (o Chrome abre a loja se o app não estiver instalado); no iPhone e no
 * resto, o esquema direto e, se a página continuar na frente, /app (a loja do aparelho).
 *
 * `/cupom` (o endereço do QR impresso) mostra o cupom de TAAKI_CUPOM_QR: trocar o cupom do QR é
 * trocar a variável, sem reimprimir.
 */
import { CORES_TAAKI as C, escapar } from './paginaPublica.js';
import { codigoValido, normalizarCodigo } from '@restaurante/shared/cupons';
import { CAMINHO_COMPARTILHAR_TAAKI, CAMINHO_FAVICON_TAAKI, CAMINHO_ICONE_TAAKI, CAMINHO_LOGO_TAAKI, FONTES_TAAKI } from './landing.js';

/** Código mostrado em /cupom quando TAAKI_CUPOM_QR está vazia (provisório, decisão do dono). */
export const CUPOM_QR_PADRAO = 'TESTE10';
export const CAMINHO_SCRIPT_CUPOM = '/taaki/cupom.js';
/** Pacote e tela do app (o pacote é permanente; a tela é a aba Cupons). */
export const PACOTE_APP = 'br.com.taaki.app';
export const LINK_APP_CUPONS = 'deliveryabatia://cupons';

/** Como a landing, mais o script da própria página (só do servidor, nada inline). */
export const CSP_CUPOM =
  "default-src 'none'; img-src 'self'; font-src 'self'; style-src 'unsafe-inline'; script-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** O cupom do QR (TAAKI_CUPOM_QR, normalizado como no app: " teste-10 " = "TESTE10"). */
export function lerCupomDoQr(env = process.env) {
  const codigo = normalizarCodigo(env.TAAKI_CUPOM_QR ?? '');
  return codigoValido(codigo) ? codigo : CUPOM_QR_PADRAO;
}

/** O link do Android: abre o app na aba Cupons ou, sem o app, a loja (Play Store). */
export function linkAndroid(lojaUrl) {
  return `intent://cupons#Intent;scheme=deliveryabatia;package=${PACOTE_APP};S.browser_fallback_url=${encodeURIComponent(lojaUrl)};end`;
}

const AVISOS = {
  ESGOTADO: { titulo: 'Os cupons acabaram', texto: 'Todos os cupons deste código já foram pegos. Fique de olho no próximo!' },
  VENCIDO: { titulo: 'Cupom encerrado', texto: 'Este cupom não está mais disponível.' },
  ENCERRADO: { titulo: 'Cupom encerrado', texto: 'Este cupom não está mais disponível.' },
};

const FORMATO_INICIO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function avisoDa(cupom) {
  if (!cupom) return null;
  if (cupom.situacao === 'AINDA_NAO') {
    const p = Object.fromEntries(FORMATO_INICIO.formatToParts(new Date(cupom.inicio)).map((x) => [x.type, x.value]));
    return { titulo: 'Ainda não começou', texto: `Este cupom vale a partir de ${p.day}/${p.month} às ${p.hour}:${p.minute}.` };
  }
  return AVISOS[cupom.situacao] ?? null;
}

/**
 * @param {{ codigo: string, cupom: null | { valor: string, regras: string[], situacao: string, inicio: Date },
 *   lojaAndroid: string, origem: string }} dados  `cupom` null = não deu para ler (mostra só o código).
 */
export function paginaCupom({ codigo, cupom, lojaAndroid, origem }) {
  const aviso = avisoDa(cupom);
  const ativo = !aviso;
  const fontes = Object.entries(FONTES_TAAKI)
    .map(([url, f]) => `@font-face{font-family:"${f.familia}";src:url(${url}) format("woff2");font-weight:${f.peso};font-style:normal;font-display:swap}`)
    .join('\n');
  const titulo = cupom ? `${cupom.valor} de desconto no Taaki Delivery` : 'Cupom de desconto no Taaki Delivery';
  const regras = cupom?.regras?.length
    ? `<ul class="regras">${cupom.regras.map((r) => `<li>${escapar(r)}</li>`).join('')}</ul>`
    : '';
  const acoes = ativo
    ? `<div class="acoes">
    <button type="button" class="botao botao--contorno" id="copiar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>
      <span>Copiar código</span>
    </button>
    <a class="botao botao--principal" id="abrir" href="${LINK_APP_CUPONS}" data-android="${escapar(linkAndroid(lojaAndroid))}" data-ios="${LINK_APP_CUPONS}" data-loja="/app">
      <span>Abrir o app</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
    </a>
    <p class="status" id="status" role="status" aria-live="polite"></p>
  </div>
  <ol class="passos">
    <li><span>1</span><p>Copie o código</p></li>
    <li><span>2</span><p>No app, abra <strong>Cupons</strong></p></li>
    <li><span>3</span><p>Cole e toque em <strong>Adicionar</strong></p></li>
  </ol>`
    : `<div class="aviso" role="status"><strong>${escapar(aviso.titulo)}</strong><p>${escapar(aviso.texto)}</p></div>`;

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapar(titulo)}</title>
<meta name="description" content="Use o código ${escapar(codigo)} no app Taaki Delivery.">
<meta name="robots" content="noindex">
<meta name="theme-color" content="${C.marinho}">
<meta property="og:type" content="website">
<meta property="og:title" content="${escapar(titulo)}">
<meta property="og:description" content="Use o código ${escapar(codigo)} no app Taaki Delivery.">
<meta property="og:image" content="${origem}${CAMINHO_COMPARTILHAR_TAAKI}">
<link rel="icon" href="${CAMINHO_FAVICON_TAAKI}" type="image/svg+xml">
<link rel="apple-touch-icon" href="${CAMINHO_ICONE_TAAKI}">
<link rel="preload" href="/taaki/montserrat-800.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/taaki/poppins-600.woff2" as="font" type="font/woff2" crossorigin>
<style>
${fontes}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;background:#F5F7FA;color:${C.marinho};font:16px/1.5 "Poppins",system-ui,sans-serif;
  background-image:linear-gradient(${C.marinho},${C.marinho});background-repeat:no-repeat;background-size:100% 232px}
main{width:100%;max-width:400px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) 20px max(32px,env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center}
.logo{width:96px;height:96px;border-radius:50%;display:block;box-shadow:0 10px 30px rgba(0,0,0,.35)}
.cupom{width:100%;margin-top:22px;background:${C.branco};border-radius:22px;box-shadow:0 18px 50px rgba(10,20,40,.16),0 2px 6px rgba(10,20,40,.06);overflow:hidden}
.cupom__topo{padding:26px 24px 22px;text-align:center}
.rotulo{display:block;font-weight:600;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:${C.laranjaTexto}}
.valor{margin:6px 0 0;font:800 clamp(44px,15vw,58px)/1.05 "Montserrat",sans-serif;letter-spacing:-.02em}
.sub{margin:6px 0 0;color:#4B5568;font-size:15px}
.corte{position:relative;height:28px}
.corte::before{content:"";position:absolute;left:22px;right:22px;top:50%;border-top:2px dashed #D5DCE6}
.corte i{position:absolute;top:0;width:28px;height:28px;border-radius:50%;background:#F5F7FA}
.corte i:first-child{left:-14px}.corte i:last-child{right:-14px}
.cupom__corpo{padding:10px 24px 24px;text-align:center}
.rotulo-codigo{display:block;font-size:13px;color:#4B5568}
.codigo{margin:8px 0 0;padding:14px 12px;border-radius:14px;background:#FFF5EE;border:1.5px dashed ${C.laranja};
  font:800 clamp(24px,8vw,30px)/1.1 "Montserrat",sans-serif;letter-spacing:.12em;word-break:break-all;user-select:all;-webkit-user-select:all}
.regras{list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:14px;color:#4B5568}
.regras li::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:${C.laranja};margin:0 8px 2px 0;vertical-align:middle}
.acoes{width:100%;margin-top:22px;display:flex;flex-direction:column;gap:12px}
.botao{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:56px;padding:14px 20px;border-radius:16px;
  font:600 17px/1.2 "Poppins",sans-serif;text-decoration:none;cursor:pointer;transition:background-color .15s,transform .1s,border-color .15s}
.botao:active{transform:scale(.98)}
.botao svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.botao--contorno{background:${C.branco};color:${C.marinho};border:1.5px solid #C9D1DD}
.botao--contorno:hover{border-color:${C.marinho}}
.botao--contorno.copiado{border-color:#2E7D4F;color:#1F6A41;background:#F0F8F3}
.botao--principal{background:${C.laranja};color:${C.marinho};border:0;box-shadow:0 8px 20px rgba(242,107,29,.32)}
.botao--principal:hover{background:${C.laranjaClaro}}
.botao:focus-visible{outline:3px solid ${C.laranjaClaro};outline-offset:3px}
.status{min-height:21px;margin:0;text-align:center;font-size:14px;color:#1F6A41}
.passos{list-style:none;width:100%;margin:10px 0 0;padding:18px 20px;background:${C.branco};border-radius:16px;border:1px solid #E3E8EF;display:flex;flex-direction:column;gap:12px;font-size:15px}
.passos li{display:flex;align-items:center;gap:12px}.passos p{margin:0}
.passos span{flex:none;width:26px;height:26px;border-radius:50%;background:${C.marinho};color:${C.branco};display:grid;place-items:center;font:600 13px/1 "Poppins",sans-serif}
.aviso{width:100%;margin-top:22px;padding:18px 20px;border-radius:16px;background:${C.branco};border:1px solid #E3E8EF;border-left:4px solid ${C.laranja};text-align:center}
.aviso strong{font-size:17px}.aviso p{margin:4px 0 0;color:#4B5568;font-size:15px}
.baixar{margin-top:22px;font-size:15px;color:#4B5568;text-align:center}
.baixar a{color:${C.laranjaTexto};font-weight:600;text-decoration:none}
.baixar a:hover{text-decoration:underline}
footer{margin-top:28px;font-size:13px;color:#8A94A6;text-align:center}
@media (prefers-reduced-motion:reduce){.botao{transition:none}.botao:active{transform:none}}
</style></head><body>
<main>
  <img class="logo" src="${CAMINHO_LOGO_TAAKI}" width="96" height="96" alt="Taaki Delivery">
  <section class="cupom" aria-label="Cupom">
    <div class="cupom__topo">
      <span class="rotulo">Cupom de desconto</span>
      ${cupom ? `<p class="valor">${escapar(cupom.valor)}</p><p class="sub">de desconto no seu pedido pelo app</p>` : '<p class="sub">Use no seu pedido pelo app</p>'}
    </div>
    <div class="corte" aria-hidden="true"><i></i><i></i></div>
    <div class="cupom__corpo">
      <span class="rotulo-codigo">Seu código</span>
      <p class="codigo" id="codigo">${escapar(codigo)}</p>
      ${regras}
    </div>
  </section>
  ${acoes}
  <p class="baixar">Ainda não tem o app? <a href="/app">Baixe o Taaki Delivery</a></p>
  <footer>Taaki Delivery · Abatiá-PR</footer>
</main>
${ativo ? `<script src="${CAMINHO_SCRIPT_CUPOM}" defer></script>` : ''}
</body></html>`;
}

/** Copiar e abrir o app. Sem dependência; funciona também sem a API de área de transferência. */
export const SCRIPT_CUPOM = `(function () {
  var caixa = document.getElementById('codigo');
  var copiar = document.getElementById('copiar');
  var abrir = document.getElementById('abrir');
  var status = document.getElementById('status');
  if (!caixa || !copiar || !abrir) return;
  var codigo = caixa.textContent.trim();
  var rotulo = copiar.querySelector('span');
  var tempo;

  function reserva() {
    var t = document.createElement('textarea');
    t.value = codigo;
    t.setAttribute('readonly', '');
    t.style.position = 'fixed';
    t.style.top = '0';
    t.style.opacity = '0';
    document.body.appendChild(t);
    t.select();
    t.setSelectionRange(0, codigo.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(t);
    return ok;
  }

  function copiarCodigo() {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(codigo).then(function () { return true; }, function () { return reserva(); });
    }
    return Promise.resolve(reserva());
  }

  function mostrar(ok) {
    clearTimeout(tempo);
    if (ok) {
      copiar.classList.add('copiado');
      rotulo.textContent = 'Código copiado';
      status.textContent = 'Agora é só colar no app, na aba Cupons.';
    } else {
      status.textContent = 'Não deu para copiar. Toque e segure o código para copiar.';
    }
    tempo = setTimeout(function () {
      copiar.classList.remove('copiado');
      rotulo.textContent = 'Copiar código';
    }, 2500);
  }

  copiar.addEventListener('click', function () { copiarCodigo().then(mostrar); });

  abrir.addEventListener('click', function (e) {
    e.preventDefault();
    copiarCodigo().then(mostrar);
    var android = /Android/i.test(navigator.userAgent);
    setTimeout(function () {
      window.location.href = android ? abrir.getAttribute('data-android') : abrir.getAttribute('data-ios');
      if (!android) {
        // Sem o app o navegador fica nesta página: leva à loja do aparelho.
        setTimeout(function () { if (!document.hidden) window.location.href = abrir.getAttribute('data-loja'); }, 1800);
      }
    }, 120);
  });
})();
`;
