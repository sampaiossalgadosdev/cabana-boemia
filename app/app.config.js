// Configuração do app "Taaki Delivery" (Expo), multi-loja: vitrine de lojas,
// página de cada loja no tema dela (cor e logo da API). Pastas android/ e ios/
// são geradas pelo prebuild (CNG) e não vão para o git: tudo nativo se configura aqui.

import configPlugins from 'expo/config-plugins';
import { marcarRecursosOpcionais } from './plugins/recursosOpcionais.js';
import { tirarModosSemUso } from './plugins/semBuscaEmSegundoPlano.js';
import { COR_FUNDO_ABERTURA, LARGURA_LOGO_ABERTURA } from './src/logica/abertura.js';

const { withAndroidManifest, withInfoPlist } = configPlugins;

// Tela retrato e Wi-Fi como recursos NÃO obrigatórios no Google Play (ver plugins/recursosOpcionais.js).
const comRecursosOpcionais = (config) =>
  withAndroidManifest(config, (c) => {
    c.modResults = marcarRecursosOpcionais(c.modResults);
    return c;
  });

// iOS: sem o "fetch" (busca em segundo plano) que o expo-task-manager declara e o app não usa no
// iPhone (ver plugins/semBuscaEmSegundoPlano.js).
const semBuscaEmSegundoPlano = (config) =>
  withInfoPlist(config, (c) => {
    c.modResults = tirarModosSemUso(c.modResults);
    return c;
  });

// Pacote Android / bundle iOS: PERMANENTE depois da publicação (não mudar).
const ID_APP = 'br.com.taaki.app';

// Login com Google no iOS: esquema de URL = o "iOS URL scheme" do cliente OAuth iOS
// (com.googleusercontent.apps.<...>). O plugin do Google Sign-In só mexe no iOS
// e exige esse valor: sem ele (build só Android), o plugin fica de fora.
const ESQUEMA_GOOGLE_IOS = process.env.GOOGLE_IOS_URL_SCHEME;

// Chaves do Maps SDK (só o mapa no aparelho; a busca e as rotas vão pelo servidor).
// Vêm do ambiente do build (variáveis do EAS), nunca do código: a do Android é restrita
// ao pacote br.com.taaki.app e aos SHA-1 de assinatura; a do iOS, ao bundle. Sem a chave,
// o app mostra o endereço sem mapa (o pino fica para depois). Ver app/CONFIGURACAO_MAPAS.md.
const CHAVE_MAPA_ANDROID = process.env.GOOGLE_MAPS_ANDROID_KEY || '';
const CHAVE_MAPA_IOS = process.env.GOOGLE_MAPS_IOS_KEY || '';

// Texto do pedido de permissão (iOS; o Android usa o texto do sistema).
const TEXTO_LOCALIZACAO =
  'O Taaki Delivery usa a sua localização só quando você toca em "Usar minha localização", para marcar no mapa o endereço de entrega (por exemplo, a sua casa). A localização não é usada em segundo plano.';

// Agora (stories da loja): textos das permissões no iOS (a App Store exige o motivo em português).
const TEXTO_CAMERA = 'O Taaki Delivery usa a câmera para você, dono da loja, tirar uma foto e postar no Agora da sua loja.';
const TEXTO_FOTOS = 'O Taaki Delivery acessa suas fotos só para você, dono da loja, escolher uma imagem e postar no Agora da sua loja.';

// Push do chamado do entregador (Android = Firebase Cloud Messaging). O google-services.json
// do projeto do Firebase vai como variável de ARQUIVO do EAS (GOOGLE_SERVICES_JSON); sem ela
// o build Android sai sem push (o app funciona, o entregador só não recebe o chamado fechado).
const ARQUIVO_FIREBASE_ANDROID = process.env.GOOGLE_SERVICES_JSON || '';

// Projeto no EAS (expo.dev, conta sampaio040826), criado pelo `eas init`. Público.
const EAS_PROJECT_ID = '77cc3648-5ee3-4448-a147-6c213d3a69ea';

