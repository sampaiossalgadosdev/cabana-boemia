/**
 * Controle de atualizações no app (lógica pura, testada; a tela fica em componentes/
 * AvisoAtualizacao.js e o estado em estado/Atualizacao.js). A regra de decidir é a do shared
 * (decidirAtualizacao: o número de build do aparelho contra o mínimo e o mais recente).
 *
 * Decisões do dono (2026-12-13):
 * - checa ao abrir do zero e ao voltar do segundo plano, no máximo a cada 30 min;
 * - tempo limite de 4 s; nunca trava o app. Resposta de erro da API (404 de uma API antiga, 500…)
 *   = segue normal. Sem resposta (sem internet, tempo esgotado) = vale a última configuração
 *   guardada, SÓ para o bloqueio (o aviso opcional não aparece sem rede);
 * - guarda a configuração (modo, mínimo, mais recente), não o veredito: depois de atualizar, o app
 *   reavalia com o build novo e libera mesmo sem rede;
 * - "Mais tarde": o aviso opcional volta depois de 24 h, ou antes se o build mais recente mudar;
 * - o entregador com entrega em andamento (inclusive dinheiro pendente) vê só uma faixa; terminou,
 *   fica offline e bloqueia. Também não vê o aviso opcional no meio da entrega.
 */
import { LINK_MARKET_ANDROID, decidirAtualizacao, lerBuild, lerPlataforma, linkDaLoja, MODOS_ATUALIZACAO } from '@restaurante/shared/atualizacao';
import { ErroApi } from '../lib/api.js';
import { gravarTexto, lerTexto } from './armazenamento.js';

export const INTERVALO_CHECAGEM_MS = 30 * 60 * 1000;
export const ESPERA_MAIS_TARDE_MS = 24 * 60 * 60 * 1000;
export const CHAVE_CONFIG_ATUALIZACAO = 'delivery-abatia:atualizacao:v1';
export const CHAVE_MAIS_TARDE = 'delivery-abatia:atualizacao:mais-tarde:v1';

/** Texto da faixa do entregador no meio de uma entrega. */
export const TEXTO_FAIXA_ENTREGADOR = 'Atualização necessária: atualize o app assim que terminar suas entregas.';

/** A resposta da API num formato conferido (ou null se não serve). */
export function configDaResposta(r) {
  if (!r || typeof r !== 'object') return null;
  const plataforma = lerPlataforma(r.plataforma);
  if (!plataforma || !MODOS_ATUALIZACAO.includes(r.modo)) return null;
  return {
    plataforma,
    modo: r.modo,
    buildMinimo: lerBuild(r.buildMinimo),
    buildRecente: lerBuild(r.buildRecente),
    mensagem: typeof r.mensagem === 'string' && r.mensagem.trim() ? r.mensagem.trim() : null,
    linkLoja: typeof r.linkLoja === 'string' && /^https:\/\//.test(r.linkLoja) ? r.linkLoja : null,
  };
}

/** Última configuração recebida da plataforma (null se não há ou é de outra plataforma). */
export async function lerConfigGuardada(plataforma, storage) {
  try {
    const c = configDaResposta(JSON.parse((await lerTexto(CHAVE_CONFIG_ATUALIZACAO, storage)) ?? 'null'));
    return c && c.plataforma === plataforma ? c : null;
  } catch {
    return null;
  }
}

export const gravarConfig = (config, storage) => gravarTexto(CHAVE_CONFIG_ATUALIZACAO, JSON.stringify(config), storage);

/** { em: ms, buildRecente } do último "Mais tarde" (ou null). */
export async function lerMaisTarde(storage) {
  try {
    const m = JSON.parse((await lerTexto(CHAVE_MAIS_TARDE, storage)) ?? 'null');
    return m && Number.isFinite(m.em) ? { em: m.em, buildRecente: lerBuild(m.buildRecente) } : null;
  } catch {
    return null;
  }
}

export const gravarMaisTarde = (maisTarde, storage) => gravarTexto(CHAVE_MAIS_TARDE, JSON.stringify(maisTarde), storage);

