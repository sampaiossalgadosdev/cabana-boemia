/**
 * Alarme do pedido refeito (Etapa 3 dos entregadores): tela cheia, cor forte e vibração, só no
 * celular do entregador dele (a API manda na sala dele e o push só para os aparelhos dele). O som
 * é o do canal de alarme da notificação. A vibração para sozinha depois de 5 s; a tela fica até
 * o entregador tocar em "Vou buscar".
 */
import { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEstilos, useTema } from '../tema/tema.js';

const PADRAO_VIBRACAO = [0, 700, 300, 700, 300, 700];
/** A vibração repete o padrão só até aqui (a tela continua aberta). */
export const VIBRACAO_REFACAO_MS = 5000;

export function AlarmeRefacao({ alarme, aoFechar }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const aberto = Boolean(alarme);

  useEffect(() => {
    if (!aberto) return undefined;
    const parar = () => {
      try {
        Vibration.cancel();
      } catch {
        // nada
      }
    };
    try {
      Vibration.vibrate(PADRAO_VIBRACAO, true);
    } catch {
      // aparelho sem vibração
    }
    const temporizador = setTimeout(parar, VIBRACAO_REFACAO_MS);
    return () => {
      clearTimeout(temporizador);
      parar();
    };
  }, [aberto]);

  return (
    <Modal visible={aberto} animationType="fade" onRequestClose={aoFechar} statusBarTranslucent>
      <View style={s.tela} accessibilityRole="alert" accessibilityLiveRegion="assertive">
        <Ionicons name="alarm" size={96} color={tema.cores.textoInverso} />
        <Text style={s.titulo}>SEU PEDIDO REFEITO ESTÁ PRONTO</Text>
        <Text style={s.texto}>
          Buscar na loja {alarme?.loja ?? ''}
          {alarme?.numeroDia ? ` · pedido nº ${alarme.numeroDia}` : ''}
        </Text>
        <Pressable onPress={aoFechar} accessibilityRole="button" style={({ pressed }) => [s.botao, pressed && s.pressionado]}>
          <Text style={s.botaoTexto}>Vou buscar</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: t.espaco.lg,
      padding: t.espaco.xl,
      backgroundColor: t.cores.erro,
    },
    titulo: { color: t.cores.textoInverso, fontSize: 32, fontWeight: t.fontes.peso.pesado, textAlign: 'center', lineHeight: 40 },
    texto: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.forte, textAlign: 'center' },
    botao: {
      minHeight: 64,
      minWidth: 240,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: t.raio.normal,
      backgroundColor: t.cores.textoInverso,
      marginTop: t.espaco.lg,
    },
    botaoTexto: { color: t.cores.erro, fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado },
    pressionado: { opacity: 0.85 },
  });
