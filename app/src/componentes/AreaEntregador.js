/**
 * Área do entregador do Taaki: botão grande online/offline, o motivo quando o sistema deixou
 * offline sozinho (Etapa 1) e os chamados (Etapa 2): pedidos aceitos e disponíveis. Tocar na
 * notificação de um pedido que outro já aceitou avisa "Pedido já aceito por outro entregador".
 * Etapa 3: o alarme de tela cheia do pedido refeito e o aviso do pedido cancelado com ele a caminho.
 * Etapa 4: "Meu extrato" (entregas do dia, último fechamento e descontos).
 */
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEstilos, useTema } from '../tema/tema.js';
import { useEntregador } from '../estado/Entregador.js';
import { situacaoDaTela } from '../logica/entregador.js';
import { MarcaTaaki } from './MarcaTaaki.js';
import { ChamadosEntregador } from './ChamadosEntregador.js';
import { AlarmeRefacao } from './AlarmeRefacao.js';
import { ExtratoEntregador } from './ExtratoEntregador.js';
import { abrirConfiguracoesDeNotificacao, aoTocarNotificacao } from '../lib/notificacoes.js';
import { TEXTO_NAO_PERTURBE, pedidoAindaMeu } from '../logica/chamados.js';
import { TextoErro } from './formulario.js';
import { useAtualizacao } from '../estado/Atualizacao.js';
import { TEXTO_FAIXA_ENTREGADOR } from '../logica/atualizacao.js';

export function AreaEntregador() {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { entregador, lista, conectado, definirOnline, atualizar, atualizarChamados, aceitar, recusar, sair, passo, alarme, abrirAlarme, fecharAlarme, aviso, fecharAviso, buscarExtrato } =
    useEntregador();
  const [extrato, setExtrato] = useState(false);
  const [mudando, setMudando] = useState(false);
  const [puxando, setPuxando] = useState(false);
  const [erro, setErro] = useState('');
  const tela = situacaoDaTela(entregador);
  // Atualização obrigatória no meio de uma entrega: só a faixa (bloqueia quando terminar).
  const { tela: telaAtualizacao } = useAtualizacao();

  // Toque na notificação do chamado: recarrega e, se outro já levou, avisa (plano B do iPhone).
  const recarregar = useRef(atualizarChamados);
  recarregar.current = atualizarChamados;
  const alarmar = useRef(abrirAlarme);
  alarmar.current = abrirAlarme;
  useEffect(
    () =>
      aoTocarNotificacao(async ({ tipo, pedidoId }) => {
        const r = await recarregar.current();
        if (tipo === 'refacao-pronta') return alarmar.current({ pedidoId });
        if (tipo !== 'chamado') return;
        if (r && !pedidoAindaMeu(r, pedidoId)) Alert.alert('Pedido já aceito por outro entregador.', 'Ele não está mais disponível.');
      }),
    [],
  );

  // Pedido cancelado com ele a caminho (cliente ou loja): aviso na hora.
  useEffect(() => {
    if (!aviso) return;
    Alert.alert('Pedido cancelado', aviso.mensagem, [{ text: 'Entendi', onPress: fecharAviso }]);
  }, [aviso, fecharAviso]);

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
      {telaAtualizacao === 'FAIXA_ENTREGADOR' ? (
        <View style={s.faixaAtualizacao} accessibilityRole="alert">
          <Ionicons name="arrow-up-circle" size={20} color={tema.cores.aviso} />
          <Text style={s.motivoTexto}>{TEXTO_FAIXA_ENTREGADOR}</Text>
        </View>
      ) : null}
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
        <Pressable onPress={() => setExtrato(true)} accessibilityRole="button" style={({ pressed }) => [s.extrato, pressed && s.pressionado]}>
          <Ionicons name="wallet-outline" size={22} color={tema.cores.acaoTexto} />
          <Text style={s.extratoTexto}>Meu extrato: entregas, fechamento e descontos</Text>
        </Pressable>
        {Platform.OS === 'android' ? (
          <View style={s.naoPerturbe}>
            <Text style={s.naoPerturbeTexto}>{TEXTO_NAO_PERTURBE}</Text>
            <Pressable onPress={abrirConfiguracoesDeNotificacao} accessibilityRole="button" style={({ pressed }) => [s.extrato, pressed && s.pressionado]}>
              <Ionicons name="notifications-outline" size={22} color={tema.cores.acaoTexto} />
              <Text style={s.extratoTexto}>Abrir configurações de notificação</Text>
            </Pressable>
          </View>
        ) : null}

        {tela.online && !conectado ? (
          <Text style={s.conexao}>Reconectando… a lista é atualizada a cada 30 segundos.</Text>
        ) : null}
        <ChamadosEntregador lista={lista} online={tela.online} aceitar={aceitar} recusar={recusar} passo={passo} />
      </ScrollView>
      <AlarmeRefacao alarme={alarme} aoFechar={fecharAlarme} />
      <ExtratoEntregador aberto={extrato} aoFechar={() => setExtrato(false)} buscar={buscarExtrato} />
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
    faixaAtualizacao: {
      flexDirection: 'row',
      gap: t.espaco.sm,
      alignItems: 'center',
      paddingHorizontal: t.espaco.lg,
      paddingVertical: t.espaco.sm,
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
    extrato: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.espaco.sm,
      padding: t.espaco.md,
      borderRadius: t.raio.pequeno,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    extratoTexto: { flex: 1, fontSize: t.fontes.tamanho.normal, color: t.cores.acaoTexto, fontWeight: t.fontes.peso.medio },
    conexao: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textAlign: 'center' },
    naoPerturbe: { gap: t.espaco.sm },
    naoPerturbeTexto: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, lineHeight: 19 },
  });
