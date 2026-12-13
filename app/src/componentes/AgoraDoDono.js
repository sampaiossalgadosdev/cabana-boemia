/**
 * Agora do dono, no Início da área da loja: a logo com o anel (com foto no ar) e o "+" no canto.
 * "+" → "Tirar foto" ou "Escolher da galeria" → a foto reduzida aparece numa prévia → "Postar".
 * Tocar na logo abre a lista do Agora (decisão do dono, 2026-12-13): uma foto por linha com as
 * visualizações e os três pontinhos ("Excluir"); tocar na linha abre a foto em tela cheia;
 * embaixo, "Adicionar novo Agora". Até 5 no ar, 24 h cada.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Linking, Modal, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RodapeSeguro } from './RodapeSeguro.js';
import { Image } from 'expo-image';
import * as api from '../lib/api.js';
import { urlDaImagem } from '../logica/lojas.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { useParceiro } from '../estado/Parceiro.js';
import { escolherFoto, reduzirFoto } from '../lib/fotoAgora.js';
import { TEXTO_CAMERA_NEGADA, TEXTO_GALERIA_NEGADA, mensagemAoPostar, textoDoLimite, textoPostado, textoSaiDoAr, textoVisualizacoes } from '../logica/agora.js';
import { LogoComAnel } from './LogoComAnel.js';
import { VisualizadorAgora } from './VisualizadorAgora.js';
import { Botao } from './basicos.js';
import { TextoErro } from './formulario.js';

/** No iOS a câmera/galeria não abre enquanto um Modal ainda está fechando: espera a animação. */
const depoisDeFechar = (fn) => setTimeout(fn, 400);

