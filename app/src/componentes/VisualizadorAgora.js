/**
 * Visualizador do Agora (as fotos que a loja posta, 24 h no ar): tela cheia, barrinhas de progresso
 * em cima, cada foto 5 s, toque à direita = próxima, à esquerda = anterior, segurar = pausa.
 * Cliente: "Denunciar" (motivo e texto opcional; não guarda quem denunciou). Dono: "Apagar".
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RodapeSeguro } from './RodapeSeguro.js';
import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as api from '../lib/api.js';
import { urlDaImagem } from '../logica/lojas.js';
import { MOTIVOS_DENUNCIA, TEMPO_POR_FOTO_MS, fotoAnterior, proximaFoto, tempoDesde } from '../logica/agora.js';
import { useCobrirTela } from '../estado/Cobertura.js';
import { useEstilos, useTema } from '../tema/tema.js';

const BRANCO = '#FFFFFF';
const FUNDO = '#000000';

/**
 * @param {{ aberto: boolean, fotos: Array<{ id: number, imagemUrl: string, criadoEm: string }>, loja: { nome: string },
 *   aoFechar: () => void, aoApagar?: (foto) => Promise<void> }} props  `aoApagar` = modo do dono (sem denúncia)
 */
export function VisualizadorAgora({ aberto, fotos, loja, aoFechar, aoApagar }) {
  const [indice, setIndice] = useState(0);
  const [pausado, setPausado] = useState(false);
  const [denunciando, setDenunciando] = useState(false);
  const [carregada, setCarregada] = useState(false);
  const inicio = useRef(0);
  const restante = useRef(TEMPO_POR_FOTO_MS);
  const [progresso, setProgresso] = useState(0);
  useCobrirTela(aberto); // o carrossel de anúncios por baixo não gira nem conta exibição
  const foto = fotos?.[indice];

  useEffect(() => {
    if (aberto) {
      setIndice(0);
      setDenunciando(false);
    }
  }, [aberto]);
  useEffect(() => {
    restante.current = TEMPO_POR_FOTO_MS;
    setProgresso(0);
    setCarregada(false);
  }, [indice, aberto]);
  // Lista mudou (foto apagada): não aponta para fora.
  useEffect(() => {
    if (aberto && fotos && indice >= fotos.length) {
      if (fotos.length) setIndice(fotos.length - 1);
      else aoFechar();
    }
  }, [aberto, fotos, indice, aoFechar]);

  const avancar = useCallback(() => {
    const prox = proximaFoto(indice, fotos?.length ?? 0);
    if (prox === null) aoFechar();
    else setIndice(prox);
  }, [indice, fotos, aoFechar]);

  // Relógio da foto: só anda com a imagem carregada, sem pausa e sem o diálogo da denúncia.
  useEffect(() => {
    if (!aberto || !foto || pausado || denunciando || !carregada) return undefined;
    inicio.current = Date.now();
    const base = restante.current;
    const timer = setInterval(() => {
      const passou = Date.now() - inicio.current;
      const falta = base - passou;
      restante.current = Math.max(0, falta);
      setProgresso(1 - restante.current / TEMPO_POR_FOTO_MS);
      if (falta <= 0) {
        clearInterval(timer);
        avancar();
      }
    }, 100);
    return () => clearInterval(timer);
  }, [aberto, foto, pausado, denunciando, carregada, avancar]);

  if (!aberto || !foto) return null;

  const apagar = () =>
    Alert.alert('Apagar esta foto?', 'Ela sai do Agora na hora.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Apagar',
        style: 'destructive',
        onPress: () => aoApagar(foto).catch((err) => Alert.alert('Não foi possível apagar', err?.message ?? 'Tente de novo.')),
      },
    ]);

  return (
    <Modal visible animationType="fade" onRequestClose={aoFechar} statusBarTranslucent>
      <View style={estilos.tela}>
        <Image
          source={{ uri: urlDaImagem(foto.imagemUrl, api.BASE) }}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          cachePolicy="memory-disk"
          onLoad={() => setCarregada(true)}
          onError={() => setCarregada(true)}
          accessibilityLabel={`Foto do Agora de ${loja?.nome ?? 'a loja'}`}
        />
        {!carregada ? <ActivityIndicator style={estilos.carregando} color={BRANCO} size="large" /> : null}
        {/* Toques: esquerda volta, direita avança, segurar pausa. */}
        <View style={estilos.toques}>
          <Pressable style={estilos.metade} onPress={() => setIndice(fotoAnterior(indice))} onPressIn={() => setPausado(true)} onPressOut={() => setPausado(false)} accessibilityLabel="Foto anterior" />
          <Pressable style={estilos.metade} onPress={avancar} onPressIn={() => setPausado(true)} onPressOut={() => setPausado(false)} accessibilityLabel="Próxima foto" />
        </View>
        <SafeAreaView style={estilos.topo} edges={['top']} pointerEvents="box-none">
          <View style={estilos.barras}>
            {fotos.map((f, i) => (
              <View key={f.id} style={estilos.barraFundo}>
                <View style={[estilos.barra, { width: `${i < indice ? 100 : i === indice ? Math.round(progresso * 100) : 0}%` }]} />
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
          {aoApagar ? (
            <Pressable onPress={apagar} accessibilityRole="button" style={estilos.acao}>
              <Ionicons name="trash-outline" size={20} color={BRANCO} />
              <Text style={estilos.acaoTexto}>Apagar</Text>
            </Pressable>
          ) : (
            <Pressable onPress={() => setDenunciando(true)} accessibilityRole="button" style={estilos.acao}>
              <Ionicons name="flag-outline" size={20} color={BRANCO} />
              <Text style={estilos.acaoTexto}>Denunciar</Text>
            </Pressable>
          )}
        </SafeAreaView>
        {denunciando ? <Denuncia foto={foto} aoFechar={() => setDenunciando(false)} /> : null}
      </View>
    </Modal>
  );
}

/** Denúncia: o motivo (obrigatório) e um texto opcional. */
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
  toques: { ...StyleSheet.absoluteFillObject, flexDirection: 'row' },
  metade: { flex: 1 },
  topo: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 8 },
  barras: { flexDirection: 'row', gap: 4, marginTop: 8 },
  barraFundo: { flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.35)', overflow: 'hidden' },
  barra: { height: 3, backgroundColor: BRANCO },
  cabeca: { flexDirection: 'row', alignItems: 'center', marginTop: 10, gap: 8 },
  loja: { color: BRANCO, fontSize: 16, fontWeight: '700', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  quando: { color: BRANCO, opacity: 0.85, fontSize: 13, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  botaoIcone: { padding: 4, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  rodape: { position: 'absolute', bottom: 0, left: 0, right: 0, alignItems: 'center', paddingBottom: 12 },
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
    denunciaFundo: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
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
