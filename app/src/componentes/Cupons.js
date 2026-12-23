import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCupons } from '../estado/Cupons.js';
import { useAvisos } from '../estado/Avisos.js';
import { formatarPreco } from '../logica/dinheiro.js';
import { TEXTO_SITUACAO, cuponsParaASacola, interpretarErroDoResgate, normalizarCodigo, textoDasRegras, textoDoValor } from '../logica/cupons.js';
import { Botao } from './basicos.js';
import { Campo, TextoErro } from './formulario.js';
import { FormVerificarTelefone } from './VerificarTelefone.js';
import { RodapeSeguro } from './RodapeSeguro.js';
import { useEstilos, useTema } from '../tema/tema.js';

/**
 * Cartão do cupom em forma de ticket: à esquerda o desconto em destaque ("R$ 10" / "15%"), à direita
 * o código e as regras. Usado, vencido ou encerrado = apagado com a situação. Na folha da sacola
 * (`escolha`) vira opção com o desconto neste pedido ou o motivo de não servir.
 */
export function CartaoCupom({ cupom, escolha = null }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const ativo = cupom.situacao === 'DISPONIVEL' && !escolha?.motivo;
  const situacao = cupom.situacao !== 'DISPONIVEL' ? TEXTO_SITUACAO[cupom.situacao] : null;
  const valor = textoDoValor(cupom);
  const conteudo = (
    <View style={[s.ticket, escolha?.marcado && s.ticketMarcado, !ativo && s.ticketInativo]}>
      <View style={[s.lado, !ativo && s.ladoInativo]}>
        <Text style={[s.valor, !ativo && s.valorInativo, valor.length > 6 && s.valorLongo]} numberOfLines={1} adjustsFontSizeToFit>
          {valor}
        </Text>
        <Text style={[s.valorLegenda, !ativo && s.valorInativo]}>de desconto</Text>
      </View>
      <View style={[s.picote, s.picoteCima]} />
      <View style={[s.picote, s.picoteBaixo]} />
      <View style={s.corpo}>
        <View style={s.linhaCodigo}>
          <Ionicons name="ticket" size={16} color={ativo ? tema.cores.acaoTexto : tema.cores.textoDesabilitado} />
          <Text style={[s.codigo, !ativo && s.textoInativo]} numberOfLines={1}>
            {cupom.codigo}
          </Text>
          {situacao ? <Text style={s.selo}>{situacao}</Text> : null}
        </View>
        {textoDasRegras(cupom).map((linha) => (
          <Text key={linha} style={s.regra}>
            {linha}
          </Text>
        ))}
        {escolha ? (
          escolha.motivo ? (
            <Text style={s.motivo}>{escolha.motivo}</Text>
          ) : (
            <Text style={s.desconto}>{`− ${formatarPreco(escolha.descontoCentavos)} neste pedido`}</Text>
          )
        ) : null}
      </View>
      {escolha && !escolha.motivo ? (
        <View style={s.marcador}>
          <Ionicons name={escolha.marcado ? 'radio-button-on' : 'radio-button-off'} size={22} color={tema.cores.acao} />
        </View>
      ) : null}
    </View>
  );
  if (!escolha) return conteudo;
  return (
    <Pressable
      onPress={escolha.onPress}
      disabled={Boolean(escolha.motivo)}
      accessibilityRole="radio"
      accessibilityState={{ checked: Boolean(escolha.marcado), disabled: Boolean(escolha.motivo) }}
      accessibilityLabel={`Cupom ${cupom.codigo}, ${valor} de desconto${escolha.motivo ? `. ${escolha.motivo}` : ''}`}
      style={({ pressed }) => pressed && { opacity: 0.85 }}
    >
      {conteudo}
    </Pressable>
  );
}

/**
 * "Adicionar cupom": o código (maiúsculas, sem espaço) e o botão. Sem o celular confirmado, a
 * verificação aparece no lugar e o resgate é feito de novo em seguida.
 */
export function AdicionarCupom({ aoAdicionar }) {
  const s = useEstilos(criarEstilos);
  const { resgatar } = useCupons();
  const { avisar } = useAvisos();
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [verificar, setVerificar] = useState(false);

  const enviar = async () => {
    const limpo = normalizarCodigo(codigo);
    if (!limpo) return setErro('Digite o código do cupom.');
    setOcupado(true);
    setErro('');
    try {
      const cupom = await resgatar(limpo);
      setCodigo('');
      avisar(`Cupom ${cupom.codigo} adicionado!`);
      aoAdicionar?.(cupom);
    } catch (e) {
      const r = interpretarErroDoResgate(e);
      if (r.acao === 'verificar') setVerificar(true);
      setErro(r.mensagem);
    } finally {
      setOcupado(false);
    }
  };

  if (verificar) {
    return (
      <View style={s.adicionar}>
        <Text style={s.adicionarTitulo}>Confirme seu celular para pegar cupons</Text>
        <Text style={s.adicionarTexto}>Cada cupom vale uma vez por pessoa: confirmamos pelo seu celular.</Text>
        <FormVerificarTelefone
          autoFoco
          textoCancelar="Voltar"
          aoCancelar={() => setVerificar(false)}
          aoVerificar={() => {
            setVerificar(false);
            setErro('');
            enviar();
          }}
        />
      </View>
    );
  }
  return (
    <View style={s.adicionar}>
      <View style={s.adicionarLinha}>
        <Campo
          rotulo="Código do cupom"
          placeholder="Ex.: BAILE10"
          value={codigo}
          onChangeText={(t) => {
            setCodigo(t.toUpperCase());
            setErro('');
          }}
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          maxLength={24}
          returnKeyType="done"
          onSubmitEditing={enviar}
          estilo={{ flex: 1, marginBottom: 0 }}
        />
        <Botao titulo="Adicionar" onPress={enviar} carregando={ocupado} desabilitado={!codigo.trim()} estilo={s.adicionarBotao} />
      </View>
      <TextoErro>{erro}</TextoErro>
    </View>
  );
}

