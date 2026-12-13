/**
 * Escolha obrigatória do produto (ex.: "Tamanho": Copo R$ 10,00 / Jarra R$ 20,00): uma opção,
 * com o preço de cada uma. Usa a mesma linha de marcar da pizza (`OpcaoPizza`).
 */
import { StyleSheet, Text, View } from 'react-native';
import { alternarEscolha, grupoObrigatorio, textoDaRegra } from '@restaurante/shared/escolhas';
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

/**
 * Outras escolhas do produto (ex.: "Açúcar": Com / Sem / Adoçante + R$ 0,50): um bloco por grupo,
 * com o selo "Obrigatório" ou "Opcional" e a regra ("Escolha 1", "Escolha até 2"). Máximo 1 =
 * marcador redondo (troca a marcada); senão, quadrado até o máximo (os outros ficam travados).
 */
export function EscolhasDoProduto({ grupos, marcadas, onMudar, desabilitado = false }) {
  const s = useEstilos(criarEstilos);
  if (!grupos?.length) return null;
  return grupos.map((g) => {
    const doGrupo = g.itens.filter((o) => marcadas.includes(o.id)).length;
    const cheio = g.maximo > 1 && doGrupo >= g.maximo;
    return (
      <View key={g.id}>
        <View style={s.secao}>
          <View style={s.cabecalho}>
            <Text style={s.titulo} accessibilityRole="header">
              {g.titulo}
            </Text>
            <Text style={s.regra}>{textoDaRegra(g)}</Text>
          </View>
          <Text style={grupoObrigatorio(g) ? s.selo : s.seloOpcional}>{grupoObrigatorio(g) ? 'Obrigatório' : 'Opcional'}</Text>
        </View>
        <View style={s.lista} accessibilityRole={g.maximo === 1 ? 'radiogroup' : undefined} accessibilityLabel={g.titulo}>
          {g.itens.map((o) => {
            const marcado = marcadas.includes(o.id);
            return (
              <OpcaoPizza
                key={o.id}
                titulo={o.nome}
                valor={o.precoCentavos > 0 ? `+ ${formatarPreco(o.precoCentavos)}` : null}
                marcado={marcado}
                multipla={g.maximo > 1}
                desabilitado={desabilitado || (cheio && !marcado)}
                onPress={() => onMudar(alternarEscolha(marcadas, g, o.id))}
              />
            );
          })}
        </View>
      </View>
    );
  });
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
    cabecalho: { flex: 1, gap: 2 },
    regra: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    seloOpcional: {
      fontSize: t.fontes.tamanho.pequeno,
      color: t.cores.textoSuave,
      borderWidth: 1,
      borderColor: t.cores.borda,
      fontWeight: t.fontes.peso.medio,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 8,
      paddingVertical: 1,
      overflow: 'hidden',
    },
  });
