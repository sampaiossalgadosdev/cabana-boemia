import { StyleSheet, Text, View } from 'react-native';
import {
  ADICIONAIS_POR_ITEM_MAX,
  QUANTIDADE_ADICIONAL_MAX,
  mudarAdicional,
  quantidadeDoAdicional,
} from '@restaurante/shared/adicionais';
import { formatarPreco } from '../logica/dinheiro.js';
import { Quantidade } from './basicos.js';
import { useEstilos } from '../tema/tema.js';

const precoDoAdicional = (centavos) => (centavos ? `+ ${formatarPreco(centavos)}` : 'Grátis');

/**
 * Lista de adicionais do produto com − e + (0 a 10 de cada, por unidade do
 * item; até 20 diferentes). O preço mostrado é prévia: a API cobra o do banco.
 * @param {{ adicionais: { id: number, nome: string, precoCentavos: number }[],
 *   escolhidos: object[], onMudar: (escolhidos: object[]) => void, desabilitado?: boolean }} props
 */
export function EscolhaDeAdicionais({ adicionais, escolhidos, onMudar, desabilitado = false }) {
  const s = useEstilos(criarEstilos);
  if (!adicionais?.length) return null;
  const cheio = escolhidos.length >= ADICIONAIS_POR_ITEM_MAX;
  return (
    <View style={s.bloco}>
      <Text style={s.titulo} accessibilityRole="header">
        Adicionais
      </Text>
      <Text style={s.dica}>Escolha quantos quiser em cada unidade.</Text>
      {adicionais.map((a) => {
        const q = quantidadeDoAdicional(escolhidos, a.id);
        const maximo = desabilitado || (cheio && q === 0) ? q : QUANTIDADE_ADICIONAL_MAX;
        return (
          <View key={a.id} style={s.linha}>
            <View style={s.textos}>
              <Text style={s.nome}>{a.nome}</Text>
              <Text style={s.preco}>{precoDoAdicional(a.precoCentavos)}</Text>
            </View>
            <Quantidade
              valor={q}
              minimo={0}
              maximo={maximo}
              compacto
              rotulo={`Quantidade de ${a.nome}`}
              onMudar={(novo) => onMudar(mudarAdicional(escolhidos, a, novo - q))}
            />
          </View>
        );
      })}
    </View>
  );
}

/** "+ 2x Bacon extra" por linha (sacola, checkout, pedido enviado e histórico). */
export function TextoAdicionais({ adicionais, estilo }) {
  const s = useEstilos(criarEstilos);
  if (!adicionais?.length) return null;
  return (
    <View accessibilityLabel={`Adicionais: ${adicionais.map((a) => `${a.quantidade} ${a.nome}`).join(', ')}`}>
      {adicionais.map((a) => (
        <Text key={a.adicionalId} style={[s.item, estilo]}>
          + {a.quantidade}x {a.nome}
        </Text>
      ))}
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    bloco: { marginTop: 12, gap: 4 },
    titulo: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    dica: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, marginBottom: 4 },
    linha: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: t.cores.borda,
    },
    textos: { flex: 1, gap: 2 },
    nome: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto },
    preco: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    item: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
  });
