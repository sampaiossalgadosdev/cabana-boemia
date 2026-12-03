import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatarTelefone, mascararTelefone, normalizarTelefone } from '@restaurante/shared/telefone';
import { useCliente } from '../estado/Cliente.js';
import {
  MENSAGEM_TELEFONE_INVALIDO,
  REENVIO_SEGUNDOS,
  celularValido,
  codigoCompleto,
  interpretarErroCelular,
  limparCodigo,
  segundosParaReenviar,
  textoReenvio,
} from '../logica/loginCelular.js';
import { TEXTO_CAMPANHA } from '../logica/pagamento.js';
import { useEstilos } from '../tema/tema.js';
import { Botao } from './basicos.js';
import { Campo, TextoErro } from './formulario.js';

/**
 * Formulário "confirmar o celular" da conta logada: número → código de 6 números (o Android
 * sugere o código do SMS; o iPhone também, no teclado) → reenviar depois de 60 s. A API marca o
 * telefone desta conta como verificado ou, se o número já é de outra conta, une as duas e o app
 * troca a sessão (estado/Cliente.js). `aoVerificar` recebe o cadastro novo.
 */
export function FormVerificarTelefone({ aoVerificar, aoCancelar, textoCancelar = 'Agora não', autoFoco = false }) {
  const s = useEstilos(criarEstilos);
  const { cliente, enviarCodigoDaConta, verificarTelefoneDaConta } = useCliente();
  const [etapa, setEtapa] = useState('numero'); // 'numero' | 'codigo'
  const [celular, setCelular] = useState(cliente?.telefone ? formatarTelefone(cliente.telefone) : '');
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [liberaEm, setLiberaEm] = useState(0);
  const [, setTique] = useState(0);
  const segundos = segundosParaReenviar(liberaEm);

  useEffect(() => {
    if (!segundos) return undefined;
    const t = setInterval(() => setTique((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [segundos > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const enviar = async () => {
    setErro('');
    if (!celularValido(celular)) return setErro(MENSAGEM_TELEFONE_INVALIDO);
    setOcupado(true);
    try {
      const r = await enviarCodigoDaConta(normalizarTelefone(celular));
      setLiberaEm(Date.now() + (r?.reenviarEmSegundos ?? REENVIO_SEGUNDOS) * 1000);
      setCodigo('');
      setEtapa('codigo');
    } catch (e) {
      const r = interpretarErroCelular(e);
      if (r.esperarSegundos) setLiberaEm(Date.now() + r.esperarSegundos * 1000);
      setErro(r.mensagem);
    } finally {
      setOcupado(false);
    }
  };

  const verificar = async (valor = codigo) => {
    if (!codigoCompleto(valor)) return setErro('O código tem 6 números.');
    setErro('');
    setOcupado(true);
    try {
      const r = await verificarTelefoneDaConta(normalizarTelefone(celular), valor);
      aoVerificar?.(r.cliente, r);
    } catch (e) {
      setErro(interpretarErroCelular(e).mensagem);
      setOcupado(false);
    }
  };

  return (
    <View style={s.form}>
      {etapa === 'numero' ? (
        <>
          <Campo
            rotulo="Celular"
            value={celular}
            onChangeText={(t) => setCelular(mascararTelefone(t))}
            keyboardType="phone-pad"
            autoComplete="tel"
            placeholder="(43) 99999-0000"
            autoFocus={autoFoco}
            returnKeyType="send"
            onSubmitEditing={enviar}
          />
          <TextoErro>{erro}</TextoErro>
          <Botao titulo="Enviar código por SMS" onPress={enviar} carregando={ocupado} desabilitado={segundos > 0} bloco estilo={{ marginTop: 8 }} />
          {segundos > 0 && <Text style={s.nota}>{textoReenvio(segundos)}</Text>}
        </>
      ) : (
        <>
          <Text style={s.nota}>{`Digite o código enviado por SMS para ${celular}.`}</Text>
          <Campo
            rotulo="Código"
            value={codigo}
            onChangeText={(t) => {
              const limpo = limparCodigo(t);
              setCodigo(limpo);
              if (codigoCompleto(limpo)) verificar(limpo);
            }}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="sms-otp"
            maxLength={6}
            autoFocus
          />
          <TextoErro>{erro}</TextoErro>
          <Botao titulo="Confirmar" onPress={() => verificar()} carregando={ocupado} bloco estilo={{ marginTop: 8 }} />
          <Botao titulo={textoReenvio(segundos)} variante="texto" onPress={enviar} desabilitado={segundos > 0 || ocupado} />
          <Botao titulo="Trocar número" variante="texto" onPress={() => setEtapa('numero')} desabilitado={ocupado} />
        </>
      )}
      {aoCancelar && <Botao titulo={textoCancelar} variante="texto" onPress={aoCancelar} desabilitado={ocupado} />}
    </View>
  );
}

/**
 * Faixa do checkout: "Verifique seu telefone para ganhar frete grátis na primeira compra" (ou,
 * com `texto`, a do cupom de lançamento ou a do pedido). `obrigatorio` = o pedido só sai com o
 * celular confirmado ("Exigir telefone verificado para pedir"): a faixa já vem aberta e sem
 * "Agora não". `aoVerificar` recebe o cadastro novo.
 */
export function VerificarTelefone({ aoVerificar, texto = TEXTO_CAMPANHA, obrigatorio = false }) {
  const s = useEstilos(criarEstilos);
  const [aberto, setAberto] = useState(obrigatorio);

  if (!aberto) {
    return (
      <View style={s.faixa}>
        <Text style={s.texto}>{texto}</Text>
        <Botao titulo="Verificar" variante="secundario" onPress={() => setAberto(true)} />
      </View>
    );
  }

  return (
    <View style={s.faixa} accessibilityRole={obrigatorio ? 'alert' : undefined}>
      <Text style={s.texto}>{texto}</Text>
      <FormVerificarTelefone aoVerificar={aoVerificar} aoCancelar={obrigatorio ? undefined : () => setAberto(false)} />
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    faixa: {
      marginTop: 12,
      padding: 14,
      gap: 8,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.acao,
      backgroundColor: t.cores.superficie,
    },
    texto: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.forte },
    nota: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    form: { gap: 8 },
  });
