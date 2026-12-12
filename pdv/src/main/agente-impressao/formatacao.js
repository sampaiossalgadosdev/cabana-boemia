/**
 * Cupom (linhas do shared/cupom.js) → bytes ESC/POS ou texto. A montagem do
 * conteúdo fica no shared; aqui só entram as opções da impressora.
 *
 * Acentos: a tabela da impressora é fixa (ESC t): cp860 (português, padrão), cp850 ou cp437
 * (a básica: tem ç, é, á, í, ó, ú, â, ê, ô, mas não tem ã, õ nem a maioria das maiúsculas
 * acentuadas; é a única de muitas térmicas baratas de 58 mm, como a Knup, que ignoram o ESC t).
 * A letra que a tabela escolhida não tem sai sem o acento ("ã" → "a"), em vez de "?".
 * Impressora que imprime lixo mesmo assim: tabela "ascii" ("Sem acentos" na tela), que tira
 * todos os acentos e usa a tabela básica (ESC t 0).
 *
 * Fim de linha: só LF (0x0A), o padrão ESC/POS. A biblioteca manda LF + CR por padrão, e
 * várias térmicas (a Knup de 58 mm, conferida em 2026-12-11) tratam o CR também como avanço:
 * cada linha avançava duas vezes e o ticket saía com o dobro do comprimento.
 */
import ReceiptPrinterEncoder from '@point-of-sale/receipt-printer-encoder';
import { cupomParaTexto } from '@restaurante/shared/cupom';
import { semAcentos } from '@restaurante/shared/layoutCupom';

/** Linhas de avanço antes do corte (a guilhotina fica acima da cabeça de impressão). */
const AVANCO_ANTES_DO_CORTE = 4;
/** Sem guilhotina: avança o bastante para destacar o papel na serrilha. */
const AVANCO_SEM_GUILHOTINA = 6;
/**
 * Módulo do QR em pontos (203 dpi = 8 pontos por mm): 4 = 0,5 mm por módulo, QR do link do
 * mapa com cerca de 2 cm de lado, o menor que a câmera do celular lê sem esforço.
 */
export const TAMANHO_QR = 4;
export const SEM_ACENTOS = 'ascii';
/** Tabela enviada à impressora no "sem acentos": a básica (ESC t 0). */
const TABELA_BASICA = 'cp437';

const novoEncoder = (largura) =>
  new ReceiptPrinterEncoder({
    language: 'esc-pos',
    columns: largura,
    feedBeforeCut: AVANCO_ANTES_DO_CORTE,
    // Tabela fixa (sem "auto"): o mesmo byte para "ç" em todo cupom.
    codepageMapping: 'epson',
    // Só LF: o CR do padrão da biblioteca vira uma linha a mais em várias térmicas.
    newline: '\n',
  });

/** Caracteres que a tabela tem (cache por tabela): a biblioteca troca o que falta por "?". */
const suportados = new Map();
function tabelaTem(tabela, ch) {
  if (ch.charCodeAt(0) < 128) return true;
  let mapa = suportados.get(tabela);
  if (!mapa) suportados.set(tabela, (mapa = new Map()));
  if (!mapa.has(ch)) {
    const bytes = novoEncoder(48).codepage(tabela).text(ch).encode();
    mapa.set(ch, !bytes.includes(0x3f));
  }
  return mapa.get(ch);
}

/**
 * Texto que a impressora consegue imprimir com a tabela escolhida: sem acentos em
 * "ascii"; senão, só a letra que a tabela não tem perde o acento. Mantém a largura
 * (um caractere vira um caractere).
 */
export function textoParaTabela(texto, tabela) {
  if (tabela === SEM_ACENTOS) return [...texto].map((ch) => semAcentos(ch) || '?').join('');
  return [...texto].map((ch) => (tabelaTem(tabela, ch) ? ch : semAcentos(ch) || '?')).join('');
}

/**
 * @param {{ texto: string, negrito?: boolean, grande?: boolean, alto?: boolean, qr?: string, pequeno?: boolean }[]} linhas
 *   O texto vem do shared com a largura exata da fonte de cada linha (pequena = fonte B, com
 *   4/3 das colunas; grande = metade). `alto`: só a altura dobrada. `qr`: QR code nativo da
 *   térmica (ESC/POS GS ( k, modelo 2), centralizado.
 * @param {{ largura: 48 | 32, tabela: 'cp860' | 'cp850' | 'cp437' | 'ascii', guilhotina: boolean }} opcoes
 * @returns {Uint8Array}
 */
export function cupomParaEscPos(linhas, { largura, tabela, guilhotina }) {
  const e = novoEncoder(largura);
  e.initialize().codepage(tabela === SEM_ACENTOS ? TABELA_BASICA : tabela);
  for (const l of linhas) {
    if (l.qr) {
      e.align('center').qrcode(l.qr, { model: 2, size: TAMANHO_QR, errorlevel: 'm' }).align('left');
      continue;
    }
    const texto = textoParaTabela(l.texto, tabela);
    // Fonte pequena (fonte B): o texto já vem alinhado na largura dela.
    if (l.pequeno) {
      e.font('B').line(texto.trimEnd()).font('A');
      continue;
    }
    if (l.negrito) e.bold(true);
    if (l.grande) e.size(2, 2);
    else if (l.alto) e.size(1, 2);
    // Texto já vem alinhado e com a largura exata do shared/cupom.js.
    e.line(texto);
    if (l.grande || l.alto) e.size(1, 1);
    if (l.negrito) e.bold(false);
  }
  if (guilhotina) e.cut('partial');
  else e.newline(AVANCO_SEM_GUILHOTINA);
  return e.encode();
}

export { cupomParaTexto };
