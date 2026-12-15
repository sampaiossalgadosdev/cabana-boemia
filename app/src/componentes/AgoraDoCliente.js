/**
 * Agora para o cliente: tocar na logo com anel busca as fotos no ar da loja e abre o visualizador
 * (com "Denunciar" e "Ocultar"). `useVerAgora()` → { abrir(loja), visualizador, visivel(loja), oculto(slug),
 * perguntarMostrar(loja) } (o elemento vai na tela).
 *
 * Ocultar o Agora de uma loja (diretriz 1.2 da App Store): fica só neste aparelho; sem o anel e sem
 * abrir as fotos daquela loja. A lista é compartilhada entre as telas (vitrine e página da loja).
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import * as api from '../lib/api.js';
import { agoraVisivel, definirOculta, lerOcultas } from '../logica/agora.js';
import { VisualizadorAgora } from './VisualizadorAgora.js';

// Lista do aparelho, lida uma vez e avisada a quem estiver na tela.
let ocultasAtuais = null;
let lendo = null;
const ouvintes = new Set();
const avisar = () => ouvintes.forEach((f) => f(ocultasAtuais));

function carregarOcultas() {
  if (ocultasAtuais) return Promise.resolve(ocultasAtuais);
  lendo ??= lerOcultas().then((lista) => {
    ocultasAtuais = lista;
    avisar();
    return lista;
  });
  return lendo;
}

async function mudarOculta(slug, ocultar) {
  ocultasAtuais = await definirOculta(slug, ocultar);
  avisar();
}

function useOcultas() {
  const [lista, setLista] = useState(ocultasAtuais ?? []);
  useEffect(() => {
    ouvintes.add(setLista);
    carregarOcultas().then(setLista);
    return () => ouvintes.delete(setLista);
  }, []);
  return lista;
}

export function useVerAgora() {
  const [estado, setEstado] = useState(null); // { loja, fotos }
  const ocultas = useOcultas();
  const abrir = useCallback(async (loja) => {
    try {
      const r = await api.buscarAgoraDaLoja(loja.slug);
      if (!r.agora.length) {
        Alert.alert('Sem fotos agora', `${loja.nome} não tem fotos no ar neste momento.`);
        return;
      }
      setEstado({ loja, fotos: r.agora });
    } catch (err) {
      Alert.alert('Não foi possível abrir', err?.status ? err.message : 'Sem conexão. Confira a internet.');
    }
  }, []);

  const ocultar = useCallback((loja) => {
    Alert.alert(
      `Ocultar o Agora de ${loja.nome}?`,
      'As fotos desta loja deixam de aparecer neste aparelho. A loja e o cardápio continuam normais. Para ver de novo, toque na logo dela, na página da loja.',
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Ocultar',
          style: 'destructive',
          onPress: () => {
            setEstado(null);
            mudarOculta(loja.slug, true).catch(() => {});
          },
        },
      ],
    );
  }, []);

  const perguntarMostrar = useCallback((loja) => {
    Alert.alert(`Mostrar o Agora de ${loja.nome}?`, 'Você ocultou as fotos desta loja neste aparelho.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Mostrar de novo', onPress: () => mudarOculta(loja.slug, false).catch(() => {}) },
    ]);
  }, []);

  const visivel = useCallback((loja) => agoraVisivel(loja?.temAgora, loja?.slug, ocultas), [ocultas]);
  const oculto = useCallback((slug) => ocultas.includes(slug), [ocultas]);

  const visualizador = (
    <VisualizadorAgora
      aberto={Boolean(estado)}
      fotos={estado?.fotos ?? []}
      loja={estado?.loja}
      aoFechar={() => setEstado(null)}
      aoOcultar={estado?.loja?.slug ? () => ocultar(estado.loja) : undefined}
    />
  );
  return { abrir, visualizador, visivel, oculto, perguntarMostrar };
}