export function AgoraDoDono({ loja, tamanho = 88 }) {
  const s = useEstilos(criarEstilos);
  const { chamar } = useParceiro();
  const [fotos, setFotos] = useState([]);
  const [limite, setLimite] = useState(5);
  const [listando, setListando] = useState(false);
  const [atualizando, setAtualizando] = useState(false);
  const [vendo, setVendo] = useState(null); // índice da foto aberta em tela cheia (a partir da lista)
  const [menu, setMenu] = useState(null); // foto dos três pontinhos
  const [previa, setPrevia] = useState(null); // { uri, blob, bytes }
  const [preparando, setPreparando] = useState(false);
  const [postando, setPostando] = useState(false);
  const [erro, setErro] = useState('');
  const [escolhendo, setEscolhendo] = useState(false); // folha "Tirar foto / Escolher da galeria"

  const carregar = useCallback(async () => {
    try {
      const r = await chamar((t, l) => api.listarAgoraDaEquipe(t, l));
      setFotos(r.agora);
      setLimite(r.limite ?? 5);
    } catch {
      // sem rede: fica com o que tinha
    }
  }, [chamar]);
  useEffect(() => {
    carregar();
  }, [carregar, loja?.slug]);

  async function pegar(origem) {
    setErro('');
    try {
      const foto = await escolherFoto(origem);
      if (!foto) return;
      if (foto.negado) {
        Alert.alert(
          foto.negado === 'camera' ? 'Sem acesso à câmera' : 'Sem acesso às fotos',
          foto.negado === 'camera' ? TEXTO_CAMERA_NEGADA : TEXTO_GALERIA_NEGADA,
          [
            { text: 'Agora não', style: 'cancel' },
            ...(foto.negado === 'camera' ? [{ text: 'Escolher da galeria', onPress: () => pegar('galeria') }] : []),
            { text: 'Abrir configurações', onPress: () => Linking.openSettings() },
          ],
        );
        return;
      }
      setPreparando(true);
      setPrevia(await reduzirFoto(foto));
    } catch (err) {
      Alert.alert('Não foi possível usar a foto', err?.message ?? 'Tente de novo.');
    } finally {
      setPreparando(false);
    }
  }

  function aoTocarMais() {
    if (fotos.length >= limite) {
      Alert.alert('Agora cheio', `A loja já tem ${limite} fotos no ar. Exclua uma para postar outra.`, [
        { text: 'Ver as fotos', onPress: abrirLista },
        { text: 'OK', style: 'cancel' },
      ]);
      return;
    }
    setEscolhendo(true);
  }

  async function postar() {
    setPostando(true);
    setErro('');
    try {
      await chamar((t, l) => api.postarAgora(t, l, previa.blob));
      setPrevia(null);
      await carregar();
      Alert.alert('Foto no ar', 'Os clientes já veem o anel em volta da logo. Ela sai do ar em 24 horas.');
    } catch (err) {
      setErro(mensagemAoPostar(err));
    } finally {
      setPostando(false);
    }
  }

  function abrirLista() {
    setListando(true);
    carregar(); // as visualizações de agora
  }

  async function atualizar() {
    setAtualizando(true);
    await carregar();
    setAtualizando(false);
  }

  function adicionarNovo() {
    setListando(false);
    depoisDeFechar(aoTocarMais);
  }

  function excluir(foto) {
    setMenu(null);
    Alert.alert('Excluir este Agora?', 'A foto sai do app na hora.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Excluir',
        style: 'destructive',
        onPress: async () => {
          try {
            await chamar((t, l) => api.apagarAgora(t, l, foto.id));
          } catch (err) {
            // Já tinha saído do ar (404): some da lista do mesmo jeito.
            if (err?.status !== 404) Alert.alert('Não foi possível excluir', err?.status ? err.message : 'Sem conexão. Tente de novo.');
          }
          await carregar();
        },
      },
    ]);
  }

  return (
    <View style={s.centro}>
      <LogoComAnel
        nome={loja?.nome ?? ''}
        logoUrl={loja?.logoUrl}
        tamanho={tamanho}
        temAgora={fotos.length > 0}
        aoAbrir={abrirLista}
        abrirSempre
        rotuloAbrir="Ver e gerenciar o Agora da loja"
        mais={{ aoTocar: aoTocarMais }}
      />
      <Text style={s.legenda}>{preparando ? 'Preparando a foto…' : fotos.length ? `Agora: ${textoDoLimite(fotos.length, limite)}` : 'Toque no + para postar no Agora'}</Text>
      <Modal visible={listando} animationType="slide" onRequestClose={() => setListando(false)}>
        <SafeAreaView style={s.lista} edges={['top', 'bottom']}>
          <View style={s.listaTopo}>
            <View style={s.flex}>
              <Text style={s.listaTitulo}>Agora da loja</Text>
              <Text style={s.legenda}>{textoDoLimite(fotos.length, limite)}</Text>
            </View>
            <Pressable onPress={() => setListando(false)} accessibilityRole="button" accessibilityLabel="Fechar" hitSlop={12} style={s.botaoIcone}>
              <Ionicons name="close" size={28} color={s.icone.color} />
            </Pressable>
          </View>
          <FlatList
            data={fotos}
            keyExtractor={(f) => String(f.id)}
            refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} />}
            contentContainerStyle={fotos.length ? s.listaConteudo : s.listaVazia}
            ListEmptyComponent={
              <Text style={s.vazio}>Nenhuma foto no ar. Poste uma foto: ela fica 24 horas em volta da logo da loja.</Text>
            }
            renderItem={({ item, index }) => (
              <LinhaAgora foto={item} aoAbrir={() => setVendo(index)} aoMenu={() => setMenu(item)} />
            )}
          />
          <View style={s.listaRodape}>
            <Botao titulo="Adicionar novo Agora" onPress={adicionarNovo} bloco />
          </View>
          <VisualizadorAgora aberto={vendo !== null} fotos={fotos} loja={loja} inicial={vendo ?? 0} dono aoFechar={() => setVendo(null)} />
          <Modal visible={Boolean(menu)} transparent animationType="fade" onRequestClose={() => setMenu(null)}>
            <Pressable style={s.folhaFundo} onPress={() => setMenu(null)} accessibilityLabel="Fechar">
              <Pressable onPress={() => {}} accessibilityViewIsModal>
                <RodapeSeguro style={s.folha}>
                  <Pressable onPress={() => excluir(menu)} accessibilityRole="button" style={s.opcaoMenu}>
                    <Ionicons name="trash-outline" size={22} color={s.opcaoPerigo.color} />
                    <Text style={s.opcaoPerigo}>Excluir este Agora</Text>
                  </Pressable>
                  <Botao titulo="Cancelar" variante="texto" onPress={() => setMenu(null)} bloco />
                </RodapeSeguro>
              </Pressable>
            </Pressable>
          </Modal>
        </SafeAreaView>
      </Modal>
      <Modal visible={escolhendo} transparent animationType="fade" onRequestClose={() => setEscolhendo(false)}>
        <Pressable style={s.folhaFundo} onPress={() => setEscolhendo(false)} accessibilityLabel="Fechar">
          <Pressable onPress={() => {}} accessibilityViewIsModal>
            <RodapeSeguro style={s.folha}>
              <Text style={s.folhaTitulo}>Postar no Agora</Text>
              <Text style={s.folhaTexto}>A foto fica 24 horas no app, em volta da logo da loja.</Text>
              <Botao
                titulo="Tirar foto"
                onPress={() => {
                  setEscolhendo(false);
                  depoisDeFechar(() => pegar('camera'));
                }}
                bloco
              />
              <Botao
                titulo="Escolher da galeria"
                variante="secundario"
                onPress={() => {
                  setEscolhendo(false);
                  depoisDeFechar(() => pegar('galeria'));
                }}
                bloco
              />
              <Botao titulo="Cancelar" variante="texto" onPress={() => setEscolhendo(false)} bloco />
            </RodapeSeguro>
          </Pressable>
        </Pressable>
      </Modal>
      <Modal visible={Boolean(previa)} animationType="slide" onRequestClose={() => !postando && setPrevia(null)}>
        <SafeAreaView style={s.previa} edges={['top', 'bottom']}>
          <Text style={s.previaTitulo}>Postar no Agora</Text>
          {previa ? <Image source={{ uri: previa.uri }} style={s.previaImagem} contentFit="contain" accessibilityLabel="Prévia da foto" /> : null}
          <Text style={s.previaTexto}>Fica 24 horas no ar. Os clientes veem o anel na logo e podem denunciar foto imprópria.</Text>
          <TextoErro>{erro}</TextoErro>
          <View style={s.previaBotoes}>
            <Botao titulo="Postar" onPress={postar} carregando={postando} bloco />
            <Botao titulo="Cancelar" variante="texto" onPress={() => setPrevia(null)} desabilitado={postando} bloco />
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

