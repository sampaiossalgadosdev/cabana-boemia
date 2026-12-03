/**
 * Envio das métricas dos anúncios: soma no aparelho (guardado, para não perder
 * ao fechar o app) e manda em lote a cada minuto com o app aberto, ao ir para
 * segundo plano e ao abrir o app. Falhou (sem rede, 429): fica para o próximo.
 * Lote recusado como inválido (400): descartado. Nunca atrapalha o app.
 */
import { AppState } from 'react-native';
import { enviarEventosAnuncios } from './api.js';
import { gravarTexto, lerTexto } from '../logica/armazenamento.js';
import { descontarEnviado, diaDeBrasilia, limparVelhos, loteParaEnviar, somarEvento } from '../logica/metricas.js';

const CHAVE = 'delivery-abatia:anuncios:metricas:v1';
const INTERVALO_MS = 60 * 1000;

let pendentes = null; // carregados do aparelho na primeira vez
let carregando = null;
let enviando = null;
let iniciado = false;

async function carregar() {
  if (pendentes) return;
  carregando ??= (async () => {
    let salvo = {};
    try {
      salvo = JSON.parse((await lerTexto(CHAVE)) ?? '{}') ?? {};
    } catch {
      salvo = {};
    }
    pendentes = limparVelhos({ ...salvo, ...(pendentes ?? {}) }, diaDeBrasilia());
  })();
  await carregando;
}

const guardar = () => gravarTexto(CHAVE, JSON.stringify(pendentes ?? {}));

async function registrar(anuncioId, local, tipo) {
  try {
    await carregar();
    pendentes = somarEvento(pendentes, { anuncioId, local, tipo, dia: diaDeBrasilia() });
    await guardar();
  } catch {
    // métrica nunca derruba o app
  }
}

/** O anúncio ficou visível por 1 s ou mais. `local`: 'CARROSSEL' | 'TELA_CHEIA'. */
export const registrarExibicao = (anuncioId, local) => registrar(anuncioId, local, 'exibicao');
/** O cliente tocou no anúncio. */
export const registrarClique = (anuncioId, local) => registrar(anuncioId, local, 'clique');

/** Manda o que está pendente (um envio por vez). */
export function enviarMetricas() {
  enviando ??= (async () => {
    try {
      await carregar();
      pendentes = limparVelhos(pendentes, diaDeBrasilia());
      const lote = loteParaEnviar(pendentes);
      if (!lote.length) return;
      try {
        await enviarEventosAnuncios(lote);
        pendentes = descontarEnviado(pendentes, lote);
      } catch (e) {
        if (e?.status === 400) pendentes = descontarEnviado(pendentes, lote); // inválido: não adianta repetir
      }
      await guardar();
    } catch {
      // sem armazenamento ou outra falha: tenta no próximo
    } finally {
      enviando = null;
    }
  })();
  return enviando;
}

/** Liga o envio periódico (uma vez, no layout raiz). */
export function iniciarMetricasAnuncios() {
  if (iniciado) return;
  iniciado = true;
  enviarMetricas(); // sobra da última abertura
  setInterval(() => {
    if (AppState.currentState === 'active') enviarMetricas();
  }, INTERVALO_MS);
  AppState.addEventListener('change', (e) => {
    if (e === 'background' || e === 'active') enviarMetricas();
  });
}
