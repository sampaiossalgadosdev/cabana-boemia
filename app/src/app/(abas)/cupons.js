import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCliente } from '../../estado/Cliente.js';
import { useCupons } from '../../estado/Cupons.js';
import { AvisosNaTela } from '../../estado/Avisos.js';
import { disponiveis, textoDisponiveis } from '../../logica/cupons.js';
import { Botao } from '../../componentes/basicos.js';
import { EntrarCom } from '../../componentes/EntrarCom.js';
import { TextoErro } from '../../componentes/formulario.js';
import { TopoAba } from '../../componentes/TopoAba.js';
import { BarraSacola } from '../../componentes/BarraSacola.js';
import { TelaSemInternet } from '../../componentes/TelaSemInternet.js';
import { AdicionarCupom, CartaoCupom } from '../../componentes/Cupons.js';
import { useEstilos, useTema } from '../../tema/tema.js';

/**
 * Aba Cupons: o cliente digita o código (anunciado num evento, num post…) e o cupom fica guardado
 * aqui, com o desconto, as regras e a validade. Na sacola de qualquer loja ele escolhe usar.
 * Os disponíveis primeiro; usados, vencidos e encerrados ficam embaixo, apagados.
 */
export default function Cupons() {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { status, tentarDeNovo } = useCliente();
  const { carteira, erro, carregar } = useCupons();
  const [atualizando, setAtualizando] = useState(false);

  // Ao abrir a aba, a carteira de novo (um cupom pode ter vencido ou sido usado em outro aparelho).
  useFocusEffect(
    useCallback(() => {
      if (status === 'logado') carregar();
    }, [status, carregar]),
  );

  let corpo;
  if (status === 'carregando') {
    corpo = <ActivityIndicator style={{ marginTop: 32 }} color={tema.cores.acao} />;
  } else if (status === 'erro') {
    corpo = <TelaSemInternet onTentarDeNovo={tentarDeNovo} />;
  } else if (status !== 'logado') {
    corpo = (
      <ScrollView contentContainerStyle={s.conteudo}>
        <EntrarCom marca titulo="Entre para usar cupons" texto="Digite o código do cupom e use o desconto num pedido de qualquer loja do Taaki." />
      </ScrollView>
    );
  } else {
    const lista = carteira ?? [];
    const quantos = disponiveis(lista).length;
    corpo = (
      <ScrollView
        contentContainerStyle={s.conteudo}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={atualizando}
            onRefresh={async () => {
              setAtualizando(true);
              await carregar();
              setAtualizando(false);
            }}
          />
        }
      >
        <View style={s.chamada}>
          <View style={s.chamadaIcone}>
            <Ionicons name="pricetags" size={22} color={tema.cores.textoAcao} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.chamadaTitulo}>Ganhou um cupom?</Text>
            <Text style={s.chamadaTexto}>Digite o código aqui. Ele fica guardado e você usa na sacola, em qualquer loja.</Text>
          </View>
        </View>
        <AdicionarCupom />

        <View style={s.cabecalhoLista}>
          <Text style={s.secao} accessibilityRole="header">
            Seus cupons
          </Text>
          {quantos > 0 && <Text style={s.contagem}>{textoDisponiveis(quantos)}</Text>}
        </View>
        {carteira === null ? (
          erro ? (
            <View>
              <TextoErro>Não foi possível carregar seus cupons. Confira sua conexão.</TextoErro>
              <Botao titulo="Tentar de novo" variante="secundario" onPress={carregar} estilo={{ marginTop: 12 }} />
            </View>
          ) : (
            <ActivityIndicator style={{ marginTop: 16 }} color={tema.cores.acao} accessibilityLabel="Carregando seus cupons" />
          )
        ) : lista.length === 0 ? (
          <View style={s.vazio}>
            <Ionicons name="ticket-outline" size={44} color={tema.cores.textoSuave} />
            <Text style={s.vazioTitulo}>Você ainda não tem cupons</Text>
            <Text style={s.vazioTexto}>Quando receber um código, digite acima para guardar aqui.</Text>
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            {lista.map((c) => (
              <CartaoCupom key={c.id} cupom={c} />
            ))}
          </View>
        )}
        <Text style={s.nota}>
          Um cupom por pedido. O desconto vale só nos produtos (a taxa de entrega não muda). Se o pedido for cancelado, o cupom volta para
          cá enquanto estiver na validade.
        </Text>
      </ScrollView>
    );
  }

  return (
    <View style={s.tela}>
      <TopoAba titulo="Cupons" />
      <View style={{ flex: 1 }}>{corpo}</View>
      <BarraSacola />
      <AvisosNaTela distanciaDoFim={90} />
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    conteudo: { padding: 16, gap: 12, paddingBottom: 32 },
    chamada: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: t.cores.avisoFundo,
      borderRadius: t.raio.normal,
      padding: 14,
    },
    chamadaIcone: { width: 40, height: 40, borderRadius: 20, backgroundColor: t.cores.acao, alignItems: 'center', justifyContent: 'center' },
    chamadaTitulo: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    chamadaTexto: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, marginTop: 2 },
    cabecalhoLista: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 8 },
    secao: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    contagem: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.acaoTexto, fontWeight: t.fontes.peso.forte },
    vazio: { alignItems: 'center', padding: 24, gap: 6 },
    vazioTitulo: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto, marginTop: 4 },
    vazioTexto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, textAlign: 'center' },
    nota: { fontSize: 12, color: t.cores.textoSuave, textAlign: 'center', marginTop: 8 },
  });
