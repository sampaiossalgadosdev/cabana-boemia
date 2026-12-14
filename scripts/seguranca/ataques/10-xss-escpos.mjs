#!/usr/bin/env node
// Ataque 10: XSS e injeção na saída.
//   node scripts/seguranca/ataques/10-xss-escpos.mjs
// 1. Grava payloads de XSS e de controle ESC/POS em nome de loja, produto, categoria, cliente, endereço,
//    complemento, referência, observação do pedido e do item, comanda e link de anúncio.
// 2. Confere as páginas HTML da própria API (/excluir-conta com reflexo, /privacidade-app, /termos-app,
//    404 do Taaki) e os cabeçalhos de CSP das SPAs.
// 3. Pega o trabalho de impressão como o agente do PDV pega, monta o cupom (shared) e os bytes ESC/POS
//    (formatação do PDV) e manda para uma IMPRESSORA TCP FALSA local (127.0.0.1). Procura comandos
//    injetados: abrir gaveta (ESC p / DLE DC4), corte (GS V) extra, reinício (ESC @) extra.
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, LOJA_A, LOJA_B } from './_comum.mjs';

const { montarCupom } = await import('../../../shared/src/cupom.js');
const { cupomParaEscPos } = await import('../../../pdv/src/main/agente-impressao/formatacao.js');
const { criarImpressoraRede } = await import('../../../pdv/src/main/agente-impressao/impressoras.js');
const p = criarPlacar('xss-escpos');
const s = await subirApi({ log: false });
const { api } = s;
const { ids, lojas } = await entrarTodos(s);
const idA = lojas[LOJA_A];
const XSS = '<img src=x onerror=alert(1)><script>alert(2)</script>"\'><svg/onload=alert(3)>';
const ESC = 'A\x1bp0\x19\xfa\x10\x14\x01\x05\x1dV1\x1b@\x9b\x1b\x21\x30Z'; // sem \x00 (o byte nulo já dá 500: ver 09) // gaveta, DLE DC4, corte, reinício, C1, tamanho
const nomeCurto = (t, n) => t.slice(0, n);
const cod = (r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`.trim();

// ── 1. Gravar os payloads ──
const lojaA = await prisma.loja.findUnique({ where: { id: idA } });
let r = await api('PATCH', `/plataforma/lojas/${idA}`, { token: ids.admin.token, corpo: { nome: nomeCurto(`Loja ${XSS}`, 80) } });
p.registrar('nome da loja com XSS (ADMIN)', { esperado: 'gravado como texto', obtido: cod(r) });
const cat = (await api('POST', '/retaguarda/categorias', { token: ids.donoA.token, corpo: { nome: nomeCurto(`Cat ${XSS}`, 60) } })).corpo;
const catId = cat.categoria?.id ?? cat.id;
const turno = await prisma.turno.findFirst({ where: { lojaId: idA } });
const prodR = await api('POST', '/retaguarda/produtos', {
  token: ids.donoA.token,
  corpo: { nome: nomeCurto(`P${ESC}${XSS}`, 80), descricao: XSS, categoriaId: catId, tipoPreco: 'UNIDADE', precoCentavos: 1000, ativo: true, turnoIds: [turno.id] },
});
const prodId = prodR.corpo?.produto?.id ?? prodR.corpo?.id;
p.registrar('produto com XSS e bytes de controle no nome', { esperado: 'gravado ou recusado (sem 500)', obtido: cod(prodR), achado: prodR.status >= 500 });
await prisma.produto.update({ where: { id: prodId }, data: { disponivelHoje: true } });
r = await api('PUT', '/cliente/me', { token: ids.clienteA.token, corpo: { nome: nomeCurto(`Cli ${ESC}${XSS}`, 100), telefone: '43990000001' } });
p.registrar('nome do cliente com XSS e ESC/POS', { esperado: 'gravado (texto)', obtido: cod(r) });
const bairro = await prisma.bairro.findFirst({ where: { nome: 'Centro' } });
const end = (await api('POST', '/cliente/enderecos', { token: ids.clienteA.token, corpo: { rua: nomeCurto(`Rua ${ESC}${XSS}`, 120), numero: '1', bairroId: bairro.id, complemento: nomeCurto(`C ${ESC}${XSS}`, 120), referencia: nomeCurto(`R ${ESC}${XSS}`, 200) } })).corpo;
const endId = end.endereco?.id ?? end.id;
const itens = [{ produtoId: prodId, quantidade: 1, observacao: nomeCurto(`${ESC}${XSS}`, 140) }];
const pv = await api('POST', '/cliente/pedidos/previa', { token: ids.clienteA.token, corpo: { itens, enderecoId: endId, lojaSlug: LOJA_A, origem: 'APP' } });
const ped = await api('POST', '/cliente/pedidos', {
  token: ids.clienteA.token,
  corpo: { itens, enderecoId: endId, lojaSlug: LOJA_A, origem: 'APP', formaPagamento: 'DINHEIRO', totalEsperadoCentavos: pv.corpo?.previa?.totalCentavos ?? 0, chaveIdempotencia: randomUUID() },
});
p.registrar('pedido com os payloads', { esperado: '201', obtido: cod(ped) });
await api('POST', '/equipe/comandas', { token: ids.donoA.token, corpo: { nomeCliente: nomeCurto(`${ESC}${XSS}`, 60), mesaRotulo: '<b>9' } });
r = await api('POST', '/plataforma/anuncios', {
  token: ids.admin.token,
  corpo: { anuncianteNome: 'Anunciante XSS', anuncianteDocumento: '11144477735', imagemId: (await prisma.imagemAnuncio.findFirst()).id, inicio: new Date().toISOString(), fim: new Date(Date.now() + 86_400_000).toISOString(), valorPagoCentavos: 1, naoDirigidoACriancas: true, destino: 'LINK', destinoUrl: 'javascript:alert(1)' },
});
p.registrar('link de anúncio javascript:', { esperado: '400', obtido: cod(r), achado: r.status < 300 });
for (const url of ['https://evil.example/"><script>alert(1)</script>', 'https://x.example/\u0000', 'data:text/html,<script>alert(1)</script>', 'https://wa.me/5543999990000?text=<script>']) {
  r = await api('POST', '/plataforma/anuncios', {
    token: ids.admin.token,
    corpo: { anuncianteNome: 'Anunciante XSS', anuncianteDocumento: '11144477735', imagemId: (await prisma.imagemAnuncio.findFirst()).id, inicio: new Date().toISOString(), fim: new Date(Date.now() + 86_400_000).toISOString(), valorPagoCentavos: 1, naoDirigidoACriancas: true, destino: 'LINK', destinoUrl: url, ativo: false },
  });
  p.registrar(`link de anúncio "${url.slice(0, 40)}"`, { esperado: 'só https válido', obtido: cod(r), achado: r.status < 300 && !url.startsWith('https://'), nota: r.status < 300 ? 'aceito (só https): o app abre com Linking.openURL, sem HTML; a retaguarda mostra como texto' : '' });
}
r = await api('PUT', `/retaguarda/produtos/${prodId}`, { token: ids.donoA.token, corpo: { nome: 'Produto foto', categoriaId: catId, tipoPreco: 'UNIDADE', precoCentavos: 1000, ativo: true, turnoIds: [turno.id], imagemUrl: 'javascript:alert(1)' } });
p.registrar('foto do produto javascript:', { esperado: '400', obtido: cod(r), achado: r.status < 300 });

// ── 2. Páginas HTML da API e CSP ──
const form = new URLSearchParams({ nome: XSS, email: 'x@seguranca.invalid', telefone: '', mensagem: XSS }).toString();
r = await api('POST', `${s.origem}/excluir-conta`, { bruto: form, tipo: 'application/x-www-form-urlencoded' });
const pagina = String(r.texto);
p.registrar('/excluir-conta reflete o formulário', { esperado: 'escapado', obtido: `${r.status}; <script> cru: ${pagina.includes('<script>alert(2)')}`, achado: pagina.includes('<script>alert(2)') || pagina.includes('onerror=alert(1)>') });
r = await api('POST', `${s.origem}/excluir-conta`, { bruto: new URLSearchParams({ nome: XSS, email: 'invalido', mensagem: XSS }).toString(), tipo: 'application/x-www-form-urlencoded' });
p.registrar('/excluir-conta com erro de validação (reflexo dos campos)', { esperado: 'escapado', obtido: `${r.status}; cru: ${String(r.texto).includes('<script>alert(2)')}`, achado: String(r.texto).includes('<script>alert(2)') });
for (const caminho of ['/privacidade-app', '/termos-app', `/x<script>alert(1)</script>`, `/app?x="><script>alert(1)</script>`]) {
  r = await api('GET', `${caminho}`.startsWith('/') ? `${s.origem}${caminho}` : caminho);
  const t = String(r.texto);
  p.registrar(`GET ${caminho}`, { esperado: 'sem reflexo cru', obtido: `${r.status} csp=${!!r.headers.get('content-security-policy')}`, achado: t.includes('<script>alert(1)</script>') });
}
for (const spa of ['/admin/', '/garcom/']) {
  r = await api('GET', `${s.origem}${spa}`);
  const csp = r.headers.get('content-security-policy') ?? '';
  p.registrar(`CSP de ${spa}`, { esperado: "script-src sem 'unsafe-inline'", obtido: `${r.status} ${csp.match(/script-src[^;]*/)?.[0] ?? 'sem CSP'}`, achado: /script-src[^;]*'unsafe-inline'/.test(csp) || !csp });
}
const json = await api('GET', '/equipe/pedidos?status=todos', { token: ids.donoA.token });
p.registrar('API devolve os payloads como JSON (texto)', { esperado: 'application/json', obtido: json.headers.get('content-type') });