/** Checar de novo? (nunca checou, ou a última foi há 30 min ou mais) */
export function precisaChecar(ultimaEm, agora) {
  return ultimaEm == null || agora - ultimaEm >= INTERVALO_CHECAGEM_MS;
}

/** O "Mais tarde" ainda vale para este build mais recente? */
export function opcionalDispensado(maisTarde, buildRecente, agora) {
  if (!maisTarde) return false;
  if (maisTarde.buildRecente !== lerBuild(buildRecente)) return false;
  return agora - maisTarde.em < ESPERA_MAIS_TARDE_MS;
}

/**
 * Uma checagem: busca na API e guarda; sem resposta, a última guardada (só para o bloqueio).
 * @returns {Promise<{ config: object | null, somenteBloqueio: boolean }>}
 */
export async function checarAtualizacao({ plataforma, buscar, storage }) {
  try {
    const config = configDaResposta(await buscar(plataforma));
    if (config) await gravarConfig(config, storage);
    return { config, somenteBloqueio: false };
  } catch (erro) {
    // A API respondeu com erro (rota que não existe ainda, 500): segue normal.
    if (erro instanceof ErroApi) return { config: null, somenteBloqueio: false };
    return { config: await lerConfigGuardada(plataforma, storage), somenteBloqueio: true };
  }
}

/**
 * O que mostrar agora: 'OBRIGATORIA' (tela de bloqueio), 'FAIXA_ENTREGADOR', 'OPCIONAL' (aviso) ou
 * null. `entregaEmAndamento`: só para o entregador; null = ainda não se sabe (conta como em
 * andamento: nunca bloqueia no escuro quem pode estar com um pedido na mão).
 */
export function telaDaAtualizacao({ config, somenteBloqueio = false, build, maisTarde = null, agora, papel = null, entregaEmAndamento = false }) {
  const decisao = decidirAtualizacao(config, build);
  const entregando = papel === 'ENTREGADOR' && entregaEmAndamento !== false;
  if (decisao === 'OBRIGATORIA') return entregando ? 'FAIXA_ENTREGADOR' : 'OBRIGATORIA';
  if (decisao === 'OPCIONAL' && !somenteBloqueio && !entregando && !opcionalDispensado(maisTarde, config.buildRecente, agora)) return 'OPCIONAL';
  return null;
}

/** Entrega em andamento do entregador: aceitos ainda na lista (o entregue sai, menos o com dinheiro pendente). */
export function entregaEmAndamentoDaLista(lista) {
  if (!lista) return null;
  return (lista.aceitos ?? []).length > 0;
}

/**
 * "Atualizar agora": abre a página do app na loja. Android: a Play Store pelo componente explícito
 * (pacote + atividade que atende o market://). Só o `market://` abria, no Samsung, o seletor
 * "Galaxy Store / Google Play Store" (a Galaxy Store também atende esse link); o
 * expo-intent-launcher só aplica o pacote junto com a atividade. Sem a Play Store (ou se a
 * atividade mudar de nome), o https do Play pelo navegador. iOS: o https da App Store direto.
 * `abrirIntent(acao, params)` = IntentLauncher.startActivityAsync; `abrirUrl` = Linking.openURL.
 * @returns {Promise<boolean>} se abriu
 */
export const PACOTE_PLAY_STORE = 'com.android.vending';
export const ATIVIDADE_PLAY_STORE = 'com.google.android.finsky.activities.MarketDeepLinkHandlerActivity';

export async function abrirLoja({ plataforma, linkLoja, abrirIntent, abrirUrl }) {
  if (plataforma === 'android') {
    try {
      await abrirIntent('android.intent.action.VIEW', { data: LINK_MARKET_ANDROID, packageName: PACOTE_PLAY_STORE, className: ATIVIDADE_PLAY_STORE });
      return true;
    } catch {
      // sem a Play Store: o https (navegador)
    }
    try {
      await abrirUrl(linkDaLoja('android'));
      return true;
    } catch {
      return false;
    }
  }
  if (!linkLoja) return false;
  try {
    await abrirUrl(linkLoja);
    return true;
  } catch {
    return false;
  }
}
