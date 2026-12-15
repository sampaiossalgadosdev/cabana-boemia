import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCliente } from '../estado/Cliente.js';
import { appleDisponivel, googleNoAparelho } from '../login/provedores.js';
import { URL_PRIVACIDADE, URL_TERMOS } from '../lib/links.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { TextoErro, Titulo } from './formulario.js';
import { EntrarComCelular } from './EntrarComCelular.js';
import { MarcaTaaki } from './MarcaTaaki.js';

function BotaoApple({ onPress, desabilitado }) {
  // Botão oficial (exigência das diretrizes da Apple); carregado só no iOS.
  const A = require('expo-apple-authentication');
  return (
    <View style={{ opacity: desabilitado ? 0.5 : 1 }} pointerEvents={desabilitado ? 'none' : 'auto'}>
      <A.AppleAuthenticationButton
        buttonType={A.AppleAuthenticationButtonType.CONTINUE}
        buttonStyle={A.AppleAuthenticationButtonStyle.BLACK}
        cornerRadius={10}
        style={{ height: 48, width: '100%' }}
        onPress={onPress}
      />
    </View>
  );
}

/**
 * "Li e aceito os Termos de uso e a Política de privacidade": caixa com os
 * dois links tocáveis. Também usada na tela de aceite de versão nova.
 */
export function CaixaAceite({ marcada, onMudar }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  return (
    <View style={s.aceite}>
      <Pressable
        onPress={() => onMudar(!marcada)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: marcada }}
        accessibilityLabel="Li e aceito os Termos de uso e a Política de privacidade"
        hitSlop={8}
      >
        <Ionicons name={marcada ? 'checkbox' : 'square-outline'} size={24} color={tema.cores.acao} />
      </Pressable>
      <Text style={s.aceiteTexto} onPress={() => onMudar(!marcada)}>
        Li e aceito os{' '}
        <Text style={s.link} onPress={() => Linking.openURL(URL_TERMOS)} accessibilityRole="link">
          Termos de uso
        </Text>{' '}
        e a{' '}
        <Text style={s.link} onPress={() => Linking.openURL(URL_PRIVACIDADE)} accessibilityRole="link">
          Política de privacidade
        </Text>
        .
      </Text>
    </View>
  );
}

/**
 * Login (checkout, Pedidos, Perfil): celular em todos; Google no Android e, no iOS, só com o cliente
 * OAuth iOS no build (googleNoAparelho); Apple só no iOS.
 * Os botões só funcionam com o aceite dos termos e da política marcado (a
 * versão aceita vai junto no login e fica registrada). Erros do login viram
 * texto na tela; cancelar não mostra nada.
 */
export function EntrarCom({ titulo, texto, marca = false }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { entrarComGoogle, entrarComApple } = useCliente();
  const [apple, setApple] = useState(false);
  const [google] = useState(googleNoAparelho); // no iPhone, só com o cliente OAuth iOS no build
  const [ocupado, setOcupado] = useState(null); // 'google' | 'apple'
  const [erro, setErro] = useState('');
  const [aceito, setAceito] = useState(false);
  const [celular, setCelular] = useState(false); // fluxo "Entrar com celular" aberto

  const avisoAceite = 'Para continuar, marque que leu e aceita os Termos de uso e a Política de privacidade.';
  /** Aceite marcado? Senão mostra o aviso (o celular também exige, antes de pedir o código). */
  const podeContinuar = () => {
    if (aceito) return true;
    setErro(avisoAceite);
    return false;
  };

  useEffect(() => {
    appleDisponivel().then(setApple);
  }, []);

  const entrar = async (qual) => {
    if (!podeContinuar()) return;
    setErro('');
    setOcupado(qual);
    try {
      await (qual === 'google' ? entrarComGoogle() : entrarComApple());
    } catch (e) {
      if (!e?.cancelado) setErro(e?.status ? e.message : e?.message || 'Não foi possível entrar. Tente de novo.');
    } finally {
      setOcupado(null);
    }
  };

  return (
    <View style={s.bloco}>
      {marca && <MarcaTaaki tamanho={72} estilo={s.marca} />}
      <Titulo subtitulo={texto}>{titulo}</Titulo>
      <CaixaAceite
        marcada={aceito}
        onMudar={(v) => {
          setAceito(v);
          if (v) setErro('');
        }}
      />
      {celular ? (
        <EntrarComCelular
          podeContinuar={podeContinuar}
          onVoltar={() => {
            setCelular(false);
            setErro('');
          }}
        />
      ) : (
        <>
          {google && (
            <Pressable
              onPress={() => entrar('google')}
              disabled={Boolean(ocupado)}
              accessibilityRole="button"
              accessibilityState={{ busy: ocupado === 'google', disabled: !aceito }}
              style={({ pressed }) => [s.google, pressed && s.googlePressionado, (ocupado || !aceito) && s.ocupado]}
            >
              <Ionicons name="logo-google" size={20} color={tema.cores.texto} />
              <Text style={s.googleTexto}>{ocupado === 'google' ? 'Entrando…' : 'Continuar com Google'}</Text>
            </Pressable>
          )}
          {apple && <BotaoApple onPress={() => entrar('apple')} desabilitado={Boolean(ocupado)} />}
          <Pressable
            onPress={() => {
              setErro('');
              setCelular(true);
            }}
            disabled={Boolean(ocupado)}
            accessibilityRole="button"
            style={({ pressed }) => [s.google, s.celular, pressed && s.googlePressionado, (ocupado || !aceito) && s.ocupado]}
          >
            <Ionicons name="phone-portrait-outline" size={20} color={tema.cores.texto} />
            <Text style={s.googleTexto}>Entrar com celular</Text>
          </Pressable>
        </>
      )}
      <TextoErro>{erro}</TextoErro>
      {marca && !celular && (
        <Pressable onPress={() => router.push('/parceiro')} accessibilityRole="link" style={s.entregador} hitSlop={6}>
          <Ionicons name="storefront-outline" size={18} color={tema.cores.acaoTexto} />
          <Text style={s.link}>Sou parceiro (loja ou entregador)</Text>
        </Pressable>
      )}
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    bloco: { gap: 12 },
    marca: { alignSelf: 'center', marginBottom: 4 },
    google: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      borderRadius: t.raio.pequeno,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
      marginTop: 8,
    },
    celular: { marginTop: 0 },
    googlePressionado: { backgroundColor: t.cores.placeholder },
    ocupado: { opacity: 0.6 },
    googleTexto: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.medio, color: t.cores.texto },
    aceite: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 4 },
    aceiteTexto: { flex: 1, fontSize: t.fontes.tamanho.normal, color: t.cores.texto, lineHeight: 21 },
    entregador: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8, minHeight: 44 },
    link: { color: t.cores.acaoTexto, textDecorationLine: 'underline', fontWeight: t.fontes.peso.medio },
  });
