/**
 * Tela "Atualizações do app" (só ADMIN): formulário de cada plataforma, validação (a mesma regra da
 * API, do shared) e o texto da confirmação antes de salvar um modo que avisa ou bloqueia. Puro.
 */
import { MENSAGEM_ATUALIZACAO_MAX, errosDaVersaoApp, lerBuild } from '@restaurante/shared/atualizacao';

export const NOME_PLATAFORMA = Object.freeze({
  android: 'Android',
  ios: 'iOS',
});
const PAINEL_DA_LOJA = { android: 'Play Console', ios: 'App Store Connect' };
const NUMERO_DO_BUILD = { android: 'versionCode', ios: 'buildNumber' };

export const MODOS_TELA = Object.freeze([
  {
    valor: 'SILENCIOSA',
    rotulo: 'Silenciosa',
    ajuda: 'O app não mostra nada; a versão nova chega pela atualização automática da loja.',
  },
  {
    valor: 'OPCIONAL',
    rotulo: 'Opcional',
    ajuda: 'Abaixo do build mais recente, o app mostra um aviso com "Atualizar agora" e "Mais tarde".',
  },
  {
    valor: 'OBRIGATORIA',
    rotulo: 'Obrigatória',
    ajuda: 'Abaixo do build mínimo, o app fica bloqueado até atualizar. Entre o mínimo e o mais recente, o aviso opcional.',
  },
]);

export { MENSAGEM_ATUALIZACAO_MAX };

/** A versão da API → campos do formulário (texto). */
export function formularioDaVersao(v) {
  return {
    modo: v?.modo ?? 'SILENCIOSA',
    buildMinimo: v?.buildMinimo != null ? String(v.buildMinimo) : '',
    buildRecente: v?.buildRecente != null ? String(v.buildRecente) : '',
    mensagem: v?.mensagem ?? '',
    appStoreId: v?.appStoreId ?? '',
  };
}

/** Formulário → { corpo, erros }. Número de build inválido para no campo; o resto é a regra do shared. */
export function versaoParaApi(plataforma, f) {
  const erros = {};
  const build = (campo) => {
    const t = String(f[campo] ?? '').trim();
    if (!t) return null;
    const n = lerBuild(t);
    if (n === null) erros[campo] = 'Use um número inteiro maior que zero';
    return n;
  };
  const corpo = {
    modo: f.modo,
    buildMinimo: build('buildMinimo'),
    buildRecente: build('buildRecente'),
    mensagem: String(f.mensagem ?? '').trim() || null,
  };
  if (plataforma === 'ios') corpo.appStoreId = String(f.appStoreId ?? '').trim() || null;
  const regra = errosDaVersaoApp({ plataforma, ...corpo });
  for (const [campo, msg] of Object.entries(regra)) erros[campo] ??= msg;
  return { corpo, erros };
}

/**
 * Confirmação antes de salvar um modo que avisa ou bloqueia (null na silenciosa). Lembra de
 * conferir na loja que o build já está publicado: o painel não sabe o que a loja tem.
 */
export function confirmacaoDaVersao(plataforma, corpo) {
  const nome = NOME_PLATAFORMA[plataforma];
  const painel = PAINEL_DA_LOJA[plataforma];
  const ios = plataforma === 'ios' ? ' O link da App Store só funciona depois que o app estiver publicado na App Store.' : '';
  if (corpo.modo === 'OBRIGATORIA') {
    const aviso =
      corpo.buildRecente != null && corpo.buildRecente > corpo.buildMinimo
        ? ` Do build ${corpo.buildMinimo} ao ${corpo.buildRecente - 1}, aparece o aviso opcional.`
        : '';
    return {
      titulo: `Bloquear o app no ${nome} abaixo do build ${corpo.buildMinimo}?`,
      texto: `Quem tem o app no ${nome} com build abaixo de ${corpo.buildMinimo} fica bloqueado até atualizar (o entregador no meio de uma entrega só vê um aviso e é bloqueado quando terminar).${aviso} Antes de salvar, confira no ${painel} que o build ${corpo.buildMinimo} (ou maior) já está publicado e liberado para todos: senão ninguém consegue atualizar.${ios}`,
      confirmar: 'Bloquear abaixo do mínimo',
    };
  }
  if (corpo.modo === 'OPCIONAL') {
    return {
      titulo: `Avisar no ${nome} abaixo do build ${corpo.buildRecente}?`,
      texto: `Quem tem o app no ${nome} com build abaixo de ${corpo.buildRecente} vê o aviso "Nova versão disponível" ao abrir o app ("Mais tarde" esconde por 24 horas). Confira no ${painel} que o build ${corpo.buildRecente} já está publicado.${ios}`,
      confirmar: 'Salvar e avisar',
    };
  }
  return null;
}

/** Resumo do que vale agora (a linha de cima do cartão). */
export function resumoDaVersao(plataforma, v) {
  if (v.modo === 'OBRIGATORIA') {
    const aviso = v.buildRecente != null && v.buildRecente > v.buildMinimo ? `; aviso abaixo do ${v.buildRecente}` : '';
    return `Obrigatória: bloqueia abaixo do build ${v.buildMinimo}${aviso}.`;
  }
  if (v.modo === 'OPCIONAL') return `Opcional: aviso abaixo do build ${v.buildRecente}.`;
  return 'Silenciosa: o app não mostra nada.';
}

/** Ajuda do campo de build (o número que a loja usa, não a versão de exibição). */
export const ajudaDoBuild = (plataforma) =>
  `O ${NUMERO_DO_BUILD[plataforma]} (no app.config.js e no ${PAINEL_DA_LOJA[plataforma]}), não a versão "1.0.0".`;
