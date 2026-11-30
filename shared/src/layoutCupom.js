/**
 * Montador de layout dos papéis da térmica: todos os papéis (shared/cupom.js) usam só ele.
 *
 * Cada linha: { texto, negrito?, grande?, alto?, pequeno?, alinhar?, qr? }, com `texto` já na
 * largura EXATA da fonte da linha (`larguraDaLinha`):
 * - normal e `alto` (só a altura dobrada): `colunas` (48 em 80 mm, 32 em 58 mm);
 * - `grande` (altura e largura dupla): metade;
 * - `pequeno` (fonte B): 4/3 (64 em 80 mm, 42 em 58 mm; a mesma proporção da biblioteca de ESC/POS).
 * `alinhar` ('esquerda' | 'centro') só serve para o texto puro (.txt) centralizar as linhas
 * grandes e pequenas como saem no papel. Linha com `qr` vira QR code na térmica e some no texto.
 *
 * Quebra sempre por palavra; só uma palavra maior que a linha inteira é cortada.
 * Continuação de rótulo e de texto longo começa na margem esquerda (economiza papel).
 */

/**
 * Texto que a térmica consegue imprimir: aspas/travessões trocados por ASCII, quebras de linha
 * viram espaço, fora do Latin-1 (emoji etc.) é removido. Acentos ficam (ver `semAcentos`).
 */
export function limparTexto(valor) {
  return String(valor ?? '')
    .normalize('NFC')
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/…/g, '...')
    .replace(/[\s ]+/g, ' ')
    .replace(/[^ -~¡-ÿ]/g, '')
    .trim();
}

/** "Abatiá-PR" → "Abatia-PR" (tabela "sem acentos" e letra que a tabela da impressora não tem). */
export function semAcentos(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/·/g, '-')
    .normalize('NFC');
}

/**
 * Quebra por palavra. `largura` = número ou função (índice da linha → largura), para a
 * primeira linha ter outra largura (rótulo na frente, valores à direita).
 */
