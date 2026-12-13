/**
 * Logo da loja com o anel do Agora (estilo Instagram): com foto no ar, um anel laranja em volta e
 * tocar na logo abre as fotos. `mais` = o botão "+" do dono no canto (postar). `abrirSempre` = a
 * logo abre mesmo sem foto no ar (o dono abre a lista do Agora dele).
 */
import { Pressable, StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTema } from '../tema/tema.js';
import { LogoLoja } from './Loja.js';

export function LogoComAnel({ nome, logoUrl, cor, tamanho = 56, temAgora = false, aoAbrir, mais = null, abrirSempre = false, rotuloAbrir }) {
  const tema = useTema();
  const anel = Math.max(3, Math.round(tamanho * 0.06));
  const folga = anel + 2;
  const total = tamanho + folga * 2;
  const conteudo = (
    <View
      style={[
        estilos.caixa,
        { width: total, height: total, borderRadius: total / 2, borderWidth: anel, borderColor: temAgora ? tema.cores.destaqueAgora : 'transparent' },
      ]}
    >
      <LogoLoja nome={nome} logoUrl={logoUrl} cor={cor} tamanho={tamanho} />
    </View>
  );
  return (
    <View style={{ width: total, height: total }}>
      {(temAgora || abrirSempre) && aoAbrir ? (
        <Pressable onPress={aoAbrir} accessibilityRole="button" accessibilityLabel={rotuloAbrir ?? `Ver o Agora de ${nome}`} hitSlop={4}>
          {conteudo}
        </Pressable>
      ) : (
        conteudo
      )}
      {mais ? (
        <Pressable
          onPress={mais.aoTocar}
          accessibilityRole="button"
          accessibilityLabel="Postar foto no Agora"
          hitSlop={8}
          style={[estilos.mais, { backgroundColor: tema.cores.destaqueAgora, borderColor: tema.cores.superficie, width: Math.max(28, tamanho * 0.32), height: Math.max(28, tamanho * 0.32) }]}
        >
          <Ionicons name="add" size={Math.max(18, tamanho * 0.22)} color={tema.cores.textoDestaqueAgora} />
        </Pressable>
      ) : null}
    </View>
  );
}

const estilos = StyleSheet.create({
  caixa: { alignItems: 'center', justifyContent: 'center' },
  mais: { position: 'absolute', right: 0, bottom: 0, borderRadius: 999, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
