import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { linhasDaPizza } from '@restaurante/shared/pizza';
import { useEstilos, useTema } from '../tema/tema.js';

/**
 * Sabores e borda da pizza, uma linha cada ("1/2 06 · Calabresa", "Borda: Catupiry"): sacola,
 * pedido enviado e pedidos da loja. Sem pizza, nada.
 */
export function TextoPizza({ pizza, estilo }) {
  const s = useEstilos(criarEstilos);
  if (!pizza) return null;
  const linhas = linhasDaPizza(pizza);
  return (
    <View accessibilityLabel={`Pizza: ${linhas.join(', ')}`}>
      {linhas.map((l) => (
        <Text key={l} style={[s.item, estilo]}>
          {l}
        </Text>
      ))}
    </View>
  );
}

/**
 * Uma opção da tela da pizza (tamanho, sabor ou borda): marcador redondo (escolha única) ou
 * quadrado (vários), título, detalhe e o valor à direita.
 */
export function OpcaoPizza({ titulo, detalhe, valor, marcado, multipla = false, desabilitado = false, onPress, rotulo }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const icone = multipla ? (marcado ? 'checkbox' : 'square-outline') : marcado ? 'radio-button-on' : 'radio-button-off';
  return (
    <Pressable
      onPress={onPress}
      disabled={desabilitado}
      accessibilityRole={multipla ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: marcado, disabled: desabilitado }}
      accessibilityLabel={rotulo ?? [titulo, detalhe, valor].filter(Boolean).join(', ')}
      style={({ pressed }) => [s.opcao, marcado && s.opcaoMarcada, pressed && !desabilitado && s.opcaoPressionada]}
    >
      <Ionicons
        name={icone}
        size={22}
        color={desabilitado ? tema.cores.textoDesabilitado : marcado ? tema.cores.acaoTexto : tema.cores.textoSuave}
      />
      <View style={s.opcaoTextos}>
        <Text style={[s.opcaoTitulo, desabilitado && s.desabilitado]}>{titulo}</Text>
        {detalhe ? (
          <Text style={[s.opcaoDetalhe, desabilitado && s.desabilitado]} numberOfLines={2}>
            {detalhe}
          </Text>
        ) : null}
      </View>
      {valor ? <Text style={[s.opcaoValor, desabilitado && s.desabilitado]}>{valor}</Text> : null}
    </Pressable>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    item: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    opcao: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderWidth: 1,
      borderColor: t.cores.borda,
      borderRadius: t.raio.pequeno,
      backgroundColor: t.cores.superficie,
      minHeight: 52,
    },
    opcaoMarcada: { borderColor: t.cores.acaoTexto, borderWidth: 2, paddingVertical: 11, paddingHorizontal: 11 },
    opcaoPressionada: { backgroundColor: t.cores.placeholder },
    opcaoTextos: { flex: 1, gap: 2 },
    opcaoTitulo: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.medio },
    opcaoDetalhe: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, lineHeight: 18 },
    opcaoValor: { fontSize: t.fontes.tamanho.normal, color: t.cores.preco, fontWeight: t.fontes.peso.forte },
    desabilitado: { color: t.cores.textoDesabilitado },
  });
