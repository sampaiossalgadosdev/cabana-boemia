import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { ehMontar, fracao, idsDosSabores, podeEscolherSabor, textoDosSabores, tipoTravado } from '@restaurante/shared/pizza';
import { useCardapio } from '../estado/Cardapio.js';
import { useCarrinho } from '../estado/Carrinho.js';
import { AvisosNaTela } from '../estado/Avisos.js';
import { OBSERVACAO_MAX, QUANTIDADE_MAX } from '../logica/carrinho.js';
import { limiteParaAdicionar } from '../logica/cardapio.js';
import { limiteDaLinha } from '../logica/sacola.js';
import { formatarPreco } from '../logica/dinheiro.js';
import { filtrarSabores, oQueFalta, pizzaDaEscolha, precoDaEscolha, saboresDoCardapio, tamanhoComporta } from '../logica/pizza.js';
import { Botao, ImagemProduto, Quantidade } from '../componentes/basicos.js';
import { OpcaoPizza } from '../componentes/Pizza.js';
import { ComTemaDaLoja } from '../componentes/Loja.js';
import { useEstilos, useTema } from '../tema/tema.js';

const NOME_ABA = { SALGADA: 'Salgadas', DOCE: 'Doces' };

/**
 * Pizza (modal): sabor do cardápio (tamanho obrigatório, borda opcional) ou o "Monte sua pizza"
 * (1. tamanho; 2. de 1 até o máximo de sabores do tamanho, só salgadas ou só doces: escolhido o
 * primeiro, a outra aba fica desabilitada; sem nenhum, as duas voltam). A borda só libera depois
 * do tamanho (o preço dela depende dele). O preço mostrado é prévia: a API cobra o do banco.
 * Com `linha` (vindo da sacola), edita a pizza da sacola.
 */
export default function TelaPizza() {
  return (
    <ComTemaDaLoja>
      <Pizza />
    </ComTemaDaLoja>
  );
}

