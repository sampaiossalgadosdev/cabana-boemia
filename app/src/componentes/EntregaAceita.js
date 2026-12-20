/**
 * Pedido aceito pelo entregador do Taaki (Etapa 3: a entrega e as exceções). Cada pedido do
 * agrupamento tem os seus botões, pela situação: Retirei → Cheguei / Entregue / Perdi →
 * Cliente não atendeu (só depois do tempo, com o "Ligar" do cliente em destaque). Mostra o endereço
 * separado (rua, bairro, complemento, referência), o cliente, a forma de pagamento, o que cobrar e o
 * troco. A regra (tempo, ordem dos passos) é da API; a tela só mostra.
 */
import { useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEstilos, useTema } from '../tema/tema.js';
import { formatarPreco } from '../logica/dinheiro.js';
import { textoBonus,
  TITULO_SITUACAO,
  acoesDaEntrega,
  confirmacaoDoPasso,
  contatosDoAceito,
  mensagemDoPasso,
  textoCobrar,
  avisoDepoisDoEntregue,
  textoContagem,
  textoPagamento,
} from '../logica/chamados.js';

export function EntregaAceita({ a, agora, passo }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const [ocupado, setOcupado] = useState(null);
  const { botoes, faltaNaoAtendeuMs, ligarEmDestaque } = acoesDaEntrega(a, agora);
  const contatos = contatosDoAceito(a);
  const ligarCliente = contatos.find((c) => c.chave === 'cliente-ligar');
  const alerta = ['VOLTANDO', 'DINHEIRO_PENDENTE', 'REFAZENDO'].includes(a.situacao);

  async function executar(acao) {
    setOcupado(acao);
    try {
      const p = await passo(a.pedidoId, acao);
      // Não pago: levar o dinheiro à loja ou, com a maquininha da loja (híbrida), devolvê-la.
      const aviso = acao === 'entregue' ? avisoDepoisDoEntregue(p, a) : null;
      if (aviso) Alert.alert(aviso.titulo, aviso.mensagem);
    } catch (err) {
      Alert.alert('Não foi possível', mensagemDoPasso(err));
    } finally {
      setOcupado(null);
    }
  }

  function tocar(acao) {
    const c = confirmacaoDoPasso(a, acao);
    if (!c) return executar(acao);
    Alert.alert(c.titulo, c.mensagem, [
      { text: 'Voltar', style: 'cancel' },
      { text: c.botao, style: acao === 'entregue' ? 'default' : 'destructive', onPress: () => executar(acao) },
    ]);
  }

  const abrir = (c) => Linking.openURL(c.link).catch(() => Alert.alert('Não foi possível abrir', c.link));

  return (
    <View style={[s.card, alerta ? s.cardAlerta : s.cardAceito]}>
      <Text style={[s.etapa, alerta && s.etapaAlerta]} accessibilityLiveRegion="polite">
        {TITULO_SITUACAO[a.situacao] ?? 'A caminho da loja'}
      </Text>
      {a.situacao === 'DINHEIRO_PENDENTE' ? (
        <View style={s.faixaDinheiro} accessibilityRole="alert">
          <Ionicons name="cash" size={26} color={tema.cores.textoInverso} />
          <Text style={s.faixaDinheiroTexto}>Leve {formatarPreco(a.dinheiroCentavos)} à loja antes de pegar outro pedido.</Text>
        </View>
      ) : null}
      {a.situacao === 'REFAZENDO' ? <Text style={s.linha}>Você perdeu este pedido. A loja refaz e avisa você quando estiver pronto.</Text> : null}
      <Text style={s.loja}>
        {a.loja.nome}
        {a.numeroDia ? ` · pedido nº ${a.numeroDia}` : ''}
      </Text>
      {a.loja.endereco ? <Text style={s.linha}>Buscar em: {a.loja.endereco}</Text> : null}
      <Text style={s.linhaForte}>Entregar para: {a.cliente.nome}</Text>
      {a.cliente.rua ? <Text style={s.linha}>{a.cliente.rua}</Text> : null}
      <Text style={s.linha}>Bairro: {a.bairroNome}</Text>
      {a.cliente.complemento ? <Text style={s.linha}>Complemento: {a.cliente.complemento}</Text> : null}
      {a.cliente.referencia ? <Text style={s.linha}>Referência: {a.cliente.referencia}</Text> : null}
      <Text style={s.linhaForte}>{textoPagamento(a)}</Text>
      <Text style={[s.cobrar, a.cobrarCentavos ? s.cobrarDinheiro : null]}>{textoCobrar(a)}</Text>
      {a.observacao ? <Text style={s.linha}>Obs.: {a.observacao}</Text> : null}
      {a.temBebidaAlcoolica ? <Text style={s.alcool}>Bebida alcoólica (+18): confira um documento com foto na entrega.</Text> : null}
      <Text style={s.taxa}>
        Você recebe {formatarPreco(a.valorEntregadorCentavos)}
        {textoBonus(a) ? ` (${textoBonus(a).replace(/^I/, 'i')})` : ''}
      </Text>

      {ligarEmDestaque && ligarCliente ? (
        <Pressable
          onPress={() => abrir(ligarCliente)}
          accessibilityRole="button"
          accessibilityLabel="Ligar para o cliente"
          style={({ pressed }) => [s.ligarDestaque, pressed && s.pressionado]}
        >
          <Ionicons name="call" size={24} color={tema.cores.textoInverso} />
          <Text style={s.ligarDestaqueTexto}>Ligar para o cliente</Text>
        </Pressable>
      ) : null}
      {faltaNaoAtendeuMs > 0 ? (
        <Text style={s.contagem}>"Cliente não atendeu" disponível em {textoContagem(faltaNaoAtendeuMs)}</Text>
      ) : null}

      {botoes.length ? (
        <View style={s.botoes}>
          {botoes.map((b) => (
            <Pressable
              key={b.acao}
              onPress={() => tocar(b.acao)}
              disabled={ocupado != null}
              accessibilityRole="button"
              accessibilityState={{ busy: ocupado === b.acao, disabled: ocupado != null }}
              style={({ pressed }) => [s.botao, b.principal ? s.botaoPrincipal : b.perigo ? s.botaoPerigo : s.botaoNeutro, pressed && s.pressionado]}
            >
              <Text style={[s.botaoTexto, b.principal ? s.botaoTextoPrincipal : b.perigo ? s.botaoTextoPerigo : null]}>
                {ocupado === b.acao ? 'Aguarde…' : b.rotulo}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={s.contatos}>
        {contatos.map((c) => (
          <Pressable
            key={c.chave}
            onPress={() => abrir(c)}
            accessibilityRole="button"
            accessibilityLabel={`${c.rotulo} para ${c.quem.toLowerCase() === 'cliente' ? 'o cliente' : 'a loja'}`}
            style={({ pressed }) => [s.contato, pressed && s.pressionado]}
          >
            <Ionicons name={c.icone} size={18} color={tema.cores.acaoTexto} />
            <Text style={s.contatoTexto}>
              {c.rotulo} · {c.quem}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    card: { padding: t.espaco.md, gap: 4, borderRadius: t.raio.normal, borderWidth: 2, backgroundColor: t.cores.superficie },
    cardAceito: { borderColor: t.cores.sucesso },
    cardAlerta: { borderColor: t.cores.erro },
    etapa: { color: t.cores.sucesso, fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.medio },
    etapaAlerta: { color: t.cores.erro },
    faixaDinheiro: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.espaco.sm,
      padding: t.espaco.md,
      borderRadius: t.raio.pequeno,
      backgroundColor: t.cores.erro,
      marginVertical: t.espaco.sm,
    },
    faixaDinheiroTexto: { flex: 1, color: t.cores.textoInverso, fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.medio },
    loja: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    linha: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, lineHeight: 21 },
    linhaForte: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.forte, lineHeight: 21 },
    cobrar: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.forte },
    alcool: { fontSize: t.fontes.tamanho.normal, color: t.cores.erro, fontWeight: t.fontes.peso.pesado },
    cobrarDinheiro: { color: t.cores.acaoTexto, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado },
    taxa: { fontSize: t.fontes.tamanho.normal, color: t.cores.acaoTexto, fontWeight: t.fontes.peso.forte },
    ligarDestaque: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: t.espaco.sm,
      minHeight: 56,
      borderRadius: t.raio.pequeno,
      backgroundColor: t.cores.sucesso,
      marginTop: t.espaco.sm,
    },
    ligarDestaqueTexto: { color: t.cores.textoInverso, fontWeight: t.fontes.peso.pesado, fontSize: t.fontes.tamanho.medio },
    contagem: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textAlign: 'center', marginTop: 4 },
    botoes: { gap: t.espaco.sm, marginTop: t.espaco.sm },
    botao: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: t.raio.pequeno, borderWidth: 1 },
    botaoPrincipal: { backgroundColor: t.cores.acao, borderColor: t.cores.acao },
    botaoNeutro: { borderColor: t.cores.borda },
    botaoPerigo: { borderColor: t.cores.erro },
    botaoTexto: { color: t.cores.texto, fontWeight: t.fontes.peso.forte, fontSize: t.fontes.tamanho.medio },
    botaoTextoPrincipal: { color: t.cores.textoAcao, fontWeight: t.fontes.peso.pesado },
    botaoTextoPerigo: { color: t.cores.erro },
    contatos: { flexDirection: 'row', flexWrap: 'wrap', gap: t.espaco.sm, marginTop: t.espaco.sm },
    contato: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 44,
      paddingHorizontal: t.espaco.md,
      borderRadius: t.raio.pequeno,
      borderWidth: 1,
      borderColor: t.cores.borda,
    },
    contatoTexto: { color: t.cores.acaoTexto, fontWeight: t.fontes.peso.forte },
    pressionado: { opacity: 0.8 },
  });
