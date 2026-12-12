import { useEffect, useState } from 'react';
import { AppState, BackHandler, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useNavigation } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useUltimoPedido } from '../../estado/UltimoPedido.js';
import { useCardapio } from '../../estado/Cardapio.js';
import { formatarPreco } from '../../logica/dinheiro.js';
import { INTERVALO_ACEITE_MS, linkCancelamento, rotuloPagamento, textoTaxa, topoDoPedidoEnviado } from '../../logica/pedido.js';
import { avisoDoPedidoOnline } from '../../logica/pagamento.js';
import { useCliente } from '../../estado/Cliente.js';
import * as api from '../../lib/api.js';
import { aoReceberNotificacao } from '../../lib/notificacoes.js';
import { Botao } from '../../componentes/basicos.js';
import { useEstilos, useTema } from '../../tema/tema.js';
import { TextoAdicionais } from '../../componentes/Adicionais.js';
import { TextoPizza } from '../../componentes/Pizza.js';
import { AnuncioTelaCheia } from '../../componentes/AnuncioTelaCheia.js';
import { ConviteNotificacoes } from '../../componentes/ConviteNotificacoes.js';

/**
 * Sucesso (como PedidoEnviado.jsx do site): número, previsão, itens, total e cancelamento pelo
 * WhatsApp. Aceite manual da loja: vira o acompanhamento ("Esperando a loja aceitar (até HH:MM)",
 * consultando a cada 15 s) até o aceite, a recusa (com o motivo) ou o prazo. Depois do anúncio em
 * tela cheia, em qualquer loja, o convite das notificações (antes da pergunta do sistema).
 */
