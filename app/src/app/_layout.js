import '../plataforma.js';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { TemaProvider, temaPadrao, useTema } from '../tema/tema.js';
import { LojasProvider, useLojas } from '../estado/Lojas.js';
import { AvisosProvider } from '../estado/Avisos.js';
import { CarrinhoProvider, useCarrinho } from '../estado/Carrinho.js';
import { CardapioProvider } from '../estado/Cardapio.js';
import { ClienteProvider } from '../estado/Cliente.js';
import { UltimoPedidoProvider } from '../estado/UltimoPedido.js';
import { TelaSemInternet } from '../componentes/TelaSemInternet.js';
import { AceiteTermos } from '../componentes/AceiteTermos.js';
import { PedirNome } from '../componentes/PedirNome.js';
import { ConfirmeSeuCelular } from '../componentes/ConfirmeSeuCelular.js';
import { RetomarPix } from '../componentes/RetomarPix.js';
import { EntregadorProvider, useEntregador } from '../estado/Entregador.js';
import { AreaEntregador } from '../componentes/AreaEntregador.js';
import { iniciarMetricasAnuncios } from '../lib/metricasAnuncios.js';
import { useCobrirTela } from '../estado/Cobertura.js';

SplashScreen.preventAutoHideAsync().catch(() => {});

/** Erro inesperado em qualquer tela: tela própria do app (nunca a do sistema). */
export function ErrorBoundary({ error, retry }) {
  return (
    <TemaProvider tema={temaPadrao}>
      <TelaSemInternet variante="erro" detalhe={__DEV__ ? error?.message : undefined} onTentarDeNovo={retry} />
    </TemaProvider>
  );
}

/** Some a splash quando a sacola foi lida e já há o que mostrar (lista de lojas salva ou a primeira resposta/falha da rede). */
function EsconderSplash() {
  const { carregado } = useCarrinho();
  const { lojas, primeiraTentativa } = useLojas();
  const { status: statusEntregador } = useEntregador();
  // Entregador logado: a área dele não depende das lojas.
  const pronto = statusEntregador === 'dentro' || (statusEntregador !== 'carregando' && carregado && (Boolean(lojas) || primeiraTentativa));
  useEffect(() => {
    if (pronto) SplashScreen.hideAsync().catch(() => {});
  }, [pronto]);
  return null;
}

function Navegacao() {
  const tema = useTema();
  const { status: statusEntregador } = useEntregador();
  // Conta de entregador ativo: a área do entregador cobre as lojas (o mesmo app). O Stack continua
  // montado por baixo (o Expo Router precisa do navegador raiz).
  const areaEntregador = statusEntregador === 'dentro';
  useCobrirTela(areaEntregador); // a vitrine por baixo não gira anúncio nem conta exibição
  return (
    <>
      <StatusBar style="light" />
      <EsconderSplash />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: tema.cores.cabecalho },
          headerTintColor: tema.cores.textoInverso,
          headerTitleStyle: { fontWeight: tema.fontes.peso.forte },
          contentStyle: { backgroundColor: tema.cores.fundo },
          headerBackButtonDisplayMode: 'minimal',
        }}
      >
        <Stack.Screen name="(abas)" options={{ headerShown: false }} />
        <Stack.Screen name="loja/[slug]" options={{ headerShown: false }} />
        <Stack.Screen name="produto" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="sacola" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="sobre" options={{ title: 'Sobre' }} />
        <Stack.Screen name="entregador" options={{ title: 'Entregador Taaki' }} />
        {/* Volta do Checkout Pro (cartão): só retorna à tela do cartão. */}
        <Stack.Screen name="cartao-retorno" options={{ headerShown: false, animation: 'none' }} />
      </Stack>
      {areaEntregador ? (
        <View style={StyleSheet.absoluteFill}>
          <AreaEntregador />
        </View>
      ) : (
        <>
          <AceiteTermos />
          <PedirNome />
          <ConfirmeSeuCelular />
          <RetomarPix />
        </>
      )}
    </>
  );
}

export default function LayoutRaiz() {
  // Métricas dos anúncios (só contagens): manda o que ficou e liga o envio em lote.
  useEffect(() => iniciarMetricasAnuncios(), []);
  return (
    <TemaProvider tema={temaPadrao}>
      <AvisosProvider>
        <LojasProvider>
          <CarrinhoProvider>
            <CardapioProvider>
              <ClienteProvider>
                <UltimoPedidoProvider>
                  <EntregadorProvider>
                    <Navegacao />
                  </EntregadorProvider>
                </UltimoPedidoProvider>
              </ClienteProvider>
            </CardapioProvider>
          </CarrinhoProvider>
        </LojasProvider>
      </AvisosProvider>
    </TemaProvider>
  );
}
