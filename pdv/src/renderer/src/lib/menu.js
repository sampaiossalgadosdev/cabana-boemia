/**
 * Menu ☰ da barra (tempo estimado, estoque, caixa, conexão, impressora e, desde o 0.3.29, a
 * loja aberta/fechada). Os indicadores ficam escondidos no menu: quando algum precisa de
 * atenção, o botão ☰ ganha um aviso, para ninguém deixar de ver um problema.
 */
import { resumoImpressao } from './impressao.js';
import { abertoAntesDeHoje } from './caixa.js';

/**
 * Problemas que o ☰ avisa: `[{ chave, texto, grave }]` (grave = vermelho; senão, laranja).
 * Impressão desligada não é problema (a loja pode não imprimir neste computador).
 * @param {{ conexao?: string, impressao?: object | null, caixa?: { abertoEm: string } | null }} estado
 */
export function alertasDoMenu({ conexao, impressao, caixa } = {}) {
  const alertas = [];
  if (conexao && conexao !== 'conectado') {
    alertas.push({ chave: 'conexao', texto: conexao === 'reconectando' ? 'Reconectando ao servidor' : 'Sem conexão com o servidor', grave: false });
  }
  // Só problema de verdade: "verificando" (os primeiros segundos depois de entrar) não avisa.
  const r = resumoImpressao(impressao);
  const problema = impressao && (impressao.conexao === 'offline' || ['offline', 'erro', 'sem-papel'].includes(impressao.estado));
  if (problema) {
    alertas.push({ chave: 'impressora', texto: r.texto, grave: r.classe === 'erro' });
  }
  if (caixa && abertoAntesDeHoje(caixa.abertoEm)) {
    alertas.push({ chave: 'caixa', texto: 'Caixa aberto desde outro dia', grave: false });
  }
  return alertas;
}

/** Texto do botão ☰ para o leitor de tela e a dica do mouse. */
export function rotuloDoMenu(alertas) {
  if (!alertas.length) return 'Menu: abrir/fechar a loja, tempo de entrega, estoque, caixa, conexão e impressora';
  return `Menu (atenção: ${alertas.map((a) => a.texto.toLowerCase()).join('; ')})`;
}