function Pizza() {
  const { id, linha } = useLocalSearchParams();
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { bottom, top } = useSafeAreaInsets();
  const recuoTopo = Platform.OS === 'ios' ? 0 : top;
  const { produtosPorId, categorias, pizzaria, podePedir, slug, loja } = useCardapio();
  const carrinho = useCarrinho();

  const item = linha ? carrinho.itens.find((i) => i.id === linha) : null;
  const produto = produtosPorId.get(Number(id ?? item?.produtoId)) ?? null;
  const montar = ehMontar(produto);
  const tamanhos = pizzaria?.tamanhos ?? [];
  const bordas = pizzaria?.bordas ?? [];
  const todosSabores = useMemo(() => saboresDoCardapio(categorias), [categorias]);

  const [tamanhoId, setTamanhoId] = useState(item?.pizza?.tamanhoId ?? null);
  const [saborIds, setSaborIds] = useState(() => (item?.pizza ? idsDosSabores(item.pizza) : []));
  const [bordaId, setBordaId] = useState(item?.pizza?.bordaId ?? null);
  const [aba, setAba] = useState(() => produtosPorId.get(saborIds[0])?.pizza ?? 'SALGADA');
  const [busca, setBusca] = useState('');

  const itensDaLoja = carrinho.loja?.slug === slug ? carrinho.itens : [];
  const limite = item ? limiteDaLinha(item, carrinho.itens, produto) : limiteParaAdicionar(itensDaLoja, produto);
  const [quantidade, setQuantidade] = useState(() => Math.max(1, Math.min(item?.quantidade ?? 1, limite || 1)));
  const [observacao, setObservacao] = useState(item?.observacao ?? '');

  const fechar = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!produto || !pizzaria) {
    return (
      <View style={[s.tela, s.centro]}>
        <Text style={s.descricao}>Esta pizza não está mais no cardápio.</Text>
        <Botao titulo="Voltar ao cardápio" variante="secundario" onPress={fechar} estilo={{ marginTop: 16 }} />
      </View>
    );
  }

  const tamanho = tamanhos.find((t) => t.id === tamanhoId) ?? null;
  const borda = tamanho && bordaId != null ? (bordas.find((b) => b.id === bordaId) ?? null) : null;
  // Sabor do card: ele mesmo. Monte: os escolhidos que ainda estão no cardápio, na ordem.
  const sabores = montar ? saborIds.map((sid) => produtosPorId.get(sid)).filter(Boolean) : [produto];
  const travado = tipoTravado(sabores);
  const falta = oQueFalta({ tamanho, sabores });
  const semEstoque = limite === 0;
  const podeConfirmar = (item ? true : podePedir) && !semEstoque && !falta;
  const preco = precoDaEscolha(tamanho, borda);

  const escolherTamanho = (t) => {
    setTamanhoId(t.id);
  };
  const alternarSabor = (sabor) => {
    if (saborIds.includes(sabor.id)) return setSaborIds(saborIds.filter((x) => x !== sabor.id));
    if (!podeEscolherSabor(sabores, sabor, tamanho?.maxSabores ?? null).ok) return undefined;
    return setSaborIds([...saborIds, sabor.id]);
  };

  const confirmar = async () => {
    const escolha = pizzaDaEscolha({ tamanho, sabores, borda });
    if (item) {
      carrinho.editar(item.id, { quantidade, observacao, pizza: escolha.pizza, nome: escolha.nome, precoCentavos: escolha.precoCentavos });
      return fechar();
    }
    const daLoja = { slug, nome: loja?.nome || slug };
    if (!(await carrinho.confirmarLoja(daLoja))) return undefined;
    carrinho.adicionar({ id: produto.id, nome: escolha.nome, precoCentavos: escolha.precoCentavos }, quantidade, observacao, daLoja, [], escolha.pizza);
    return fechar();
  };

  const saboresDaAba = filtrarSabores(todosSabores[aba], busca);
  const fracaoAtual = fracao(sabores.length);

  return (
    <KeyboardAvoidingView style={s.tela} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.conteudo} keyboardShouldPersistTaps="handled">
        {produto.imagemUrl ? (
          <ImagemProduto url={produto.imagemUrl} estilo={[s.foto, { marginTop: recuoTopo }]} />
        ) : (
          <View style={[s.semFoto, { marginTop: recuoTopo }]} />
        )}
        <View style={s.corpo}>
          <Text style={s.nome} accessibilityRole="header">
            {produto.nome}
          </Text>
          {montar ? (
            <Text style={s.descricao}>Escolha o tamanho e os sabores (só salgados ou só doces). Os sabores dividem a pizza em partes iguais.</Text>
          ) : produto.descricao ? (
            <Text style={s.descricao}>{produto.descricao}</Text>
          ) : null}

          {/* 1. Tamanho */}
          <Secao titulo={montar ? '1. Tamanho' : 'Tamanho'} obrigatorio />
          <View style={s.opcoes}>
            {tamanhos.map((t) => {
              const comporta = !montar || tamanhoComporta(t, sabores.length);
              return (
                <OpcaoPizza
                  key={t.id}
                  titulo={t.nome}
                  detalhe={`${t.fatias} fatias${montar ? ` · ${textoDosSabores(t.maxSabores).toLowerCase()}` : ''}${
                    comporta ? '' : ' · tire sabores para escolher'
                  }`}
                  valor={formatarPreco(t.precoCentavos)}
                  marcado={t.id === tamanhoId}
                  desabilitado={!comporta}
                  onPress={() => escolherTamanho(t)}
                />
              );
            })}
          </View>

          {/* 2. Sabores (só no Monte sua pizza) */}
          {montar && (
            <>
              <Secao titulo="2. Sabores" obrigatorio />
              <Text style={s.dica}>
                {tamanho
                  ? `${textoDosSabores(tamanho.maxSabores)} · escolhidos ${sabores.length} de ${tamanho.maxSabores}`
                  : 'Escolha o tamanho primeiro para ver quantos sabores cabem.'}
              </Text>
              {sabores.length > 0 && (
                <View style={s.escolhidos}>
                  {sabores.map((sb) => (
                    <Pressable
                      key={sb.id}
                      onPress={() => alternarSabor(sb)}
                      accessibilityRole="button"
                      accessibilityLabel={`Tirar ${sb.nome}`}
                      style={s.chip}
                    >
                      <Text style={s.chipTexto}>{fracaoAtual ? `${fracaoAtual} ${sb.nome}` : sb.nome}</Text>
                      <Ionicons name="close" size={14} color={tema.cores.textoAcao} />
                    </Pressable>
                  ))}
                </View>
              )}
              <View style={s.abas} accessibilityRole="tablist">
                {['SALGADA', 'DOCE'].map((tipo) => {
                  const bloqueada = travado != null && travado !== tipo;
                  const ativa = aba === tipo;
                  return (
                    <Pressable
                      key={tipo}
                      onPress={() => setAba(tipo)}
                      disabled={bloqueada || !todosSabores[tipo].length}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: ativa, disabled: bloqueada }}
                      style={[s.aba, ativa && s.abaAtiva, bloqueada && s.abaBloqueada]}
                    >
                      <Text style={[s.abaTexto, ativa && s.abaTextoAtivo, bloqueada && s.textoBloqueado]}>
                        {NOME_ABA[tipo]} ({todosSabores[tipo].length})
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {travado && (
                <Text style={s.dica}>
                  Não dá para misturar doce com salgado. Para trocar, tire os sabores {travado === 'DOCE' ? 'doces' : 'salgados'}.
                </Text>
              )}
              <TextInput
                value={busca}
                onChangeText={setBusca}
                placeholder="Buscar pelo nome ou número"
                placeholderTextColor={tema.cores.textoDesabilitado}
                style={s.busca}
                accessibilityLabel="Buscar sabor"
              />
              <View style={s.opcoes}>
                {saboresDaAba.map((sb) => {
                  const marcado = saborIds.includes(sb.id);
                  const pode = podeEscolherSabor(sabores, sb, tamanho?.maxSabores ?? null).ok;
                  return (
                    <OpcaoPizza
                      key={sb.id}
                      multipla
                      titulo={sb.nome}
                      detalhe={sb.descricao}
                      marcado={marcado}
                      desabilitado={!tamanho || (!marcado && !pode)}
                      onPress={() => alternarSabor(sb)}
                    />
                  );
                })}
                {!saboresDaAba.length && <Text style={s.dica}>Nenhum sabor encontrado.</Text>}
              </View>
            </>
          )}

          {/* Borda */}
          {bordas.length > 0 && (
            <>
              <Secao titulo={montar ? '3. Borda recheada' : 'Borda recheada'} />
              {!tamanho && <Text style={s.dica}>Escolha o tamanho para ver o preço da borda.</Text>}
              <View style={s.opcoes}>
                <OpcaoPizza titulo="Sem borda" marcado={bordaId == null} desabilitado={!tamanho} onPress={() => setBordaId(null)} />
                {bordas.map((b) => (
                  <OpcaoPizza
                    key={b.id}
                    titulo={b.nome}
                    valor={tamanho ? (tamanho.bordaPrecoCentavos ? `+ ${formatarPreco(tamanho.bordaPrecoCentavos)}` : 'Grátis') : null}
                    marcado={bordaId === b.id}
                    desabilitado={!tamanho}
                    onPress={() => setBordaId(b.id)}
                  />
                ))}
              </View>
            </>
          )}

          <Text style={s.rotulo}>Quantidade</Text>
          <View style={s.linhaQtd}>
            <Quantidade valor={quantidade} maximo={Math.max(1, Math.min(QUANTIDADE_MAX, limite))} onMudar={setQuantidade} />
          </View>

          <View style={s.rotuloLinha}>
            <Text style={s.rotulo}>Observação</Text>
            <Text style={s.contador}>
              {observacao.length}/{OBSERVACAO_MAX}
            </Text>
          </View>
          <TextInput
            value={observacao}
            onChangeText={setObservacao}
            maxLength={OBSERVACAO_MAX}
            placeholder="Ex.: sem cebola, bem assada…"
            placeholderTextColor={tema.cores.textoDesabilitado}
            multiline
            style={s.observacao}
            accessibilityLabel="Observação"
          />
        </View>
      </ScrollView>

      <View style={[s.rodape, { paddingBottom: bottom + 12 }]}>
        {semEstoque ? (
          <Text style={s.aviso}>Você já tem na sacola o máximo deste item.</Text>
        ) : !item && !podePedir ? (
          <Text style={s.aviso}>Fechado agora: dá para ver o cardápio, mas não para pedir.</Text>
        ) : falta ? (
          <Text style={s.aviso}>{falta}</Text>
        ) : null}
        <Botao
          titulo={`${item ? 'Salvar alterações' : 'Adicionar'}${preco != null ? ` · ${formatarPreco(preco * quantidade)}` : ''}`}
          onPress={confirmar}
          desabilitado={!podeConfirmar}
          bloco
        />
      </View>

      <Pressable onPress={fechar} accessibilityRole="button" accessibilityLabel="Fechar" style={[s.fechar, { top: recuoTopo + 12 }]} hitSlop={10}>
        <Ionicons name="close" size={24} color={tema.cores.texto} />
      </Pressable>
      <AvisosNaTela distanciaDoFim={110} />
    </KeyboardAvoidingView>
  );
}

