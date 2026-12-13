import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { Pressable, ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';
import { formatarPreco } from '../logica/dinheiro.js';
import { textoDaFaixa } from '@restaurante/shared/pizza';
import { textoDaFaixaDasOpcoes } from '@restaurante/shared/opcoes';
import { useEstilos } from '../tema/tema.js';
import { ImagemProduto } from './basicos.js';

/**
 * Abas das categorias (faixa horizontal fixa abaixo do topo). Rola só a faixa
 * para manter a ativa visível (no site, scrollIntoView rolava a página junto).
 */
export function AbasCategorias({ categorias, ativa, onSelecionar }) {
  const s = useEstilos(criarEstilos);
  const faixa = useRef(null);
  const posicoes = useRef(new Map());
  useEffect(() => {
    const x = posicoes.current.get(ativa);
    if (x != null) faixa.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
  }, [ativa]);
  return (
    <View style={s.abasFundo}>
      <ScrollView
        ref={faixa}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.abas}
        accessibilityRole="tablist"
      >
        {categorias.map((c) => {
          const selecionada = c.id === ativa;
          return (
            <Pressable
              key={c.id}
              onLayout={(e) => posicoes.current.set(c.id, e.nativeEvent.layout.x)}
              onPress={() => onSelecionar(c.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: selecionada }}
              style={[s.aba, selecionada && s.abaAtiva]}
            >
              <Text style={[s.abaTexto, selecionada && s.abaTextoAtivo]}>{c.nome}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

// Fixo: a SectionList não aceita trocar o viewabilityConfig depois de montada (lança erro).
const VISIBILIDADE = { itemVisiblePercentThreshold: 60 };
function Divisoria() {
  const s = useEstilos(criarEstilos);
  return <View style={s.divisoria} />;
}

/**
 * Card horizontal (texto à esquerda, foto à direita); o card inteiro abre o produto.
 * Pizza: o preço é a faixa dos tamanhos ("R$ 35,00 a R$ 100,00"); o "Monte sua pizza" tem o selo
 * "Meio a meio" e um destaque.
 */
const CardProduto = memo(function CardProduto({ produto, desabilitado, onAbrir, faixaPizza }) {
  const s = useEstilos(criarEstilos);
  // Com escolha obrigatória (ex.: Copo/Jarra): a faixa das opções ("R$ 10,00 a R$ 20,00").
  const preco = produto.pizza
    ? (faixaPizza ?? '')
    : produto.opcoes?.itens?.length
      ? textoDaFaixaDasOpcoes(produto.opcoes.itens)
      : `${formatarPreco(produto.precoCentavos)}${produto.tipoPreco === 'POR_KG' ? ' /kg' : ''}`;
  const montar = produto.pizza === 'MONTAR';
  return (
    <Pressable
      onPress={() => onAbrir(produto)}
      disabled={desabilitado}
      accessibilityRole="button"
      accessibilityLabel={`${produto.nome}${montar ? ', meio a meio' : ''}${produto.alcoolico ? ', bebida alcoólica, maiores de 18' : ''}, ${preco}${desabilitado ? ', fechado agora' : ''}`}
      accessibilityState={{ disabled: Boolean(desabilitado) }}
      style={({ pressed }) => [s.card, montar && s.cardDestaque, pressed && s.cardPressionado]}
    >
      <View style={s.cardTexto}>
        {montar && <Text style={s.selo}>Meio a meio</Text>}
        <Text style={s.nome} numberOfLines={2}>
          {produto.nome}
        </Text>
        {produto.alcoolico ? <Text style={s.seloAlcool}>+18</Text> : null}
        {produto.descricao ? (
          <Text style={s.descricao} numberOfLines={2}>
            {produto.descricao}
          </Text>
        ) : null}
        <View style={s.rodapeCard}>
          <Text style={s.preco}>{preco}</Text>
          {desabilitado && <Text style={s.fechado}>Fechado agora</Text>}
        </View>
      </View>
      <ImagemProduto url={produto.imagemUrl} estilo={s.foto} />
    </Pressable>
  );
});

/**
 * Cardápio em seções (uma por categoria). `ref.irPara(categoriaId)` rola até a
 * seção; `onCategoriaVisivel` diz qual está no topo (para a aba ativa).
 */
export const ListaCardapio = forwardRef(function ListaCardapio(
  { categorias, desabilitado, onAbrir, onCategoriaVisivel, cabecalho, rodape = null, rodapeEspaco = 0, atualizando, onAtualizar, pizzaria = null },
  ref,
) {
  const s = useEstilos(criarEstilos);
  const lista = useRef(null);
  const indoPara = useRef(null);
  // Destino da rolagem pela aba e quantas vezes já tentou (a seção pode estar fora dos itens desenhados).
  const alvo = useRef(null);
  const liberar = useRef(null);
  const rolarAteAlvo = () => {
    if (!alvo.current) return;
    lista.current?.scrollToLocation({ sectionIndex: alvo.current.secao, itemIndex: 0, viewOffset: 0, viewPosition: 0 });
  };
  const sections = categorias.map((c) => ({ key: String(c.id), id: c.id, titulo: c.nome, data: c.produtos }));

  useImperativeHandle(ref, () => ({
    irPara(id) {
      const i = categorias.findIndex((c) => c.id === id);
      if (i < 0) return;
      indoPara.current = id;
      alvo.current = { secao: i, tentativas: 0 };
      rolarAteAlvo();
      clearTimeout(liberar.current);
      liberar.current = setTimeout(() => {
        indoPara.current = null;
        alvo.current = null;
      }, 1500);
    },
  }));

  const aoMudarVisiveis = useRef(({ viewableItems }) => {
    const primeiro = viewableItems.find((v) => v.section);
    if (primeiro && !indoPara.current) onCategoriaVisivel?.(primeiro.section.id);
  }).current;

  const faixaPizza = textoDaFaixa(pizzaria?.faixa ?? null);
  const renderItem = useCallback(
    ({ item }) => <CardProduto produto={item} desabilitado={desabilitado} onAbrir={onAbrir} faixaPizza={faixaPizza} />,
    [desabilitado, onAbrir, faixaPizza],
  );

  return (
    <SectionList
      ref={lista}
      sections={sections}
      keyExtractor={(p) => String(p.id)}
      renderItem={renderItem}
      renderSectionHeader={({ section }) => (
        <Text style={s.secao} accessibilityRole="header">
          {section.titulo}
        </Text>
      )}
      ItemSeparatorComponent={Divisoria}
      ListHeaderComponent={cabecalho}
      ListEmptyComponent={<Text style={s.vazio}>Nenhum item disponível no momento.</Text>}
      ListFooterComponent={
        <>
          {rodape}
          <View style={{ height: 24 + rodapeEspaco }} />
        </>
      }
      stickySectionHeadersEnabled={false}
      // Todos os produtos desenhados de uma vez (até 400): o toque na aba só rola com a seção já
      // medida. Com 60, no Android a aba de uma categoria lá embaixo parava no fim do que estava
      // desenhado (visto no M23 com a Farmácia Teste, 240 produtos).
      initialNumToRender={Math.min(400, Math.max(60, sections.reduce((n, sec) => n + sec.data.length + 1, 0)))}
      onViewableItemsChanged={aoMudarVisiveis}
      viewabilityConfig={VISIBILIDADE}
      // A seção ainda não foi desenhada (lista longa, ex.: Refrigerantes depois de 60 itens): rola até
      // a posição aproximada para a lista desenhar e tenta de novo (até 4 vezes). Sem isso, no Android a
      // aba ficava marcada e a lista não saía do lugar.
      onScrollToIndexFailed={(info) => {
        const a = alvo.current;
        if (!a || a.tentativas >= 4) return;
        a.tentativas += 1;
        lista.current?.getScrollResponder?.()?.scrollTo({ y: info.averageItemLength * info.index, animated: false });
        setTimeout(rolarAteAlvo, 120);
      }}
      refreshing={Boolean(atualizando)}
      onRefresh={onAtualizar}
      style={s.lista}
    />
  );
});

const criarEstilos = (t) =>
  StyleSheet.create({
    abasFundo: { backgroundColor: t.cores.fundo, borderBottomWidth: 1, borderBottomColor: t.cores.borda },
    abas: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
    aba: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: t.raio.pilula,
      borderWidth: 1,
      borderColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    abaAtiva: { backgroundColor: t.cores.acao, borderColor: t.cores.acao },
    abaTexto: { color: t.cores.texto, fontWeight: t.fontes.peso.medio, fontSize: t.fontes.tamanho.normal },
    abaTextoAtivo: { color: t.cores.textoAcao },
    lista: { backgroundColor: t.cores.fundo },
    secao: {
      fontSize: t.fontes.tamanho.grande,
      fontWeight: t.fontes.peso.pesado,
      color: t.cores.texto,
      paddingHorizontal: 16,
      paddingTop: 20,
      paddingBottom: 8,
    },
    card: {
      flexDirection: 'row',
      gap: 12,
      padding: 16,
      backgroundColor: t.cores.superficie,
      minHeight: 120,
    },
    cardPressionado: { backgroundColor: t.cores.placeholder },
    cardDestaque: { borderLeftWidth: 4, borderLeftColor: t.cores.acao },
    selo: {
      alignSelf: 'flex-start',
      fontSize: t.fontes.tamanho.pequeno,
      fontWeight: t.fontes.peso.forte,
      color: t.cores.textoAcao,
      backgroundColor: t.cores.acao,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 8,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    seloAlcool: {
      alignSelf: 'flex-start',
      fontSize: t.fontes.tamanho.pequeno,
      fontWeight: t.fontes.peso.pesado,
      color: t.cores.erro,
      borderWidth: 1.5,
      borderColor: t.cores.erro,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 6,
      overflow: 'hidden',
    },
    cardTexto: { flex: 1, justifyContent: 'space-between', gap: 4 },
    nome: { fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.forte, color: t.cores.texto },
    descricao: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave, lineHeight: 18 },
    rodapeCard: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
    preco: { fontSize: t.fontes.tamanho.medio, color: t.cores.preco, fontWeight: t.fontes.peso.forte },
    fechado: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    foto: { width: 104, height: 104, borderRadius: t.raio.pequeno, borderWidth: 1, borderColor: t.cores.borda, overflow: 'hidden' },
    divisoria: { height: 1, backgroundColor: t.cores.borda, marginLeft: 16 },
    vazio: { textAlign: 'center', color: t.cores.textoSuave, padding: 32, fontSize: t.fontes.tamanho.normal },
  });
