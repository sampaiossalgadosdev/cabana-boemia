/**
 * Visualizador do Agora (as fotos que a loja posta, 24 h no ar): tela cheia, barrinhas de progresso
 * em cima, cada foto 5 s, toque à direita = próxima, à esquerda = anterior (na primeira, recomeça),
 * segurar = pausa (soltar continua de onde parou, sem pular).
 * A barra anda pelo driver nativo (fora do JavaScript): lisa mesmo com o app ocupado.
 * Cliente: "Denunciar" e a visualização contada uma vez por aparelho depois de 1 s na tela.
 * Dono (`dono`): o total de visualizações embaixo, no centro (excluir fica na lista do dono).
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RodapeSeguro } from './RodapeSeguro.js';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as api from '../lib/api.js';
import { urlDaImagem } from '../logica/lojas.js';
import {
  MOTIVOS_DENUNCIA,
  SEGURAR_PARA_PAUSAR_MS,
  TEMPO_PARA_CONTAR_MS,
  TEMPO_POR_FOTO_MS,
  aoVoltar,
  contarVisualizacao,
  proximaFoto,
  tempoDesde,
  textoVisualizacoes,
} from '../logica/agora.js';
import { useCobrirTela } from '../estado/Cobertura.js';
import { useEstilos, useTema } from '../tema/tema.js';

const BRANCO = '#FFFFFF';
const FUNDO = '#000000';

/**
 * @param {{ aberto: boolean, fotos: Array<{ id: number, imagemUrl: string, criadoEm: string, visualizacoes?: number }>,
 *   loja: { nome: string }, aoFechar: () => void, inicial?: number, dono?: boolean, aoOcultar?: () => void }} props
 */
export function VisualizadorAgora(props) {
  useCobrirTela(props.aberto); // o carrossel de anúncios por baixo não gira nem conta exibição
  // Montado do zero a cada abertura: começa na foto pedida, sem mostrar a da vez anterior.
  return props.aberto && props.fotos?.length ? <Tela {...props} /> : null;
}

