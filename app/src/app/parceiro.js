/**
 * Entrada do parceiro (loja ou entregador): e-mail e senha da conta da equipe, a mesma da
 * retaguarda (não há cadastro pelo app). O papel decide a área: entregador → área do entregador;
 * dono (e o ADMIN, que escolhe a loja) → área da loja; atendente e garçom são recusados.
 * Entrou = o layout raiz cobre as lojas com a área; a sessão de cliente do aparelho é apagada.
 */
import { useState } from 'react';
import { router } from 'expo-router';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { useEstilos } from '../tema/tema.js';
import { useParceiro } from '../estado/Parceiro.js';
import { useCliente } from '../estado/Cliente.js';
import { errosDoLogin } from '../logica/entregador.js';
import { mensagemDoLoginParceiro } from '../logica/parceiro.js';
import { URL_EXCLUIR_CONTA } from '../lib/links.js';
import { Campo, TextoErro, Titulo } from '../componentes/formulario.js';
import { Botao } from '../componentes/basicos.js';
import { MarcaTaaki } from '../componentes/MarcaTaaki.js';

export default function EntrarParceiro() {
  const s = useEstilos(criarEstilos);
  const { entrar } = useParceiro();
  const { status: statusCliente } = useCliente();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erros, setErros] = useState({});
  const [erro, setErro] = useState('');
  const [entrando, setEntrando] = useState(false);

  async function enviar() {
    const e = errosDoLogin({ email, senha });
    setErros(e);
    setErro('');
    if (Object.keys(e).length) return;
    setEntrando(true);
    try {
      await entrar({ email, senha });
      // A área cobre as lojas; por baixo, volta ao início (ao sair, o app abre nas lojas, não neste login).
      if (router.canGoBack()) router.back();
      else router.replace('/');
    } catch (err) {
      setErro(mensagemDoLoginParceiro(err));
      setEntrando(false);
    }
  }

  return (
    <KeyboardAvoidingView style={s.tela} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.corpo} keyboardShouldPersistTaps="handled">
        <MarcaTaaki tamanho={72} estilo={s.marca} />
        <Titulo subtitulo="Lojas: o mesmo e-mail e senha da retaguarda. Entregadores: o e-mail e a senha que o Taaki te passou.">
          Entrar como parceiro
        </Titulo>
        <Campo
          rotulo="E-mail"
          value={email}
          onChangeText={(v) => {
            setEmail(v);
            setErros((x) => ({ ...x, email: undefined }));
          }}
          erro={erros.email}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="username"
        />
        <Campo
          rotulo="Senha"
          value={senha}
          onChangeText={(v) => {
            setSenha(v);
            setErros((x) => ({ ...x, senha: undefined }));
          }}
          erro={erros.senha}
          secureTextEntry
          autoCapitalize="none"
          textContentType="password"
          onSubmitEditing={enviar}
          returnKeyType="go"
        />
        <TextoErro>{erro}</TextoErro>
        <Botao titulo="Entrar" onPress={enviar} carregando={entrando} bloco />
        {statusCliente === 'logado' ? (
          <Text style={s.nota}>Ao entrar como parceiro, a sua conta de cliente sai deste aparelho. Para pedir de novo, entre com o seu celular.</Text>
        ) : null}
        <Text style={s.nota}>Não tem acesso? Fale com o Taaki. As contas de loja e de entregador são criadas pela equipe do Taaki.</Text>
        <Text style={s.link} accessibilityRole="link" onPress={() => Linking.openURL(URL_EXCLUIR_CONTA)}>
          Pedir exclusão da conta
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    corpo: { padding: t.espaco.lg, gap: t.espaco.md },
    marca: { alignSelf: 'center', marginTop: t.espaco.md },
    nota: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textAlign: 'center', marginTop: t.espaco.sm },
    link: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.acaoTexto, textAlign: 'center', textDecorationLine: 'underline', paddingVertical: 10 },
  });
