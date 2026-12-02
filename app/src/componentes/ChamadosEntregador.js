/**
 * Chamados do entregador do Taaki (Etapa 2): os pedidos que ele aceitou (com a loja, o cliente e
 * os botões "Ligar" e "WhatsApp") e os disponíveis, do mais antigo para o mais novo, com o
 * mais antigo pulsando. Quem pode ser aceito agora é decidido pela API (regra dos 10 minutos e
 * mesmo bairro); os outros aparecem desabilitados com o motivo.
 */
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEstilos, useTema } from '../tema/tema.js';
import { formatarPreco } from '../logica/dinheiro.js';
import {
  INTERVALO_RELOGIO_MS,
  contatosDoAceito,
  esperaAgora,
  mensagemDoChamado,
  seloDoCard,
  textoEspera,
  textoPagamento,
} from '../logica/chamados.js';

/** Relógio da tela (a espera muda sem recarregar). */
function useAgora() {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), INTERVALO_RELOGIO_MS);
    return () => clearInterval(t);
  }, []);
  return agora;
}

/** Borda que pulsa em volta do pedido mais antigo. */
function Pulsar({ ativo, estilo, children }) {
  const valor = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!ativo) return undefined;
    const laco = Animated.loop(
      Animated.sequence([
        Animated.timing(valor, { toValue: 1, duration: 700, useNativeDriver: false }),
        Animated.timing(valor, { toValue: 0, duration: 700, useNativeDriver: false }),
      ]),
    );
    laco.start();
    return () => laco.stop();
  }, [ativo, valor]);
  if (!ativo) return <View style={estilo}>{children}</View>;
  const borderWidth = valor.interpolate({ inputRange: [0, 1], outputRange: [2, 5] });
  return <Animated.View style={[estilo, { borderWidth }]}>{children}</Animated.View>;
}

