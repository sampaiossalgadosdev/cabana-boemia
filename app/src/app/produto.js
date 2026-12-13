import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCardapio } from '../estado/Cardapio.js';
import { useCarrinho } from '../estado/Carrinho.js';
import { AvisosNaTela } from '../estado/Avisos.js';
import { OBSERVACAO_MAX, QUANTIDADE_MAX } from '../logica/carrinho.js';
import { limiteDaLinha } from '../logica/sacola.js';
import { limiteParaAdicionar } from '../logica/cardapio.js';
import { formatarPreco } from '../logica/dinheiro.js';
import { Botao, ImagemProduto, Quantidade } from '../componentes/basicos.js';
import { useEstilos, useTema } from '../tema/tema.js';
import { ComTemaDaLoja } from '../componentes/Loja.js';
import { EscolhaDeAdicionais } from '../componentes/Adicionais.js';
import { valorDaLinha } from '@restaurante/shared/adicionais';
import { textoDaFaixaDasOpcoes } from '@restaurante/shared/opcoes';
import { gruposPendentes, nomeComEscolhas, somaDasEscolhas } from '@restaurante/shared/escolhas';
import { EscolhaDaOpcao, EscolhasDoProduto } from '../componentes/Opcoes.js';
import { escolhasDaLinha } from '../logica/carrinho.js';
import { SeloMaioridade } from '../componentes/Maioridade.js';
import { confirmarMaioridade } from '../lib/maioridade.js';

/**
 * Produto (modal): quantidade 1–20 (até o saldo, `maxSacola`), adicionais do
 * produto (por unidade, com − e +; o total muda na hora) e observação até 140
 * caracteres. Com `linha` (vindo da sacola), edita a linha da sacola. Produto com escolha
 * obrigatória (ex.: Copo/Jarra): o botão só libera depois de escolher; o preço é o da opção.
 */
/** Dica do campo de observação quando a categoria não tem a dela (ex.: sucos: "Ex.: sem açúcar, com gelo"). */
const DICA_OBSERVACAO_PADRAO = 'Ex.: sem cebola, ponto da carne…';

export default function TelaProduto() {
  return (
    <ComTemaDaLoja>
      <Produto />
    </ComTemaDaLoja>
  );
}

