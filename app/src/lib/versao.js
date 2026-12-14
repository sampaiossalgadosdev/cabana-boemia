/**
 * Identidade do app no aparelho (número de build e plataforma) e abrir a página do app na loja.
 *
 * O build é o do BINÁRIO (expo-application: versionCode no Android, buildNumber no iOS), o mesmo
 * que a loja usa. No Expo Go o binário é o do Expo Go: vale o do app.config (expoConfig). Para
 * testar os modos sem build novo: EXPO_PUBLIC_BUILD_TESTE (só no Expo Go, em desenvolvimento e
 * no export web, onde não há binário; nunca num build de loja).
 */
import { Linking, Platform } from 'react-native';
import * as Application from 'expo-application';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as IntentLauncher from 'expo-intent-launcher';
import { lerBuild, lerPlataforma } from '@restaurante/shared/atualizacao';
import { abrirLoja } from '../logica/atualizacao.js';

/** @returns {{ build: number | null, plataforma: 'android' | 'ios' | null }} */
export function identidadeDoAparelho() {
  // Escrita literal: o Expo só troca EXPO_PUBLIC_* no build assim.
  const teste = lerBuild(process.env.EXPO_PUBLIC_BUILD_TESTE);
  if (Platform.OS === 'web') return teste ? { build: teste, plataforma: 'android' } : { build: null, plataforma: null };
  const plataforma = lerPlataforma(Platform.OS);
  const emExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
  if (teste && (emExpoGo || __DEV__)) return { build: teste, plataforma };
  if (emExpoGo) {
    const c = Constants.expoConfig;
    return { build: lerBuild(plataforma === 'ios' ? c?.ios?.buildNumber : c?.android?.versionCode), plataforma };
  }
  return { build: lerBuild(Application.nativeBuildVersion), plataforma };
}

/**
 * Abre a página do app na loja (regra em logica/atualizacao.js › abrirLoja). Android: a Play Store
 * pelo componente explícito (sem o seletor "Galaxy Store / Play Store" do Samsung) e, sem ela, o
 * https. iOS: o https da App Store direto (o canOpenURL devolve false sem LSApplicationQueriesSchemes).
 * @returns {Promise<boolean>} se abriu
 */
export function abrirPaginaNaLoja(plataforma, linkLoja) {
  return abrirLoja({
    plataforma,
    linkLoja,
    abrirIntent: (acao, params) => IntentLauncher.startActivityAsync(acao, params),
    abrirUrl: (url) => Linking.openURL(url),
  });
}
