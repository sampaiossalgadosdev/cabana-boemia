/**
 * Escolha obrigatória do produto (ex.: "Tamanho": Copo R$ 10,00 / Jarra R$ 20,00): uma opção,
 * com o preço de cada uma. Usa a mesma linha de marcar da pizza (`OpcaoPizza`).
 */
import { StyleSheet, Text, View } from 'react-native';
import { formatarPreco } from '../logica/dinheiro.js';
import { useEstilos } from '../tema/tema.js';
import { OpcaoPizza } from './Pizza.js';

export function EscolhaDaOpcao({ opcoes, escolhida, onEscolher, desabilitado = false }) {
  const s = useEstilos(criarEstilos);
  if (!opcoes?.itens?.length) return null;
  return (
    <View>
      <View style={s.secao}>
        <Text style={s.titulo} accessibilityRole="header">
          {opcoes.titulo}
        </Text>
        <Text style={s.selo}>Obrigatório</Text>
      </View>
      <View style={s.lista} accessibilityRole="radiogroup" accessibilityLabel={opcoes.titulo}>
        {opcoes.itens.map((o) => (
          <OpcaoPizza
            key={o.id}
            titulo={o.nome}
            valor={formatarPreco(o.precoCentavos)}
            marcado={o.id === escolhida}
            desabilitado={desabilitado}
            onPress={() => onEscolher(o.id)}
          />
        ))}
      </View>
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    secao: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16, marginBottom: 8 },
    titulo: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    selo: {
      fontSize: t.fontes.tamanho.pequeno,
      color: t.cores.textoAcao,
      backgroundColor: t.cores.acao,
      fontWeight: t.fontes.peso.forte,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 8,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    lista: { gap: 8 },
  });
