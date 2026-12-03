import { Modal, ScrollView, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCliente } from '../estado/Cliente.js';
import { precisaConfirmarCelular } from '../logica/loginCelular.js';
import { useEstilos } from '../tema/tema.js';
import { FormVerificarTelefone } from './VerificarTelefone.js';
import { MarcaTaaki } from './MarcaTaaki.js';
import { useCobrirTela } from '../estado/Cobertura.js';

/**
 * "Confirme seu celular": logo depois de entrar com Google ou Apple, com a conta sem telefone
 * verificado (depois do aceite e do nome). Dá para pular ("Agora não"): o pedido pede de novo
 * quando o Taaki exige o celular confirmado, e o Perfil tem o "Verificar". Se o número já é de
 * outra conta (entrou antes pelo celular), as duas viram uma só (a API une; o app troca a sessão).
 */
export function ConfirmeSeuCelular() {
  const s = useEstilos(criarEstilos);
  const { top, bottom } = useSafeAreaInsets();
  const { status, cliente, acabouDeEntrar, pulouConfirmar, pularConfirmarCelular } = useCliente();
  const aberto = precisaConfirmarCelular(status, cliente, { acabouDeEntrar, pulou: pulouConfirmar });
  useCobrirTela(aberto); // o carrossel por baixo não gira nem conta exibição

  return (
    <Modal visible={aberto} animationType="slide" onRequestClose={pularConfirmarCelular} statusBarTranslucent>
      <ScrollView
        style={s.tela}
        contentContainerStyle={[s.conteudo, { paddingTop: top + 24, paddingBottom: bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <MarcaTaaki tamanho={72} estilo={s.marca} />
        <Text style={s.titulo} accessibilityRole="header">
          Confirme seu celular
        </Text>
        <Text style={s.texto}>
          Mandamos um código por SMS. Com o celular confirmado, a loja fala com você sobre o pedido e você entra com o mesmo
          número em qualquer aparelho.
        </Text>
        {aberto && <FormVerificarTelefone aoVerificar={pularConfirmarCelular} aoCancelar={pularConfirmarCelular} />}
      </ScrollView>
    </Modal>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    conteudo: { paddingHorizontal: 20, gap: 12 },
    marca: { alignSelf: 'center', marginBottom: 8 },
    titulo: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, textAlign: 'center' },
    texto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, lineHeight: 22, textAlign: 'center', marginBottom: 8 },
  });
