/**
 * Ajuste de uma vez só da Parada Obrigatória que JÁ EXISTE (o JSON de loja nova não mexe em loja
 * criada). Lote das opções e do banco de imagens (2026-12-13), decisões do dono:
 * - Sucos: os 18 produtos "Suco de X (Copo)" / "(Jarra)" viram 9 "Suco de X" com a escolha
 *   obrigatória "Tamanho": Copo R$ 10,00 / Jarra R$ 20,00 (como no JSON). Os antigos são apagados
 *   (só se nenhum tiver pedido nem movimentação de estoque; senão, nada é feito e o script avisa).
 * - Fanta 2L, 600ml e Lata: escolha obrigatória "Sabor": Laranja / Uva, as duas pelo preço ATUAL do
 *   produto (se o dono mudou na retaguarda, vale o dele).
 * - Refrigerantes e cervejas: a foto do banco de imagens (pelo nome, ou `fotoDoBanco` do JSON) onde
 *   não há foto. SEM descrição (decisão do dono: produto pronto, não há o que descrever): a descrição
 *   que houver nas bebidas é apagada.
 * - Dica do campo de observação no app por categoria (Sucos, Batidinhas, Refrigerantes, Cervejas),
 *   a do JSON, só onde a categoria ainda não tem dica.
 * - Batidinhas e Cervejas: bebida alcoólica (+18), como no JSON (`alcoolica: true`), onde ainda não está.
 * Idempotente: o que já está feito é pulado. Tudo numa transação (ou tudo ou nada).
 *
 * Uso: node scripts/ajustar-parada-obrigatoria.js            → só mostra o que faria (nada gravado)
 *      node scripts/ajustar-parada-obrigatoria.js --aplicar  → grava
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { precoMinimoDasOpcoes } from '@restaurante/shared/opcoes';
import { PREFIXO_IMAGEM_CATALOGO, mapaPorTermo, normalizarTermo } from '../src/services/catalogoImagem.service.js';

const DIRETORIO = path.dirname(fileURLToPath(import.meta.url));
export const JSON_PARADA = path.resolve(DIRETORIO, '../prisma/lojas-novas/parada-obrigatoria.json');
const SLUG = 'parada-obrigatoria';
const FANTAS = ['Fanta 2L', 'Fanta 600ml', 'Fanta Lata'];

class NadaFeito extends Error {}

/**
 * @returns {Promise<{ aplicado: boolean, mudancas: string[] }>} `mudancas` = o que foi (ou seria) feito
 */
