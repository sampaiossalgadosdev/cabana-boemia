/**
 * Abas da área do dono da loja no app: Início (a loja como o cliente vê e o relatório do dia da
 * retaguarda), Pedidos (Delivery e Salão, só visualização, em tempo real) e Perfil (dados da loja e
 * da conta, trocar senha, sair de todos os aparelhos). Nenhuma ação sobre pedidos: o balcão é do PDV.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { formatarTelefone } from '@restaurante/shared/telefone';
import * as api from '../lib/api.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { useParceiro } from '../estado/Parceiro.js';
import { useTempoRealDaLoja } from '../estado/TempoRealDaLoja.js';
import { situacaoDaLoja } from '../logica/lojas.js';
import {
  ABAS_DE_PEDIDOS,
  diaDeBrasilia,
  itensParaMostrar,
  linhaDoPedido,
  linhasDasComandas,
  mudarDia,
  pedidosDoDelivery,
  resumoDoRelatorio,
  rotuloDoDia,
} from '../logica/areaLoja.js';
import { Botao } from './basicos.js';
import { Campo, TextoErro } from './formulario.js';
import { LogoLoja } from './Loja.js';

const NOME_PAPEL = { DONO: 'Dono da loja', ADMIN: 'Administrador da plataforma' };
const semRede = (err) => (err?.status ? err.message : 'Sem conexão. Confira a internet.');

/** Carrega com o `chamar` do parceiro; recarrega quando `deps` mudam. 401/403 a sessão já trata. */
function useCarga(buscar, deps) {
  const [estado, setEstado] = useState({ dados: null, erro: '', carregando: true });
  const ultima = useRef(0);
  const carregar = useCallback(async () => {
    const n = ++ultima.current;
    setEstado((e) => ({ ...e, carregando: true }));
    try {
      const dados = await buscar();
      if (n === ultima.current) setEstado({ dados, erro: '', carregando: false });
    } catch (err) {
      if (n === ultima.current) setEstado((e) => ({ ...e, erro: semRede(err), carregando: false }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    carregar();
  }, [carregar]);
  return { ...estado, recarregar: carregar };
}

// ───────── Início ─────────

export function InicioDaLoja({ loja, cabecalhoExtra = null }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { chamar } = useParceiro();
  const { versao } = useTempoRealDaLoja();
  const hoje = diaDeBrasilia();
  const [dia, setDia] = useState(null); // null = hoje (dia operacional, a API resolve)
  const relatorio = useCarga(() => chamar((t, l) => api.buscarRelatorioDoDia(t, l, dia ?? 'hoje')), [chamar, dia, versao]);
  const situacao = useCarga(async () => {
    if (!loja?.slug) return null;
    try {
      const c = await api.buscarCardapioDaLoja(loja.slug, undefined, { forcar: true });
      return situacaoDaLoja({ aberta: c.aberto, proximaAbertura: c.proximaAbertura });
    } catch (err) {
      if (err?.status === 404) return 'Inativa: fora da vitrine';
      throw err;
    }
  }, [loja?.slug, versao]);
  const r = resumoDoRelatorio(relatorio.dados);

  return (
    <ScrollView
      contentContainerStyle={s.corpo}
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => (relatorio.recarregar(), situacao.recarregar())} />}
    >
      <View style={s.vitrine}>
        {cabecalhoExtra ?? (loja ? <LogoLoja nome={loja.nome} logoUrl={loja.logoUrl} tamanho={88} /> : null)}
        <Text style={s.titulo}>{loja?.nome ?? ' '}</Text>
        {situacao.dados ? <Text style={s.suave}>{situacao.dados}</Text> : null}
      </View>

      <View style={s.linhaDia}>
        <Pressable onPress={() => setDia(mudarDia(dia ?? hoje, -1))} accessibilityRole="button" accessibilityLabel="Dia anterior" hitSlop={8} style={s.seta}>
          <Ionicons name="chevron-back" size={22} color={tema.cores.acaoTexto} />
        </Pressable>
        <Text style={s.diaTexto} accessibilityLiveRegion="polite">
          Relatório · {rotuloDoDia(dia, hoje)}
        </Text>
        <Pressable
          onPress={() => setDia(mudarDia(dia, 1) >= hoje ? null : mudarDia(dia, 1))}
          disabled={!dia}
          accessibilityRole="button"
          accessibilityLabel="Próximo dia"
          hitSlop={8}
          style={[s.seta, !dia && s.apagado]}
        >
          <Ionicons name="chevron-forward" size={22} color={tema.cores.acaoTexto} />
        </Pressable>
      </View>

      {relatorio.erro ? <TextoErro>{relatorio.erro}</TextoErro> : null}
      {!r ? (
        <Text style={s.suave}>{relatorio.carregando ? 'Carregando…' : ''}</Text>
      ) : (
        <>
          <View style={s.cartoes}>
            {r.cartoes.map((c) => (
              <View key={c.rotulo} style={s.cartaoNumero}>
                <Text style={s.rotulo}>{c.rotulo}</Text>
                <Text style={s.numero}>{c.valor}</Text>
              </View>
            ))}
          </View>
          {r.vazio ? <Text style={s.suave}>Nenhuma venda finalizada neste dia.</Text> : null}
          {r.cancelados ? <Text style={s.suave}>{r.cancelados}</Text> : null}
          {r.formas.length ? (
            <View style={s.cartao}>
              <Text style={s.rotulo}>Formas de pagamento</Text>
              {r.formas.map((f) => (
                <View key={f.nome} style={s.barraLinha}>
                  <View style={s.linhaEntre}>
                    <Text style={s.texto}>
                      {f.nome} <Text style={s.suave}>({f.quantidade})</Text>
                    </Text>
                    <Text style={s.forte}>{f.total}</Text>
                  </View>
                  <View style={s.barraFundo}>
                    <View style={[s.barra, { width: `${Math.max(4, f.proporcao * 100)}%` }]} />
                  </View>
                </View>
              ))}
            </View>
          ) : null}
          {r.origens.length ? (
            <View style={s.cartao}>
              <Text style={s.rotulo}>Por origem</Text>
              {r.origens.map((o) => (
                <View key={o.nome} style={s.linhaEntre}>
                  <Text style={s.texto}>
                    {o.nome} <Text style={s.suave}>({o.quantidade})</Text>
                  </Text>
                  <Text style={s.forte}>{o.total}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {r.maisVendidos.length ? (
            <View style={s.cartao}>
              <Text style={s.rotulo}>Mais vendidos</Text>
              {r.maisVendidos.map((m) => (
                <View key={m.nome} style={s.linhaEntre}>
                  <Text style={[s.texto, s.flex]}>
                    {m.quantidade} {m.nome}
                  </Text>
                  <Text style={s.forte}>{m.total}</Text>
                </View>
              ))}
            </View>
          ) : null}
          <Text style={s.nota}>O mesmo relatório do dia da retaguarda (vendas finalizadas no dia operacional).</Text>
        </>
      )}
    </ScrollView>
  );
}

// ───────── Pedidos ─────────

export function PedidosDaLoja() {
  const s = useEstilos(criarEstilos);
  const [aba, setAba] = useState('delivery');
  const { conectado } = useTempoRealDaLoja();
  return (
    <View style={s.flex}>
      <View style={s.seletor} accessibilityRole="tablist">
        {ABAS_DE_PEDIDOS.map((a) => (
          <Pressable
            key={a.id}
            onPress={() => setAba(a.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: aba === a.id }}
            style={[s.segmento, aba === a.id && s.segmentoAtivo]}
          >
            <Text style={[s.segmentoTexto, aba === a.id && s.segmentoTextoAtivo]}>{a.titulo}</Text>
          </Pressable>
        ))}
      </View>
      {!conectado ? <Text style={s.conexao}>Reconectando… a lista também é atualizada a cada minuto.</Text> : null}
      {aba === 'delivery' ? <ListaDelivery /> : <ListaSalao />}
    </View>
  );
}

function ListaDelivery() {
  const s = useEstilos(criarEstilos);
  const { chamar } = useParceiro();
  const { versao } = useTempoRealDaLoja();
  const [andamento, setAndamento] = useState(true);
  const [aberto, setAberto] = useState(null);
  const carga = useCarga(() => chamar((t, l) => api.buscarPedidosDaLoja(t, l)), [chamar, versao]);
  const pedidos = pedidosDoDelivery(carga.dados?.pedidos, { andamento });
  return (
    <ScrollView contentContainerStyle={s.corpo} refreshControl={<RefreshControl refreshing={false} onRefresh={carga.recarregar} />}>
      <View style={s.filtros}>
        <Filtro titulo="Em andamento" ativo={andamento} onPress={() => setAndamento(true)} />
        <Filtro titulo="Todos de hoje" ativo={!andamento} onPress={() => setAndamento(false)} />
      </View>
      {carga.erro ? <TextoErro>{carga.erro}</TextoErro> : null}
      {carga.dados && !pedidos.length ? <Text style={s.suave}>{andamento ? 'Nenhum pedido em andamento.' : 'Nenhum pedido hoje.'}</Text> : null}
      {pedidos.map((p) => {
        const l = linhaDoPedido(p);
        const expandido = aberto === p.id;
        return (
          <Pressable
            key={p.id}
            onPress={() => setAberto(expandido ? null : p.id)}
            accessibilityRole="button"
            accessibilityState={{ expanded: expandido }}
            style={[s.cartao, l.cancelado && s.cancelado]}
          >
            <View style={s.linhaEntre}>
              <Text style={[s.forte, s.flex]}>{l.titulo}</Text>
              <Text style={s.forte}>{l.total}</Text>
            </View>
            <Text style={[s.etiqueta, l.aberto ? s.etiquetaAberta : null]}>{l.status}</Text>
            <Text style={s.suave}>
              {l.origem} · {l.quando}
              {l.pagamento ? ` · ${l.pagamento}` : ''}
            </Text>
            {l.onde ? <Text style={s.texto}>{l.onde}</Text> : null}
            {l.entregador ? <Text style={s.suave}>{l.entregador}</Text> : null}
            {expandido ? <DetalheItens pedido={p} /> : null}
          </Pressable>
        );
      })}
      <Text style={s.nota}>Só para acompanhar: aceitar, mudar o status, finalizar e cancelar continuam no PDV.</Text>
    </ScrollView>
  );
}

function ListaSalao() {
  const s = useEstilos(criarEstilos);
  const { chamar } = useParceiro();
  const { versao } = useTempoRealDaLoja();
  const [aberto, setAberto] = useState(null);
  const carga = useCarga(() => chamar((t, l) => api.buscarComandasDaLoja(t, l)), [chamar, versao]);
  const comandas = carga.dados?.comandas ?? [];
  const linhas = linhasDasComandas(comandas);
  return (
    <ScrollView contentContainerStyle={s.corpo} refreshControl={<RefreshControl refreshing={false} onRefresh={carga.recarregar} />}>
      {carga.erro ? <TextoErro>{carga.erro}</TextoErro> : null}
      {carga.dados && !linhas.length ? <Text style={s.suave}>Nenhuma comanda aberta.</Text> : null}
      {linhas.map((c) => {
        const expandido = aberto === c.id;
        return (
          <Pressable key={c.id} onPress={() => setAberto(expandido ? null : c.id)} accessibilityRole="button" accessibilityState={{ expanded: expandido }} style={s.cartao}>
            <View style={s.linhaEntre}>
              <Text style={[s.forte, s.flex]}>
                {c.titulo}
                {c.mesa ? <Text style={s.suave}> · {c.mesa}</Text> : null}
              </Text>
              <Text style={s.forte}>{c.total}</Text>
            </View>
            <Text style={s.suave}>
              {c.itens} · aberta {c.aberta}
              {c.abertaPor ? ` ${c.abertaPor}` : ''}
            </Text>
            {expandido ? <DetalheItens pedido={comandas.find((x) => x.id === c.id)} /> : null}
          </Pressable>
        );
      })}
      <Text style={s.nota}>Só para acompanhar: lançar, receber e finalizar continuam no PDV e no Taaki Garçom.</Text>
    </ScrollView>
  );
}

function DetalheItens({ pedido }) {
  const s = useEstilos(criarEstilos);
  const itens = itensParaMostrar(pedido?.itens);
  return (
    <View style={s.detalhe}>
      {itens.length ? null : <Text style={s.suave}>Sem itens.</Text>}
      {itens.map((i) => (
        <View key={i.chave}>
          <View style={s.linhaEntre}>
            <Text style={[s.texto, s.flex]}>{i.texto}</Text>
            <Text style={s.texto}>{i.total}</Text>
          </View>
          {i.adicionais.map((a) => (
            <Text key={a} style={s.suave}>
              {'  '}
              {a}
            </Text>
          ))}
          {i.observacao ? <Text style={s.obs}>OBS: {i.observacao}</Text> : null}
        </View>
      ))}
      {pedido?.observacao ? <Text style={s.obs}>Obs. do pedido: {pedido.observacao}</Text> : null}
    </View>
  );
}

function Filtro({ titulo, ativo, onPress }) {
  const s = useEstilos(criarEstilos);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: ativo }} style={[s.filtro, ativo && s.filtroAtivo]}>
      <Text style={[s.filtroTexto, ativo && s.filtroTextoAtivo]}>{titulo}</Text>
    </Pressable>
  );
}

// ───────── Perfil ─────────

export function PerfilDaLoja({ loja }) {
  const s = useEstilos(criarEstilos);
  const { usuario, papel, sair, sairDeTodos, escolherLoja, chamar } = useParceiro();
  const admin = papel === 'ADMIN';
  const [senhaAberta, setSenhaAberta] = useState(false);
  const dados = useCarga(async () => {
    const [perfil, config] = await Promise.all([
      chamar((t, l) => api.buscarPerfilDaRetaguarda(t, l)).catch(() => null),
      chamar((t, l) => api.buscarConfigDaRetaguarda(t, l)).catch(() => null),
    ]);
    return { perfil: perfil?.perfil ?? null, config: config?.config ?? null };
  }, [chamar, loja?.slug]);
  const perfil = dados.dados?.perfil;
  const config = dados.dados?.config;

  const confirmarSair = () =>
    Alert.alert('Sair da área da loja?', 'Para voltar, entre de novo com o seu e-mail e senha. Para pedir como cliente, entre com o seu celular.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive', onPress: sair },
    ]);
  const confirmarSairDeTodos = () =>
    Alert.alert(
      'Sair de todos os aparelhos',
      'Sua conta sai da retaguarda, do PDV e do app em todos os aparelhos, inclusive este. Use se perdeu um celular ou desconfia que alguém sabe sua senha.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Sair de todos',
          style: 'destructive',
          onPress: () => sairDeTodos().catch((err) => Alert.alert('Não foi possível', semRede(err))),
        },
      ],
    );

  const whatsapp = config?.whatsappNumero ? formatarTelefone(config.whatsappNumero.replace(/^55/, '')) || config.whatsappNumero : null;
  return (
    <ScrollView contentContainerStyle={s.corpo}>
      <View style={s.cartao}>
        <Text style={s.rotulo}>Loja</Text>
        <Text style={s.forte}>{loja?.nome ?? ' '}</Text>
        {perfil?.endereco ? <Text style={s.texto}>{perfil.endereco}</Text> : null}
        {whatsapp ? <Text style={s.texto}>WhatsApp: {whatsapp}</Text> : null}
        {config?.tempoEstimadoPadraoMin ? <Text style={s.suave}>Tempo de entrega padrão: {config.tempoEstimadoPadraoMin} min</Text> : null}
        {config?.modoEntrega ? <Text style={s.suave}>Entrega: {config.modoEntrega === 'PLATAFORMA' ? 'entregadores do Taaki' : 'motoboy próprio'}</Text> : null}
        <Text style={s.nota}>Para mudar o cadastro, use a retaguarda (Configurações e Perfil da loja).</Text>
        {admin ? <Botao titulo="Trocar de loja" variante="secundario" onPress={() => escolherLoja(null)} /> : null}
      </View>
      <View style={s.cartao}>
        <Text style={s.rotulo}>Sua conta</Text>
        <Text style={s.forte}>{usuario?.nome ?? ' '}</Text>
        <Text style={s.suave}>{usuario?.email ?? ''}</Text>
        <Text style={s.suave}>{NOME_PAPEL[papel] ?? ''}</Text>
      </View>
      <Botao titulo="Trocar minha senha" variante="secundario" onPress={() => setSenhaAberta(true)} bloco />
      <Botao titulo="Sair de todos os aparelhos" variante="secundario" onPress={confirmarSairDeTodos} bloco />
      <Botao titulo="Sair" variante="secundario" onPress={confirmarSair} bloco />
      <TrocarSenha aberto={senhaAberta} aoFechar={() => setSenhaAberta(false)} />
    </ScrollView>
  );
}