export function quebrar(texto, largura) {
  const larg = typeof largura === 'function' ? largura : () => largura;
  const linhas = [];
  // largura da linha que está sendo montada (a de índice linhas.length)
  const w = () => Math.max(1, larg(linhas.length));
  let atual = '';
  for (let palavra of limparTexto(texto).split(' ')) {
    if (!palavra) continue;
    if (atual && atual.length + 1 + palavra.length <= w()) {
      atual += ` ${palavra}`;
      continue;
    }
    if (atual) {
      linhas.push(atual);
      atual = '';
    }
    // Não coube na linha (mais curta: rótulo ou valores na frente), mas cabe inteira na
    // próxima: a linha fica vazia e a palavra desce, sem ser cortada.
    if (palavra.length > w() && palavra.length <= Math.max(1, larg(linhas.length + 1))) linhas.push('');
    while (palavra.length > w()) {
      const n = w();
      linhas.push(palavra.slice(0, n));
      palavra = palavra.slice(n);
    }
    atual = palavra;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

export const larguraPequena = (colunas) => Math.floor((colunas * 4) / 3);

/** Largura (em caracteres) da fonte da linha. */
export function larguraDaLinha(linha, colunas) {
  if (linha.grande) return Math.floor(colunas / 2);
  if (linha.pequeno) return larguraPequena(colunas);
  return colunas;
}

export function alinharEm(texto, largura, alinhar = 'esquerda') {
  const s = texto.slice(0, largura);
  if (alinhar === 'centro') return (' '.repeat(Math.floor((largura - s.length) / 2)) + s).padEnd(largura);
  if (alinhar === 'direita') return s.padStart(largura);
  return s.padEnd(largura);
}

const estilo = ({ negrito, alto }) => ({ ...(negrito && { negrito: true }), ...(alto && { alto: true }) });

/**
 * @param {number} colunas colunas da fonte normal (48 ou 32)
 */
export function criarLayout(colunas) {
  const linhas = [];
  const metade = Math.floor(colunas / 2);
  const pequenas = larguraPequena(colunas);
  const l = {
    linhas,
    colunas,
    /** Texto na fonte normal (ou `alto`), quebrado por palavra; `recuo` vale para todas as linhas. */
    texto(t, { negrito = false, alto = false, recuo = 0, alinhar = 'esquerda' } = {}) {
      for (const p of quebrar(t, colunas - recuo)) {
        linhas.push({ texto: ' '.repeat(recuo) + alinharEm(p, colunas - recuo, alinhar), ...estilo({ negrito, alto }) });
      }
      return l;
    },
    centro(t, opcoes = {}) {
      return l.texto(t, { ...opcoes, alinhar: 'centro' });
    },
    /**
     * "Rótulo: valor" com a continuação na margem: a 1ª linha leva o rótulo, as outras usam a
     * largura toda menos o `recuo` (0 = margem esquerda).
     */
    rotulo(rotulo, valor, { negrito = false, alto = false, recuo = 0 } = {}) {
      const prefixo = rotulo ? `${rotulo} ` : '';
      const partes = quebrar(valor, (i) => (i === 0 ? colunas - prefixo.length : colunas - recuo));
      if (!partes.length) partes.push('');
      partes.forEach((p, i) => {
        const inicio = i === 0 ? prefixo : ' '.repeat(recuo);
        linhas.push({ texto: (inicio + p).padEnd(colunas), ...estilo({ negrito, alto }) });
      });
      return l;
    },
    /** Fonte pequena (fonte B), quebrada na largura dela. */
    pequeno(t, { alinhar = 'esquerda' } = {}) {
      for (const p of quebrar(t, pequenas)) linhas.push({ texto: alinharEm(p, pequenas, alinhar), pequeno: true, alinhar });
      return l;
    },
    /** Altura e largura dupla (sempre negrito). */
    grande(t, { alinhar = 'esquerda' } = {}) {
      for (const p of quebrar(t, metade)) linhas.push({ texto: alinharEm(p, metade, alinhar), negrito: true, grande: true, alinhar });
      return l;
    },
    /**
     * Esquerda e direita na mesma linha. Esquerda longa quebra (continuação na margem) e a
     * direita fica na última linha; se não couber nem assim, desce para uma linha própria.
     */
    esqDir(esq, dir, { negrito = false, alto = false } = {}) {
      const d = limparTexto(dir);
      const partes = quebrar(esq, colunas);
      if (!partes.length) partes.push('');
      const ultima = partes[partes.length - 1];
      const junta = ultima.length + 1 + d.length <= colunas;
      partes.forEach((p, i) => {
        const fim = junta && i === partes.length - 1;
        linhas.push({ texto: fim ? p.padEnd(colunas - d.length) + d : p.padEnd(colunas), ...estilo({ negrito, alto }) });
      });
      if (!junta && d) linhas.push({ texto: d.slice(0, colunas).padStart(colunas), ...estilo({ negrito, alto }) });
      return l;
    },
    /**
     * Linha de tabela: `prefixo` + texto à esquerda e colunas fixas à direita (`valores`, cada um
     * com a largura de `larguras`). Os valores ficam na 1ª linha; o texto que sobrar continua na
     * margem com `recuo` (2 = recuo mínimo de item). Sem espaço ao lado dos valores (menos de
     * `minimo` caracteres), o texto ocupa a largura toda e os valores descem.
     */
    tabela(prefixo, texto, valores, { larguras, recuo = 2, negrito = false, alto = false, minimo = 8 } = {}) {
      const direita = valores.map((v, i) => limparTexto(v ?? '').padStart(larguras[i])).join(' ');
      const temValor = valores.some((v) => v);
      const primeira = colunas - direita.length - 1 - prefixo.length;
      const cabe = !temValor || primeira >= minimo;
      const larg = (i) => (i === 0 ? (cabe && temValor ? primeira : colunas - prefixo.length) : colunas - recuo);
      const partes = quebrar(texto, larg);
      if (!partes.length) partes.push('');
      partes.forEach((p, i) => {
        const base = i === 0 ? prefixo + p : ' '.repeat(recuo) + p;
        const comValor = i === 0 && cabe && temValor;
        linhas.push({ texto: comValor ? base.padEnd(colunas - direita.length) + direita : base.padEnd(colunas), ...estilo({ negrito, alto }) });
      });
      if (!cabe) linhas.push({ texto: direita.padStart(colunas), ...estilo({ negrito, alto }) });
      return l;
    },
    separador(c = '-') {
      linhas.push({ texto: c.repeat(colunas) });
      return l;
    },
    qr(valor) {
      linhas.push({ texto: ' '.repeat(colunas), qr: valor });
      return l;
    },
  };
  return l;
}

/**
 * Texto puro do papel (modo teste .txt, snapshots e prévias). Grande e pequena centralizadas
 * ficam no meio da largura do papel, como saem.
 */
export function layoutParaTexto(linhas, colunas = 48) {
  return `${linhas
    .filter((l) => !l.qr)
    .map((l) => {
      if ((l.grande || l.pequeno) && l.alinhar === 'centro') {
        const t = l.texto.trim();
        return alinharEm(t, Math.max(colunas, t.length), 'centro');
      }
      return l.texto;
    })
    .map((t) => t.trimEnd())
    .join('\n')}\n`;
}
