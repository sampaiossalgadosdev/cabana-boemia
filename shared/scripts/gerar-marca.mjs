/**
 * Gera as imagens da marca Taaki a partir de shared/assets/brand/taaki-logo.svg (a fonte única).
 *
 *   npm run marca -w shared
 *
 * Escreve:
 *   shared/assets/brand/taaki-logo-circulo.svg   logo dentro do disco azul com o anel amarelo
 *   shared/assets/brand/taaki-icone.svg          ícone quadrado: a logo inteira no fundo azul
 *   shared/assets/brand/taaki-simbolo.svg        favicon: só "Taaki" com o pingo (legível a 16 px)
 *   shared/assets/brand/png/*                    PNGs usados pela landing, retaguarda, app e PDV
 *   app/assets/*                                 ícones, ícone adaptativo, monocromático e splash
 *   app/assets/loja/*                            ícone 512 e destaque 1024x500 do Google Play
 *   garcom/public/icones/*                       ícones do app do garçom
 *
 * As peças da logo têm id no SVG (risco, risco-traco, barra, delivery, taaki, pingo): a animação
 * de abertura do app usa os mesmos desenhos (app/src/componentes/AberturaTaaki.js, gerado daqui).
 * O splash do app é a logo SEM o risco, no mesmo enquadramento do primeiro quadro da animação.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const brand = path.join(raiz, 'shared', 'assets', 'brand');
const pngs = path.join(brand, 'png');
const assetsApp = path.join(raiz, 'app', 'assets');

export const COR = Object.freeze({ fundo: '#031026', laranja: '#FE6201', branco: '#FFFFFF', anel: '#FBA905' });

/** Lê as peças da logo pelo id (o SVG é escrito uma peça por linha). */
export function lerPecas(svg) {
  const d = (id) => {
    const m = svg.match(new RegExp(`id="${id}"[^>]*?\\sd="([^"]+)"`)) ?? svg.match(new RegExp(`<g id="${id}"><path[^>]*?\\sd="([^"]+)"`));
    if (!m) throw new Error(`peça "${id}" não encontrada no SVG`);
    return m[1];
  };
  const traco = svg.match(/<path id="risco-traco"([^>]*)\/>/);
  const viewBox = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
  const atr = (nome) => Number(traco[1].match(new RegExp(`${nome}="([^"]+)"`))[1]);
  return {
    viewBox,
    risco: d('risco'),
    barra: d('barra'),
    delivery: d('delivery'),
    taaki: d('taaki'),
    pingo: d('pingo'),
    traco: traco[1].match(/\sd="([^"]+)"/)[1],
    larguraTraco: atr('stroke-width'),
    comprimentoTraco: atr('stroke-dasharray'),
  };
}

/** Conteúdo da logo nas coordenadas do desenho original (767 × 610). */
function conteudo(p, { risco = true, mono = null, simbolo = false } = {}) {
  if (mono) {
    // uma cor só: letras de "Delivery" vazadas na barra (evenodd)
    return [
      !simbolo && risco ? `<path fill="${mono}" d="${p.risco}"/>` : '',
      !simbolo ? `<path fill="${mono}" fill-rule="evenodd" d="${p.barra}${p.delivery}"/>` : '',
      `<path fill="${mono}" fill-rule="evenodd" d="${p.taaki}"/>`,
      `<path fill="${mono}" d="${p.pingo}"/>`,
    ].join('');
  }
  return [
    !simbolo && risco ? `<path fill="${COR.branco}" d="${p.risco}"/>` : '',
    !simbolo ? `<path fill="${COR.laranja}" fill-rule="evenodd" d="${p.barra}"/>` : '',
    !simbolo ? `<path fill="${COR.fundo}" fill-rule="evenodd" d="${p.delivery}"/>` : '',
    `<path fill="${COR.branco}" fill-rule="evenodd" d="${p.taaki}"/>`,
    `<path fill="${COR.laranja}" d="${p.pingo}"/>`,
  ].join('');
}

