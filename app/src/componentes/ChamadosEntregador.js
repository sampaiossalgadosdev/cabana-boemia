/**
 * Chamados do entregador do Taaki (Etapa 2): os pedidos que ele aceitou (com a loja, o cliente e
 * os botões "Ligar" e "WhatsApp") e os disponíveis, do mais antigo para o mais novo, com o
 * mais antigo pulsando. Quem pode ser aceito agora é decidido pela API (regra dos 10 minutos e
 * mesmo bairro); os outros aparecem desabilitados com o motivo.
 * Etapa 3: cada pedido aceito com os passos da entrega (`EntregaAceita`) e, com dinheiro pendente,
 * a faixa vermelha no topo (não aceita pedido novo até levar o dinheiro à loja).
 */
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEstilos, useTema } from '../tema/tema.js';
import { formatarPreco } from '../logica/dinheiro.js';
import { EntregaAceita } from './EntregaAceita.js';
import {
  INTERVALO_RELOGIO_MS,
  avisoDinheiroPendente,
  esperaAgora,
  mensagemDoChamado,
  podeRecusar,
  seloDoCard,
  textoBonus,
  textoEspera,
  textoPagamento,
  textoRecusas,
} from '../logica/chamados.js';

/** O "Cliente não atendeu" conta os segundos: o relógio da tela anda de segundo em segundo. */
const RELOGIO_ENTREGA_MS = 1_000;

/** Relógio da tela (a espera muda sem recarregar). */
function useAgora(intervalo = INTERVALO_RELOGIO_MS) {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), intervalo);
    return () => clearInterval(t);
  }, [intervalo]);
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

export function ChamadosEntregador({ lista, online, aceitar, recusar, passo }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const agora = useAgora((lista?.aceitos ?? []).some((a) => a.situacao === 'NO_CLIENTE') ? RELOGIO_ENTREGA_MS : INTERVALO_RELOGIO_MS);
  const dinheiro = avisoDinheiroPendente(lista);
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
    const restam = lista?.recusasRestantes;
    const aviso = restam == null ? '' : restam === 1 ? ' Esta é a última recusa de hoje.' : ` Restam ${restam} recusas hoje.`;
    Alert.alert('Recusar este pedido?', `${c.loja.nome} → ${c.bairroNome}.${aviso}`, [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Recusar',
        style: 'destructive',
        onPress: async () => {
          setOcupado(c.pedidoId);
          try {
            await recusar(c.pedidoId);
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
      {dinheiro ? (
        <View style={s.faixaDinheiro} accessibilityRole="alert">
          <Ionicons name="cash" size={28} color={tema.cores.textoInverso} />
          <Text style={s.faixaDinheiroTexto}>{dinheiro}</Text>
        </View>
      ) : null}
      {aceitos.length > 0 && (
        <>
          <Text style={s.secao}>Seus pedidos</Text>
          {aceitos.map((a) => (
            <EntregaAceita key={a.pedidoId} a={a} agora={agora} passo={passo} />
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
        <>
        {textoRecusas(lista) ? (
          <Text style={[s.recusas, !podeRecusar(lista) && s.recusasFim]} accessibilityRole="text">
            {textoRecusas(lista)}
          </Text>
        ) : null}
        {chamados.map((c) => {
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
              {textoBonus(c) ? <Text style={s.bonus}>{textoBonus(c)}</Text> : null}
              {c.motivo ? (
                <Text style={s.motivo} accessibilityRole="text">
                  {c.motivo}
                </Text>
              ) : null}
              <View style={s.acoes}>
                {podeRecusar(lista) ? (
                  <Pressable
                    onPress={() => tocarRecusar(c)}
                    disabled={ocupado != null}
                    accessibilityRole="button"
                    style={({ pressed }) => [s.recusar, pressed && s.pressionado]}
                  >
                    <Text style={s.recusarTexto}>Recusar</Text>
                  </Pressable>
                ) : null}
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
        })}
        </>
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
    faixaDinheiro: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.espaco.sm,
      padding: t.espaco.md,
      borderRadius: t.raio.normal,
      backgroundColor: t.cores.erro,
    },
    faixaDinheiroTexto: { flex: 1, color: t.cores.textoInverso, fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.medio },
    cardTopo: { flexDirection: 'row', alignItems: 'center', gap: t.espaco.sm },
    etapa: { color: t.cores.sucesso, fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.normal },
    loja: { flex: 1, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    espera: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, fontWeight: t.fontes.peso.forte },
    esperaAlta: { color: t.cores.erro },
    linha: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, lineHeight: 21 },
    linhaForte: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.forte, lineHeight: 21 },
    taxa: { fontSize: t.fontes.tamanho.medio, color: t.cores.acaoTexto, fontWeight: t.fontes.peso.pesado },
    bonus: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.sucesso, fontWeight: t.fontes.peso.forte },
    recusas: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    recusasFim: { color: t.cores.erro, fontWeight: t.fontes.peso.forte },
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
