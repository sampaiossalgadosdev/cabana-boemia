import '../plataforma.js';
import { useEffect, useState } from 'react';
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
import { CuponsProvider } from '../estado/Cupons.js';
import { TelaSemInternet } from '../componentes/TelaSemInternet.js';
import { AceiteTermos } from '../componentes/AceiteTermos.js';
import { PedirNome } from '../componentes/PedirNome.js';
import { ConfirmeSeuCelular } from '../componentes/ConfirmeSeuCelular.js';
import { RetomarPix } from '../componentes/RetomarPix.js';
import { EntregadorProvider, useEntregador } from '../estado/Entregador.js';
import { AreaEntregador } from '../componentes/AreaEntregador.js';
import { ParceiroProvider, useParceiro } from '../estado/Parceiro.js';
import { AreaLoja } from '../componentes/AreaLoja.js';
import { areaDoPapel } from '../logica/parceiro.js';
import { iniciarMetricasAnuncios } from '../lib/metricasAnuncios.js';
import { useCobrirTela } from '../estado/Cobertura.js';
import { AberturaTaaki } from '../componentes/AberturaTaaki.js';
import { AtualizacaoProvider, useAtualizacao } from '../estado/Atualizacao.js';
import { AvisoAtualizacao } from '../componentes/AvisoAtualizacao.js';

SplashScreen.preventAutoHideAsync().catch(() => {});

/** Erro inesperado em qualquer tela: tela própria do app (nunca a do sistema). */
export function ErrorBoundary({ error, retry }) {
  return (
    <TemaProvider tema={temaPadrao}>
      <TelaSemInternet variante="erro" detalhe={__DEV__ ? error?.message : undefined} onTentarDeNovo={retry} />
    </TemaProvider>
  );
}

/**
 * Splash e abertura: o app está pronto quando a sacola foi lida e já há o que mostrar (lista de
 * lojas salva ou a primeira resposta/falha da rede); parceiro logado (entregador ou loja): a área
 * dele não depende das lojas. A abertura (componentes/AberturaTaaki.js) troca o splash nativo e,
 * quando há animação, segura a tela até ela terminar e o app ficar pronto.
 */
function Abertura({ aoTerminar }) {
  const { carregado } = useCarrinho();
  const { lojas, primeiraTentativa } = useLojas();
  const { status: statusParceiro, papel } = useParceiro();
  const pronto = statusParceiro === 'dentro' || (statusParceiro !== 'carregando' && carregado && (Boolean(lojas) || primeiraTentativa));
  return (
    <AberturaTaaki
      pronto={pronto}
      decidido={statusParceiro !== 'carregando'}
      papel={statusParceiro === 'dentro' ? papel : null}
      aoTerminar={aoTerminar}
    />
  );
}

function Navegacao() {
  const tema = useTema();
  const { status: statusEntregador } = useEntregador();
  const { status: statusParceiro, papel } = useParceiro();
  // Aviso ou bloqueio de atualização na frente: as outras camadas do cliente esperam.
  const { tela: telaAtualizacao } = useAtualizacao();
  const atualizacaoNaFrente = telaAtualizacao === 'OPCIONAL' || telaAtualizacao === 'OBRIGATORIA';
  // Telas por cima (aceite, nome, celular, Pix) só depois da abertura: senão um Modal cobriria a animação.
  const [abrindo, setAbrindo] = useState(true);
  // Parceiro logado: a área dele cobre as lojas (o mesmo app). O Stack continua montado por baixo
  // (o Expo Router precisa do navegador raiz). Entregador → a área dele; dono/ADMIN → a da loja.
  const areaEntregador = statusEntregador === 'dentro';
  const areaLoja = statusParceiro === 'dentro' && areaDoPapel(papel) === 'LOJA';
  useCobrirTela(areaEntregador || areaLoja); // a vitrine por baixo não gira anúncio nem conta exibição
  return (
    <>
      <StatusBar style="light" />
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
        <Stack.Screen name="pizza" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="sacola" options={{ presentation: 'modal', headerShown: false }} />
        <Stack.Screen name="sobre" options={{ title: 'Sobre' }} />
        <Stack.Screen name="parceiro" options={{ title: 'Parceiro Taaki' }} />
        <Stack.Screen name="entregador" options={{ title: 'Parceiro Taaki' }} />
        {/* Volta do Checkout Pro (cartão): só retorna à tela do cartão. */}
        <Stack.Screen name="cartao-retorno" options={{ headerShown: false, animation: 'none' }} />
      </Stack>
      {areaEntregador ? (
        <View style={StyleSheet.absoluteFill}>
          <AreaEntregador />
        </View>
      ) : areaLoja ? (
        <View style={StyleSheet.absoluteFill}>
          <AreaLoja />
        </View>
      ) : abrindo || atualizacaoNaFrente ? null : (
        <>
          <AceiteTermos />
          <PedirNome />
          <ConfirmeSeuCelular />
          <RetomarPix />
        </>
      )}
      {/* Controle de atualizações: por cima de tudo (também da área do entregador e da loja), depois da abertura. */}
      <AvisoAtualizacao liberado={!abrindo} />
      <Abertura aoTerminar={() => setAbrindo(false)} />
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
                <ParceiroProvider>
                  <UltimoPedidoProvider>
                    <CuponsProvider>
                      <EntregadorProvider>
                        <AtualizacaoProvider>
                          <Navegacao />
                        </AtualizacaoProvider>
                      </EntregadorProvider>
                    </CuponsProvider>
                  </UltimoPedidoProvider>
                </ParceiroProvider>
              </ClienteProvider>
            </CardapioProvider>
          </CarrinhoProvider>
        </LojasProvider>
      </AvisosProvider>
    </TemaProvider>
  );
}
