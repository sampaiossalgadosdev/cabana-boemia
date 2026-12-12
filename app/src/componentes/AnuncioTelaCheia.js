import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ETIQUETA_ANUNCIO, anuncioTocavel, faltaParaOX, rotuloDoAnuncio, textoDaAcao } from '../logica/anuncios.js';
import { confirmarExibido, escolherAnuncioTelaCheia } from '../lib/anuncioTelaCheia.js';
import { TemaProvider, temaPadrao, useEstilos } from '../tema/tema.js';
import { EXIBICAO_MINIMA_MS } from './Anuncios.js';
import { registrarClique, registrarExibicao } from '../lib/metricasAnuncios.js';

/** Pedidos que já mostraram o anúncio nesta abertura do app (nunca duas vezes no mesmo). */
const jaMostrado = new Set();

/**
 * Anúncio em tela cheia por cima da tela "Pedido recebido" (o pedido já está
 * registrado: esta tela só abre depois do pedido criado ou do pagamento online
 * aprovado). Sem anúncio no ar, sem rede ou imagem que não carrega = pulado.
 * O X no canto superior direito libera depois dos segundos configurados pelo
 * ADMIN (contagem no lugar do X); o voltar do Android fica bloqueado até lá.
 * Tocar no anúncio fecha a tela cheia e abre o destino (WhatsApp/link fora do
 * app: ao voltar, o cliente está na tela do pedido; loja: `aoAbrirLoja`).
 * No tema do Taaki (o anúncio é da plataforma, não da loja do pedido).
 */
export function AnuncioTelaCheia(props) {
  return (
    <TemaProvider tema={temaPadrao}>
      <Conteudo {...props} />
    </TemaProvider>
  );
}

