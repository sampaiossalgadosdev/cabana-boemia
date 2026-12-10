import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { FlatList, Linking, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { Image } from 'expo-image';
import { BASE, buscarAnuncios } from '../lib/api.js';
import {
  ETIQUETA_ANUNCIO,
  anuncioTocavel,
  anunciosParaMostrar,
  esperaDoCarrossel,
  rolagemDoCliente,
  rotuloDoAnuncio,
  sequenciaDaRodada,
  tocarNoAnuncio,
} from '../logica/anuncios.js';
import { ajustarRodada, consumir, gravarRodada, lerRodada } from '../logica/rodada.js';
import { useEstilos } from '../tema/tema.js';
import { useAppAtivo, useLeitorDeTela, useMovimentoReduzido } from './visibilidade.js';
import { registrarClique, registrarExibicao } from '../lib/metricasAnuncios.js';
import { useTelaCoberta } from '../estado/Cobertura.js';

const MARGEM = 16;
const VAO = 10;
const PROPORCAO = 2; // largura : altura (a retaguarda pede 2:1)
/** Visível por pelo menos 1 s = o anúncio apareceu (conta na rodada e, depois, nas métricas). */
export const EXIBICAO_MINIMA_MS = 1000;

/** Abre o destino do anúncio (loja no app ou link/WhatsApp fora do app). */
export function abrirAnuncio(anuncio) {
  if (anuncio.acao.tipo === 'loja') router.push(anuncio.acao.caminho);
  else if (anuncio.acao.tipo === 'link') Linking.openURL(anuncio.acao.url).catch(() => {});
}

/**
 * Carrossel "Patrocinado" no Início (GET /publico/anuncios).
 * - Ordem embaralhada por rodada (todos uma vez antes de repetir, nunca o mesmo
 *   seguido), guardada no aparelho: continua de onde parou na próxima abertura.
 * - Passa para o próximo a cada 3 s; parado enquanto o dedo está em cima;
 *   depois de arrastar, fica 15 s no anúncio e volta a girar.
 * - Só gira e só conta "apareceu" (1 s visível) com o carrossel em vista: a
 *   tela do Início em foco, o app em primeiro plano, sem busca, o carrossel
 *   na área visível (`emVista`, da vitrine) e nada cobrindo a tela (área do
 *   entregador, aceite dos termos...). Leitor de tela ligado: não gira.
 * - A etiqueta "Patrocinado" fica sempre visível. Sem anúncio ou sem rede: nada.
 * `recarregar()` (puxar para atualizar da vitrine) busca de novo.
 */
export const CarrosselAnuncios = forwardRef(function CarrosselAnuncios({ emVista = true, aoExibir, aoTocar }, ref) {
  const s = useEstilos(criarEstilos);
  const { width } = useWindowDimensions();
  const largura = width - MARGEM * 2;
  const passo = largura + VAO;

  const [anuncios, setAnuncios] = useState({}); // id → anúncio
  const [seq, setSeq] = useState([]); // [{ id, pos, chave }]
  const [idx, setIdx] = useState(0);
  const [segurando, setSegurando] = useState(false);
  const [arrastando, setArrastando] = useState(false);
  const [arrastadoEm, setArrastadoEm] = useState(null);
  const lista = useRef(null);
  const rodada = useRef(null);
  const idsNoAr = useRef([]);
  const contador = useRef({ n: 0 });
  const controle = useRef(null);
  // Callbacks e tamanho da sequência em refs: re-render da vitrine (ao rolar) não reinicia os tempos.
  const avisos = useRef({ aoExibir, aoTocar });
  avisos.current = { aoExibir, aoTocar };
  const tamanho = useRef(0);
  tamanho.current = seq.length;
  const posicao = useRef(0);
  posicao.current = idx;
  // Rolagem feita pelo app (avanço automático): as rolagens até o alvo não são do cliente.
  const rolandoPeloApp = useRef(null);
  const rolarPeloApp = (offset, animado) => {
    rolandoPeloApp.current = { alvo: offset, ate: Date.now() + 1000 };
    lista.current?.scrollToOffset({ offset, animated: animado });
  };

  const emFoco = useIsFocused();
  const appAtivo = useAppAtivo();
  const leitor = useLeitorDeTela();
  const semAnimacao = useMovimentoReduzido();
  const coberta = useTelaCoberta();
  const visto = emVista && emFoco && appAtivo && !coberta;
  const quantidade = idsNoAr.current.length;

  const buscar = useCallback(async ({ forcar = false } = {}) => {
    controle.current?.abort();
    const c = new AbortController();
    controle.current = c;
    try {
      const { anuncios: recebidos } = await buscarAnuncios(c.signal, { forcar });
      const validos = anunciosParaMostrar(recebidos, BASE);
      const ids = validos.map((a) => a.id);
      const estado = ajustarRodada(rodada.current ?? (await lerRodada('CARROSSEL')), ids);
      rodada.current = estado;
      idsNoAr.current = ids;
      gravarRodada('CARROSSEL', estado);
      setAnuncios(Object.fromEntries(validos.map((a) => [a.id, a])));
      setSeq(sequenciaDaRodada(estado, contador.current));
      setIdx(0);
      setArrastadoEm(null);
      rolarPeloApp(0, false);
    } catch {
      // sem rede ou API fora: mantém o que já estava (ou nada)
    }
  }, []);

  useEffect(() => {
    buscar();
    return () => controle.current?.abort();
  }, [buscar]);

  useImperativeHandle(ref, () => ({ recarregar: () => buscar({ forcar: true }) }), [buscar]);

  const atual = seq[idx];

  // Apareceu: 1 s parado e em vista. Conta na rodada (e avisa quem mede).
  useEffect(() => {
    if (!atual || !visto || arrastando) return undefined;
    const t = setTimeout(() => {
      const novo = consumir(rodada.current, atual.id, idsNoAr.current);
      if (novo !== rodada.current) {
        rodada.current = novo;
        gravarRodada('CARROSSEL', novo);
        // Acabou a rodada no último da sequência: a próxima entra no fim.
        if (novo.vistos.length === 0) setSeq((sq) => (sq[sq.length - 1]?.chave === atual.chave ? [...sq, ...sequenciaDaRodada(novo, contador.current)] : sq));
      }
      if (anuncios[atual.id]) {
        registrarExibicao(atual.id, 'CARROSSEL');
        avisos.current.aoExibir?.(anuncios[atual.id]);
      }
    }, EXIBICAO_MINIMA_MS);
    return () => clearTimeout(t);
  }, [atual, visto, arrastando, anuncios]);

  // Avanço automático.
  useEffect(() => {
    const espera = esperaDoCarrossel({ ativo: visto && !leitor && !arrastando, segurando, quantidade, arrastadoEm, agora: Date.now() });
    if (espera == null) return undefined;
    const t = setTimeout(() => {
      setArrastadoEm(null);
      const i = posicao.current + 1;
      if (i >= tamanho.current) return;
      rolarPeloApp(i * passo, !semAnimacao);
      setIdx(i);
    }, espera);
    return () => clearTimeout(t);
  }, [idx, visto, leitor, arrastando, segurando, quantidade, arrastadoEm, passo, semAnimacao]);

  // Arrasto do cliente: no Android e no iPhone, só pelos eventos do dedo (o avanço automático, o
  // encaixe e a sequência crescendo também rolam e não podem parar o carrossel); na web, que não tem
  // esses eventos, pela rolagem fora do avanço automático (`rolagemDoCliente`). Termina 250 ms
  // depois do último movimento do dedo (o encaixe também rola): aí fica 15 s no anúncio em que parou.
  const fimDoArrasto = useRef(null);
  const ultimoX = useRef(0);
  const dedo = useRef(false);
  const aoRolarLista = (e) => {
    const x = e.nativeEvent.contentOffset.x;
    const doCliente = rolagemDoCliente({ web: Platform.OS === 'web', x, ultimoX: ultimoX.current, auto: rolandoPeloApp.current, agora: Date.now() });
    ultimoX.current = x;
    // Dedo (ou o embalo dele) ainda movendo: o fim do arrasto espera.
    if (doCliente || dedo.current) agendarFimDoArrasto();
  };
  const agendarFimDoArrasto = () => {
    dedo.current = true;
    setArrastando(true);
    clearTimeout(fimDoArrasto.current);
    fimDoArrasto.current = setTimeout(() => {
      dedo.current = false;
      setArrastando(false);
      setArrastadoEm(Date.now());
      setIdx(Math.max(0, Math.min(Math.round(ultimoX.current / passo), tamanho.current - 1)));
    }, 250);
  };
  useEffect(() => () => clearTimeout(fimDoArrasto.current), []);

  if (!seq.length) return null;

  return (
    <View style={s.bloco} accessibilityLabel="Anúncios patrocinados">
      <FlatList
        ref={lista}
        data={seq}
        keyExtractor={(x) => x.chave}
        horizontal
        snapToInterval={passo}
        decelerationRate="fast"
        disableIntervalMomentum
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: MARGEM, gap: VAO }}
        getItemLayout={(_, i) => ({ length: passo, offset: passo * i, index: i })}
        // Dedo começou a arrastar (Android/iPhone): para já, mesmo no meio do avanço automático.
        onScrollBeginDrag={() => {
          rolandoPeloApp.current = null;
          agendarFimDoArrasto();
        }}
        onScrollEndDrag={agendarFimDoArrasto}
        // O embalo depois de soltar: só conta se veio do dedo (o avanço automático também tem fim de rolagem).
        onMomentumScrollEnd={() => dedo.current && agendarFimDoArrasto()}
        onScroll={aoRolarLista}
        scrollEventThrottle={32}
        renderItem={({ item }) => {
          const a = anuncios[item.id];
          if (!a) return <View style={{ width: largura }} />;
          return (
            <Pressable
              onPress={() =>
                tocarNoAnuncio(a, {
                  contarClique: (x) => {
                    registrarClique(x.id, 'CARROSSEL');
                    avisos.current.aoTocar?.(x);
                  },
                  abrir: abrirAnuncio,
                })
              }
              // Tocar e segurar pausa (também no "só imagem", que não abre nada); soltar depois de
              // segurar não abre o anúncio.
              onLongPress={() => {}}
              onPressIn={() => setSegurando(true)}
              onPressOut={() => setSegurando(false)}
              accessibilityRole={a.acao.tipo === 'loja' ? 'button' : a.acao.tipo === 'link' ? 'link' : 'image'}
              accessibilityLabel={rotuloDoAnuncio(a)}
              style={({ pressed }) => [s.peca, { width: largura, height: largura / PROPORCAO }, pressed && anuncioTocavel(a) && { opacity: 0.9 }]}
            >
              <Image source={{ uri: a.imagem }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" accessible={false} />
              <View style={s.etiqueta} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Text style={s.etiquetaTexto}>{ETIQUETA_ANUNCIO}</Text>
              </View>
            </Pressable>
          );
        }}
      />
      {quantidade > 1 ? (
        <View style={s.pontos} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: quantidade }, (_, i) => (
            <View key={i} style={[s.ponto, i === (atual?.pos ?? 0) % quantidade && s.pontoAtual]} />
          ))}
        </View>
      ) : null}
    </View>
  );
});

const criarEstilos = (t) =>
  StyleSheet.create({
    // A lista da vitrine já tem 16 de margem: o carrossel vai de ponta a ponta.
    bloco: { marginHorizontal: -MARGEM, marginBottom: 16 },
    peca: { borderRadius: t.raio.normal, overflow: 'hidden', backgroundColor: t.cores.placeholder },
    // Fundo escuro e texto branco: legível sobre qualquer imagem.
    etiqueta: {
      position: 'absolute',
      top: 8,
      left: 8,
      backgroundColor: t.cores.sobreImagemFundo,
      borderRadius: t.raio.pilula,
      paddingHorizontal: 10,
      paddingVertical: 3,
    },
    etiquetaTexto: { color: t.cores.sobreImagemTexto, fontSize: 12, fontWeight: t.fontes.peso.forte },
    pontos: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 8 },
    ponto: { width: 6, height: 6, borderRadius: 3, backgroundColor: t.cores.borda },
    pontoAtual: { backgroundColor: t.cores.acao, width: 16 },
  });
