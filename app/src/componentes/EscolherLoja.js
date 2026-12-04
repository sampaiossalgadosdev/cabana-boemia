/**
 * "Em qual loja?" do ADMIN no app (como no PDV): a lista de todas as lojas, com busca; a escolha
 * fica guardada na sessão e vai no X-Loja de toda chamada da área da loja.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as api from '../lib/api.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { useParceiro } from '../estado/Parceiro.js';
import { lojasParaEscolher, situacaoParaAdmin } from '../logica/areaLoja.js';
import { MarcaTaaki } from './MarcaTaaki.js';
import { LogoLoja } from './Loja.js';
import { TextoErro } from './formulario.js';
import { Botao } from './basicos.js';

export function EscolherLoja() {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { chamar, escolherLoja, sair } = useParceiro();
  const [lojas, setLojas] = useState(null);
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const r = await chamar((t) => api.listarLojasDaPlataforma(t));
      setLojas(r.lojas);
    } catch (err) {
      setErro(err?.status ? err.message : 'Sem conexão. Confira a internet e tente de novo.');
    }
  }, [chamar]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const confirmarSair = () =>
    Alert.alert('Sair da área da loja?', 'Para voltar, entre de novo com o seu e-mail e senha.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive', onPress: sair },
    ]);

  return (
    <SafeAreaView style={s.tela} edges={['top', 'bottom']}>
      <View style={s.topo}>
        <MarcaTaaki tamanho={40} />
        <View style={s.topoTextos}>
          <Text style={s.topoTitulo}>Em qual loja?</Text>
          <Text style={s.topoSub}>Administrador da plataforma</Text>
        </View>
        <Pressable onPress={confirmarSair} accessibilityRole="button" accessibilityLabel="Sair" hitSlop={8} style={s.sair}>
          <Ionicons name="log-out-outline" size={24} color={tema.cores.textoInverso} />
        </Pressable>
      </View>
      <View style={s.busca}>
        <Ionicons name="search" size={18} color={tema.cores.textoSuave} />
        <TextInput
          value={busca}
          onChangeText={setBusca}
          placeholder="Buscar loja"
          placeholderTextColor={tema.cores.textoSuave}
          style={s.buscaCampo}
          autoCorrect={false}
          accessibilityLabel="Buscar loja"
        />
      </View>
      {erro ? (
        <View style={s.erro}>
          <TextoErro>{erro}</TextoErro>
          <Botao titulo="Tentar de novo" onPress={carregar} variante="secundario" />
        </View>
      ) : null}
      <FlatList
        data={lojasParaEscolher(lojas, busca)}
        keyExtractor={(l) => l.slug}
        contentContainerStyle={s.lista}
        ListEmptyComponent={lojas ? <Text style={s.vazio}>Nenhuma loja encontrada.</Text> : <Text style={s.vazio}>Carregando…</Text>}
        renderItem={({ item }) => {
          const situacao = situacaoParaAdmin(item);
          return (
            <Pressable
              onPress={() => escolherLoja(item)}
              accessibilityRole="button"
              accessibilityLabel={`Abrir ${item.nome}${situacao ? `, ${situacao}` : ''}`}
              style={({ pressed }) => [s.item, pressed && s.pressionado]}
            >
              <LogoLoja nome={item.nome} logoUrl={item.logoUrl} cor={item.corPrimaria} tamanho={44} />
              <View style={s.itemTextos}>
                <Text style={s.itemNome}>{item.nome}</Text>
                {situacao ? <Text style={s.itemSub}>{situacao}</Text> : null}
              </View>
              <Ionicons name="chevron-forward" size={20} color={tema.cores.textoSuave} />
            </Pressable>
          );
        }}
      />
    </SafeAreaView>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    topo: { flexDirection: 'row', alignItems: 'center', gap: t.espaco.md, paddingHorizontal: t.espaco.lg, paddingVertical: t.espaco.md, backgroundColor: t.cores.cabecalho },
    topoTextos: { flex: 1 },
    topoTitulo: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado },
    topoSub: { color: t.cores.textoInverso, opacity: 0.85, fontSize: t.fontes.tamanho.pequeno },
    sair: { padding: 6 },
    busca: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.espaco.sm,
      margin: t.espaco.lg,
      marginBottom: 0,
      paddingHorizontal: t.espaco.md,
      borderRadius: t.raio.pequeno,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    buscaCampo: { flex: 1, minHeight: 44, fontSize: t.fontes.tamanho.normal, color: t.cores.texto },
    erro: { paddingHorizontal: t.espaco.lg, gap: t.espaco.sm },
    lista: { padding: t.espaco.lg, gap: t.espaco.sm },
    vazio: { textAlign: 'center', color: t.cores.textoSuave, marginTop: t.espaco.lg },
    item: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.espaco.md,
      padding: t.espaco.md,
      borderRadius: t.raio.pequeno,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
      minHeight: 64,
    },
    pressionado: { opacity: 0.85 },
    itemTextos: { flex: 1 },
    itemNome: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    itemSub: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
  });
