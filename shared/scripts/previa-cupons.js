/**
 * Prévia em texto de todos os papéis, em 80 e 58 mm, sem gastar papel:
 *   npm run previa-cupons -w shared            (todos)
 *   npm run previa-cupons -w shared -- ticket  (só os que têm "ticket" no nome)
 * A moldura é a largura do papel; letras espaçadas = altura e largura dupla; à direita, o estilo
 * de cada linha. Linha pequena pode passar da moldura: a fonte pequena tem 4/3 das colunas.
 */
import { pathToFileURL } from 'node:url';
import { montarCupom } from '../src/cupom.js';
import { alinharEm } from '../src/layoutCupom.js';
import * as F from '../test/fixtures/trabalhos.js';

export const PAPEIS = [
  ['Ticket de entrega (site, dinheiro com troco)', F.pedidoSite],
  ['Ticket de entrega (app, tudo longo, valores grandes, mapa)', F.ticketLongo],
  ['Ticket de entrega (app, pago online)', F.ticketPagoOnline],
  ['Ticket de entrega (app, com adicionais)', F.pedidoComAdicionais],
  ['Ticket de entrega com pizza (meio a meio com borda, inteira)', F.ticketPizza],
  ['Ordem de produção de pizza (ilha Pizza)', F.opPizza],
  ['Ordem de produção de pizza (4 sabores, nomes longos)', F.opPizzaLonga],
  ['Ticket de retirada (encomenda do PDV, já paga)', F.ticketRetirada],
  ['Ordem de produção (site, ilha Pastel)', F.pedidoIlha],
  ['Ordem de produção (delivery do PDV, com outra ilha)', F.opDeliveryPdv],
  ['Ordem de produção (tudo longo)', F.opLonga],
  ['Ordem de produção adicional (salão)', F.opSalaoAdicional],
  ['Refação: ticket (pedido perdido pelo entregador)', F.ticketRefacao],
  ['Refação: ordem de produção', F.opRefacao],
  ['Cancelado na ilha (item removido da comanda)', F.cancelamentoItem],
  ['Cancelado na ilha (pedido inteiro)', F.cancelamentoIlha],
  ['Cancelado na ilha (nome comprido)', F.canceladoLongo],
  ['Cancelamento completo (principal)', F.cancelamentoWhatsapp],
  ['Pré-conta (mesa recebida por item)', F.preConta],
  ['Ticket da conta (recebida por item)', F.contaPorItem],
  ['Ticket da conta (salão, por kg)', F.contaSalao],
  ['Fechamento de caixa', F.fechamentoComDesfeitos],
  ['Resumo do dia', F.relatorioDia],
];

/** Linhas impressas (o QR conta como uma). */
export const contarLinhas = (linhas) => linhas.length;

export function previa(linhas, colunas) {
  const borda = `+${'-'.repeat(colunas + 2)}+`;
  const saida = [borda];
  for (const l of linhas) {
    if (l.qr) {
      saida.push(`| ${alinharEm('[QR CODE]', colunas, 'centro')} |  QR`);
      continue;
    }
    let t = l.texto.trimEnd();
    if (l.grande) {
      const espacado = l.texto.trim().split('').join(' ');
      t = alinharEm(espacado, colunas, l.alinhar === 'centro' ? 'centro' : 'esquerda');
    } else if (l.pequeno && l.alinhar === 'centro') t = alinharEm(l.texto.trim(), Math.max(colunas, l.texto.trim().length), 'centro');
    const marcas = [l.grande && 'DUPLA', l.alto && 'ALTA', l.negrito && 'negrito', l.pequeno && 'pequena'].filter(Boolean).join(', ');
    const dentro = t.trimEnd().length <= colunas;
    saida.push(`| ${dentro ? t.padEnd(colunas) + ' |' : t.trimEnd()}${marcas ? `  ${marcas}` : ''}`);
  }
  saida.push(borda);
  return saida.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const filtro = (process.argv[2] ?? '').toLowerCase();
  for (const colunas of [48, 32]) {
    for (const [nome, trabalho] of PAPEIS) {
      if (filtro && !nome.toLowerCase().includes(filtro)) continue;
      const linhas = montarCupom(trabalho, { colunas, restaurante: 'Cabana Boemia' });
      console.log(`\n${nome} - ${colunas === 48 ? '80 mm' : '58 mm'} (${contarLinhas(linhas)} linhas)\n`);
      console.log(previa(linhas, colunas));
    }
  }
}
