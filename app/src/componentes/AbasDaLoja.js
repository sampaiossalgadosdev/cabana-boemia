/**
 * Abas da área do dono da loja no app: Início, Pedidos e Perfil.
 */
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useEstilos } from '../tema/tema.js';
import { useParceiro } from '../estado/Parceiro.js';
import { Botao } from './basicos.js';

const NOME_PAPEL = { DONO: 'Dono da loja', ADMIN: 'Administrador da plataforma' };

export function InicioDaLoja({ loja }) {
  const s = useEstilos(criarEstilos);
  return (
    <ScrollView contentContainerStyle={s.corpo}>
      <Text style={s.titulo}>{loja?.nome ?? 'Sua loja'}</Text>
      <Text style={s.suave}>O relatório do dia aparece aqui.</Text>
    </ScrollView>
  );
}

export function PedidosDaLoja() {
  const s = useEstilos(criarEstilos);
  return (
    <ScrollView contentContainerStyle={s.corpo}>
      <Text style={s.suave}>Os pedidos do dia aparecem aqui.</Text>
    </ScrollView>
  );
}

export function PerfilDaLoja({ loja }) {
  const s = useEstilos(criarEstilos);
  const { usuario, papel, sair, escolherLoja } = useParceiro();
  const admin = papel === 'ADMIN';

  const confirmarSair = () =>
    Alert.alert('Sair da área da loja?', 'Para voltar, entre de novo com o seu e-mail e senha. Para pedir como cliente, entre com o seu celular.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive', onPress: sair },
    ]);

  return (
    <ScrollView contentContainerStyle={s.corpo}>
      <View style={s.cartao}>
        <Text style={s.rotulo}>Sua conta</Text>
        <Text style={s.forte}>{usuario?.nome ?? ' '}</Text>
        <Text style={s.suave}>{usuario?.email ?? ''}</Text>
        <Text style={s.suave}>{NOME_PAPEL[papel] ?? ''}</Text>
      </View>
      <View style={s.cartao}>
        <Text style={s.rotulo}>Loja</Text>
        <Text style={s.forte}>{loja?.nome ?? ' '}</Text>
        {admin ? <Botao titulo="Trocar de loja" variante="secundario" onPress={() => escolherLoja(null)} /> : null}
      </View>
      <Botao titulo="Sair" variante="secundario" onPress={confirmarSair} bloco />
    </ScrollView>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    corpo: { padding: t.espaco.lg, gap: t.espaco.md },
    titulo: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    cartao: {
      padding: t.espaco.md,
      gap: 4,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    rotulo: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textTransform: 'uppercase', fontWeight: t.fontes.peso.medio },
    forte: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    suave: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave },
  });