function TrocarSenha({ aberto, aoFechar }) {
  const s = useEstilos(criarEstilos);
  const { trocarSenha } = useParceiro();
  const [f, setF] = useState({ atual: '', nova: '', confirmar: '' });
  const [erros, setErros] = useState({});
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    if (aberto) {
      setF({ atual: '', nova: '', confirmar: '' });
      setErros({});
    }
  }, [aberto]);

  async function salvar() {
    const e = {};
    if (!f.atual) e.atual = 'Informe a senha atual';
    if (f.nova.length < 8) e.nova = 'A senha nova precisa ter pelo menos 8 caracteres';
    else if (f.nova === f.atual) e.nova = 'A senha nova precisa ser diferente da atual';
    if (!e.nova && f.confirmar !== f.nova) e.confirmar = 'As senhas não conferem';
    setErros(e);
    if (Object.keys(e).length) return;
    setSalvando(true);
    try {
      await trocarSenha(f.atual, f.nova);
      aoFechar();
      Alert.alert('Senha trocada', 'A sua conta saiu dos outros aparelhos (retaguarda, PDV e outros celulares). Aqui ela continua aberta.');
    } catch (err) {
      if (err?.codigo === 'SENHA_ATUAL_INCORRETA') setErros({ atual: 'A senha atual não confere' });
      else setErros({ geral: semRede(err) });
    } finally {
      setSalvando(false);
    }
  }

  const campo = (nome, rotulo, conteudo) => (
    <Campo
      rotulo={rotulo}
      value={f[nome]}
      onChangeText={(v) => {
        setF((x) => ({ ...x, [nome]: v }));
        setErros((x) => ({ ...x, [nome]: undefined, geral: undefined }));
      }}
      erro={erros[nome]}
      secureTextEntry
      autoCapitalize="none"
      textContentType={conteudo}
      maxLength={72}
    />
  );
  return (
    <Modal visible={aberto} animationType="slide" onRequestClose={aoFechar}>
      <SafeAreaView style={s.modal} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={s.corpo} keyboardShouldPersistTaps="handled">
          <Text style={s.titulo}>Trocar minha senha</Text>
          <Text style={s.suave}>A sua conta sai dos outros aparelhos (retaguarda, PDV e outros celulares). Aqui ela continua aberta.</Text>
          {campo('atual', 'Senha atual', 'password')}
          {campo('nova', 'Senha nova (mínimo 8 caracteres)', 'newPassword')}
          {campo('confirmar', 'Repita a senha nova', 'newPassword')}
          <TextoErro>{erros.geral}</TextoErro>
          <Botao titulo="Trocar senha" onPress={salvar} carregando={salvando} bloco />
          <Botao titulo="Cancelar" variante="texto" onPress={aoFechar} bloco />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    flex: { flex: 1 },
    corpo: { padding: t.espaco.lg, gap: t.espaco.md, paddingBottom: t.espaco.lg * 2 },
    modal: { flex: 1, backgroundColor: t.cores.fundo },
    vitrine: { alignItems: 'center', gap: t.espaco.sm, paddingVertical: t.espaco.md },
    titulo: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto, textAlign: 'center' },
    linhaDia: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    seta: { padding: 8, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    apagado: { opacity: 0.3 },
    diaTexto: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    cartoes: { flexDirection: 'row', flexWrap: 'wrap', gap: t.espaco.sm },
    cartaoNumero: {
      flexGrow: 1,
      flexBasis: '45%',
      padding: t.espaco.md,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
      gap: 2,
    },
    numero: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    cartao: {
      padding: t.espaco.md,
      gap: 6,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    cancelado: { opacity: 0.6 },
    rotulo: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textTransform: 'uppercase', fontWeight: t.fontes.peso.medio },
    forte: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    texto: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto },
    suave: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave },
    nota: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textAlign: 'center' },
    obs: { fontSize: t.fontes.tamanho.normal, color: t.cores.texto, fontWeight: t.fontes.peso.forte },
    linhaEntre: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: t.espaco.sm },
    barraLinha: { gap: 4 },
    barraFundo: { height: 8, borderRadius: 4, backgroundColor: t.cores.fundo, overflow: 'hidden' },
    barra: { height: 8, borderRadius: 4, backgroundColor: t.cores.acao },
    etiqueta: {
      alignSelf: 'flex-start',
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 10,
      overflow: 'hidden',
      fontSize: t.fontes.tamanho.pequeno,
      fontWeight: t.fontes.peso.forte,
      color: t.cores.textoSuave,
      backgroundColor: t.cores.fundo,
    },
    etiquetaAberta: { color: t.cores.textoAcao, backgroundColor: t.cores.acao },
    detalhe: { marginTop: 6, paddingTop: 8, borderTopWidth: 1, borderTopColor: t.cores.borda, gap: 6 },
    seletor: {
      flexDirection: 'row',
      margin: t.espaco.lg,
      marginBottom: 0,
      borderRadius: t.raio.normal,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
      overflow: 'hidden',
    },
    segmento: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    segmentoAtivo: { backgroundColor: t.cores.acao },
    segmentoTexto: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.textoSuave },
    segmentoTextoAtivo: { color: t.cores.textoAcao },
    conexao: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textAlign: 'center', marginTop: t.espaco.sm },
    filtros: { flexDirection: 'row', gap: t.espaco.sm },
    filtro: { paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: t.cores.borda, backgroundColor: t.cores.superficie },
    filtroAtivo: { borderColor: t.cores.acaoTexto },
    filtroTexto: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, fontWeight: t.fontes.peso.medio },
    filtroTextoAtivo: { color: t.cores.acaoTexto, fontWeight: t.fontes.peso.forte },
  });
