/** Selo "+18 · Bebida alcoólica" do produto (tela do produto). */
import { StyleSheet, Text, View } from 'react-native';
import { useEstilos } from '../tema/tema.js';

export function SeloMaioridade() {
  const s = useEstilos(criarEstilos);
  return (
    <View style={s.linha} accessibilityLabel="Bebida alcoólica, proibida para menores de 18 anos">
      <Text style={s.selo}>+18</Text>
      <Text style={s.texto}>Bebida alcoólica: proibida para menores de 18 anos</Text>
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    linha: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    selo: {
      fontSize: t.fontes.tamanho.pequeno,
      fontWeight: t.fontes.peso.pesado,
      color: t.cores.erro,
      borderWidth: 1.5,
      borderColor: t.cores.erro,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 6,
      paddingVertical: 1,
      overflow: 'hidden',
    },
    texto: { flex: 1, fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
  });
