/**
 * Entrada do entregador do Taaki: e-mail e senha da conta criada pelo ADMIN (não há cadastro
 * pelo app). Entrou = o layout raiz troca as lojas pela área do entregador.
 */
import { useState } from 'react';
import { router } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { useEstilos } from '../tema/tema.js';
import { useEntregador } from '../estado/Entregador.js';
import { errosDoLogin, mensagemDoLogin } from '../logica/entregador.js';
import { Campo, TextoErro, Titulo } from '../componentes/formulario.js';
import { Botao } from '../componentes/basicos.js';
import { MarcaTaaki } from '../componentes/MarcaTaaki.js';

export default function EntrarEntregador() {
  const s = useEstilos(criarEstilos);
  const { entrar } = useEntregador();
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
      // A área cobre as lojas; por baixo, volta ao início (ao sair, o app abre nas lojas).
      if (router.canGoBack()) router.back();
    } catch (err) {
      setErro(err?.status || err?.name === 'TypeError' ? mensagemDoLogin(err) : err.message);
      setEntrando(false);
    }
  }

  return (
    <KeyboardAvoidingView style={s.tela} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.corpo} keyboardShouldPersistTaps="handled">
        <MarcaTaaki tamanho={72} estilo={s.marca} />
        <Titulo subtitulo="Use o e-mail e a senha que o Taaki te passou.">Entrar como entregador</Titulo>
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
        <Text style={s.nota}>Não tem acesso? Fale com o Taaki. O cadastro de entregadores é feito pela equipe do Taaki.</Text>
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
  });