export default function TelaPedidoEnviado() {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { bottom } = useSafeAreaInsets();
  const { pedidoEnviado: pedido, setPedidoEnviado } = useUltimoPedido();
  const { chamar, ativarAvisosDoPedido } = useCliente();
  const topo = pedido ? topoDoPedidoEnviado(pedido) : null;
  const consultar = Boolean(topo?.consultar);

  // O convite das notificações espera o anúncio em tela cheia sair do caminho.
  const [anuncioTerminou, setAnuncioTerminou] = useState(false);

  // Aceite manual: consulta a cada 15 s, ao voltar para o app e quando o aviso chega com o app aberto.
  useEffect(() => {
    if (!pedido?.id || !consultar) return undefined;
    const id = pedido.id;
    const atualizar = async () => {
      try {
        const r = await chamar((token) => api.obterPedido(token, id));
        if (r?.pedido) setPedidoEnviado((atual) => (atual?.id === id ? { ...atual, ...r.pedido } : atual));
      } catch {
        // sem rede: tenta de novo na próxima
      }
    };
    const t = setInterval(atualizar, INTERVALO_ACEITE_MS);
    const sub = AppState.addEventListener('change', (e) => e === 'active' && atualizar());
    const pararAviso = aoReceberNotificacao((d) => d.tipo === 'pedido-cliente' && d.pedidoId === id && atualizar());
    return () => {
      clearInterval(t);
      sub.remove();
      pararAviso();
    };
  }, [pedido?.id, consultar, chamar, setPedidoEnviado]);
  // Cancelamento pelo WhatsApp DA LOJA do pedido (a configuração dela veio com o cardápio).
  const { loja } = useCardapio();
  const whatsapp = loja?.whatsapp ?? '';

  const navegacao = useNavigation();
  // Fecha o modal da sacola inteiro (o stack de cima é o da raiz).
  const voltarAoCardapio = () => {
    const raiz = navegacao.getParent();
    if (raiz?.canGoBack()) raiz.goBack();
    else router.replace('/');
  };

  // Voltar (Android) não leva de novo à sacola/checkout: vai ao cardápio.
  useEffect(() => {
    const s2 = BackHandler.addEventListener('hardwareBackPress', () => {
      voltarAoCardapio();
      return true;
    });
    return () => s2.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!pedido) {
    return (
      <View style={[s.tela, s.centro]}>
        <Botao titulo="Voltar ao cardápio" onPress={voltarAoCardapio} />
      </View>
    );
  }

  const link = whatsapp && topo.cancelamento ? linkCancelamento(whatsapp, pedido.numeroDia, pedido.nomeCliente) : null;
  const avisoOnline = avisoDoPedidoOnline(pedido, formatarPreco);
  const fundoSelo = topo.tom === 'erro' ? tema.cores.erro : topo.tom === 'espera' ? tema.cores.acao : tema.cores.sucesso;
  const corIcone = topo.tom === 'erro' ? tema.cores.textoInverso : tema.cores.textoAcao;
  return (
    <ScrollView style={s.tela} contentContainerStyle={[s.conteudo, { paddingBottom: bottom + 24 }]}>
      <View style={[s.selo, { backgroundColor: fundoSelo }]}>
        <Ionicons name={topo.icone} size={44} color={corIcone} />
      </View>
      <Text style={s.titulo} accessibilityRole="header">{topo.titulo}</Text>
      {topo.subtitulo ? (
        <Text style={[s.tempo, topo.tom === 'erro' && s.textoErro]} accessibilityLiveRegion="polite">
          {topo.subtitulo}
        </Text>
      ) : null}
      {avisoOnline && topo.tom === 'erro' ? <Text style={s.tempo}>{avisoOnline.texto}</Text> : null}
      {topo.previsao && pedido.tempoEstimadoMin != null && (
        <Text style={s.tempo}>
          Previsão de entrega: <Text style={s.forte}>{`cerca de ${pedido.tempoEstimadoMin} min`}</Text>
        </Text>
      )}

      <View style={s.cartao}>
        {pedido.itens.map((i) => (
          <View key={i.id} style={s.linha}>
            <View style={{ flex: 1 }}>
              <Text style={s.texto}>{`${i.quantidade}× ${i.nome}`}</Text>
              <TextoAdicionais adicionais={i.adicionais} />
              <TextoPizza pizza={i.pizza} />
              {i.observacao ? <Text style={s.obs}>{i.observacao}</Text> : null}
            </View>
            <Text style={s.texto}>{formatarPreco(i.totalCentavos)}</Text>
          </View>
        ))}
        {pedido.retirarNoBalcao ? (
          <View style={s.linha}>
            <Text style={[s.texto, { flex: 1 }]}>Retirada no balcão</Text>
            <Text style={s.texto}>Sem taxa</Text>
          </View>
        ) : (
          <View style={s.linha}>
            <Text style={[s.texto, { flex: 1 }]}>{`Taxa de entrega (${pedido.bairroNome})`}</Text>
            <Text style={[s.texto, pedido.taxaEntregaCentavos === 0 && s.gratis]}>{textoTaxa(pedido.taxaEntregaCentavos)}</Text>
          </View>
        )}
        {pedido.cupomLancamento && (
          <View style={s.linha}>
            <Text style={[s.texto, s.gratis, { flex: 1 }]}>{pedido.cupomLancamento.nome}</Text>
            <Text style={[s.texto, s.gratis, { flexShrink: 0 }]}>{`− ${formatarPreco(pedido.cupomLancamento.descontoCentavos)}`}</Text>
          </View>
        )}
        <View style={[s.linha, s.total]}>
          <Text style={s.forte}>Total</Text>
          <Text style={s.forte}>{formatarPreco(pedido.totalCentavos)}</Text>
        </View>
      </View>

      <Text style={s.nota}>
        {`${rotuloPagamento(pedido.formaPagamento)} ${pedido.retirarNoBalcao ? 'no balcão' : 'na entrega'}`}
        {pedido.trocoParaCentavos ? ` · troco para ${formatarPreco(pedido.trocoParaCentavos)}` : ''}
        {'\n'}
        {pedido.retirarNoBalcao ? 'Retire o pedido no balcão da loja.' : pedido.enderecoTexto}
      </Text>

      <Botao titulo="Voltar ao cardápio" onPress={voltarAoCardapio} bloco estilo={{ marginTop: 20 }} />
      {link ? (
        <Botao titulo="Deseja cancelar seu pedido?" variante="texto" onPress={() => Linking.openURL(link)} bloco estilo={{ marginTop: 4 }} />
      ) : (
        whatsapp === '' && topo.cancelamento && <Text style={[s.nota, { textAlign: 'center' }]}>Para cancelar, fale com o restaurante.</Text>
      )}
      {/* Anúncio em tela cheia por cima (o pedido já está registrado); pulado sem anúncio no ar. */}
      <AnuncioTelaCheia
        pedidoId={pedido.id}
        aoTerminar={() => setAnuncioTerminou(true)}
        abrirLink={(url) => Linking.openURL(url).catch(() => {})}
        aoAbrirLoja={(caminho) => {
          // Fecha a sacola (o pedido já está registrado) e vai à loja do anúncio. `navigate` volta
          // para a loja se ela já estava aberta embaixo da sacola (sem empilhar uma cópia).
          voltarAoCardapio();
          setTimeout(() => router.navigate(caminho), 50);
        }}
      />
      {/* Notificações: o convite do app antes da pergunta do sistema (qualquer loja; depois do anúncio). */}
      <ConviteNotificacoes pedidoId={pedido.id} pronto={anuncioTerminou} aoPermitir={ativarAvisosDoPedido} />
    </ScrollView>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    centro: { alignItems: 'center', justifyContent: 'center' },
    conteudo: { padding: 16, alignItems: 'stretch' },
    selo: {
      alignSelf: 'center',
      width: 76,
      height: 76,
      borderRadius: 38,
      backgroundColor: t.cores.sucesso,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 8,
    },
    titulo: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, textAlign: 'center', marginTop: 12 },
    tempo: { fontSize: t.fontes.tamanho.medio, color: t.cores.texto, textAlign: 'center', marginTop: 6 },
    textoErro: { color: t.cores.erro, fontWeight: t.fontes.peso.forte },
    forte: { fontWeight: t.fontes.peso.forte, color: t.cores.texto, fontSize: t.fontes.tamanho.medio },
    cartao: {
      backgroundColor: t.cores.superficie,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      padding: 14,
      marginTop: 20,
      gap: 10,
    },
    linha: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
    texto: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto },
    obs: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, fontWeight: t.fontes.peso.forte },
    gratis: { color: t.cores.sucesso, fontWeight: t.fontes.peso.forte },
    total: { borderTopWidth: 1, borderTopColor: t.cores.borda, paddingTop: 10 },
    nota: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, marginTop: 12, lineHeight: 19 },
  });
