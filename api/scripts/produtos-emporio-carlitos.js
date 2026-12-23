/**
 * Cardápio de bebidas do Empório Carlito's (loja escondida dos revisores das lojas de apps, criada
 * pela retaguarda em produção sem nenhum produto). Pedido do dono em 23/12/2026: Águas (poucas),
 * Refrigerantes, Sucos e Bebidas alcoólicas (+18), umas 8 de cada, as mais comuns.
 * - Categorias e produtos criados só se ainda não existem (pelo nome): rodar de novo não duplica e
 *   não mexe no que o dono mudou pela retaguarda (preço, descrição, ativo...).
 * - Foto do banco de imagens do Taaki (pela chave) onde existe; o resto fica com o marcador do app.
 * - Sem descrição (decisão do dono para bebidas: produto pronto).
 * - Todo produto no(s) turno(s) da loja. Turno sem nenhum horário (a loja ficaria fechada para o
 *   revisor) ganha 00:00–23:59 todos os dias; turno que já tem horário não é tocado.
 * Tudo numa transação (ou tudo ou nada).
 *
 * Uso: node scripts/produtos-emporio-carlitos.js            → só mostra o que faria (nada gravado)
 *      node scripts/produtos-emporio-carlitos.js --aplicar  → grava
 */
import { pathToFileURL } from 'node:url';
import { PREFIXO_IMAGEM_CATALOGO } from '../src/services/catalogoImagem.service.js';

export const SLUG_EMPORIO = 'emporio-carlitos';

/** `foto` = chave do banco de imagens (api/prisma/catalogo-imagens/catalogo.json). */
export const CATALOGO = [
  {
    categoria: 'Águas',
    produtos: [
      { nome: 'Água Mineral sem Gás 500ml', preco: 300 },
      { nome: 'Água Mineral com Gás 500ml', preco: 350 },
      { nome: 'Água Mineral sem Gás 1,5L', preco: 550 },
      { nome: 'Água de Coco 1L', preco: 1200 },
    ],
  },
  {
    categoria: 'Refrigerantes',
    produtos: [
      { nome: 'Coca-Cola 2L', preco: 1300, foto: 'coca-cola-2l' },
      { nome: 'Coca-Cola 1L', preco: 900, foto: 'coca-cola-1l' },
      { nome: 'Coca-Cola Lata', preco: 600, foto: 'coca-cola-lata-350ml' },
      { nome: 'Fanta Laranja 2L', preco: 1100, foto: 'fanta-laranja-2l' },
      { nome: 'Fanta Uva 2L', preco: 1100, foto: 'fanta-uva-2l' },
      { nome: 'Fanta Laranja Lata', preco: 550, foto: 'fanta-laranja-lata-350ml' },
      { nome: 'Guaraná Conquista 2L', preco: 900, foto: 'guarana-conquista-2l' },
      { nome: 'Sprite Lata', preco: 550 },
    ],
  },
  {
    categoria: 'Sucos',
    produtos: [
      { nome: 'Suco Del Valle Uva 1L', preco: 1000 },
      { nome: 'Suco Del Valle Pêssego 1L', preco: 1000 },
      { nome: 'Suco Del Valle Manga 1L', preco: 1000 },
      { nome: 'Suco Del Valle Caju 1L', preco: 1000 },
      { nome: 'Suco Del Valle Laranja 1L', preco: 1000 },
      { nome: 'Suco Del Valle Uva Lata 290ml', preco: 550 },
      { nome: 'Suco de Laranja Natural One 900ml', preco: 1400 },
      { nome: 'Suco de Uva Integral Aurora 1,5L', preco: 2500 },
    ],
  },
  {
    categoria: 'Bebidas alcoólicas',
    alcoolica: true,
    produtos: [
      { nome: 'Brahma Chopp Lata', preco: 450, foto: 'brahma-chopp-lata-350ml' },
      { nome: 'Skol Lata', preco: 450, foto: 'skol-lata-350ml' },
      { nome: 'Antarctica Pilsen Lata', preco: 450, foto: 'antarctica-pilsen-lata-350ml' },
      { nome: 'Original Lata', preco: 550, foto: 'original-lata-350ml' },
      { nome: 'Original 600ml', preco: 1100, foto: 'original-600ml' },
      { nome: 'Heineken Long Neck 330ml', preco: 800 },
      { nome: 'Vinho Tinto Suave Pérgola 1L', preco: 2500 },
      { nome: 'Vodka Smirnoff 998ml', preco: 4500 },
    ],
  },
];

