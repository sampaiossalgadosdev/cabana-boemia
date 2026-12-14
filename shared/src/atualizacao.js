/**
 * Controle de atualizações do app Taaki Delivery (regras puras, usadas pela API, pela retaguarda e
 * pelo app). O ADMIN escolhe, por plataforma, o modo:
 * - SILENCIOSA: o app não mostra nada (a loja atualiza sozinha);
 * - OPCIONAL: abaixo do build mais recente, aviso com "Atualizar agora" e "Mais tarde";
 * - OBRIGATORIA: abaixo do build mínimo, tela de bloqueio; entre o mínimo e o mais recente, o
 *   aviso opcional.
 * A comparação é pelo NÚMERO DE BUILD (android.versionCode / ios.buildNumber), nunca pela versão
 * de exibição ("0.3.0" foi a mesma em builds diferentes): o build sempre sobe, por regra das lojas.
 */

export const MODOS_ATUALIZACAO = Object.freeze(['SILENCIOSA', 'OPCIONAL', 'OBRIGATORIA']);
export const PLATAFORMAS_APP = Object.freeze(['android', 'ios']);

/** Pacote Android / bundle iOS (permanente). */
export const PACOTE_APP = 'br.com.taaki.app';

/** Maior versionCode que o Google Play aceita. */
export const BUILD_MAXIMO = 2_100_000_000;
export const MENSAGEM_ATUALIZACAO_MAX = 200;

/** Títulos e textos fixos de cada tela; a mensagem do painel só complementa (vem embaixo). */
export const TITULO_OPCIONAL = 'Nova versão disponível';
export const TEXTO_OPCIONAL = 'Há uma versão nova do Taaki Delivery na loja, com melhorias e correções.';
export const TITULO_OBRIGATORIA = 'Atualização necessária';
export const TEXTO_OBRIGATORIA = 'Esta versão do Taaki Delivery não funciona mais. Atualize o app na loja para continuar.';

/** Número de build válido (inteiro de 1 ao máximo do Play) ou null. Aceita "5" (texto do aparelho). */
export function lerBuild(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const texto = String(valor).trim();
  if (!/^\d+$/.test(texto)) return null;
  const n = Number(texto);
  return Number.isSafeInteger(n) && n >= 1 && n <= BUILD_MAXIMO ? n : null;
}

/** "android" | "ios" (aceita maiúsculas, como no enum do banco) ou null. */
export function lerPlataforma(valor) {
  const p = String(valor ?? '').trim().toLowerCase();
  return PLATAFORMAS_APP.includes(p) ? p : null;
}

/** ID da App Store: só números (6 a 12). */
export const appStoreIdValido = (valor) => /^\d{6,12}$/.test(String(valor ?? ''));

/**
 * Página do app na loja (https: abre o app da loja; no Android o app tenta antes o market://).
 * iOS sem o ID da App Store = null.
 */
export function linkDaLoja(plataforma, appStoreId = null) {
  if (plataforma === 'android') return `https://play.google.com/store/apps/details?id=${PACOTE_APP}`;
  if (plataforma === 'ios') return appStoreIdValido(appStoreId) ? `https://apps.apple.com/app/id${appStoreId}` : null;
  return null;
}

/** Link direto para o app do Google Play (com o https de reserva). */
export const LINK_MARKET_ANDROID = `market://details?id=${PACOTE_APP}`;

/**
 * O que o app mostra: 'NENHUMA' | 'OPCIONAL' | 'OBRIGATORIA'.
 * Build desconhecido, configuração ausente ou sem link para a loja (iOS sem o ID) = 'NENHUMA':
 * nunca bloqueia quem não teria como atualizar.
 * @param {{ modo?: string, buildMinimo?: number|null, buildRecente?: number|null, linkLoja?: string|null } | null} config
 * @param {number|string|null} build o build do aparelho
 */
export function decidirAtualizacao(config, build) {
  const b = lerBuild(build);
  if (!config || b === null || !config.linkLoja) return 'NENHUMA';
  const minimo = lerBuild(config.buildMinimo);
  const recente = lerBuild(config.buildRecente);
  if (config.modo === 'OBRIGATORIA' && minimo !== null && b < minimo) return 'OBRIGATORIA';
  if ((config.modo === 'OBRIGATORIA' || config.modo === 'OPCIONAL') && recente !== null && b < recente) return 'OPCIONAL';
  return 'NENHUMA';
}

/**
 * Erros do cadastro de uma plataforma ({ campo: mensagem }; vazio = válido). Os mesmos na API e na
 * tela do ADMIN. `buildMinimo`/`buildRecente` já como número ou null.
 */
export function errosDaVersaoApp({ plataforma, modo, buildMinimo = null, buildRecente = null, mensagem = null, appStoreId = null }) {
  const erros = {};
  if (!MODOS_ATUALIZACAO.includes(modo)) erros.modo = 'Escolha o modo';
  for (const [campo, valor] of [
    ['buildMinimo', buildMinimo],
    ['buildRecente', buildRecente],
  ]) {
    if (valor !== null && lerBuild(valor) === null) erros[campo] = `Use um número inteiro de 1 a ${BUILD_MAXIMO}`;
  }
  if (modo === 'OBRIGATORIA' && buildMinimo === null && !erros.buildMinimo) erros.buildMinimo = 'A atualização obrigatória precisa do build mínimo';
  if (modo === 'OPCIONAL' && buildRecente === null && !erros.buildRecente) erros.buildRecente = 'A atualização opcional precisa do build mais recente';
  if (!erros.buildMinimo && !erros.buildRecente && buildMinimo !== null && buildRecente !== null && buildRecente < buildMinimo) {
    erros.buildRecente = 'O build mais recente não pode ser menor que o mínimo';
  }
  if (mensagem !== null && String(mensagem).length > MENSAGEM_ATUALIZACAO_MAX) {
    erros.mensagem = `Use no máximo ${MENSAGEM_ATUALIZACAO_MAX} caracteres`;
  }
  if (plataforma === 'ios') {
    if (appStoreId !== null && !appStoreIdValido(appStoreId)) erros.appStoreId = 'Use só os números do ID da App Store (6 a 12)';
    else if (appStoreId === null && (modo === 'OPCIONAL' || modo === 'OBRIGATORIA')) {
      erros.appStoreId = 'Preencha o ID da App Store antes de avisar ou bloquear no iOS';
    }
  } else if (appStoreId !== null) {
    erros.appStoreId = 'O ID da App Store é só do iOS';
  }
  return erros;
}