function Secao({ titulo, obrigatorio = false }) {
  const s = useEstilos(criarEstilos);
  return (
    <View style={s.secao}>
      <Text style={s.secaoTitulo} accessibilityRole="header">
        {titulo}
      </Text>
      <Text style={[s.selo, obrigatorio && s.seloObrigatorio]}>{obrigatorio ? 'Obrigatório' : 'Opcional'}</Text>
    </View>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.superficie },
    centro: { alignItems: 'center', justifyContent: 'center', padding: 32 },
    conteudo: { paddingBottom: 24 },
    foto: { width: '100%', aspectRatio: 16 / 10 },
    semFoto: { height: 56 },
    corpo: { padding: 16, gap: 8 },
    nome: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    descricao: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, lineHeight: 21 },
    secao: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
    secaoTitulo: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    selo: {
      fontSize: t.fontes.tamanho.pequeno,
      color: t.cores.textoSuave,
      backgroundColor: t.cores.fundo,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 8,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    seloObrigatorio: { color: t.cores.textoAcao, backgroundColor: t.cores.acao, fontWeight: t.fontes.peso.forte },
    dica: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    opcoes: { gap: 8 },
    escolhidos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: t.cores.acao,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    chipTexto: { color: t.cores.textoAcao, fontSize: t.fontes.tamanho.pequeno, fontWeight: t.fontes.peso.forte },
    abas: { flexDirection: 'row', gap: 8, marginTop: 4 },
    aba: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 10,
      borderRadius: t.raio.pilula,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    abaAtiva: { backgroundColor: t.cores.acao, borderColor: t.cores.acao },
    abaBloqueada: { backgroundColor: t.cores.fundo },
    abaTexto: { color: t.cores.texto, fontWeight: t.fontes.peso.medio },
    abaTextoAtivo: { color: t.cores.textoAcao },
    textoBloqueado: { color: t.cores.textoDesabilitado },
    busca: {
      borderWidth: 1,
      borderColor: t.cores.borda,
      borderRadius: t.raio.pequeno,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: t.fontes.tamanho.normal,
      color: t.cores.texto,
      backgroundColor: t.cores.fundo,
    },
    rotulo: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.texto, marginTop: 12 },
    rotuloLinha: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
    contador: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    linhaQtd: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    observacao: {
      minHeight: 88,
      borderWidth: 1,
      borderColor: t.cores.borda,
      borderRadius: t.raio.pequeno,
      padding: 12,
      fontSize: t.fontes.tamanho.normal,
      color: t.cores.texto,
      textAlignVertical: 'top',
      backgroundColor: t.cores.fundo,
    },
    rodape: {
      paddingHorizontal: 16,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
      gap: 8,
    },
    aviso: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, textAlign: 'center' },
    fechar: {
      position: 'absolute',
      top: 12,
      right: 12,
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: t.cores.superficie,
      alignItems: 'center',
      justifyContent: 'center',
      elevation: 3,
      shadowColor: t.cores.sombra,
      shadowOpacity: 0.15,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
    },
  });
