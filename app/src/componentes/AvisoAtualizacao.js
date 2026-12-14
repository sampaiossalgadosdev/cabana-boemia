import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { TEXTO_OBRIGATORIA, TEXTO_OPCIONAL, TITULO_OBRIGATORIA, TITULO_OPCIONAL } from '@restaurante/shared/atualizacao';
import { useAtualizacao } from '../estado/Atualizacao.js';
import { useCobrirTela } from '../estado/Cobertura.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { Botao } from './basicos.js';
import { TextoErro } from './formulario.js';
import { MarcaTaaki } from './MarcaTaaki.js';

const nomeDaLoja = (plataforma) => (plataforma === 'ios' ? 'App Store' : 'Play Store');

/**
 * Controle de atualizações (estado/Atualizacao.js), por cima de tudo, só depois da abertura
 * (`liberado`): o aviso opcional ("Atualizar agora" / "Mais tarde"; o voltar do Android vale como
 * "Mais tarde") ou a tela de bloqueio da obrigatória (só "Atualizar agora"; o voltar não fecha).
 * Título e texto são fixos; a mensagem do painel do ADMIN vem embaixo, como complemento.
 */
export function AvisoAtualizacao({ liberado }) {
  const { tela, config, plataforma, maisTarde, atualizarAgora } = useAtualizacao();
  const visivel = liberado && (tela === 'OPCIONAL' || tela === 'OBRIGATORIA');
  useCobrirTela(visivel);
  if (!visivel) return null;
  return tela === 'OBRIGATORIA' ? (
    <Bloqueio mensagem={config?.mensagem} plataforma={plataforma} atualizarAgora={atualizarAgora} />
  ) : (
    <Opcional mensagem={config?.mensagem} plataforma={plataforma} atualizarAgora={atualizarAgora} maisTarde={maisTarde} />
  );
}

function useAbrirLoja(plataforma, atualizarAgora) {
  const [abrindo, setAbrindo] = useState(false);
  const [erro, setErro] = useState('');
  const abrir = async () => {
    setAbrindo(true);
    setErro('');
    const abriu = await atualizarAgora();
    setAbrindo(false);
    if (!abriu) setErro(`Não foi possível abrir a loja. Procure "Taaki Delivery" na ${nomeDaLoja(plataforma)}.`);
  };
  return { abrindo, erro, abrir };
}

function Opcional({ mensagem, plataforma, atualizarAgora, maisTarde }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { abrindo, erro, abrir } = useAbrirLoja(plataforma, atualizarAgora);
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={maisTarde}>
      <View style={s.fundo}>
        <View style={s.cartao} accessibilityViewIsModal>
          <View style={s.icone}>
            <Ionicons name="arrow-up-circle" size={32} color={tema.cores.textoAcao} />
          </View>
          <Text style={s.titulo} accessibilityRole="header">
            {TITULO_OPCIONAL}
          </Text>
          <Text style={s.texto}>{TEXTO_OPCIONAL}</Text>
          {mensagem ? <Text style={s.mensagem}>{mensagem}</Text> : null}
          <TextoErro>{erro}</TextoErro>
          <Botao titulo="Atualizar agora" onPress={abrir} carregando={abrindo} bloco estilo={{ marginTop: 18 }} />
          <Botao titulo="Mais tarde" variante="texto" onPress={maisTarde} desabilitado={abrindo} bloco estilo={{ marginTop: 4 }} />
        </View>
      </View>
    </Modal>
  );
}

function Bloqueio({ mensagem, plataforma, atualizarAgora }) {
  const s = useEstilos(criarEstilos);
  const { top, bottom } = useSafeAreaInsets();
  const { abrindo, erro, abrir } = useAbrirLoja(plataforma, atualizarAgora);
  return (
    <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <ScrollView style={s.tela} contentContainerStyle={[s.conteudo, { paddingTop: top + 48, paddingBottom: bottom + 24 }]}>
        <MarcaTaaki tamanho={88} estilo={s.marca} />
        <Text style={[s.titulo, s.tituloGrande]} accessibilityRole="header">
          {TITULO_OBRIGATORIA}
        </Text>
        <Text style={s.texto}>{TEXTO_OBRIGATORIA}</Text>
        {mensagem ? <Text style={s.mensagem}>{mensagem}</Text> : null}
        <TextoErro>{erro}</TextoErro>
        <Botao titulo="Atualizar agora" onPress={abrir} carregando={abrindo} bloco estilo={{ marginTop: 28 }} />
      </ScrollView>
    </Modal>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    fundo: { flex: 1, backgroundColor: 'rgba(10, 20, 40, 0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
    cartao: { width: '100%', maxWidth: 420, backgroundColor: t.cores.superficie, borderRadius: t.raio.normal, padding: 20 },
    icone: {
      alignSelf: 'center',
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: t.cores.acao,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 12,
    },
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    conteudo: { flexGrow: 1, paddingHorizontal: 24, justifyContent: 'center' },
    marca: { alignSelf: 'center', marginBottom: 24 },
    titulo: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, textAlign: 'center' },
    tituloGrande: { fontSize: t.fontes.tamanho.titulo },
    texto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, textAlign: 'center', marginTop: 8, lineHeight: 21 },
    mensagem: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, textAlign: 'center', marginTop: 12, lineHeight: 21 },
  });