function Produto() {
  const { id, linha } = useLocalSearchParams();
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const { bottom, top } = useSafeAreaInsets();
  // iOS: o modal é um cartão abaixo da barra de status; Android: tela cheia (edge-to-edge).
  const recuoTopo = Platform.OS === 'ios' ? 0 : top;
  const { produtosPorId, podePedir, slug, loja } = useCardapio();
  const carrinho = useCarrinho();

  const item = linha ? carrinho.itens.find((i) => i.id === linha) : null;
  const produtoId = Number(id ?? item?.produtoId);
  const produto =
    produtosPorId.get(produtoId) ??
    (item ? { id: item.produtoId, nome: item.nome, precoCentavos: item.precoCentavos } : null);

  const itensDaLoja = carrinho.loja?.slug === slug ? carrinho.itens : [];
  const limite = item ? limiteDaLinha(item, carrinho.itens, produtosPorId.get(produtoId)) : limiteParaAdicionar(itensDaLoja, produto);
  const [quantidade, setQuantidade] = useState(() => Math.max(1, Math.min(item?.quantidade ?? 1, limite || 1)));
  const [observacao, setObservacao] = useState(item?.observacao ?? '');
  const [adicionais, setAdicionais] = useState(item?.adicionais ?? []);
  // Escolha obrigatória (só as opções do cardápio de agora; a da linha vem marcada).
  const opcoes = produtosPorId.get(produtoId)?.opcoes ?? null;
  const [opcaoId, setOpcaoId] = useState(item?.opcao?.opcaoId ?? null);
  const opcao = opcoes?.itens?.find((o) => o.id === opcaoId) ?? null;
  // Outras escolhas (ex.: Açúcar): as marcadas da linha vêm de volta; o botão trava até o mínimo de cada grupo.
  const grupos = produtosPorId.get(produtoId)?.escolhas ?? [];
  const [marcadas, setMarcadas] = useState(() => (item?.escolhas ?? []).map((e) => e.opcaoId));
  const pendentes = gruposPendentes(grupos, marcadas);
  const faltaOpcao = Boolean(opcoes?.itens?.length) && !opcao;
  const faltaEscolher = faltaOpcao || pendentes.length > 0;
  const alcoolico = Boolean(produtosPorId.get(produtoId)?.alcoolico);

  const fechar = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (!produto) {
    return (
      <View style={[s.tela, s.centro]}>
        <Text style={s.descricao}>Este item não está mais no cardápio.</Text>
        <Botao titulo="Voltar ao cardápio" variante="secundario" onPress={fechar} estilo={{ marginTop: 16 }} />
      </View>
    );
  }

  const semEstoque = limite === 0;
  const podeConfirmar = (item ? !semEstoque : podePedir && !semEstoque) && !faltaEscolher;
  // Com a opção e as outras escolhas: o preço da unidade = opção (ou produto) + acréscimos, e o nome
  // da linha leva tudo ("Suco de Abacaxi (Jarra, Sem açúcar)").
  const escolhas = escolhasDaLinha(grupos, marcadas);
  const precoUnidade = (opcao ? opcao.precoCentavos : produto.precoCentavos) + somaDasEscolhas(escolhas);
  const nomeDaLinha = nomeComEscolhas(produto.nome, opcao?.nome, escolhas.map((e) => e.nome));
  const temEscolha = Boolean(opcao) || grupos.length > 0;
  const daOpcao = temEscolha
    ? { ...(opcao && { opcao: { opcaoId: opcao.id, nome: opcao.nome } }), escolhas, nome: nomeDaLinha, precoCentavos: precoUnidade }
    : null;
  const confirmar = async () => {
    if (item) {
      carrinho.editar(item.id, { quantidade, observacao, adicionais, ...(daOpcao ?? {}) });
      return fechar();
    }
    // A sacola é de uma loja só: com itens de outra, pergunta se pode esvaziar.
    const daLoja = { slug, nome: loja?.nome || slug };
    if (!(await carrinho.confirmarLoja(daLoja))) return undefined;
    // Bebida alcoólica: "Você tem 18 anos ou mais?" só na primeira vez deste aparelho.
    if (alcoolico && !(await confirmarMaioridade())) return undefined;
    const linhaProduto = daOpcao ? { ...produto, nome: daOpcao.nome, precoCentavos: daOpcao.precoCentavos } : produto;
    carrinho.adicionar(linhaProduto, quantidade, observacao, daLoja, adicionais, null, daOpcao?.opcao ?? null, escolhas);
    return fechar();
  };

  return (
    <KeyboardAvoidingView style={s.tela} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.conteudo} keyboardShouldPersistTaps="handled">
        {/* Sempre a mesma área: a foto inteira ou, sem foto, o talher. */}
        <ImagemProduto url={produto.imagemUrl} estilo={[s.foto, { marginTop: recuoTopo }]} tamanhoIcone={56} />
        <View style={s.corpo}>
          <Text style={s.nome} accessibilityRole="header">
            {produto.nome}
          </Text>
          {alcoolico ? <SeloMaioridade /> : null}
          {produto.descricao ? <Text style={s.descricao}>{produto.descricao}</Text> : null}
          <Text style={s.preco}>{opcoes?.itens?.length && !opcao ? textoDaFaixaDasOpcoes(opcoes.itens) : formatarPreco(precoUnidade)}</Text>

          <EscolhaDaOpcao opcoes={opcoes} escolhida={opcaoId} onEscolher={setOpcaoId} desabilitado={!item && !podePedir} />
          <EscolhasDoProduto grupos={grupos} marcadas={marcadas} onMudar={setMarcadas} desabilitado={!item && !podePedir} />

          <Text style={s.rotulo}>Quantidade</Text>
          <View style={s.linhaQtd}>
            <Quantidade valor={quantidade} maximo={Math.max(1, Math.min(QUANTIDADE_MAX, limite))} onMudar={setQuantidade} />
            {limite > 0 && limite < QUANTIDADE_MAX && quantidade >= limite && <Text style={s.max}>Máx. disponível</Text>}
          </View>

          <EscolhaDeAdicionais
            adicionais={produtosPorId.get(produtoId)?.adicionais}
            escolhidos={adicionais}
            onMudar={setAdicionais}
            desabilitado={!podeConfirmar}
          />

          {/* A categoria pode tirar o campo (ex.: farmácia). */}
          {produtosPorId.get(produtoId)?.aceitaObservacao !== false ? (
            <>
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
            placeholder={produtosPorId.get(produtoId)?.dicaObservacao || DICA_OBSERVACAO_PADRAO}
            placeholderTextColor={tema.cores.textoDesabilitado}
            multiline
            style={s.observacao}
            accessibilityLabel="Observação"
          />
            </>
          ) : null}
        </View>
      </ScrollView>

      <View style={[s.rodape, { paddingBottom: bottom + 12 }]}>
        {semEstoque ? (
          <Text style={s.aviso}>Você já tem na sacola o máximo disponível deste item.</Text>
        ) : !item && !podePedir ? (
          <Text style={s.aviso}>Fechado agora: dá para ver o cardápio, mas não para pedir.</Text>
        ) : null}
        <Botao
          titulo={
            faltaOpcao
              ? `Escolha ${opcoes.titulo.toLowerCase()}`
              : pendentes.length
                ? `Escolha ${pendentes[0].titulo.toLowerCase()}`
              : `${item ? 'Salvar alterações' : 'Adicionar'} · ${formatarPreco(valorDaLinha(precoUnidade, quantidade, adicionais))}`
          }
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

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.superficie },
    centro: { alignItems: 'center', justifyContent: 'center', padding: 32 },
    conteudo: { paddingBottom: 24 },
    foto: { width: '100%', aspectRatio: 16 / 10 },
    corpo: { padding: 16, gap: 8 },
    nome: { fontSize: t.fontes.tamanho.titulo, fontWeight: t.fontes.peso.pesado, color: t.cores.texto },
    descricao: { fontSize: t.fontes.tamanho.normal, color: t.cores.textoSuave, lineHeight: 21 },
    preco: { fontSize: t.fontes.tamanho.grande, color: t.cores.preco, fontWeight: t.fontes.peso.forte },
    rotulo: { fontSize: t.fontes.tamanho.normal, fontWeight: t.fontes.peso.forte, color: t.cores.texto, marginTop: 12 },
    rotuloLinha: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
    contador: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.textoSuave },
    linhaQtd: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    max: { fontSize: t.fontes.tamanho.pequeno, color: t.cores.aviso, fontWeight: t.fontes.peso.medio },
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