export function renderizar(svg, largura) {
  const r = new Resvg(svg, { fitTo: largura ? { mode: 'width', value: largura } : { mode: 'original' }, background: 'rgba(0,0,0,0)' });
  return r.render();
}

/** Caixa do que é pintado (pixels com alfa), nas coordenadas do desenho. */
function caixa(interno) {
  const img = renderizar(`<svg xmlns="http://www.w3.org/2000/svg" width="767" height="610">${interno}</svg>`);
  const px = img.pixels; // o getter copia o buffer a cada acesso
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (px[(y * img.width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Põe o conteúdo centralizado num quadro, com a largura dada (fração do quadro). */
function enquadrar(interno, cx, { lado = 1024, alto = lado, largura, desceY = 0 }) {
  const s = Math.min((lado * largura) / cx.w, (alto * 0.9) / cx.h);
  const tx = (lado - cx.w * s) / 2 - cx.x * s;
  const ty = (alto - cx.h * s) / 2 - cx.y * s + desceY;
  return `<g transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${s.toFixed(5)})">${interno}</g>`;
}

const svgDe = (largura, altura, corpo, titulo) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${largura} ${altura}" width="${largura}" height="${altura}">\n` +
  (titulo ? `<title>${titulo}</title>\n` : '') +
  `${corpo}\n</svg>\n`;

/**
 * Largura (em dp) da logo no splash e no primeiro quadro da animação. O Android 12+ mostra o ícone
 * do splash num quadro de 288 dp e só o círculo central de 192 dp aparece: a parte visível da logo
 * (sem o risco), enquadrada no viewBox inteiro, tem de caber nesse círculo.
 */
function larguraDoSplash(p) {
  const [vx, vy, vw, vh] = p.viewBox;
  const img = renderizar(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">${conteudo(p, { risco: false })}</svg>`,
  );
  const px = img.pixels;
  let r = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (px[(y * img.width + x) * 4 + 3] > 8) r = Math.max(r, Math.hypot(x + 0.5 - vw / 2, y + 0.5 - vh / 2));
    }
  }
  // raio de 96 dp com 2 dp de folga
  return Math.floor((94 / r) * vw);
}

function gravar(arquivo, dados) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  fs.writeFileSync(arquivo, dados);
  console.log(`  ${path.relative(raiz, arquivo).replaceAll('\\', '/')}`);
}
const png = (svg, largura) => renderizar(svg, largura).asPng();

export function gerar() {
  const fonte = fs.readFileSync(path.join(brand, 'taaki-logo.svg'), 'utf8');
  const p = lerPecas(fonte);
  const [vx, vy, vw, vh] = p.viewBox;
  const tudo = conteudo(p);
  const cxTudo = caixa(tudo);
  const cxSimbolo = caixa(conteudo(p, { simbolo: true }));

  // SVGs derivados
  const icone = svgDe(1024, 1024, `<rect width="1024" height="1024" fill="${COR.fundo}"/>\n${enquadrar(tudo, cxTudo, { largura: 0.86 })}`, 'Taaki Delivery');
  // ícone adaptativo do Android: tudo dentro do círculo seguro de 66% (diagonal da caixa)
  const fracAdaptativo = 0.66 / Math.hypot(1, cxTudo.h / cxTudo.w);
  const frente = svgDe(1024, 1024, enquadrar(tudo, cxTudo, { largura: fracAdaptativo }));
  const mono = svgDe(1024, 1024, enquadrar(conteudo(p, { mono: '#FFFFFF' }), cxTudo, { largura: fracAdaptativo }));
  const raioAnel = 22;
  const circulo = svgDe(
    1024,
    1024,
    `<circle cx="512" cy="512" r="512" fill="${COR.fundo}"/>\n` +
      `<circle cx="512" cy="512" r="${512 - raioAnel / 2}" fill="none" stroke="${COR.anel}" stroke-width="${raioAnel}"/>\n` +
      enquadrar(tudo, cxTudo, { largura: 0.8, desceY: 28 }),
    'Taaki Delivery',
  );
  const simbolo = svgDe(
    64,
    64,
    `<rect width="64" height="64" rx="14" fill="${COR.fundo}"/>\n${enquadrar(conteudo(p, { simbolo: true }), cxSimbolo, { lado: 64, largura: 0.84 })}`,
    'Taaki',
  );
  const iconeArredondado = svgDe(
    1024,
    1024,
    `<rect x="16" y="16" width="992" height="992" rx="192" fill="${COR.fundo}"/>\n${enquadrar(tudo, cxTudo, { largura: 0.82 })}`,
  );
  const faixa = (largura, altura) =>
    svgDe(largura, altura, `<rect width="${largura}" height="${altura}" fill="${COR.fundo}"/>\n${enquadrar(tudo, cxTudo, { lado: largura, alto: altura, largura: 0.56 })}`);
  // splash: o viewBox inteiro da logo (o mesmo do primeiro quadro da animação), sem o risco, transparente
  const splash = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">${conteudo(p, { risco: false })}</svg>`;

  console.log('SVGs:');
  gravar(path.join(brand, 'taaki-icone.svg'), icone);
  gravar(path.join(brand, 'taaki-logo-circulo.svg'), circulo);
  gravar(path.join(brand, 'taaki-simbolo.svg'), simbolo);

  console.log('PNGs:');
  gravar(path.join(pngs, 'taaki-logo-circulo-640.png'), png(circulo, 640));
  gravar(path.join(pngs, 'taaki-icone-180.png'), png(icone, 180));
  gravar(path.join(pngs, 'taaki-icone-512.png'), png(icone, 512));
  gravar(path.join(pngs, 'taaki-icone-arredondado-512.png'), png(iconeArredondado, 512));
  gravar(path.join(pngs, 'taaki-compartilhar-1200x630.png'), png(faixa(1200, 630), 1200));

  gravar(path.join(assetsApp, 'icone.png'), png(icone, 1024));
  gravar(path.join(assetsApp, 'icone-android-frente.png'), png(frente, 1024));
  gravar(path.join(assetsApp, 'icone-android-monocromatico.png'), png(mono, 1024));
  gravar(path.join(assetsApp, 'splash.png'), png(splash, 1400));
  gravar(path.join(assetsApp, 'loja', 'icone-play-512.png'), png(icone, 512));
  gravar(path.join(assetsApp, 'loja', 'destaque-play-1024x500.png'), png(faixa(1024, 500), 1024));

  gravar(path.join(raiz, 'garcom', 'public', 'icones', 'icone-512.png'), png(icone, 512));
  gravar(path.join(raiz, 'garcom', 'public', 'icones', 'apple-touch-icon.png'), png(icone, 180));

  const larguraSplash = larguraDoSplash(p);
  // peças da logo para a animação de abertura do app (react-native-svg), com a largura do splash
  const pecas = {
    viewBox: p.viewBox.join(' '),
    larguraSplash,
    cores: { fundo: COR.fundo, laranja: COR.laranja, branco: COR.branco },
    risco: p.risco,
    barra: p.barra,
    delivery: p.delivery,
    taaki: p.taaki,
    pingo: p.pingo,
    traco: p.traco,
    larguraTraco: p.larguraTraco,
    comprimentoTraco: p.comprimentoTraco,
  };
  gravar(
    path.join(raiz, 'app', 'src', 'marca', 'pecasLogo.js'),
    '// GERADO por `npm run marca -w shared` a partir de shared/assets/brand/taaki-logo.svg. Não editar à mão.\n' +
      '// Peças da logo para a animação de abertura (componentes/AberturaTaaki.js). larguraSplash = largura\n' +
      '// da logo (dp) no splash nativo e no primeiro quadro da animação (cabe no círculo do Android 12+).\n' +
      `export const PECAS_LOGO = Object.freeze(${JSON.stringify(pecas, null, 2)});\n`,
  );
  console.log(`\nLargura da logo no splash e na abertura do app: ${larguraSplash} dp.`);
  console.log(`Traço do risco: comprimento ${p.comprimentoTraco}, largura ${p.larguraTraco}.`);
  return { larguraSplash, pecas: p };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) gerar();
