/**
 * Altura de um elemento numa variável CSS do <html> (ex.: `--altura-barra-medida`), atualizada
 * quando ele muda de tamanho. As telas de altura cheia descontam essas variáveis. Devolve a
 * função que para de observar e zera a variável.
 */
export function observarAltura(elemento, variavel) {
  const raiz = document.documentElement;
  const medir = () => raiz.style.setProperty(variavel, `${elemento.offsetHeight}px`);
  medir();
  const obs = new ResizeObserver(medir);
  obs.observe(elemento);
  return () => {
    obs.disconnect();
    raiz.style.removeProperty(variavel);
  };
}