function Tela({ aberto, fotos, loja, aoFechar, inicial = 0, dono = false, aoOcultar }) {
  const [indice, setIndice] = useState(() => Math.min(Math.max(0, inicial), fotos.length - 1));
  const [pausado, setPausado] = useState(false);
  const [denunciando, setDenunciando] = useState(false);
  const [carregadaId, setCarregadaId] = useState(null);
  const [recomecos, setRecomecos] = useState(0); // voltar na primeira foto recomeça a barra
  const progresso = useRef(new Animated.Value(0)).current;
  // Quanto falta da foto da tela (o tempo é contado aqui; a barra só desenha).
  const relogio = useRef({ id: null, restante: TEMPO_POR_FOTO_MS });
  const foto = fotos[indice];
  const carregada = Boolean(foto) && carregadaId === foto.id;

  // As fotos já carregadas: sem rodinha ao passar de uma para outra.
  useEffect(() => {
    const urls = fotos.map((f) => urlDaImagem(f.imagemUrl, api.BASE)).filter(Boolean);
    if (urls.length) Image.prefetch(urls, 'memory-disk').catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Lista mudou (foto apagada): não aponta para fora.
  useEffect(() => {
    if (aberto && fotos && indice >= fotos.length) {
      if (fotos.length) setIndice(fotos.length - 1);
      else aoFechar();
    }
  }, [aberto, fotos, indice, aoFechar]);

  const avancarRef = useRef(() => {});
  avancarRef.current = () => {
    const prox = proximaFoto(indice, fotos?.length ?? 0);
    if (prox === null) aoFechar();
    else setIndice(prox);
  };

  // Relógio da foto: só anda com a imagem carregada, sem pausa e sem o diálogo da denúncia.
  const rodando = Boolean(aberto && foto && carregada && !pausado && !denunciando);
  const fotoId = foto?.id ?? null;
  useEffect(() => {
    if (fotoId === null) return undefined;
    if (relogio.current.id !== fotoId) {
      relogio.current = { id: fotoId, restante: TEMPO_POR_FOTO_MS };
      progresso.setValue(0);
    }
    if (!rodando) return undefined;
    const atual = relogio.current;
    const base = atual.restante;
    const inicio = Date.now();
    progresso.setValue(1 - base / TEMPO_POR_FOTO_MS);
    const animacao = Animated.timing(progresso, { toValue: 1, duration: base, easing: Easing.linear, useNativeDriver: true });
    animacao.start(({ finished }) => {
      if (finished) avancarRef.current();
    });
    return () => {
      animacao.stop();
      atual.restante = Math.max(0, base - (Date.now() - inicio));
    };
  }, [fotoId, rodando, progresso, recomecos]);

  const voltar = () => {
    const { indice: anterior, recomecar } = aoVoltar(indice);
    if (!recomecar) return setIndice(anterior);
    relogio.current = { id: null, restante: TEMPO_POR_FOTO_MS };
    setRecomecos((n) => n + 1);
  };
  // Segurar = pausa; o `onLongPress` (vazio) faz o soltar depois de segurar não contar como toque.
  const toque = {
    onPressIn: () => setPausado(true),
    onPressOut: () => setPausado(false),
    onLongPress: () => {},
    delayLongPress: SEGURAR_PARA_PAUSAR_MS,
  };

  // Cliente: 1 s na tela com a imagem carregada = vista (uma vez por aparelho; o dono não conta).
  useEffect(() => {
    if (dono || !aberto || !carregada || fotoId === null) return undefined;
    const timer = setTimeout(() => contarVisualizacao(fotoId, { enviar: api.contarVisualizacaoAgora }), TEMPO_PARA_CONTAR_MS);
    return () => clearTimeout(timer);
  }, [dono, aberto, carregada, fotoId]);

  if (!foto) return null;
  const marcarCarregada = () => setCarregadaId(foto.id);

  return (
    <Modal visible animationType="fade" onRequestClose={aoFechar} statusBarTranslucent>
      <View style={estilos.tela}>
        <Image
          source={{ uri: urlDaImagem(foto.imagemUrl, api.BASE) }}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={0}
          onLoad={marcarCarregada}
          onError={marcarCarregada}
          accessibilityLabel={`Foto do Agora de ${loja?.nome ?? 'a loja'}`}
        />
        {!carregada ? <ActivityIndicator style={estilos.carregando} color={BRANCO} size="large" /> : null}
        {/* Toques: esquerda volta, direita avança; segurar pausa e soltar continua. */}
        <View style={estilos.toques}>
          <Pressable style={estilos.metade} onPress={voltar} {...toque} accessibilityLabel="Foto anterior" />
          <Pressable style={estilos.metade} onPress={() => avancarRef.current()} {...toque} accessibilityLabel="Próxima foto" />
        </View>
        <SafeAreaView style={estilos.topo} edges={['top']} pointerEvents="box-none">
          <View style={estilos.barras}>
            {fotos.map((f, i) => (
              <View key={f.id} style={estilos.barraFundo}>
                {i < indice ? <View style={estilos.barra} /> : null}
                {i === indice ? <Animated.View style={[estilos.barra, estilos.barraAtual, { transform: [{ scaleX: progresso }] }]} /> : null}
              </View>
            ))}
          </View>
          <View style={estilos.cabeca}>
            <View style={estilos.flex}>
              <Text style={estilos.loja} numberOfLines={1}>
                {loja?.nome ?? ''}
              </Text>
              <Text style={estilos.quando}>{tempoDesde(foto.criadoEm)}</Text>
            </View>
            <Pressable onPress={aoFechar} accessibilityRole="button" accessibilityLabel="Fechar" hitSlop={12} style={estilos.botaoIcone}>
              <Ionicons name="close" size={30} color={BRANCO} />
            </Pressable>
          </View>
        </SafeAreaView>
        <SafeAreaView style={estilos.rodape} edges={['bottom']} pointerEvents="box-none">
          {dono ? (
            <View style={estilos.acao} accessible accessibilityLabel={textoVisualizacoes(foto.visualizacoes)}>
              <Ionicons name="eye-outline" size={20} color={BRANCO} />
              <Text style={estilos.acaoTexto}>{foto.visualizacoes ?? 0}</Text>
            </View>
          ) : (
            <View style={estilos.acoes}>
              <Pressable onPress={() => setDenunciando(true)} accessibilityRole="button" style={estilos.acao}>
                <Ionicons name="flag-outline" size={20} color={BRANCO} />
                <Text style={estilos.acaoTexto}>Denunciar</Text>
              </Pressable>
              {aoOcultar ? (
                <Pressable
                  onPress={aoOcultar}
                  accessibilityRole="button"
                  accessibilityLabel={`Ocultar o Agora de ${loja?.nome ?? 'esta loja'}`}
                  style={estilos.acao}
                >
                  <Ionicons name="eye-off-outline" size={20} color={BRANCO} />
                  <Text style={estilos.acaoTexto}>Ocultar</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </SafeAreaView>
        {denunciando ? <Denuncia foto={foto} aoFechar={() => setDenunciando(false)} /> : null}
      </View>
    </Modal>
  );
}

/** Denúncia: o motivo (obrigatório) e um texto opcional. Fecha em "Cancelar" ou tocando fora da caixa. */
function Denuncia({ foto, aoFechar }) {
  const d = useEstilos(criarEstilosDenuncia);
  const tema = useTema();
  const [motivo, setMotivo] = useState(null);
  const [detalhe, setDetalhe] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [enviada, setEnviada] = useState(false);

  async function enviar() {
    if (!motivo) return setErro('Escolha o motivo.');
    setEnviando(true);
    setErro('');
    try {
      await api.denunciarAgora(foto.id, { motivo, detalhe: detalhe.trim() || null });
      setEnviada(true);
    } catch (err) {
      setErro(err?.status === 404 ? 'Esta foto já saiu do ar.' : err?.status ? err.message : 'Sem conexão. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <View style={d.denunciaFundo}>
      {/* Toque na parte escura, fora da caixa, fecha (como o "Cancelar"); a caixa fica por cima. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={aoFechar} accessibilityRole="button" accessibilityLabel="Fechar a denúncia" />
      <RodapeSeguro style={d.denuncia} accessibilityViewIsModal>
        {enviada ? (
          <>
            <Text style={d.denunciaTitulo}>Denúncia enviada</Text>
            <Text style={d.denunciaTexto}>Obrigado. A equipe do Taaki vai conferir esta foto. Não guardamos quem denunciou.</Text>
            <Pressable onPress={aoFechar} style={[d.denunciaBotao, d.denunciaPrincipal]} accessibilityRole="button">
              <Text style={d.denunciaPrincipalTexto}>Fechar</Text>
            </Pressable>
          </>
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
            <Text style={d.denunciaTitulo}>Denunciar esta foto</Text>
            <Text style={d.denunciaTexto}>Por que esta foto não deveria estar no app?</Text>
            {MOTIVOS_DENUNCIA.map((m) => (
              <Pressable
                key={m.id}
                onPress={() => {
                  setMotivo(m.id);
                  setErro('');
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: motivo === m.id }}
                style={[d.opcao, motivo === m.id && d.opcaoMarcada]}
              >
                <Ionicons name={motivo === m.id ? 'radio-button-on' : 'radio-button-off'} size={20} color={tema.cores.texto} />
                <Text style={d.opcaoTexto}>{m.nome}</Text>
              </Pressable>
            ))}
            <TextInput
              value={detalhe}
              onChangeText={setDetalhe}
              placeholder="Conte mais (opcional)"
              placeholderTextColor={tema.cores.textoSuave}
              maxLength={300}
              multiline
              style={d.detalhe}
              accessibilityLabel="Detalhe da denúncia (opcional)"
            />
            {erro ? <Text style={d.erro}>{erro}</Text> : null}
            <Pressable onPress={enviar} disabled={enviando} style={[d.denunciaBotao, d.denunciaPrincipal, enviando && { opacity: 0.6 }]} accessibilityRole="button">
              <Text style={d.denunciaPrincipalTexto}>{enviando ? 'Enviando…' : 'Enviar denúncia'}</Text>
            </Pressable>
            <Pressable onPress={aoFechar} style={d.denunciaBotao} accessibilityRole="button">
              <Text style={d.denunciaSecundarioTexto}>Cancelar</Text>
            </Pressable>
          </ScrollView>
        )}
      </RodapeSeguro>
    </View>
  );
}

const estilos = StyleSheet.create({
  tela: { flex: 1, backgroundColor: FUNDO },
  flex: { flex: 1 },
  carregando: { position: 'absolute', top: '50%', alignSelf: 'center' },
  toques: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  metade: { flex: 1 },
  topo: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 8 },
  barras: { flexDirection: 'row', gap: 4, marginTop: 8 },
  barraFundo: { flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.35)', overflow: 'hidden' },
  barra: { position: 'absolute', top: 0, left: 0, bottom: 0, width: '100%', backgroundColor: BRANCO },
  // Cresce da esquerda: escala horizontal a partir da borda esquerda (anima no driver nativo).
  barraAtual: { transformOrigin: 'left' },
  cabeca: { flexDirection: 'row', alignItems: 'center', marginTop: 10, gap: 8 },
  loja: { color: BRANCO, fontSize: 16, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  quando: { color: BRANCO, opacity: 0.85, fontSize: 13, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  botaoIcone: { padding: 4, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  rodape: { position: 'absolute', bottom: 0, left: 0, right: 0, alignItems: 'center', paddingBottom: 12 },
  acoes: { flexDirection: 'row', gap: 12 },
  acao: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  acaoTexto: { color: BRANCO, fontSize: 15, fontWeight: '600' },
});

const criarEstilosDenuncia = (t) =>
  StyleSheet.create({
    denunciaFundo: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
    denuncia: { backgroundColor: t.cores.superficie, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: t.espaco.lg, maxHeight: '85%' },
    denunciaTitulo: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    denunciaTexto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, lineHeight: 21 },
    opcao: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 12, borderRadius: t.raio.pequeno, borderWidth: 1, borderColor: t.cores.borda },
    opcaoMarcada: { borderColor: t.cores.texto, backgroundColor: t.cores.fundo },
    opcaoTexto: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto },
    detalhe: { minHeight: 70, borderWidth: 1, borderColor: t.cores.borda, borderRadius: t.raio.pequeno, padding: 10, fontSize: t.fontes.tamanho.normal, color: t.cores.texto, textAlignVertical: 'top' },
    erro: { color: t.cores.erro, fontSize: t.fontes.tamanho.pequeno },
    denunciaBotao: { minHeight: 48, borderRadius: t.raio.normal, alignItems: 'center', justifyContent: 'center' },
    denunciaPrincipal: { backgroundColor: t.cores.acao, marginTop: 4 },
    denunciaPrincipalTexto: { color: t.cores.textoAcao, fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte },
    denunciaSecundarioTexto: { color: t.cores.acaoTexto, fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.medio },
  });
