/**
 * Área do entregador do Taaki (Etapa 1): botão grande online/offline, o motivo quando o sistema
 * deixou offline sozinho e a lista de pedidos (vazia até a Etapa 2, que traz os chamados).
 */
import { useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEstilos, useTema } from '../tema/tema.js';
import { useEntregador } from '../estado/Entregador.js';
import { situacaoDaTela } from '../logica/entregador.js';
import { MarcaTaaki } from './MarcaTaaki.js';
import { TextoErro } from './formulario.js';

export function AreaEntregador() {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { entregador, definirOnline, atualizar, sair } = useEntregador();
  const [mudando, setMudando] = useState(false);
  const [puxando, setPuxando] = useState(false);
  const [erro, setErro] = useState('');
  const tela = situacaoDaTela(entregador);

  async function alternar() {
    setMudando(true);
    setErro('');
    try {
      await definirOnline(!tela.online);
    } catch (err) {
      setErro(err?.status ? err.message : 'Sem conexão. Confira a internet e tente de novo.');
    } finally {
      setMudando(false);
    }
  }

  function confirmarSair() {
    Alert.alert('Sair da área do entregador?', 'Para voltar, entre de novo com o seu e-mail e senha.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive', onPress: sair },
    ]);
  }

  return (
    <SafeAreaView style={s.tela} edges={['top', 'bottom']}>
      <View style={s.topo}>
        <MarcaTaaki tamanho={40} />
        <View style={s.topoTextos}>
          <Text style={s.topoTitulo}>Entregador Taaki</Text>
          <Text style={s.topoNome} numberOfLines={1}>
            {entregador?.nome ?? ''}
          </Text>
        </View>
        <Pressable onPress={confirmarSair} accessibilityRole="button" accessibilityLabel="Sair" hitSlop={8} style={s.sair}>
          <Ionicons name="log-out-outline" size={24} color={tema.cores.textoInverso} />
        </Pressable>
      </View>
      <ScrollView
        contentContainerStyle={s.corpo}
        refreshControl={
          <RefreshControl
            refreshing={puxando}
            onRefresh={async () => {
              setPuxando(true);
              await atualizar();
              setPuxando(false);
            }}
          />
        }
      >
        <Text style={s.situacao} accessibilityLiveRegion="polite">
          {tela.titulo}
        </Text>
        <Text style={s.detalhe}>{tela.detalhe}</Text>
        {tela.motivo ? (
          <View style={s.motivo} accessibilityRole="alert">
            <Ionicons name="alert-circle" size={20} color={tema.cores.aviso} />
            <Text style={s.motivoTexto}>{tela.motivo}</Text>
          </View>
        ) : null}
        <Pressable
          onPress={alternar}
          disabled={mudando || !entregador}
          accessibilityRole="button"
          accessibilityState={{ busy: mudando, checked: tela.online }}
          style={({ pressed }) => [s.botao, tela.online ? s.botaoOnline : s.botaoOffline, pressed && s.pressionado, mudando && s.ocupado]}
        >
          <Ionicons name={tela.online ? 'pause-circle' : 'power'} size={40} color={tela.online ? tema.cores.textoInverso : tema.cores.textoAcao} />
          <Text style={[s.botaoTexto, tela.online ? s.botaoTextoOnline : s.botaoTextoOffline]}>{mudando ? 'Aguarde…' : tela.rotuloBotao}</Text>
        </Pressable>
        <TextoErro>{erro}</TextoErro>

        <Text style={s.secao}>Pedidos</Text>
        <View style={s.vazio}>
          <Ionicons name="bicycle-outline" size={36} color={tema.cores.textoSuave} />
          <Text style={s.vazioTexto}>Nenhum pedido no momento</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    topo: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.espaco.md,
      paddingHorizontal: t.espaco.lg,
      paddingVertical: t.espaco.md,
      backgroundColor: t.cores.cabecalho,
    },
    topoTextos: { flex: 1 },
    topoTitulo: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado },
    topoNome: { color: t.cores.textoInverso, opacity: 0.85, fontSize: t.fontes.tamanho.normal },
    sair: { padding: 6 },
    corpo: { padding: t.espaco.lg, gap: t.espaco.md },
    situacao: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, textAlign: 'center', marginTop: t.espaco.md },
    detalhe: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, textAlign: 'center' },
    motivo: {
      flexDirection: 'row',
      gap: t.espaco.sm,
      alignItems: 'flex-start',
      padding: t.espaco.md,
      borderRadius: t.raio.pequeno,
      backgroundColor: t.cores.avisoFundo,
    },
    motivoTexto: { flex: 1, fontSize: t.fontes.tamanho.normal, color: t.cores.texto, lineHeight: 21 },
    botao: {
      minHeight: 140,
      borderRadius: t.raio.normal,
      alignItems: 'center',
      justifyContent: 'center',
      gap: t.espaco.sm,
      marginVertical: t.espaco.md,
    },
    botaoOffline: { backgroundColor: t.cores.acao },
    botaoOnline: { backgroundColor: t.cores.sucesso },
    pressionado: { opacity: 0.85 },
    ocupado: { opacity: 0.6 },
    botaoTexto: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado },
    botaoTextoOffline: { color: t.cores.textoAcao },
    botaoTextoOnline: { color: t.cores.textoInverso },
    secao: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.forte, color: t.cores.texto, marginTop: t.espaco.lg },
    vazio: {
      alignItems: 'center',
      gap: t.espaco.sm,
      paddingVertical: t.espaco.xl,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    vazioTexto: { fontSize: t.fontes.tamanho.medio, color: t.cores.textoSuave },
  });
