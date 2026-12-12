import { useEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Botao } from './basicos.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { useCobrirTela } from '../estado/Cobertura.js';
import { situacaoDaPermissao } from '../lib/notificacoes.js';
import { TEXTO_CONVITE, aposAgoraNao, aposPermitir, deveConvidar, gravarConvite, lerConvite } from '../logica/convitePush.js';

/**
 * Depois do pedido enviado (qualquer loja), o convite do app antes da pergunta do sistema:
 * "Permitir" chama a pergunta do sistema (`aoPermitir`); "Agora não" guarda a recusa (pergunta de
 * novo só depois do próximo pedido, no máximo mais uma vez). Com a permissão já dada, não mostra
 * nada e só registra o aparelho. `pronto`: o anúncio em tela cheia já terminou (não brigam).
 */
export function ConviteNotificacoes({ pedidoId, pronto, aoPermitir }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const [visivel, setVisivel] = useState(false);
  const estado = useRef(null);
  const permitir = useRef(aoPermitir);
  permitir.current = aoPermitir;
  useCobrirTela(visivel);

  useEffect(() => {
    if (!pronto || pedidoId == null) return undefined;
    let vivo = true;
    (async () => {
      const permissao = await situacaoDaPermissao();
      if (!vivo || !permissao) return;
      if (permissao.status === 'granted') {
        permitir.current?.(); // já permitido: só registra o aparelho (o sistema não pergunta)
        return;
      }
      estado.current = await lerConvite();
      if (vivo && deveConvidar(estado.current, permissao, pedidoId)) setVisivel(true);
    })();
    return () => {
      vivo = false;
    };
  }, [pronto, pedidoId]);

  const responder = async (sim) => {
    setVisivel(false);
    const atual = estado.current ?? (await lerConvite());
    await gravarConvite(sim ? aposPermitir(atual, pedidoId) : aposAgoraNao(atual, pedidoId)).catch(() => {});
    if (sim) permitir.current?.();
  };

  return (
    <Modal visible={visivel} transparent animationType="fade" statusBarTranslucent onRequestClose={() => responder(false)}>
      <View style={s.fundo}>
        <View style={s.cartao} accessibilityViewIsModal>
          <View style={s.icone}>
            <Ionicons name="notifications" size={30} color={tema.cores.textoAcao} />
          </View>
          <Text style={s.titulo} accessibilityRole="header">
            {TEXTO_CONVITE.titulo}
          </Text>
          <Text style={s.texto}>{TEXTO_CONVITE.texto}</Text>
          <Botao titulo={TEXTO_CONVITE.permitir} onPress={() => responder(true)} bloco estilo={{ marginTop: 18 }} />
          <Botao titulo={TEXTO_CONVITE.agoraNao} variante="texto" onPress={() => responder(false)} bloco estilo={{ marginTop: 4 }} />
        </View>
      </View>
    </Modal>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    fundo: { flex: 1, backgroundColor: 'rgba(10, 20, 40, 0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
    cartao: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: t.cores.superficie,
      borderRadius: t.raio.normal,
      padding: 20,
      alignItems: 'stretch',
    },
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
    titulo: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, textAlign: 'center' },
    texto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  });