/**
 * Folha "Cupons" da sacola: o campo para adicionar e os cupons disponíveis, cada um com o desconto
 * neste pedido ou o motivo de não servir; "Não usar cupom" tira a escolha.
 */
export function EscolherCupom({ visivel, subtotalCentavos, aoFechar }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { carteira, escolhidoId, escolher } = useCupons();
  const lista = cuponsParaASacola(carteira, subtotalCentavos);
  const marcar = (id) => {
    escolher(id);
    aoFechar();
  };
  return (
    <Modal visible={visivel} transparent animationType="slide" onRequestClose={aoFechar}>
      <Pressable style={s.folhaFundo} onPress={aoFechar} accessibilityLabel="Fechar">
        <Pressable onPress={() => {}} accessibilityViewIsModal style={s.folhaLimite}>
          <RodapeSeguro style={s.folha}>
            <View style={s.folhaTopo}>
              <Text style={s.folhaTitulo} accessibilityRole="header">
                Cupons
              </Text>
              <Pressable onPress={aoFechar} accessibilityRole="button" accessibilityLabel="Fechar" hitSlop={10}>
                <Ionicons name="close" size={24} color={tema.cores.texto} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: tema.espaco.md }} keyboardShouldPersistTaps="handled">
              <AdicionarCupom aoAdicionar={(c) => c.situacao === 'DISPONIVEL' && escolher(c.id)} />
              {lista.length === 0 ? (
                <Text style={s.folhaTexto}>Você não tem cupons disponíveis. Quando receber um código, digite acima.</Text>
              ) : (
                <>
                  {lista.map((c) => (
                    <CartaoCupom
                      key={c.id}
                      cupom={c}
                      escolha={{ marcado: escolhidoId === c.id, motivo: c.motivo, descontoCentavos: c.descontoCentavos, onPress: () => marcar(c.id) }}
                    />
                  ))}
                  {escolhidoId != null && <Botao titulo="Não usar cupom" variante="texto" onPress={() => marcar(null)} />}
                </>
              )}
              <Text style={s.nota}>Um cupom por pedido. O desconto vale só nos produtos (a taxa de entrega não muda).</Text>
            </ScrollView>
          </RodapeSeguro>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    ticket: {
      flexDirection: 'row',
      backgroundColor: t.cores.superficie,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      overflow: 'hidden',
      minHeight: 96,
    },
    ticketMarcado: { borderColor: t.cores.acao, borderWidth: 2 },
    ticketInativo: { backgroundColor: t.cores.fundo },
    lado: {
      width: 96,
      backgroundColor: t.cores.acao,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 6,
      paddingVertical: 12,
    },
    ladoInativo: { backgroundColor: t.cores.desabilitado },
    valor: { fontSize: 26, fontWeight: t.fontes.peso.pesado, color: t.cores.textoAcao },
    valorLongo: { fontSize: 20 },
    valorLegenda: { fontSize: 11, fontWeight: t.fontes.peso.forte, color: t.cores.textoAcao, marginTop: 2 },
    valorInativo: { color: t.cores.textoDesabilitado },
    // Os dois "picotes" do ticket na linha entre o desconto e o texto (na cor do fundo da tela).
    picote: { position: 'absolute', left: 87, width: 18, height: 18, borderRadius: 9, backgroundColor: t.cores.fundo, borderWidth: 1, borderColor: t.cores.borda },
    picoteCima: { top: -10 },
    picoteBaixo: { bottom: -10 },
    corpo: { flex: 1, paddingVertical: 12, paddingLeft: 16, paddingRight: 12, gap: 3, justifyContent: 'center' },
    linhaCodigo: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
    codigo: { flexShrink: 1, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, letterSpacing: 0.5 },
    textoInativo: { color: t.cores.textoDesabilitado },
    selo: {
      fontSize: 11,
      fontWeight: t.fontes.peso.forte,
      color: t.cores.textoSuave,
      backgroundColor: t.cores.placeholder,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: t.raio.pequeno,
      overflow: 'hidden',
    },
    regra: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    desconto: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.sucesso, fontWeight: t.fontes.peso.forte, marginTop: 2 },
    motivo: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.erro, fontWeight: t.fontes.peso.medio, marginTop: 2 },
    marcador: { justifyContent: 'center', paddingRight: 12 },
    adicionar: {
      backgroundColor: t.cores.superficie,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      padding: t.espaco.md,
      gap: t.espaco.sm,
    },
    adicionarLinha: { flexDirection: 'row', alignItems: 'flex-end', gap: t.espaco.sm },
    adicionarBotao: { minWidth: 104 },
    adicionarTitulo: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    adicionarTexto: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    folhaFundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
    folhaLimite: { maxHeight: '88%' },
    folha: { backgroundColor: t.cores.fundo, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: t.espaco.lg, gap: t.espaco.md },
    folhaTopo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    folhaTitulo: { fontSize: t.fontes.tamanho.grande, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    folhaTexto: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave },
    nota: { fontSize: 12, color: t.cores.textoSuave, textAlign: 'center', marginTop: t.espaco.xs },
  });
