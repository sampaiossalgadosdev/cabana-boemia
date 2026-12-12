/**
 * Animação de abertura do app (lógica pura, testada; o desenho fica em componentes/AberturaTaaki.js).
 *
 * Sequência (~1,75 s): a logo parada, igual ao splash nativo (sem o risco) → o risco se desenha
 * da esquerda para a direita (1 s) → o pingo laranja do "i" pisca (some e volta, 250 ms) → fade
 * para a tela inicial (300 ms). O carregamento (sessão, lojas, perfil) corre junto: se terminar
 * antes, a animação vai até o fim; se demorar mais, ela segura o último quadro até ficar pronto.
 *
 * Quando aparece (decisão do dono, 2026-12-12): só quando o app abre do zero (processo novo),
 * nunca ao voltar do segundo plano; o entregador não vê (vai direto para a área dele, também
 * quando abre pela notificação do chamado); com "Reduzir movimento" ligado, a logo final parada
 * e o fade.
 */
import { PECAS_LOGO } from '../marca/pecasLogo.js';

/** Fundo do splash nativo, do ícone adaptativo e da animação: o azul da logo. */
export const COR_FUNDO_ABERTURA = PECAS_LOGO.cores.fundo;
/** Largura da logo (dp) no splash nativo e na animação (gerada para caber no círculo do Android 12+). */
export const LARGURA_LOGO_ABERTURA = PECAS_LOGO.larguraSplash;

export const PAUSA_INICIAL_MS = 200;
export const DURACAO_RISCO_MS = 1000;
export const DURACAO_PINGO_MS = 250;
export const DURACAO_SAIDA_MS = 300;
export const DURACAO_TOTAL_MS = PAUSA_INICIAL_MS + DURACAO_RISCO_MS + DURACAO_PINGO_MS + DURACAO_SAIDA_MS;

/**
 * O módulo vive enquanto o processo do app vive: voltar do segundo plano (ou a tela raiz montar
 * de novo no mesmo processo) não abre outra vez. Só um processo novo começa com `false`.
 * Ler e marcar são separados: o React pode desenhar duas vezes antes de montar (modo estrito),
 * então a tela só LÊ ao desenhar e marca depois de montada.
 */
let jaAbriuNesteProcesso = false;

/** O processo ainda não mostrou a abertura? (só lê) */
export function aberturaPendente() {
  return !jaAbriuNesteProcesso;
}

/** Marca que este processo já abriu (chamado depois de a abertura decidir o que fazer). */
export function marcarAbertura() {
  jaAbriuNesteProcesso = true;
}

/** Só para os testes: simula um processo novo. */
export function reiniciarProcessoParaTeste() {
  jaAbriuNesteProcesso = false;
}

/**
 * Como abrir: 'animada', 'estatica' (Reduzir movimento) ou 'nenhuma'.
 * @param {{ primeiraVez: boolean, papel?: string | null, reduzirMovimento?: boolean }} p
 */
export function modoDaAbertura({ primeiraVez, papel = null, reduzirMovimento = false }) {
  if (!primeiraVez) return 'nenhuma';
  if (papel === 'ENTREGADOR') return 'nenhuma';
  return reduzirMovimento ? 'estatica' : 'animada';
}

/** A abertura sai (fade) quando a animação terminou E o app está pronto para mostrar a tela. */
export function podeSair({ animacaoTerminou, pronto }) {
  return Boolean(animacaoTerminou && pronto);
}

/** Altura da logo (dp) para a largura dada, pela proporção do viewBox. */
export function alturaDaLogo(largura = LARGURA_LOGO_ABERTURA) {
  const [, , w, h] = PECAS_LOGO.viewBox.split(' ').map(Number);
  return (largura * h) / w;
}
