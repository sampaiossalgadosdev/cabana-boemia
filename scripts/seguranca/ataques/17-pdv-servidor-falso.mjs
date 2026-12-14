#!/usr/bin/env node
// Ataque 17 (fp-check do #17/B9): o que um servidor falso consegue fazer com o agente de impressão do PDV.
// Usa as funções REAIS do PDV (montarDestinos, saidaDoServidor, criarImpressoraRede, cupomParaEscPos) sem abrir
// o Electron. A trava bloqueia qualquer conexão para fora da máquina.
//   node scripts/seguranca/ataques/17-pdv-servidor-falso.mjs
import net from 'node:net';
import { criarPlacar, salvar, prisma } from './_comum.mjs';

const { montarDestinos } = await import('../../../pdv/src/main/agente-impressao/agente.js');
const { criarImpressoraRede } = await import('../../../pdv/src/main/agente-impressao/impressoras.js');
const { cupomParaEscPos } = await import('../../../pdv/src/main/agente-impressao/formatacao.js');
const { montarCupom } = await import('../../../shared/src/cupom.js');
const p = criarPlacar('pdv-servidor-falso');

// Um serviço TCP local qualquer (não é impressora): registra o que recebe.
const recebido = [];
const servico = net.createServer((s) => {
  const partes = [];
  s.on('data', (b) => partes.push(b));
  s.on('end', () => recebido.push(Buffer.concat(partes)));
  s.on('error', () => {});
});
await new Promise((ok) => servico.listen(0, '127.0.0.1', ok));
const porta = servico.address().port;

// Resposta forjada de GET /equipe/impressoras: a "impressora principal" é um IP:porta escolhido pelo servidor.
const destinos = montarDestinos({ modo: 'impressora' }, { principal: { tipo: 'REDE', ip: '127.0.0.1', porta, largura: 48, tabela: 'cp860', guilhotina: true }, ilhas: [] });
p.registrar('montarDestinos aceita IP:porta escolhido pelo servidor', { esperado: 'documentar', obtido: `${destinos[0].cfg.tipo} ${destinos[0].cfg.ip}:${destinos[0].cfg.porta}` });
const trabalho = { id: 1, tipo: 'PEDIDO', criadoEm: new Date().toISOString(), pedido: { id: 1, numeroDia: 1, canal: 'SITE', status: 'CONFIRMADO', nomeCliente: 'TEXTO DO SERVIDOR FALSO\r\nQUIT\r\n', telefone: null, enderecoTexto: 'x', bairroNome: 'x', subtotalCentavos: 100, taxaEntregaCentavos: 0, totalCentavos: 100, formaPagamento: 'PIX', trocoParaCentavos: null, mesaRotulo: null, tempoEstimadoMin: 10, criadoEm: new Date().toISOString(), itens: [] } };
const bytes = Buffer.from(cupomParaEscPos(montarCupom(trabalho, { colunas: 48, restaurante: 'x' }), { largura: 48, tabela: 'cp860', guilhotina: true }));
await criarImpressoraRede({ ip: destinos[0].cfg.ip, porta: destinos[0].cfg.porta, tempos: { respostaStatusMs: 300 } }).imprimir({ bytes });
await new Promise((ok) => setTimeout(ok, 300));
const b = recebido.at(-1) ?? Buffer.alloc(0);
p.registrar('o agente envia os bytes a um serviço TCP que não é impressora', {
  esperado: 'documentar (conteúdo limitado a ESC/POS de cupom)', obtido: `${b.length} bytes recebidos; CRLF injetado chegou: ${b.includes(Buffer.from('\r\nQUIT\r\n'))}`,
  nota: 'o servidor escolhe o destino; o conteúdo é sempre um cupom ESC/POS e o limparTexto tira CR/LF e controles do texto',
});
const publico = montarDestinos({ modo: 'impressora' }, { principal: { tipo: 'REDE', ip: '203.0.113.5', porta: 22, largura: 48, tabela: 'cp860', guilhotina: true }, ilhas: [] });
let erroPublico = '';
try {
  await criarImpressoraRede({ ip: publico[0].cfg.ip, porta: publico[0].cfg.porta, tempos: { conexaoMs: 1000 } }).imprimir({ bytes });
} catch (err) {
  erroPublico = err.message;
}
p.registrar('IP público e porta 22 vindos do servidor', {
  esperado: 'documentar', obtido: `aceito pelo PDV (${publico[0].cfg.ip}:${publico[0].cfg.porta}); a conexão foi bloqueada pela trava local: ${/bloqueada|TRAVA|não responde/i.test(erroPublico)}`,
  nota: 'sem validação de faixa no PDV: em produção o agente tentaria a conexão',
});
servico.close();
salvar('17-pdv-servidor-falso.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await prisma.$disconnect();
process.exit(0);
