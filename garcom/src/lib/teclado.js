/**
 * Teclado do celular e os botões fixos no rodapé.
 *
 * Nenhum rodapé fixo acompanha o teclado: enquanto um campo de texto está em foco (teclado aberto),
 * o <html> ganha `data-teclado="aberto"` e o CSS esconde os rodapés fixos ("+ Abrir comanda",
 * os botões da comanda, "Enviar à cozinha" do catálogo); eles voltam quando o campo perde o foco.
 *
 * Por quê: no iPhone (Safari e Chrome, ambos WebKit) a página não encolhe com o teclado e o fixo
 * é posicionado pela página inteira. A compensação antiga (subir o rodapé a altura do teclado,
 * medida pela `visualViewport`) errava com a página rolada e jogava o botão para o alto da tela,
 * cobrindo o cabeçalho e a busca (teste em iPhone real, 2026-11-30).
 */

/** Campo que abre o teclado de texto (não checkbox, rádio, botão nem seletor de cor/arquivo). */
export function ehCampoDeTexto(el) {
  if (!el?.tagName) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return !el.readOnly && !el.disabled;
  if (tag !== 'input') return false;
  const tipo = (el.type || 'text').toLowerCase();
  const semTeclado = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden'];
  return !semTeclado.includes(tipo) && !el.readOnly && !el.disabled;
}

/**
 * Mantém `data-teclado="aberto"` no <html> enquanto um campo de texto estiver em foco.
 * Devolve a função que para.
 */
export function seguirTeclado(doc = globalThis.document) {
  if (!doc?.addEventListener) return () => {};
  const raiz = doc.documentElement;
  const atualizar = () => {
    if (ehCampoDeTexto(doc.activeElement)) raiz.setAttribute('data-teclado', 'aberto');
    else raiz.removeAttribute('data-teclado');
  };
  // No focusout o foco ainda não foi para o próximo campo: confere no próximo ciclo.
  const aoSair = () => setTimeout(atualizar, 0);
  doc.addEventListener('focusin', atualizar);
  doc.addEventListener('focusout', aoSair);
  atualizar();
  return () => {
    doc.removeEventListener('focusin', atualizar);
    doc.removeEventListener('focusout', aoSair);
    raiz.removeAttribute('data-teclado');
  };
}
