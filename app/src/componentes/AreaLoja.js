/**
 * Área do dono da loja no app (login de parceiro). Cobre a tela inteira, como a do entregador:
 * abas próprias Início, Pedidos e Perfil, no tema da loja. O ADMIN escolhe antes a loja
 * ("Em qual loja?", como no PDV) e pode trocar no Perfil.
 */
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as api from '../lib/api.js';
import { TemaProvider, temaDaLoja, temaPadrao, useEstilos, useTema } from '../tema/tema.js';
import { useParceiro } from '../estado/Parceiro.js';
import { ABAS_DA_LOJA } from '../logica/areaLoja.js';
import { EscolherLoja } from './EscolherLoja.js';
import { LogoLoja } from './Loja.js';
import { InicioDaLoja, PedidosDaLoja, PerfilDaLoja } from './AbasDaLoja.js';
import { AgoraDoDono } from './AgoraDoDono.js';
import { TempoRealDaLojaProvider } from '../estado/TempoRealDaLoja.js';

export function AreaLoja() {
  const { papel, loja: escolhida, chamar } = useParceiro();
  const [loja, setLoja] = useState(null); // identidade: { id, slug, nome, logoUrl, corPrimaria, corTexto }
  const [erro, setErro] = useState('');
  const admin = papel === 'ADMIN';
  const precisaEscolher = admin && !escolhida;

  const carregarLoja = useCallback(async () => {
    setErro('');
    try {
      const r = await chamar((t, slug) => api.buscarLojaDaEquipe(t, slug));
      setLoja(r.loja);
    } catch (err) {
      if (err?.status !== 401 && err?.status !== 403) setErro(err?.status ? err.message : 'Sem conexão. Confira a internet.');
    }
  }, [chamar]);

  useEffect(() => {
    setLoja(null);
    if (!precisaEscolher) carregarLoja();
  }, [precisaEscolher, escolhida?.slug, carregarLoja]);

  if (precisaEscolher) {
    return (
      <TemaProvider tema={temaPadrao}>
        <EscolherLoja />
      </TemaProvider>
    );
  }
  return (
    <TemaProvider tema={temaDaLoja(loja)}>
      <TempoRealDaLojaProvider>
        <AbasDaArea loja={loja ?? (escolhida ? { nome: escolhida.nome, slug: escolhida.slug } : null)} erro={erro} recarregarLoja={carregarLoja} />
      </TempoRealDaLojaProvider>
    </TemaProvider>
  );
}

function AbasDaArea({ loja, erro, recarregarLoja }) {
  const s = useEstilos(criarEstilos);
  const tema = useTema();
  const [aba, setAba] = useState('inicio');
  return (
    <SafeAreaView style={s.tela} edges={['top', 'bottom']}>
      <View style={s.topo}>
        {loja ? <LogoLoja nome={loja.nome} logoUrl={loja.logoUrl} tamanho={40} /> : null}
        <View style={s.topoTextos}>
          <Text style={s.topoTitulo} numberOfLines={1}>
            {loja?.nome ?? 'Sua loja'}
          </Text>
          <Text style={s.topoSub}>Área da loja · Taaki Delivery</Text>
        </View>
      </View>
      {erro ? (
        <Pressable onPress={recarregarLoja} style={s.faixa} accessibilityRole="button">
          <Text style={s.faixaTexto}>{erro} Toque para tentar de novo.</Text>
        </Pressable>
      ) : null}
      <View style={s.conteudo}>
        {aba === 'inicio' && <InicioDaLoja loja={loja} cabecalhoExtra={loja?.slug ? <AgoraDoDono loja={loja} /> : null} />}
        {aba === 'pedidos' && <PedidosDaLoja loja={loja} />}
        {aba === 'perfil' && <PerfilDaLoja loja={loja} />}
      </View>
      <View style={s.abas} accessibilityRole="tablist">
        {ABAS_DA_LOJA.map((a) => {
          const ativa = aba === a.id;
          return (
            <Pressable
              key={a.id}
              onPress={() => setAba(a.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: ativa }}
              style={s.aba}
            >
              <Ionicons name={ativa ? a.icone : `${a.icone}-outline`} size={24} color={ativa ? tema.cores.acaoTexto : tema.cores.textoSuave} />
              <Text style={[s.abaTexto, ativa && { color: tema.cores.acaoTexto }]}>{a.titulo}</Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const criarEstilos = (t) =>
  StyleSheet.create({
    tela: { flex: 1, backgroundColor: t.cores.fundo },
    topo: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: t.espaco.md,
      paddingHorizontal: t.espaco.lg,
      paddingVertical: t.espaco.md,
      backgroundColor: t.cores.cabecalho,
    },
    topoTextos: { flex: 1 },
    topoTitulo: { color: t.cores.textoInverso, fontSize: t.fontes.tamanho.medio, fontWeight: t.fontes.peso.pesado },
    topoSub: { color: t.cores.textoInverso, opacity: 0.85, fontSize: t.fontes.tamanho.pequeno },
    faixa: { backgroundColor: t.cores.avisoFundo, padding: t.espaco.sm },
    faixaTexto: { color: t.cores.texto, fontSize: t.fontes.tamanho.pequeno, textAlign: 'center' },
    conteudo: { flex: 1 },
    abas: {
      flexDirection: 'row',
      borderTopWidth: 1,
      borderTopColor: t.cores.borda,
      backgroundColor: t.cores.superficie,
    },
    aba: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, minHeight: 56, gap: 2 },
    abaTexto: { fontSize: 12, fontWeight: t.fontes.peso.medio, color: t.cores.textoSuave },
  });