function Conteudo({ pedidoId, aoExibir, aoTocar, aoAbrirLoja, abrirLink, aoTerminar }) {
  const s = useEstilos(criarEstilos);
  const { width, height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const [escolhido, setEscolhido] = useState(null);
  const [inicio, setInicio] = useState(null); // quando a imagem apareceu
  const [agora, setAgora] = useState(Date.now());
  const [aberto, setAberto] = useState(false);
  // A contagem começa quando a imagem aparece, já com a hora certa (senão mostraria 1 a mais).
  const comecar = () => {
    const t = Date.now();
    setAgora(t);
    setInicio((i) => i ?? t);
  };
  const avisos = useRef({ aoExibir, aoTocar, aoTerminar });
  avisos.current = { aoExibir, aoTocar, aoTerminar };
  // A tela de baixo fica sabendo quando o anúncio saiu do caminho (sem anúncio, fechado ou tocado):
  // o convite das notificações espera por isso.
  const terminar = () => avisos.current.aoTerminar?.();

  useEffect(() => {
    if (pedidoId == null) return undefined;
    if (jaMostrado.has(pedidoId)) {
      terminar();
      return undefined;
    }
    jaMostrado.add(pedidoId);
    let vivo = true;
    escolherAnuncioTelaCheia().then((e) => {
      if (vivo && e) {
        setEscolhido(e);
        setAberto(true);
      } else if (vivo) terminar();
    });
    return () => {
      vivo = false;
    };
  }, [pedidoId]);

  const segundos = escolhido?.segundos ?? 3;
  const falta = faltaParaOX(inicio, agora, segundos);
  const liberado = inicio != null && falta === 0;

  // Contagem regressiva (de meio em meio segundo, para não atrasar a virada do número).
  useEffect(() => {
    if (!aberto || inicio == null || liberado) return undefined;
    const t = setInterval(() => setAgora(Date.now()), 250);
    return () => clearInterval(t);
  }, [aberto, inicio, liberado]);

  // Se o aviso de carregado não vier, começa a contar assim mesmo.
  useEffect(() => {
    if (!aberto || inicio != null) return undefined;
    const t = setTimeout(comecar, 1500);
    return () => clearTimeout(t);
  }, [aberto, inicio]);

  // Apareceu: 1 s visível. Anda a rodada da tela cheia e conta a exibição.
  useEffect(() => {
    if (!aberto || inicio == null || !escolhido) return undefined;
    const t = setTimeout(() => {
      confirmarExibido(escolhido);
      registrarExibicao(escolhido.anuncio.id, 'TELA_CHEIA');
      avisos.current.aoExibir?.(escolhido.anuncio);
    }, EXIBICAO_MINIMA_MS);
    return () => clearTimeout(t);
  }, [aberto, inicio, escolhido]);

  useEffect(() => {
    if (liberado) AccessibilityInfo.announceForAccessibility?.('Você já pode fechar o anúncio.');
  }, [liberado]);

  if (!escolhido) return null;
  const { anuncio } = escolhido;
  // A imagem que a preparação conseguiu carregar: a vertical ocupa a tela; senão, a faixa 2:1.
  const imagem = escolhido.imagem ?? { url: anuncio.imagem, vertical: false };
  const acao = textoDaAcao(anuncio);
  const fechar = () => {
    setAberto(false);
    terminar();
  };
  const tocar = () => {
    if (!anuncioTocavel(anuncio)) return;
    registrarClique(anuncio.id, 'TELA_CHEIA');
    avisos.current.aoTocar?.(anuncio);
    setAberto(false);
    terminar();
    if (anuncio.acao.tipo === 'loja') aoAbrirLoja?.(anuncio.acao.caminho);
    else abrirLink?.(anuncio.acao.url);
  };
  const larguraPeca = width - 32;
  const alturaPeca = Math.min(larguraPeca / 2, height * 0.5);

  const topo = (
    <View style={s.topo} pointerEvents="box-none">
      <View style={s.etiqueta}>
        <Text style={s.etiquetaTexto}>{ETIQUETA_ANUNCIO}</Text>
      </View>
      {liberado ? (
        <Pressable onPress={fechar} hitSlop={12} style={s.fechar} accessibilityRole="button" accessibilityLabel="Fechar anúncio">
          <Ionicons name="close" size={24} color={s.iconeFechar.color} />
        </Pressable>
      ) : (
        <View
          style={[s.fechar, s.contagem]}
          accessible
          accessibilityRole="timer"
          accessibilityLabel={`Fechar disponível em ${falta} ${falta === 1 ? 'segundo' : 'segundos'}`}
        >
          <Text style={s.contagemTexto}>{falta}</Text>
        </View>
      )}
    </View>
  );
  const botao = acao ? (
    <Pressable onPress={tocar} style={({ pressed }) => [s.botao, pressed && { opacity: 0.85 }]} accessibilityRole="button">
      <Text style={s.botaoTexto}>{acao}</Text>
    </Pressable>
  ) : null;
  const peca = (estilo, ajuste) => (
    <Pressable
      onPress={tocar}
      disabled={!anuncioTocavel(anuncio)}
      accessibilityRole={anuncioTocavel(anuncio) ? 'link' : 'image'}
      accessibilityLabel={rotuloDoAnuncio(anuncio)}
      style={imagem.vertical ? StyleSheet.absoluteFill : undefined}
    >
      <Image source={{ uri: imagem.url }} style={estilo} contentFit={ajuste} cachePolicy="memory-disk" onLoad={comecar} onError={fechar} accessible={false} />
    </Pressable>
  );

  return (
    <Modal
      visible={aberto}
      animationType="fade"
      statusBarTranslucent
      // Voltar do Android: bloqueado durante a contagem; depois fecha (como o X).
      onRequestClose={() => liberado && fechar()}
    >
      {imagem.vertical ? (
        // Vertical (9:16): a imagem ocupa a tela inteira, sem cortar (sobra fundo em celulares mais
        // compridos); etiqueta, X e botão por cima.
        <View style={s.telaVertical} accessibilityViewIsModal>
          {peca(StyleSheet.absoluteFill, 'contain')}
          <View style={[s.sobreTopo, { paddingTop: top + 12 }]} pointerEvents="box-none">
            {topo}
          </View>
          {botao ? (
            <View style={[s.sobreRodape, { paddingBottom: bottom + 24 }]} pointerEvents="box-none">
              {botao}
            </View>
          ) : null}
        </View>
      ) : (
        <View style={[s.tela, { paddingTop: top + 12, paddingBottom: bottom + 24 }]} accessibilityViewIsModal>
          {topo}
          <View style={s.meio}>
            {peca([s.peca, { width: larguraPeca, height: alturaPeca }], 'cover')}
            <Text style={s.anunciante} numberOfLines={2}>
              {anuncio.anunciante}
            </Text>
            {botao}
          </View>
        </View>
      )}
    </Modal>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.cabecalho, paddingHorizontal: 16 },
    telaVertical: { flex: 1, backgroundColor: t.cores.cabecalho },
    sobreTopo: { position: 'absolute', top: 0, left: 16, right: 16 },
    sobreRodape: { position: 'absolute', bottom: 0, left: 16, right: 16, alignItems: 'center' },
    topo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    etiqueta: { backgroundColor: t.cores.sobreImagemFundo, borderRadius: t.raio.pilula, paddingHorizontal: 10, paddingVertical: 3 },
    etiquetaTexto: { color: t.cores.sobreImagemTexto, fontSize: 12, fontWeight: t.fontes.peso.forte },
    fechar: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.cores.sobreEscuroBotao,
    },
    iconeFechar: { color: t.cores.textoInverso },
    contagem: { borderWidth: 2, borderColor: t.cores.acao },
    contagemTexto: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte },
    meio: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
    peca: { borderRadius: t.raio.normal, backgroundColor: t.cores.placeholder },
    anunciante: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, textAlign: 'center' },
    botao: { backgroundColor: t.cores.acao, borderRadius: t.raio.pilula, paddingHorizontal: 28, paddingVertical: 14, minWidth: 220, alignItems: 'center' },
    botaoTexto: { color: t.cores.textoAcao, fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.pesado },
  });
