import { useEffect, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

/** O app está em primeiro plano? */
export function useAppAtivo() {
  const [ativo, setAtivo] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const s = AppState.addEventListener('change', (e) => setAtivo(e === 'active'));
    return () => s.remove();
  }, []);
  return ativo;
}

function useAcessibilidade(ler, evento) {
  const [ligado, setLigado] = useState(false);
  useEffect(() => {
    let vivo = true;
    ler()
      .then((v) => vivo && setLigado(Boolean(v)))
      .catch(() => {});
    const s = AccessibilityInfo.addEventListener(evento, (v) => setLigado(Boolean(v)));
    return () => {
      vivo = false;
      s?.remove?.();
    };
  }, [ler, evento]);
  return ligado;
}

/** Leitor de tela ligado (TalkBack/VoiceOver): nada gira sozinho. */
export const useLeitorDeTela = () => useAcessibilidade(AccessibilityInfo.isScreenReaderEnabled, 'screenReaderChanged');

/** "Reduzir movimento" ligado: troca sem animação. */
export const useMovimentoReduzido = () => useAcessibilidade(AccessibilityInfo.isReduceMotionEnabled, 'reduceMotionChanged');