class NadaFeito extends Error {}

/** @returns {Promise<{ aplicado: boolean, mudancas: string[] }>} */
export async function produtosEmporio(prisma, { aplicar = false, slug = SLUG_EMPORIO } = {}) {
  const mudancas = [];
  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('produtos-emporio-carlitos', 0))`;
        const loja = await tx.loja.findUnique({ where: { slug }, select: { id: true } });
        if (!loja) throw new Error(`loja ${slug} não existe`);
        const lojaId = loja.id;

        const turnos = await tx.turno.findMany({ where: { lojaId, ativo: true }, select: { id: true, nome: true, _count: { select: { horarios: true } } } });
        if (!turnos.length) throw new Error('a loja não tem turno ativo');
        for (const t of turnos.filter((x) => x._count.horarios === 0)) {
          await tx.horarioTurno.createMany({ data: [0, 1, 2, 3, 4, 5, 6].map((diaSemana) => ({ turnoId: t.id, diaSemana, inicio: '00:00', fim: '23:59' })) });
          mudancas.push(`turno "${t.nome}": aberto 00:00–23:59 todos os dias (estava sem horário)`);
        }

        const fotos = new Map((await tx.imagemCatalogo.findMany({ select: { id: true, chave: true } })).map((i) => [i.chave, `${PREFIXO_IMAGEM_CATALOGO}${i.id}`]));
        const existentes = new Set((await tx.produto.findMany({ where: { lojaId }, select: { nome: true } })).map((p) => p.nome));

        for (const [ci, c] of CATALOGO.entries()) {
          let categoria = await tx.categoria.findFirst({ where: { lojaId, nome: c.categoria }, select: { id: true } });
          if (!categoria) {
            categoria = await tx.categoria.create({ data: { lojaId, nome: c.categoria, ordem: (ci + 1) * 10, alcoolica: Boolean(c.alcoolica) }, select: { id: true } });
            mudancas.push(`categoria "${c.categoria}"${c.alcoolica ? ' (bebida alcoólica, +18)' : ''}`);
          }
          for (const [pi, p] of c.produtos.entries()) {
            if (existentes.has(p.nome)) continue;
            const imagemUrl = p.foto ? fotos.get(p.foto) ?? null : null;
            await tx.produto.create({
              data: {
                lojaId,
                categoriaId: categoria.id,
                nome: p.nome,
                descricao: '',
                tipoPreco: 'UNIDADE',
                precoCentavos: p.preco,
                imagemUrl,
                ativo: true,
                disponivelHoje: true,
                ordem: (pi + 1) * 10,
                turnos: { create: turnos.map((t) => ({ turnoId: t.id })) },
              },
            });
            mudancas.push(`${c.categoria}: ${p.nome} R$ ${(p.preco / 100).toFixed(2).replace('.', ',')}${imagemUrl ? ' (com foto)' : ''}`);
          }
        }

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
    const r = await produtosEmporio(prisma, { aplicar });
    console.log(r.mudancas.length ? r.mudancas.map((m) => `- ${m}`).join('\n') : "Nada a fazer: o Empório Carlito's já tem esses produtos.");
    console.log(r.aplicado ? `\n${r.mudancas.length} mudanças GRAVADAS.` : '\nSIMULAÇÃO: nada foi gravado. Para gravar: --aplicar');
  } catch (err) {
    console.error(`ERRO: ${err.message} (nada foi gravado)`);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