/** @type {import("expo/config").ExpoConfig} */
export default {
  // Nome curto, embaixo do ícone. Nos textos o produto é "Taaki Delivery".
  name: 'Taaki',
  slug: 'delivery-abatia',
  scheme: 'deliveryabatia',
  version: '0.3.0',
  orientation: 'portrait',
  icon: './assets/icone.png',
  userInterfaceStyle: 'light',
  backgroundColor: '#F5F7FA',
  ios: {
    bundleIdentifier: ID_APP,
    supportsTablet: false,
    // "Entrar com Apple" (exigido pela App Store quando há login com Google).
    usesAppleSignIn: true,
    buildNumber: '5',
    infoPlist: {
      // Sem criptografia própria (só HTTPS do sistema): dispensa a pergunta da App Store.
      ITSAppUsesNonExemptEncryption: false,
    },
    // Manifesto de privacidade do app (PrivacyInfo.xcprivacy): sem rastreamento e os motivos das
    // APIs "required reason" usadas pelo React Native e pelas bibliotecas que não trazem o próprio
    // manifesto (AsyncStorage, NetInfo, Google Sign-In, secure-store, image-picker…). Sem isto o
    // envio pode voltar com o aviso ITMS-91053. Motivos: os padrões que a Expo documenta.
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['0A2A.1', '3B52.1', 'C617.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'] },
      ],
    },
  },
  android: {
    package: ID_APP,
    ...(ARQUIVO_FIREBASE_ANDROID && { googleServicesFile: ARQUIVO_FIREBASE_ANDROID }),
    // Aumentar a cada envio ao Google Play (appVersionSource: local no eas.json).
    versionCode: 5,
    adaptiveIcon: {
      foregroundImage: './assets/icone-android-frente.png',
      monochromeImage: './assets/icone-android-monocromatico.png',
      // o azul da logo (imagens geradas por npm run marca -w shared)
      backgroundColor: COR_FUNDO_ABERTURA,
    },
    // Só o que o app usa: rede (fetch), estado da rede (NetInfo) e a localização com o app
    // em uso ("Usar minha localização" no endereço; nunca em segundo plano).
    permissions: [
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
    ],
    // AD_ID: o app não usa o ID de publicidade (anúncios sem medição nem perfil);
    // bloqueada caso alguma dependência a traga pelo merge do manifesto.
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'com.google.android.gms.permission.AD_ID',
      // Localização só com o app aberto: nada em segundo plano nem serviço em primeiro plano.
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
    ],
  },
  plugins: [
    'expo-router',
    // Tokens do cliente no Keychain/Keystore. Sem biometria: nada de permissão de Face ID.
    ['expo-secure-store', { faceIDPermission: false }],
    'expo-apple-authentication',
    // Mapa do endereço (Google Maps no Android e no iOS). Chave pelo ambiente do build.
    [
      'react-native-maps',
      {
        ...(CHAVE_MAPA_ANDROID && { androidGoogleMapsApiKey: CHAVE_MAPA_ANDROID }),
        ...(CHAVE_MAPA_IOS && { iosGoogleMapsApiKey: CHAVE_MAPA_IOS }),
      },
    ],
    // "Usar minha localização": só com o app em uso. Sem "sempre", sem segundo plano,
    // sem sensor de movimento e sem o pedido extra de precisão total.
    [
      'expo-location',
      {
        locationWhenInUsePermission: TEXTO_LOCALIZACAO,
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        locationFullAccuracyPermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
        isAndroidMotionActivityEnabled: false,
      },
    ],
    // Agora (stories da loja): o dono tira uma foto com a câmera ou escolhe da galeria. Só fotos:
    // sem microfone (RECORD_AUDIO também está bloqueado acima). No Android 13+ e no iOS 14+ a
    // galeria usa o seletor do sistema (sem permissão de fotos); a câmera pede permissão.
    [
      'expo-image-picker',
      {
        cameraPermission: TEXTO_CAMERA,
        photosPermission: TEXTO_FOTOS,
        microphonePermission: false,
      },
    ],
    // Push do chamado do entregador: som de alarme próprio (o canal "chamados" do Android é
    // criado pelo app com esse som, no volume de alarme, só para chamado e refação). Os outros
    // avisos vão no canal "avisos" (normal, som padrão, respeita o Não perturbe), que é também o
    // padrão: uma notificação sem canal (ou antes de o app criar os canais) nunca toca como alarme
    // nem cria o "chamados" sem o som. iOS: só notificações visíveis (sem segundo plano: o "já
    // aceito" aparece ao tocar).
    [
      'expo-notifications',
      {
        sounds: ['./assets/sons/alarme_chamado.wav'],
        color: '#F26B1D',
        defaultChannel: 'avisos',
        mode: 'production',
        enableBackgroundRemoteNotifications: false,
      },
    ],
    ...(ESQUEMA_GOOGLE_IOS ? [['@react-native-google-signin/google-signin', { iosUrlScheme: ESQUEMA_GOOGLE_IOS }]] : []),
    [
      'expo-splash-screen',
      {
        // A logo sem o risco, no mesmo tamanho e lugar do primeiro quadro da animação de
        // abertura (componentes/AberturaTaaki.js): ao trocar, nada pisca.
        image: './assets/splash.png',
        imageWidth: LARGURA_LOGO_ABERTURA,
        resizeMode: 'contain',
        backgroundColor: COR_FUNDO_ABERTURA,
      },
    ],
    [
      'expo-build-properties',
      {
        // Exigência atual do Google Play: target API 36 (já é o padrão do RN 0.88;
        // fica explícito para não mudar sozinho numa atualização). compileSdk: o padrão (37).
        //
        // R8 DESLIGADO (todos os perfis). O modelo nativo do SDK 58 liga o R8 por padrão, e a
        // regra do Room 2.6.1 (que vem com o WorkManager 2.9.1 do react-native-maps) não segura
        // o construtor do WorkDatabase_Impl no modo completo do R8: o app fechava ao abrir
        // ("Failed to create an instance of class androidx.work.impl.WorkDatabase").
        // Religar só com a regra abaixo em extraProguardRules e um teste completo das telas:
        //   -keep class * extends androidx.room.RoomDatabase { void <init>(); }
        android: { targetSdkVersion: 36, enableMinifyInReleaseBuilds: false },
      },
    ],
    comRecursosOpcionais,
    semBuscaEmSegundoPlano,
  ],
  extra: {
    eas: { projectId: EAS_PROJECT_ID },
    // Há mapa neste build? (sem a chave, o Google Maps não abre: o app mostra o endereço sem mapa)
    mapa: { android: Boolean(CHAVE_MAPA_ANDROID), ios: Boolean(CHAVE_MAPA_IOS) },
    // Login com Google no iPhone? Precisa do cliente OAuth iOS (EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID) e do
    // esquema de URL dele (GOOGLE_IOS_URL_SCHEME, que liga o plugin). Sem os dois, o botão não aparece no iOS.
    loginGoogleIos: Boolean(ESQUEMA_GOOGLE_IOS && process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID),
  },
  owner: 'sampaio040826',
  experiments: {
    typedRoutes: false,
  },
};
