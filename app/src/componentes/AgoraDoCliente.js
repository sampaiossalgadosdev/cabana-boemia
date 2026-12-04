/**
 * Agora para o cliente: tocar na logo com anel busca as fotos no ar da loja e abre o visualizador
 * (com "Denunciar"). `useVerAgora()` → { abrir(loja), visualizador } (o elemento vai na tela).
 */
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import * as api from '../lib/api.js';
import { VisualizadorAgora } from './VisualizadorAgora.js';

export function useVerAgora() {
  const [estado, setEstado] = useState(null); // { loja, fotos }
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
  const visualizador = (
    <VisualizadorAgora aberto={Boolean(estado)} fotos={estado?.fotos ?? []} loja={estado?.loja} aoFechar={() => setEstado(null)} />
  );
  return { abrir, visualizador };
}