export function ChamadosEntregador({ lista, online, aceitar, recusar }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const agora = useAgora();
  const [ocupado, setOcupado] = useState(null); // pedidoId em aceite/recusa
  const aceitos = lista?.aceitos ?? [];
  const chamados = lista?.chamados ?? [];

  async function tocarAceitar(c) {
    setOcupado(c.pedidoId);
    try {
      await aceitar(c.pedidoId);
    } catch (err) {
      Alert.alert('Não foi possível aceitar', mensagemDoChamado(err));
    } finally {
      setOcupado(null);
    }
  }

  function tocarRecusar(c) {
    Alert.alert('Recusar este pedido?', `${c.loja.nome} → ${c.bairroNome}. Recusas seguidas deixam você offline.`, [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Recusar',
        style: 'destructive',
        onPress: async () => {
          setOcupado(c.pedidoId);
          try {
            const r = await recusar(c.pedidoId);
            if (r?.ficouOffline) Alert.alert('Você ficou offline', r.entregador?.textoMotivo ?? 'Muitas recusas seguidas.');
          } catch (err) {
            Alert.alert('Não foi possível recusar', mensagemDoChamado(err));
          } finally {
            setOcupado(null);
          }
        },
      },
    ]);
  }

  return (
    <View style={s.blocos}>
      {aceitos.length > 0 && (
        <>
          <Text style={s.secao}>Seus pedidos</Text>
          {aceitos.map((a) => (
            <View key={a.pedidoId} style={[s.card, s.cardAceito]}>
              <Text style={s.etapa}>A caminho da loja</Text>
              <Text style={s.loja}>
                {a.loja.nome}
                {a.numeroDia ? ` · pedido nº ${a.numeroDia}` : ''}
              </Text>
              {a.loja.endereco ? <Text style={s.linha}>Buscar em: {a.loja.endereco}</Text> : null}
              <Text style={s.linhaForte}>Entregar para: {a.cliente.nome}</Text>
              {a.cliente.endereco ? <Text style={s.linha}>{a.cliente.endereco}</Text> : null}
              <Text style={s.linha}>Bairro: {a.bairroNome}</Text>
              <Text style={s.linhaForte}>{textoPagamento(a)}</Text>
              {!a.pagoOnline && !a.pagoAgora ? (
                <Text style={s.linha}>
                  Cobrar {formatarPreco(a.totalCentavos)}
                  {a.trocoParaCentavos ? ` · troco para ${formatarPreco(a.trocoParaCentavos)}` : ''}
                </Text>
              ) : null}
              {a.observacao ? <Text style={s.linha}>Obs.: {a.observacao}</Text> : null}
              <Text style={s.taxa}>Você recebe {formatarPreco(a.valorEntregadorCentavos)}</Text>
              <View style={s.contatos}>
                {contatosDoAceito(a).map((c) => (
                  <Pressable
                    key={c.chave}
                    onPress={() => Linking.openURL(c.link).catch(() => Alert.alert('Não foi possível abrir', c.link))}
                    accessibilityRole="button"
                    accessibilityLabel={`${c.rotulo} para ${c.quem.toLowerCase() === 'cliente' ? 'o cliente' : 'a loja'}`}
                    style={({ pressed }) => [s.contato, pressed && s.pressionado]}
                  >
                    <Ionicons name={c.icone} size={18} color={tema.cores.acaoTexto} />
                    <Text style={s.contatoTexto}>
                      {c.rotulo} · {c.quem}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ))}
        </>
      )}

      <Text style={s.secao}>Pedidos disponíveis</Text>
      {!online ? (
        <View style={s.vazio}>
          <Ionicons name="power" size={32} color={tema.cores.textoSuave} />
          <Text style={s.vazioTexto}>Fique online para receber pedidos</Text>
        </View>
      ) : chamados.length === 0 ? (
        <View style={s.vazio}>
          <Ionicons name="bicycle-outline" size={36} color={tema.cores.textoSuave} />
          <Text style={s.vazioTexto}>Nenhum pedido no momento</Text>
        </View>
      ) : (
        chamados.map((c) => {
          const selo = seloDoCard(c);
          const espera = esperaAgora(c, lista.recebidoEm, agora);
          const travado = !c.podeAceitar || ocupado != null;
          return (
            <Pulsar key={c.pedidoId} ativo={c.maisAntigo} estilo={[s.card, c.maisAntigo && s.cardAntigo, !c.podeAceitar && s.cardTravado]}>
              <View style={s.cardTopo}>
                <Text style={s.loja} numberOfLines={1}>
                  {c.loja.nome}
                </Text>
                <Text style={[s.espera, c.prioritario && s.esperaAlta]}>{textoEspera(espera)}</Text>
              </View>
              {selo ? (
                <View style={[s.selo, selo.tipo === 'bairro' ? s.seloBairro : s.seloPrioridade]}>
                  <Text style={s.seloTexto}>{selo.texto}</Text>
                </View>
              ) : null}
              <Text style={s.linhaForte}>Entregar em: {c.bairroNome}</Text>
              <Text style={s.linha}>{textoPagamento(c)}</Text>
              <Text style={s.taxa}>Você recebe {formatarPreco(c.valorEntregadorCentavos)}</Text>
              {c.motivo ? (
                <Text style={s.motivo} accessibilityRole="text">
                  {c.motivo}
                </Text>
              ) : null}
              <View style={s.acoes}>
                <Pressable
                  onPress={() => tocarRecusar(c)}
                  disabled={ocupado != null}
                  accessibilityRole="button"
                  style={({ pressed }) => [s.recusar, pressed && s.pressionado]}
                >
                  <Text style={s.recusarTexto}>Recusar</Text>
                </Pressable>
                <Pressable
                  onPress={() => tocarAceitar(c)}
                  disabled={travado}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: travado, busy: ocupado === c.pedidoId }}
                  style={({ pressed }) => [s.aceitar, travado && s.aceitarTravado, pressed && s.pressionado]}
                >
                  <Text style={[s.aceitarTexto, travado && s.aceitarTextoTravado]}>{ocupado === c.pedidoId ? 'Aguarde…' : 'Aceitar'}</Text>
                </Pressable>
              </View>
            </Pulsar>
          );
        })
      )}
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    blocos: { gap: t.espaco.md },
    secao: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.forte, color: t.cores.texto, marginTop: t.espaco.lg },
    card: {
      padding: t.espaco.md,
      gap: 4,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    cardAntigo: { borderColor: t.cores.acao, borderWidth: 2 },
    cardTravado: { opacity: 0.75 },
    cardAceito: { borderColor: t.cores.sucesso, borderWidth: 2 },
    cardTopo: { flexDirection: 'row', alignItems: 'center', gap: t.espaco.sm },
    etapa: { color: t.cores.sucesso, fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.normal },
    loja: { flex: 1, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    espera: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, fontWeight: t.fontes.peso.forte },
    esperaAlta: { color: t.cores.erro },
    linha: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, lineHeight: 21 },
    linhaForte: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.forte, lineHeight: 21 },
    taxa: { fontSize: t.fontes.tamanho.medio, color: t.cores.acaoTexto, fontWeight: t.fontes.peso.pesado },
    motivo: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.erro, fontWeight: t.fontes.peso.forte },
    selo: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: t.raio.pequeno },
    seloBairro: { backgroundColor: t.cores.sucesso },
    seloPrioridade: { backgroundColor: t.cores.erro },
    seloTexto: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.pequeno, fontWeight: t.fontes.peso.forte },
    acoes: { flexDirection: 'row', gap: t.espaco.sm, marginTop: t.espaco.sm },
    recusar: {
      flex: 1,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: t.raio.pequeno,
      borderWidth: 1,
      borderColor: t.cores.borda,
    },
    recusarTexto: { color: t.cores.texto, fontWeight: t.fontes.peso.forte, fontSize: t.fontes.tamanho.medio },
    aceitar: { flex: 2, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: t.raio.pequeno, backgroundColor: t.cores.acao },
    aceitarTravado: { backgroundColor: t.cores.desabilitado },
    aceitarTexto: { color: t.cores.textoAcao, fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.medio },
    aceitarTextoTravado: { color: t.cores.textoDesabilitado },
    contatos: { flexDirection: 'row', flexWrap: 'wrap', gap: t.espaco.sm, marginTop: t.espaco.sm },
    contato: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 44,
      paddingHorizontal: t.espaco.md,
      borderRadius: t.raio.pequeno,
      borderWidth: 1,
      borderColor: t.cores.borda,
    },
    contatoTexto: { color: t.cores.acaoTexto, fontWeight: t.fontes.peso.forte },
    pressionado: { opacity: 0.8 },
    vazio: {
      alignItems: 'center',
      gap: t.espaco.sm,
      paddingVertical: t.espaco.xl,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    vazioTexto: { fontSize: t.fontes.tamanho.medio, color: t.cores.textoSuave },
  });
