/**
 * Botões no rodapé fixo nunca debaixo do teclado do celular.
 *
 * - Chrome no Android: o `interactive-widget=resizes-content` do viewport (index.html) encolhe a
 *   página quando o teclado abre, e o rodapé fixo sobe junto.
 * - Safari no iPhone (e quem ignora aquela opção): a página não encolhe; a parte visível
 *   (`visualViewport`) sim. A diferença é a altura do teclado, que vira a variável CSS `--teclado`
 *   (o rodapé fixo fica `bottom: var(--teclado)`).
 * A barra do navegador: o rodapé é fixo no fim da área visível e respeita a área segura
 * (`env(safe-area-inset-bottom)`).
 */

/** Quanto do fim da página o teclado cobre (px; 0 sem teclado). Pura, testada. */
export function alturaDoTeclado({ alturaJanela, alturaVisivel, topoVisivel = 0 }) {
  if (!alturaJanela || !alturaVisivel) return 0;
  const coberto = Math.round(alturaJanela - alturaVisivel - topoVisivel);
  // Menos de 60 px é a barra do navegador mudando de tamanho, não teclado.
  return coberto >= 60 ? coberto : 0;
}

/** Acompanha o teclado e mantém `--teclado` no <html>. Devolve a função que para. */
export function seguirTeclado(janela = globalThis.window) {
  const vv = janela?.visualViewport;
  if (!vv) return () => {};
  const atualizar = () => {
    const px = alturaDoTeclado({ alturaJanela: janela.innerHeight, alturaVisivel: vv.height, topoVisivel: vv.offsetTop });
    janela.document.documentElement.style.setProperty('--teclado', `${px}px`);
  };
  vv.addEventListener('resize', atualizar);
  vv.addEventListener('scroll', atualizar);
  atualizar();
  return () => {
    vv.removeEventListener('resize', atualizar);
    vv.removeEventListener('scroll', atualizar);
  };
}
