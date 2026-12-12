/**
 * Push do chamado do entregador do Taaki (Etapa 2), pelo serviço do Expo.
 *
 * - Android: canal "chamados" de importância máxima com o som próprio `alarme_chamado.wav` tocado
 *   como ALARME (volume de alarme, mais alto que o de notificação). O som e a importância são do
 *   canal e não mudam depois de criado: para trocar o som, criar outro canal (outro id) e trocar
 *   no servidor (`CANAL_ANDROID_CHAMADOS` em api/src/services/chamado.service.js).
 * - Android: canal "avisos" (auditoria de 05/12/2026) de importância normal, som padrão, sem furar o
 *   Não perturbe: pedido cancelado e qualquer outro aviso que não seja chamado ou refação
 *   (`CANAL_ANDROID_AVISOS` na API). É também o canal padrão do manifesto.
 * - Pedido aceito, encerrado ou entregador offline: a API manda uma mensagem só de dados e a tarefa
 *   em segundo plano (`registrarTarefaDeRemocao`, no topo do app) apaga a notificação daquele
 *   pedido, achada pelo tag `chamado-<id>` (com o app em segundo plano quem exibe é o sistema, sem os
 *   dados). Cada consulta da lista também apaga as que não estão mais disponíveis
 *   (`conciliarNotificacoes`). iPhone: a notificação fica; ao tocar, a tela avisa "Pedido já aceito
 *   por outro entregador".
 * - Módulos nativos carregados sob demanda: no Expo Go (sem push remoto) e na web nada quebra.
 */
