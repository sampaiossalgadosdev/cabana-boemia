/**
 * Atalho de antes ("Sou entregador do Taaki"): o entregador agora entra pelo login de parceiro
 * (loja ou entregador), com o mesmo e-mail e senha. Links e notificações antigos continuam valendo.
 */
import { Redirect } from 'expo-router';

export default function AtalhoEntregador() {
  return <Redirect href="/parceiro" />;
}
