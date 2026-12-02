/**
 * Extrato do entregador do Taaki (Etapa 4): as entregas do dia em andamento (antes do fechamento
 * das 03:00), o último fechamento (valor e se o Taaki já pagou) e os descontos com o motivo.
 * Abre por cima da área do entregador; puxar para baixo atualiza.
 */
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEstilos, useTema } from '../tema/tema.js';
import { diaCurto, textoDoDia, textoDoFechamento, valorComSinal } from '../logica/extrato.js';

export function ExtratoEntregador({ aberto, aoFechar, buscar }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      setDados(await buscar());
    } catch (err) {
      setErro(err?.status ? err.message : 'Sem conexão. Puxe para baixo para tentar de novo.');
    } finally {
      setCarregando(false);
    }
  }, [buscar]);

  useEffect(() => {
    if (aberto) carregar();
  }, [aberto, carregar]);

  const dia = dados ? textoDoDia(dados.emAndamento) : null;
  const fechamento = dados ? textoDoFechamento(dados.ultimoFechamento) : null;

  return (
    <Modal visible={aberto} animationType="slide" onRequestClose={aoFechar} presentationStyle="fullScreen">
      <SafeAreaView style={s.tela} edges={['top', 'bottom']}>
        <View style={s.topo}>
          <Pressable onPress={aoFechar} accessibilityRole="button" accessibilityLabel="Voltar" hitSlop={8} style={s.voltar}>
            <Ionicons name="arrow-back" size={24} color={tema.cores.textoInverso} />
          </Pressable>
          <Text style={s.topoTitulo}>Meu extrato</Text>
        </View>
        <ScrollView contentContainerStyle={s.corpo} refreshControl={<RefreshControl refreshing={carregando && Boolean(dados)} onRefresh={carregar} />}>
          {!dados && carregando ? <ActivityIndicator style={{ marginTop: 32 }} color={tema.cores.acaoTexto} /> : null}
          {erro ? (
            <Text style={s.erro} accessibilityRole="alert">
              {erro}
            </Text>
          ) : null}
          {dados ? (
            <>
              <View style={s.cartao}>
                <Text style={s.cartaoTitulo}>Hoje (dia {diaCurto(dados.hoje)})</Text>
                <Text style={s.ajuda}>O dia vai das 03:00 às 03:00. O fechamento sai depois das 03:00 e o Taaki paga por Pix.</Text>
                <Linha rotulo={dia.entregas} valor={dia.bruto} s={s} />
                {dia.descontos ? <Linha rotulo="Descontos" valor={dia.descontos} s={s} negativo /> : null}
                {dia.anterior ? <Linha rotulo="Saldo negativo anterior" valor={dia.anterior} s={s} negativo /> : null}
                <Linha rotulo="Previsto para receber" valor={dia.previsto} s={s} forte />
                {dados.emAndamento.lancamentos.map((l) => (
                  <View key={l.id} style={s.item}>
                    <Text style={s.itemTexto}>{l.motivo}</Text>
                    <Text style={[s.itemValor, l.valorCentavos < 0 && s.negativo]}>{valorComSinal(l.valorCentavos)}</Text>
                  </View>
                ))}
              </View>

              <View style={s.cartao}>
                <Text style={s.cartaoTitulo}>Último fechamento</Text>
                {fechamento ? (
                  <>
                    <Text style={s.fechamento}>{fechamento.titulo}</Text>
                    <View style={[s.selo, fechamento.pago ? s.seloPago : s.seloAguardando]}>
                      <Ionicons name={fechamento.pago ? 'checkmark-circle' : 'time-outline'} size={18} color={fechamento.pago ? tema.cores.sucesso : tema.cores.texto} />
                      <Text style={s.seloTexto}>{fechamento.situacao}</Text>
                    </View>
                    <Text style={s.ajuda}>
                      {dados.ultimoFechamento.quantidadeEntregas} entrega(s) · bruto {valorComSinal(dados.ultimoFechamento.brutoCentavos)}
                      {dados.ultimoFechamento.descontosCentavos ? ` · descontos ${valorComSinal(-dados.ultimoFechamento.descontosCentavos)}` : ''}
                    </Text>
                  </>
                ) : (
                  <Text style={s.ajuda}>Nenhum fechamento ainda.</Text>
                )}
              </View>

              <View style={s.cartao}>
                <Text style={s.cartaoTitulo}>Descontos</Text>
                {dados.descontos.length === 0 ? <Text style={s.ajuda}>Nenhum desconto.</Text> : null}
                {dados.descontos.map((d, i) => (
                  <View key={d.id ?? `anterior-${i}`} style={s.item}>
                    <Text style={s.itemTexto}>{d.motivo}</Text>
                    <Text style={[s.itemValor, s.negativo]}>{valorComSinal(-d.valorCentavos)}</Text>
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function Linha({ rotulo, valor, s, forte = false, negativo = false }) {
  return (
    <View style={s.linha}>
      <Text style={[s.linhaRotulo, forte && s.forte]}>{rotulo}</Text>
      <Text style={[s.linhaValor, forte && s.forte, negativo && s.negativo]}>{valor}</Text>
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    topo: { flexDirection: 'row', alignItems: 'center', gap: t.espaco.md, paddingHorizontal: t.espaco.lg, paddingVertical: t.espaco.md, backgroundColor: t.cores.cabecalho },
    voltar: { padding: 4 },
    topoTitulo: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado },
    corpo: { padding: t.espaco.lg, gap: t.espaco.md },
    erro: { color: t.cores.erro, fontSize: t.fontes.tamanho.normal },
    cartao: { backgroundColor: t.cores.superficie, borderRadius: t.raio.normal, borderWidth: 1, borderColor: t.cores.borda, padding: t.espaco.lg, gap: t.espaco.sm },
    cartaoTitulo: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    ajuda: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, lineHeight: 19 },
    linha: { flexDirection: 'row', justifyContent: 'space-between', gap: t.espaco.md },
    linhaRotulo: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, flex: 1 },
    linhaValor: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.medio },
    forte: { fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.medio },
    negativo: { color: t.cores.erro },
    item: { flexDirection: 'row', justifyContent: 'space-between', gap: t.espaco.md, paddingTop: t.espaco.sm, borderTopWidth: 1, borderTopColor: t.cores.borda },
    itemTexto: { flex: 1, fontSize: t.fontes.tamanho.pequeno, color: t.cores.texto, lineHeight: 19 },
    itemValor: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.texto, fontWeight: t.fontes.peso.forte },
    fechamento: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    selo: { flexDirection: 'row', alignItems: 'center', gap: t.espaco.xs, alignSelf: 'flex-start', paddingHorizontal: t.espaco.sm, paddingVertical: t.espaco.xs, borderRadius: t.raio.pilula },
    seloPago: { borderWidth: 1, borderColor: t.cores.sucesso, backgroundColor: t.cores.superficie },
    seloAguardando: { backgroundColor: t.cores.avisoFundo },
    seloTexto: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.texto, fontWeight: t.fontes.peso.medio },
  });