import { Linking, Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { dadosDaNotificacao, dadosDaTarefa, intencoesDasNotificacoes, notificacoesParaApagar } from '../logica/chamados.js';

export const CANAL_CHAMADOS = 'chamados';
export const CANAL_AVISOS = 'avisos';
export const SOM_CHAMADO = 'alarme_chamado.wav';
export const TAREFA_REMOCAO = 'taaki-chamado-removido';

const emExpoGo = () => Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/** O build tem push? (não na web nem no Expo Go) */
export const pushDisponivel = () => Platform.OS !== 'web' && !emExpoGo();

let modulo;
function notificacoes() {
  if (modulo !== undefined) return modulo;
  try {
    modulo = pushDisponivel() ? require('expo-notifications') : null;
  } catch {
    modulo = null;
  }
  return modulo;
}

/** Apaga as notificações pelos identificadores. Nunca lança. */
async function apagar(N, filtro) {
  try {
    const ids = notificacoesParaApagar(await N.getPresentedNotificationsAsync(), filtro);
    for (const id of ids) await N.dismissNotificationAsync(id);
  } catch {
    // sem permissão ou sem notificação: nada a apagar
  }
}

/**
 * Apaga da cortina a notificação do CHAMADO daquele pedido (aceito, encerrado ou recusado). Acha
 * pelo tag `chamado-<id>` (exibida pelo sistema, com o app em segundo plano) ou pelos dados (exibida
 * com o app aberto). Refação e cancelamento do mesmo pedido ficam. Nunca lança.
 */
export async function apagarNotificacoesDoPedido(pedidoId) {
  const N = notificacoes();
  if (N) await apagar(N, { pedidoId });
}

/**
 * Depois de cada consulta da lista: apaga as notificações de chamado que não estão mais
 * disponíveis para ele (outro aceitou, a loja cancelou, ele ficou offline). Cobre a mensagem de
 * remoção que não chegou. `antesDe` = início da consulta (a de um chamado novo que chegou no meio
 * fica). Nunca lança.
 */
export async function conciliarNotificacoes(disponiveis, antesDe) {
  const N = notificacoes();
  if (N) await apagar(N, { disponiveis, antesDe });
}

/**
 * Tarefa que roda mesmo com o app fechado (Android) quando chega a mensagem "chamado-removido".
 * Chamada no ESCOPO DO MÓDULO de algo carregado cedo (src/plataforma.js), como pede o Expo.
 */
export function registrarTarefaDeRemocao() {
  const N = notificacoes();
  if (!N || Platform.OS !== 'android') return;
  try {
    const TaskManager = require('expo-task-manager');
    TaskManager.defineTask(TAREFA_REMOCAO, async ({ data }) => {
      const d = dadosDaTarefa(data);
      if (d?.tipo === 'chamado-removido') await apagarNotificacoesDoPedido(d.pedidoId);
      // Diagnóstico no aparelho (logcat, tag ReactNativeJS): mensagem que a tarefa não reconheceu.
      else if (!d) console.warn(`[push] tarefa em segundo plano: mensagem não reconhecida (${Object.keys(data ?? {}).join(',')})`);
      return N.BackgroundNotificationTaskResult?.NoData;
    });
    N.registerTaskAsync(TAREFA_REMOCAO).catch(() => {});
  } catch {
    // sem o módulo (build antigo): segue sem apagar
  }
}

/**
 * Prepara o app: notificação aparece também com o app aberto (com o alarme), a mensagem de
 * remoção nunca aparece, e o canal do alarme no Android. Nunca lança.
 */
export async function configurarNotificacoes() {
  const N = notificacoes();
  if (!N) return false;
  try {
    N.setNotificationHandler({
      handleNotification: async (n) => {
        const d = dadosDaNotificacao(n?.request?.content?.data);
        // Etapa 3: o alarme do pedido refeito e o aviso de pedido cancelado também aparecem.
        // Aceite manual: o aviso do pedido do cliente (aceito, recusado, sem resposta) também aparece.
        const visivel = ['chamado', 'refacao-pronta', 'pedido-cancelado', 'pedido-cliente'].includes(d?.tipo);
        return { shouldShowBanner: visivel, shouldShowList: visivel, shouldPlaySound: visivel, shouldSetBadge: false };
      },
    });
    if (Platform.OS === 'android') {
      await N.setNotificationChannelAsync(CANAL_CHAMADOS, {
        name: 'Chamados de entrega',
        description: 'Pedido novo para entregar (toca como alarme)',
        importance: N.AndroidImportance.MAX,
        sound: SOM_CHAMADO,
        audioAttributes: { usage: N.AndroidAudioUsage.ALARM, contentType: N.AndroidAudioContentType.SONIFICATION },
        vibrationPattern: [0, 600, 300, 600, 300, 600],
        enableVibrate: true,
        lockscreenVisibility: N.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: true,
      });
      await N.setNotificationChannelAsync(CANAL_AVISOS, {
        name: 'Avisos',
        description: 'Pedido cancelado e outros avisos (som normal)',
        importance: N.AndroidImportance.DEFAULT,
        sound: 'default',
        enableVibrate: true,
        lockscreenVisibility: N.AndroidNotificationVisibility.PUBLIC,
        bypassDnd: false,
      });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Situação da permissão de notificação, sem perguntar: `{ status, canAskAgain }`, ou null sem push no
 * build (Expo Go, web). Nunca lança.
 */
export async function situacaoDaPermissao() {
  const N = notificacoes();
  if (!N) return null;
  try {
    const { status, canAskAgain } = await N.getPermissionsAsync();
    return { status, canAskAgain: canAskAgain !== false };
  } catch {
    return null;
  }
}

/**
 * Pede a permissão (uma vez) e devolve o token do Expo deste aparelho, ou null (sem permissão,
 * sem push no build, sem rede). `pedir: false` = só se a permissão já foi dada (sem perguntar).
 * Nunca lança.
 */
export async function obterTokenPush({ pedir = true } = {}) {
  const N = notificacoes();
  if (!N) return null;
  try {
    let { status } = await N.getPermissionsAsync();
    if (status !== 'granted' && pedir) ({ status } = await N.requestPermissionsAsync());
    if (status !== 'granted') return null;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data } = await N.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return data ?? null;
  } catch {
    return null;
  }
}

/**
 * Toque numa notificação do chamado (também a que abriu o app). Devolve a função de parar.
 * @param {(d: { tipo: string, pedidoId: number }) => void} aoTocar
 */
export function aoTocarNotificacao(aoTocar) {
  const N = notificacoes();
  if (!N) return () => {};
  const tratar = (resposta) => {
    const d = dadosDaNotificacao(resposta?.notification?.request?.content?.data);
    if (d && d.tipo !== 'chamado-removido') aoTocar(d);
  };
  try {
    N.getLastNotificationResponseAsync?.().then((r) => r && tratar(r)).catch(() => {});
    const sub = N.addNotificationResponseReceivedListener(tratar);
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

/** Notificação que chegou com o app aberto (para recarregar a lista na hora). */
export function aoReceberNotificacao(aoReceber) {
  const N = notificacoes();
  if (!N) return () => {};
  try {
    const sub = N.addNotificationReceivedListener((n) => {
      const d = dadosDaNotificacao(n?.request?.content?.data);
      if (d) aoReceber(d);
    });
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

export const plataformaDoPush = () => (Platform.OS === 'ios' ? 'ios' : 'android');

/**
 * Abre as configurações de notificação do app (Android), onde o entregador põe o Taaki nas exceções
 * do Não perturbe. Sem a tela (outro Android, iPhone): as configurações do app. Nunca lança.
 */
export async function abrirConfiguracoesDeNotificacao() {
  if (Platform.OS === 'android') {
    const pacote = Constants.expoConfig?.android?.package ?? 'br.com.taaki.app';
    for (const { acao, extras } of intencoesDasNotificacoes(pacote)) {
      try {
        await Linking.sendIntent(acao, extras);
        return true;
      } catch {
        // tenta a próxima
      }
    }
  }
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}
