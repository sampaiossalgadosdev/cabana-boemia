/**
 * Pergunta "Você tem 18 anos ou mais?" (alerta do sistema) só na primeira bebida alcoólica deste
 * aparelho; a resposta "sim" fica guardada. Devolve se pode seguir.
 */
import { Alert } from 'react-native';
import { PERGUNTA_MAIORIDADE, RECUSA_MAIORIDADE, TEXTO_MAIORIDADE, gravarMaioridade, maioridadeConfirmada } from '../logica/maioridade.js';

export async function confirmarMaioridade() {
  if (await maioridadeConfirmada()) return true;
  const sim = await new Promise((resolve) => {
    Alert.alert(
      PERGUNTA_MAIORIDADE,
      TEXTO_MAIORIDADE,
      [
        { text: 'Não', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Sim, tenho 18 anos ou mais', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
  if (!sim) {
    Alert.alert(RECUSA_MAIORIDADE);
    return false;
  }
  await gravarMaioridade();
  return true;
}