/** Uma foto da lista do dono: miniatura, quando postou, quando sai do ar, visualizações e os três pontinhos. */
function LinhaAgora({ foto, aoAbrir, aoMenu }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  return (
    <View style={s.linha}>
      <Pressable onPress={aoAbrir} style={s.linhaAbrir} accessibilityRole="button" accessibilityLabel={`Ver a foto. ${textoPostado(foto.criadoEm)}. ${textoVisualizacoes(foto.visualizacoes)}`}>
        <Image source={{ uri: urlDaImagem(foto.imagemUrl, api.BASE) }} style={s.miniatura} contentFit="cover" cachePolicy="memory-disk" />
        <View style={s.flex}>
          <Text style={s.linhaTitulo}>{textoPostado(foto.criadoEm)}</Text>
          <Text style={s.legenda}>{textoSaiDoAr(foto.expiraEm)}</Text>
        </View>
        <View style={s.vistos} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name="eye-outline" size={18} color={tema.cores.textoSuave} />
          <Text style={s.vistosNumero}>{foto.visualizacoes ?? 0}</Text>
        </View>
      </Pressable>
      <Pressable onPress={aoMenu} accessibilityRole="button" accessibilityLabel="Mais opções desta foto" hitSlop={8} style={s.botaoIcone}>
        <Ionicons name="ellipsis-vertical" size={22} color={tema.cores.texto} />
      </Pressable>
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    centro: { alignItems: 'center', gap: t.espaco.sm },
    flex: { flex: 1 },
    icone: { color: t.cores.texto },
    botaoIcone: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    lista: { flex: 1, backgroundColor: t.cores.fundo },
    listaTopo: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.espaco.lg, paddingVertical: t.espaco.md, gap: t.espaco.sm },
    listaTitulo: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    listaConteudo: { paddingHorizontal: t.espaco.lg, gap: t.espaco.sm },
    listaVazia: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: t.espaco.lg },
    vazio: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, textAlign: 'center' },
    listaRodape: { padding: t.espaco.lg },
    linha: { flexDirection: 'row', alignItems: 'center', backgroundColor: t.cores.superficie, borderRadius: t.raio.normal, borderWidth: 1, borderColor: t.cores.borda, paddingLeft: t.espaco.sm },
    linhaAbrir: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.espaco.md, paddingVertical: t.espaco.sm },
    miniatura: { width: 54, height: 96, borderRadius: t.raio.pequeno, backgroundColor: t.cores.placeholder },
    linhaTitulo: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    vistos: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    opcaoMenu: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.espaco.sm, minHeight: 48 },
    opcaoPerigo: { color: t.cores.erro, fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte },
    vistosNumero: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    legenda: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    previa: { flex: 1, backgroundColor: t.cores.fundo, padding: t.espaco.lg, gap: t.espaco.md },
    previaTitulo: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, textAlign: 'center' },
    previaImagem: { flex: 1, borderRadius: t.raio.normal, backgroundColor: t.cores.placeholder },
    previaTexto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, textAlign: 'center' },
    previaBotoes: { gap: t.espaco.sm },
    folhaFundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
    folha: { backgroundColor: t.cores.superficie, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: t.espaco.lg, gap: t.espaco.sm },
    folhaTitulo: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    folhaTexto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, marginBottom: t.espaco.sm },
  });
