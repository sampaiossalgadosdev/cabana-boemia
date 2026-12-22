/**
 * Relatório do frete de cada loja (lote das cidades): só LEITURA (transação READ ONLY), para conferir
 * depois do deploy. Para cada loja: o modo de entrega, a cidade dela, as outras cidades ligadas e cada
 * bairro com a taxa e de onde ela vem (valor da loja, padrão do Taaki ou sem valor). Os bairros "padrão
 * do Taaki" são os que a loja não tinha antes e entraram com o valor do Taaki.
 *
 * Uso: node scripts/relatorio-bairros-lojas.js   (no Railway: railway ssh -- "cd api && node scripts/relatorio-bairros-lojas.js")
 * Sai em Markdown (sem dados de clientes).
 */
import { PrismaClient } from '@prisma/client';
import { rotuloDoBairro } from '@restaurante/shared/cidades';

const reais = (c) => (c == null ? 'sem valor' : c === 0 ? 'Grátis' : `R$ ${(c / 100).toFixed(2).replace('.', ',')}`);
const MODOS = { PROPRIO: 'motoboy próprio', HIBRIDO: 'híbrida', PLATAFORMA: 'entregador do Taaki' };

export async function gerarRelatorio(prisma) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const [cidades, lojas, bairros] = await Promise.all([
      tx.cidade.findMany({ orderBy: [{ sede: 'desc' }, { nome: 'asc' }] }),
      tx.loja.findMany({ orderBy: { id: 'asc' }, include: { cidadesLigadas: true } }),
      tx.bairro.findMany({ include: { cidade: true, taxaTaaki: true, areas: true }, orderBy: { nome: 'asc' } }),
    ]);
    const sede = cidades.find((c) => c.sede);
    const taaki = (b) => {
      if (!b.ativo || b.lojaId != null || !b.cidade.ativo) return null;
      if (b.taxaTaaki) return b.taxaTaaki.ativo ? b.taxaTaaki.taxaCentavos : null;
      return b.cidade.taxaTaakiPadraoCentavos ?? null;
    };
    const linhas = ['# Frete de cada loja', '', `Gerado em ${new Date().toISOString()}.`, ''];
    linhas.push('## Cidades e taxa padrão do Taaki', '');
    for (const c of cidades) {
      linhas.push(`- ${c.nome}${c.sede ? ' (sede)' : ''}${c.ativo ? '' : ' (desativada)'}: padrão do Taaki ${reais(c.taxaTaakiPadraoCentavos)}`);
    }
    for (const l of lojas) {
      const cidadeDaLoja = l.cidadeId ?? sede.id;
      const ids = new Set([cidadeDaLoja, ...l.cidadesLigadas.map((c) => c.cidadeId)]);
      const nomes = cidades.filter((c) => ids.has(c.id)).map((c) => c.nome);
      linhas.push('', `## ${l.nome} (${l.slug})${l.ativa ? '' : ' — inativa'}`, '', `Modo: ${MODOS[l.modoEntrega] ?? l.modoEntrega}. Cidades: ${nomes.join(', ')}.`, '');
      linhas.push('| Bairro | Taxa | De onde vem |', '|---|---|---|');
      const daLoja = bairros.filter((b) =>
        b.lojaId != null ? b.lojaId === l.id && l.modoEntrega === 'PROPRIO' : b.ativo && b.cidade.ativo && ids.has(b.cidadeId),
      );
      for (const b of daLoja) {
        const area = b.areas.find((a) => a.lojaId === l.id);
        const t = taaki(b);
        let taxa;
        let origem;
        if (l.modoEntrega === 'PLATAFORMA') {
          if (t == null) continue;
          taxa = t;
          origem = 'taxa do Taaki';
        } else if (b.lojaId != null) {
          taxa = area?.taxaCentavos ?? null;
          origem = area?.ativo ? 'local da loja' : 'local da loja (desligado)';
        } else if (area) {
          taxa = area.taxaCentavos;
          origem = 'valor da loja';
        } else {
          taxa = t;
          origem = t == null ? '**SEM VALOR: a loja não entrega até definir**' : '**padrão do Taaki (entrou agora; conferir)**';
        }
        linhas.push(`| ${rotuloDoBairro(b.nome, b.cidade)} | ${reais(taxa)} | ${origem} |`);
      }
    }
    return linhas.join('\n');
  });
}

const executadoDireto = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (executadoDireto) {
  const prisma = new PrismaClient();
  gerarRelatorio(prisma)
    .then((texto) => console.log(texto))
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