export async function ajustarParada(prisma, { aplicar = false, arquivo = JSON_PARADA } = {}) {
  const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const doJson = new Map(dados.catalogo.flatMap((c) => c.produtos.map((p) => [p.nome, p])));
  const sucosJson = dados.catalogo.find((c) => c.categoria === 'Sucos').produtos;
  const mudancas = [];

  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('ajustar-parada-obrigatoria', 0))`;
        const loja = await tx.loja.findUnique({ where: { slug: SLUG }, select: { id: true } });
        if (!loja) throw new Error(`loja ${SLUG} não existe`);
        const lojaId = loja.id;
        const turno = await tx.turno.findFirst({ where: { lojaId, nome: 'Lanchonete' }, select: { id: true } });
        if (!turno) throw new Error('turno "Lanchonete" não existe');
        const produtos = await tx.produto.findMany({
          where: { lojaId },
          select: { id: true, nome: true, descricao: true, precoCentavos: true, imagemUrl: true, tituloOpcoes: true, categoria: { select: { id: true, nome: true } } },
        });

        // 1. Sucos: 18 por copo/jarra → 9 com a escolha "Tamanho".
        const sucos = produtos.filter((p) => p.categoria.nome === 'Sucos');
        const antigos = sucos.filter((p) => / \((Copo|Jarra)\)$/.test(p.nome));
        if (antigos.length) {
          const usados = await tx.itemPedido.count({ where: { produtoId: { in: antigos.map((p) => p.id) } } });
          const movidos = await tx.movimentacaoEstoque.count({ where: { produtoId: { in: antigos.map((p) => p.id) } } });
          if (usados || movidos) throw new Error(`os sucos antigos já têm ${usados} itens de pedido e ${movidos} movimentações: não dá para apagar (ajuste à mão)`);
          const categoriaId = antigos[0].categoria.id;
          const jaExistem = new Set(sucos.map((p) => p.nome));
          await tx.produto.deleteMany({ where: { id: { in: antigos.map((p) => p.id) } } });
          mudancas.push(`Sucos: ${antigos.length} produtos por copo/jarra apagados`);
          for (const [i, s] of sucosJson.entries()) {
            if (jaExistem.has(s.nome)) continue;
            const novo = await tx.produto.create({
              data: {
                lojaId,
                categoriaId,
                nome: s.nome,
                descricao: s.descricao ?? '',
                tipoPreco: 'UNIDADE',
                precoCentavos: precoMinimoDasOpcoes(s.opcoes.itens),
                tituloOpcoes: s.opcoes.titulo,
                ativo: true,
                disponivelHoje: true,
                ordem: (i + 1) * 10,
                turnos: { create: { turnoId: turno.id } },
                opcoes: { create: s.opcoes.itens.map((o, j) => ({ nome: o.nome, precoCentavos: o.precoCentavos, ordem: (j + 1) * 10 })) },
              },
              select: { id: true },
            });
            mudancas.push(`Sucos: criado "${s.nome}" (Copo / Jarra) #${novo.id}`);
          }
        }

        // 2. Fanta: escolha "Sabor" Laranja / Uva pelo preço de agora do produto.
        for (const nome of FANTAS) {
          const p = produtos.find((x) => x.nome === nome);
          const j = doJson.get(nome);
          if (!p || p.tituloOpcoes || !j?.opcoes) continue;
          await tx.produto.update({ where: { id: p.id }, data: { tituloOpcoes: j.opcoes.titulo } });
          await tx.opcaoProduto.createMany({ data: j.opcoes.itens.map((o, k) => ({ produtoId: p.id, nome: o.nome, precoCentavos: p.precoCentavos, ordem: (k + 1) * 10 })) });
          mudancas.push(`${nome}: escolha "${j.opcoes.titulo}" (${j.opcoes.itens.map((o) => o.nome).join(' / ')}) a R$ ${(p.precoCentavos / 100).toFixed(2).replace('.', ',')}`);
        }

        // 3. Refrigerantes e cervejas: foto (e descrição, se não há) do banco de imagens.
        const banco = await mapaPorTermo(tx);
        const porChave = new Map((await tx.imagemCatalogo.findMany({ select: { id: true, chave: true, descricao: true } })).map((i) => [i.chave, { descricao: i.descricao, imagemUrl: `${PREFIXO_IMAGEM_CATALOGO}${i.id}` }]));
        for (const p of produtos.filter((x) => ['Refrigerantes', 'Cervejas'].includes(x.categoria.nome))) {
          const chave = doJson.get(p.nome)?.fotoDoBanco;
          const foto = chave ? porChave.get(chave) : banco.get(normalizarTermo(p.nome));
          if (!foto) continue;
          if (p.imagemUrl) continue;
          await tx.produto.update({ where: { id: p.id }, data: { imagemUrl: foto.imagemUrl } });
          mudancas.push(`${p.nome}: foto do banco de imagens`);
        }
        // Bebidas sem descrição (decisão do dono): apaga a que houver.
        for (const p of produtos.filter((x) => ['Refrigerantes', 'Cervejas'].includes(x.categoria.nome) && x.descricao)) {
          await tx.produto.update({ where: { id: p.id }, data: { descricao: '' } });
          mudancas.push(`${p.nome}: descrição apagada`);
        }

        // 4. Dica do campo de observação no app (a do JSON), onde a categoria ainda não tem.
        for (const c of dados.catalogo.filter((x) => x.dicaObservacao)) {
          const cat = await tx.categoria.findFirst({ where: { lojaId, nome: c.categoria }, select: { id: true, dicaObservacao: true } });
          if (!cat || cat.dicaObservacao) continue;
          await tx.categoria.update({ where: { id: cat.id }, data: { dicaObservacao: c.dicaObservacao } });
          mudancas.push(`${c.categoria}: dica da observação "${c.dicaObservacao}"`);
        }

        // 5. Bebida alcoólica (+18): as categorias marcadas no JSON, onde ainda não estão.
        for (const c of dados.catalogo.filter((x) => x.alcoolica)) {
          const cat = await tx.categoria.findFirst({ where: { lojaId, nome: c.categoria }, select: { id: true, alcoolica: true } });
          if (!cat || cat.alcoolica) continue;
          await tx.categoria.update({ where: { id: cat.id }, data: { alcoolica: true } });
          mudancas.push(`${c.categoria}: bebida alcoólica (+18)`);
        }

        // Simulação: desfaz tudo (a transação não grava).
        if (!aplicar) throw new NadaFeito();
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
  } catch (err) {
    if (!(err instanceof NadaFeito)) throw err;
    return { aplicado: false, mudancas };
  }
  return { aplicado: true, mudancas };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { prisma } = await import('../src/lib/prisma.js');
  const aplicar = process.argv.includes('--aplicar');
  try {
    const r = await ajustarParada(prisma, { aplicar });
    console.log(r.mudancas.length ? r.mudancas.map((m) => `- ${m}`).join('\n') : 'Nada a fazer: a Parada já está ajustada.');
    console.log(r.aplicado ? `\n${r.mudancas.length} mudanças GRAVADAS.` : '\nSIMULAÇÃO: nada foi gravado. Para gravar: --aplicar');
  } catch (err) {
    console.error(`ERRO: ${err.message} (nada foi gravado)`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
