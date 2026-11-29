import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const MARGEM = 8;

/**
 * Menu do botão direito, genérico: recebe a lista de opções (ganhar opção
 * nova = acrescentar na lista de quem chama). Abre na posição do mouse,
 * sem sair da tela; ↑ ↓ andam, Enter escolhe, Esc, clique fora, rolagem ou
 * trocar de janela fecham.
 *
 * @param {{ x: number, y: number, rotulo: string,
 *   opcoes: { id: string, rotulo: string, perigo?: boolean, desabilitado?: boolean }[],
 *   aoEscolher: (id: string) => void, aoFechar: () => void }} props
 */
export function MenuContexto({ x, y, rotulo, opcoes, aoEscolher, aoFechar }) {
  const menu = useRef(null);
  const [posicao, setPosicao] = useState({ left: x, top: y });

  // Cabe na tela: encosta na borda em vez de sair por baixo ou pela direita.
  useLayoutEffect(() => {
    const r = menu.current?.getBoundingClientRect();
    if (!r) return;
    setPosicao({
      left: Math.max(MARGEM, Math.min(x, window.innerWidth - r.width - MARGEM)),
      top: Math.max(MARGEM, Math.min(y, window.innerHeight - r.height - MARGEM)),
    });
  }, [x, y]);

  useEffect(() => {
    menu.current?.querySelector('button:not(:disabled)')?.focus();
  }, []);

  useEffect(() => {
    const botoes = () => [...(menu.current?.querySelectorAll('button:not(:disabled)') ?? [])];
    function aoTeclar(e) {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        aoFechar();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        const lista = botoes();
        const atual = lista.indexOf(document.activeElement);
        const passo = e.key === 'ArrowDown' ? 1 : -1;
        lista[(atual + passo + lista.length) % lista.length]?.focus();
        return;
      }
      // Enter/espaço: o botão em foco trata. O resto não vaza para a tela (ex.: busca).
      if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
    }
    function aoClicarFora(e) {
      if (!menu.current?.contains(e.target)) aoFechar();
    }
    window.addEventListener('keydown', aoTeclar, true);
    window.addEventListener('mousedown', aoClicarFora, true);
    window.addEventListener('scroll', aoFechar, true);
    window.addEventListener('resize', aoFechar);
    window.addEventListener('blur', aoFechar);
    return () => {
      window.removeEventListener('keydown', aoTeclar, true);
      window.removeEventListener('mousedown', aoClicarFora, true);
      window.removeEventListener('scroll', aoFechar, true);
      window.removeEventListener('resize', aoFechar);
      window.removeEventListener('blur', aoFechar);
    };
  }, [aoFechar]);

  return (
    <ul ref={menu} className="menu-contexto" role="menu" aria-label={rotulo} style={posicao}
      onContextMenu={(e) => e.preventDefault()}>
      {opcoes.map((o) => (
        <li key={o.id} role="none">
          <button type="button" role="menuitem" disabled={o.desabilitado}
            className={`menu-contexto__opcao ${o.perigo ? 'menu-contexto__opcao--perigo' : ''}`}
            onClick={() => aoEscolher(o.id)}>
            {o.rotulo}
          </button>
        </li>
      ))}
    </ul>
  );
}
