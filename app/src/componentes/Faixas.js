import { StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { quandoAbre } from '../logica/horario.js';
import { textoCardapioSalvo } from '../logica/cardapio.js';
import { useEstilos, useTema } from '../tema/tema.js';

/** Loja fechada: o cardápio aparece como prévia, sem permitir pedido. */
export function AvisoFechado({ proximaAbertura }) {
  const s = useEstilos(criarEstilos);
  return (
    <View style={s.faixa} accessibilityRole="text">
      <Text style={s.titulo}>Estamos fechados agora.</Text>
      <Text style={s.texto}>
        {proximaAbertura
          ? `Dá uma olhada no cardápio: os pedidos abrem ${quandoAbre(proximaAbertura.em)}.`
          : 'Os pedidos voltam assim que abrirmos.'}
      </Text>
    </View>
  );
}

/** Loja com os entregadores do Taaki e ninguém disponível agora (some sozinho quando alguém fica online). */
export function AvisoSemEntregadores({ aceitaRetirada }) {
  const s = useEstilos(criarEstilos);
  return (
    <View style={s.faixa} accessibilityRole="alert">
      <Text style={s.titulo}>Sem entregadores disponíveis no momento.</Text>
      <Text style={s.texto}>{aceitaRetirada ? 'Você pode pedir para retirar no balcão.' : 'Tente de novo em alguns minutos.'}</Text>
    </View>
  );
}

/**
 * Loja que entrega em outra cidade (ex.: Ribeirão do Pinhal): avisa na página dela, com o pagamento
 * só pelo app (loja híbrida) e o desconto no frete do Taaki, quando houver. Informativa (não é alerta).
 */
export function FaixaOutrasCidades({ faixa }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  if (!faixa) return null;
  return (
    <View style={[s.faixa, s.info]} accessibilityRole="text">
      <View style={s.linha}>
        <Ionicons name="navigate-outline" size={18} color={tema.cores.acaoTexto} />
        <Text style={[s.titulo, s.tituloInfo]}>{faixa.titulo}</Text>
      </View>
      {faixa.texto ? <Text style={s.texto}>{faixa.texto}</Text> : null}
    </View>
  );
}

/** Sem internet (ou a API não respondeu): o cardápio mostrado é o último que chegou. */
export function FaixaSemConexao({ salvoEm, podePedir, textoSalvo = textoCardapioSalvo }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  return (
    <View style={[s.faixa, s.conexao]} accessibilityLiveRegion="polite">
      <View style={s.linha}>
        <Ionicons name="cloud-offline-outline" size={18} color={tema.cores.aviso} />
        <Text style={s.titulo}> Sem conexão.</Text>
      </View>
      <Text style={s.texto}>
        {salvoEm ? `${textoSalvo(salvoEm)} ` : ''}
        {podePedir || !salvoEm ? 'Tentando de novo…' : 'Conecte-se à internet para pedir.'}
      </Text>
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    faixa: {
      backgroundColor: t.cores.avisoFundo,
      borderLeftWidth: 4,
      borderLeftColor: t.cores.aviso,
      borderRadius: t.raio.pequeno,
      paddingVertical: 10,
      paddingHorizontal: 12,
      marginHorizontal: 16,
      marginTop: 12,
    },
    conexao: { backgroundColor: t.cores.superficie },
    info: { backgroundColor: t.cores.superficie, borderLeftColor: t.cores.acao },
    tituloInfo: { flexShrink: 1, marginLeft: 6 },
    linha: { flexDirection: 'row', alignItems: 'center' },
    titulo: { fontWeight: t.fontes.peso.forte, color: t.cores.texto, fontSize: t.fontes.tamanho.normal },
    texto: { color: t.cores.texto, fontSize: t.fontes.tamanho.normal, marginTop: 2 },
  });
