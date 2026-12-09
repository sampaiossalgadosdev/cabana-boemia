import { SafeAreaView } from 'react-native-safe-area-context';

/**
 * Barra ou folha presa embaixo da tela, fora das abas: soma a área segura de baixo (a barra de
 * gestos ou os botões do Android, a barra do iPhone) ao padding do próprio estilo, para o último
 * botão nunca ficar por baixo dos botões do sistema (o toque caía no "voltar"). Mede a área de
 * verdade, também dentro de `Modal`. Acima das abas não precisa: as abas já tratam a área segura.
 */
export function RodapeSeguro({ style, children, ...resto }) {
  return (
    <SafeAreaView edges={['bottom']} style={style} {...resto}>
      {children}
    </SafeAreaView>
  );
}
