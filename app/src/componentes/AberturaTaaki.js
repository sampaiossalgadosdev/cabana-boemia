import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import Svg, { Defs, G, Mask, Path } from 'react-native-svg';
import { PECAS_LOGO as P } from '../marca/pecasLogo.js';
import { useCobrirTela } from '../estado/Cobertura.js';
import {
  COR_FUNDO_ABERTURA,
  DURACAO_PINGO_MS,
  DURACAO_RISCO_MS,
  DURACAO_SAIDA_MS,
  ESPERA_FINAL_MS,
  LARGURA_LOGO_ABERTURA,
  aberturaPendente,
  alturaDaLogo,
  marcarAbertura,
  modoDaAbertura,
  podeSair,
} from '../logica/abertura.js';

const PathAnimado = Animated.createAnimatedComponent(Path);
const GAnimado = Animated.createAnimatedComponent(G);
const esconderSplash = () => SplashScreen.hideAsync().catch(() => {});

/**
 * Abertura do app (regras em logica/abertura.js). Substitui o splash nativo sem piscar: o primeiro
 * quadro é a mesma imagem, no mesmo tamanho e lugar (a logo sem o risco, centralizada no azul).
 * Enquanto não sabe quem abriu o app (sessão de parceiro lida do cofre) e se "Reduzir movimento"
 * está ligado, o splash nativo continua na tela. Sem abertura (voltou do segundo plano,
 * entregador), esconde o splash quando o app está pronto, como antes.
 *
 * @param {{ pronto: boolean, decidido: boolean, papel?: string | null, aoTerminar: () => void }} props
 *   pronto: há o que mostrar (lojas, ou a área do parceiro); decidido: a sessão de parceiro foi lida.
 */
export function AberturaTaaki({ pronto, decidido, papel = null, aoTerminar }) {
  const [primeiraVez] = useState(aberturaPendente);
  const [reduzirMovimento, setReduzirMovimento] = useState(null);
  const [terminou, setTerminou] = useState(false);
  const [saiu, setSaiu] = useState(false);
  const risco = useRef(new Animated.Value(P.comprimentoTraco)).current;
  const pingo = useRef(new Animated.Value(1)).current;
  const opacidade = useRef(new Animated.Value(1)).current;
  const comecou = useRef(false);
  const avisou = useRef(false);

  useEffect(() => {
    if (!primeiraVez) return;
    let ativo = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((sim) => ativo && setReduzirMovimento(Boolean(sim)))
      .catch(() => ativo && setReduzirMovimento(false));
    return () => {
      ativo = false;
    };
  }, [primeiraVez]);

  const modo =
    !primeiraVez ? 'nenhuma' : decidido && reduzirMovimento !== null ? modoDaAbertura({ primeiraVez, papel, reduzirMovimento }) : null;

  // Enquanto a abertura (ou o splash nativo) está na tela, o carrossel por baixo não conta exibição.
  useCobrirTela(modo !== 'nenhuma' && !saiu);

  useEffect(() => {
    if (modo !== null) marcarAbertura();
  }, [modo]);

  // Sem abertura: o splash some quando há o que mostrar (o comportamento de antes).
  useEffect(() => {
    if (modo === 'nenhuma' && pronto) esconderSplash();
  }, [modo, pronto]);

  const avisarFim = () => {
    if (avisou.current) return;
    avisou.current = true;
    aoTerminar?.();
  };
  useEffect(() => {
    if (modo === 'nenhuma') avisarFim();
  }, [modo]); // eslint-disable-line react-hooks/exhaustive-deps

  // O primeiro quadro está desenhado: troca o splash nativo por ele e começa.
  const aoDesenhar = () => {
    if (comecou.current) return;
    comecou.current = true;
    if (modo === 'estatica') {
      esconderSplash();
      risco.setValue(0);
      setTerminou(true);
      return;
    }
    // O risco começa logo que o splash nativo sai (sem pausa), desenhado da esquerda para a direita:
    // devagar no começo, acelera e freia no fim. Começar no quadro seguinte ao splash sair evita que os
    // primeiros quadros (perdidos na troca) façam o começo do risco aparecer pronto.
    SplashScreen.hideAsync()
      .catch(() => {})
      .then(() => requestAnimationFrame(desenhar));
  };

  const desenhar = () => {
    Animated.sequence([
      Animated.timing(risco, { toValue: 0, duration: DURACAO_RISCO_MS, easing: Easing.inOut(Easing.cubic), useNativeDriver: false }),
      Animated.timing(pingo, { toValue: 0, duration: DURACAO_PINGO_MS / 2, easing: Easing.linear, useNativeDriver: false }),
      Animated.timing(pingo, { toValue: 1, duration: DURACAO_PINGO_MS / 2, easing: Easing.linear, useNativeDriver: false }),
      Animated.delay(ESPERA_FINAL_MS),
    ]).start(() => setTerminou(true));
  };

  // Terminou e o app está pronto: fade para a tela inicial (senão segura o último quadro).
  useEffect(() => {
    if (!podeSair({ animacaoTerminou: terminou, pronto })) return;
    Animated.timing(opacidade, { toValue: 0, duration: DURACAO_SAIDA_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(() => {
      setSaiu(true);
      avisarFim();
    });
  }, [terminou, pronto]); // eslint-disable-line react-hooks/exhaustive-deps

  if (modo === null || modo === 'nenhuma' || saiu) return null;
  const largura = LARGURA_LOGO_ABERTURA;
  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, estilos.fundo, { opacity: opacidade }]}
      accessible
      accessibilityLabel="Taaki Delivery"
      accessibilityRole="image"
    >
      <View onLayout={aoDesenhar} style={{ width: largura, height: alturaDaLogo(largura) }}>
        <Svg width={largura} height={alturaDaLogo(largura)} viewBox={P.viewBox}>
          <Defs>
            <Mask id="mascara-risco" maskUnits="userSpaceOnUse" x="0" y="0" width="767" height="610">
              <PathAnimado
                d={P.traco}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={P.larguraTraco}
                strokeDasharray={[P.comprimentoTraco, P.comprimentoTraco]}
                strokeDashoffset={risco}
              />
            </Mask>
          </Defs>
          <Path fill={P.cores.branco} d={P.risco} mask="url(#mascara-risco)" />
          <Path fill={P.cores.laranja} fillRule="evenodd" d={P.barra} />
          <Path fill={P.cores.fundo} fillRule="evenodd" d={P.delivery} />
          <Path fill={P.cores.branco} fillRule="evenodd" d={P.taaki} />
          <GAnimado opacity={pingo}>
            <Path fill={P.cores.laranja} d={P.pingo} />
          </GAnimado>
        </Svg>
      </View>
    </Animated.View>
  );
}

const estilos = StyleSheet.create({
  fundo: { backgroundColor: COR_FUNDO_ABERTURA, alignItems: 'center', justifyContent: 'center' },
});