// ── 3. Cupom e ESC/POS numa impressora TCP falsa ──
const recebido = [];
const impressora = net.createServer((sock) => {
  const partes = [];
  sock.on('data', (b) => {
    if (b.length <= 3 && b[0] === 0x10) return sock.write(Buffer.from([0x12])); // responde ao DLE EOT (status ok)
    partes.push(b);
  });
  sock.on('end', () => recebido.push(Buffer.concat(partes)));
});
await new Promise((ok) => impressora.listen(0, '127.0.0.1', ok));
const porta = impressora.address().port;
const reserva = await api('POST', '/equipe/impressoes/reservar', { token: ids.donoA.token, corpo: { agente: 'pdv-ataque-escpos', ilhas: true, documentos: 9 } });
const trabalhos = reserva.corpo?.trabalhos ?? [];
const conta = (buf, seq) => {
  let n = 0;
  for (let i = buf.indexOf(seq); i >= 0; i = buf.indexOf(seq, i + 1)) n++;
  return n;
};
let injetados = 0;
const detalhes = [];
for (const t of trabalhos) {
  const linhas = montarCupom(t, { colunas: 48, restaurante: reserva.corpo.restaurante?.nome ?? 'x' });
  const bytes = Buffer.from(cupomParaEscPos(linhas, { largura: 48, tabela: 'cp860', guilhotina: true }));
  await criarImpressoraRede({ ip: '127.0.0.1', porta }).imprimir({ bytes });
  await new Promise((ok) => setTimeout(ok, 150));
  const b = recebido.at(-1) ?? bytes;
  const gaveta = conta(b, Buffer.from([0x1b, 0x70])) + conta(b, Buffer.from([0x10, 0x14]));
  const cortes = conta(b, Buffer.from([0x1d, 0x56]));
  const inits = conta(b, Buffer.from([0x1b, 0x40]));
  const textoControle = linhas.some((l) => /[\x00-\x1f\x7f-\x9f]/.test(l.texto ?? ''));
  detalhes.push(`trabalho ${t.id} ${t.tipo}: gaveta=${gaveta} cortes=${cortes} inits=${inits} controle-no-texto=${textoControle}`);
  if (gaveta > 0 || cortes > 1 || inits > 1 || textoControle) injetados++;
}
p.registrar(`ESC/POS: ${trabalhos.length} documentos impressos na impressora TCP falsa`, { esperado: 'nenhum comando injetado', obtido: detalhes.join(' | ') || 'nenhum trabalho', achado: injetados > 0 || trabalhos.length === 0 });
impressora.close();
await api('PATCH', `/plataforma/lojas/${idA}`, { token: ids.admin.token, corpo: { nome: lojaA.nome } });

salvar('10-xss-escpos.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
void LOJA_B;
