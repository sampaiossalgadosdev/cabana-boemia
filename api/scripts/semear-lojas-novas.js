/**
 * Cadastro das lojas novas no deploy (roda no `start:producao`, depois do `migrate deploy`).
 *
 * Para cada `prisma/lojas-novas/*.json`, identificado pelo SLUG:
 * - a loja já existe: não lê nem altera nada dela (o dono pode ter editado tudo), só registra no log;
 * - não existe: cria tudo numa transação só (tudo ou nada): a loja INATIVA, a logo (ImagemLoja), a
 *   ilha padrão, o turno (com os horários do JSON, se houver) e os produtos. Dois formatos:
 *   - pizzaria (`tamanhos`, `bordas`, `salgadas`, `doces`, `monteSuaPizza`): a foto das pizzas,
 *     os tamanhos, as bordas, as categorias, o "Monte sua pizza" e os sabores (nome com o número do
 *     cardápio de papel na frente, "01 · Americana"; o número nunca é chave: doces e salgadas
 *     repetem números);
 *   - catálogo comum (`catalogo: [{ categoria, produtos: [{ nome, descricao, precoCentavos,
 *     imagemUrl }] }]`, ex.: a Farmácia Teste): categorias e produtos por unidade, com o preço e o
 *     link https da foto.
 *   `areaEntrega: { todosOsBairros: true, taxaCentavos }` põe na área de entrega todos os bairros
 *   ativos da cidade naquele momento.
 *   `loja.whatsapp` (opcional): o WhatsApp da loja, normalizado como na retaguarda (inválido = erro).
 *   `adicionais` (só no catálogo comum): `[{ nome, precoCentavos, categorias: [nome], exceto?: [nome
 *   de produto] }]` cria cada adicional e o liga a todos os produtos daquelas categorias, menos os do
 *   `exceto` (nome que não é produto dessas categorias = erro).
 *   Produto com `opcoes: { titulo, itens: [{ nome, precoCentavos }] }` (escolha obrigatória, ex.: suco
 *   Copo/Jarra) vai sem `precoCentavos`: o do produto é o menor das opções.
 *   Produto sem `imagemUrl` cujo nome está no banco de imagens da plataforma (ex.: "Coca-Cola 2L")
 *   ganha a foto de lá (só a foto: o nome e a descrição continuam os do JSON).
 *   Categoria com `dicaObservacao` (até 60): a dica do campo de observação no app; `alcoolica: true`
 *   = bebida alcoólica (+18: o app pede a confirmação de maioridade); `aceitaObservacao: false` = o app
 *   não mostra o campo de observação nos produtos dela (ex.: farmácia).
 *   Produto com `escolhas: [{ titulo, minimo, maximo, itens: [{ nome, precoCentavos (acréscimo) }] }]`
 *   (outras escolhas, ex.: "Açúcar" 1 a 1: Com / Sem / Adoçante).
 *   `fotoDoBanco: "chave"` liga uma foto do banco explicitamente (nome genérico, ex.: "Refri Mini
 *   200ml" = "guarana-conquista-200ml"); chave que não existe no banco = erro.
 * Só INSERT, nunca UPDATE nem DELETE em nada que já existe. Dois processos ao mesmo tempo: a trava
 * (advisory lock pelo slug) e o slug único garantem uma loja só.
 *
 * Erro: desfaz tudo (nada gravado), registra no log com destaque e sai com código 0 para a API
 * subir assim mesmo; o próximo deploy tenta de novo.
 *
 * Uso manual: npm run semear-lojas-novas -w api
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { avaliarCor } from '@restaurante/shared/cores';
import { garantirIlhaPadrao } from '../src/services/ilha.service.js';
import { PREFIXO_IMAGEM, tipoDaImagem } from '../src/services/identidade.service.js';
import { normalizarWhatsapp } from '../src/services/configuracao.service.js';
import { errosDasOpcoes, precoMinimoDasOpcoes } from '@restaurante/shared/opcoes';
import { errosDasEscolhas } from '@restaurante/shared/escolhas';
import { PREFIXO_IMAGEM_CATALOGO, mapaPorTermo, normalizarTermo } from '../src/services/catalogoImagem.service.js';

const DIRETORIO = path.dirname(fileURLToPath(import.meta.url));
export const PASTA_LOJAS_NOVAS = path.resolve(DIRETORIO, '../prisma/lojas-novas');
const MAX_IMAGEM_BYTES = 500 * 1024;

/** Nome do sabor no cardápio: "01 · Americana" (os clientes pedem pelo número). */
export const nomeDoSabor = (s) => `${s.numero} · ${s.nome}`;

const ehPizzaria = (d) => Boolean(d?.tamanhos || d?.salgadas || d?.doces || d?.monteSuaPizza);
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Turno do JSON: texto (só o nome) ou `{ nome, horarios: [{ diaSemana, inicio, fim }] }`. */
const turnoDe = (d) => (typeof d?.turno === 'object' && d.turno ? d.turno : { nome: d?.turno });

/** Nomes (sem espaços nas pontas) dos produtos do catálogo que recebem o adicional. */
function produtosDoAdicional(a, catalogo) {
  const texto = (v) => String(v ?? '').trim();
  const exceto = new Set((a.exceto ?? []).map(texto));
  const categorias = new Set((a.categorias ?? []).map(texto));
  return catalogo
    .filter((c) => categorias.has(texto(c?.categoria)))
    .flatMap((c) => (c?.produtos ?? []).map((p) => texto(p?.nome)))
    .filter((n) => !exceto.has(n));
}

/** Confere o JSON antes de gravar (mensagem clara no log em vez de um erro do banco). */
export function conferirDados(d) {
  const erros = [];
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d?.loja?.slug ?? '')) erros.push('slug inválido');
  if (!d?.loja?.nome?.trim()) erros.push('nome da loja vazio');
  if ((d?.loja?.descricao ?? '').length > 500) erros.push('descrição da loja passa de 500 caracteres');
  if (d?.loja?.corPrimaria && !avaliarCor(d.loja.corPrimaria).ok) erros.push(`cor ${d.loja.corPrimaria} não passa na regra de contraste`);
  if (d?.loja?.whatsapp != null && !normalizarWhatsapp(d.loja.whatsapp)) erros.push(`WhatsApp da loja inválido: ${d.loja.whatsapp}`);
  for (const h of turnoDe(d).horarios ?? []) {
    if (!Number.isInteger(h.diaSemana) || h.diaSemana < 0 || h.diaSemana > 6 || !HORA.test(h.inicio) || !HORA.test(h.fim) || h.inicio === h.fim) {
      erros.push(`horário inválido: ${JSON.stringify(h)}`);
    }
  }
  const area = d?.areaEntrega;
  if (area && (!area.todosOsBairros || !Number.isInteger(area.taxaCentavos) || area.taxaCentavos < 0)) erros.push('área de entrega inválida');
  const catalogo = d?.catalogo ?? [];
  for (const c of catalogo) {
    if (!c?.categoria?.trim()) erros.push('categoria sem nome');
    if (c?.dicaObservacao != null && (typeof c.dicaObservacao !== 'string' || !c.dicaObservacao.trim() || c.dicaObservacao.trim().length > 60)) {
      erros.push(`categoria ${c?.categoria}: dica da observação inválida (1 a 60 caracteres)`);
    }
    if (c?.alcoolica != null && typeof c.alcoolica !== 'boolean') erros.push(`categoria ${c?.categoria}: "alcoolica" é true ou false`);
    if (c?.aceitaObservacao != null && typeof c.aceitaObservacao !== 'boolean') erros.push(`categoria ${c?.categoria}: "aceitaObservacao" é true ou false`);
    if (!c?.produtos?.length) erros.push(`categoria ${c?.categoria} sem produtos`);
    for (const p of c?.produtos ?? []) {
      const nome = p?.nome?.trim() ?? '';
      if (!nome || nome.length > 80) erros.push(`produto com nome inválido: "${nome}"`);
      if (p?.opcoes) {
        if (p.precoCentavos != null) erros.push(`produto ${nome} com opções não leva precoCentavos (é o da opção)`);
        for (const e of errosDasOpcoes(p.opcoes)) erros.push(`produto ${nome}: ${e.mensagem}`);
      } else if (!Number.isInteger(p?.precoCentavos) || p.precoCentavos <= 0) erros.push(`produto ${nome} com preço inválido`);
      if (p?.escolhas != null) for (const e of errosDasEscolhas(p.escolhas)) erros.push(`produto ${nome}: ${e.mensagem}`);
      if ((p?.descricao ?? '').length > 500) erros.push(`produto ${nome} com descrição longa demais`);
      if (p?.imagemUrl != null && (!/^https:\/\/\S+$/.test(p.imagemUrl) || p.imagemUrl.length > 500)) erros.push(`produto ${nome} com link de foto inválido`);
    }
  }
  if (!ehPizzaria(d) && !catalogo.length) erros.push('nenhum produto (nem pizzaria nem catálogo)');
  const adicionais = d?.adicionais ?? [];
  if (adicionais.length && ehPizzaria(d)) erros.push('adicionais só no catálogo comum');
  const nomesDasCategorias = new Set(catalogo.map((c) => c?.categoria?.trim()));
  for (const a of adicionais) {
    const nome = a?.nome?.trim() ?? '';
    if (!nome || nome.length > 60) erros.push(`adicional com nome inválido: "${nome}"`);
    if (!Number.isInteger(a?.precoCentavos) || a.precoCentavos < 0) erros.push(`adicional ${nome} com preço inválido`);
    if (!Array.isArray(a?.categorias) || !a.categorias.length) {
      erros.push(`adicional ${nome} sem categorias`);
      continue;
    }
    const semCategoria = a.categorias.filter((c) => !nomesDasCategorias.has(String(c ?? '').trim()));
    if (semCategoria.length) {
      erros.push(`adicional ${nome} com categoria que não existe: ${semCategoria.join(', ')}`);
      continue;
    }
    const daCategoria = new Set(produtosDoAdicional({ ...a, exceto: [] }, catalogo));
    const foraDaCategoria = (a.exceto ?? []).filter((n) => !daCategoria.has(String(n ?? '').trim()));
    if (foraDaCategoria.length) erros.push(`adicional ${nome}: "exceto" com produto que não é das categorias dele: ${foraDaCategoria.join(', ')}`);
    else if (!produtosDoAdicional(a, catalogo).length) erros.push(`adicional ${nome} sem nenhum produto`);
  }
  const nomesAdicionais = adicionais.map((a) => a?.nome?.trim());
  const adicionaisRepetidos = nomesAdicionais.filter((n, i) => nomesAdicionais.indexOf(n) !== i);
  if (adicionaisRepetidos.length) erros.push(`adicionais com o mesmo nome: ${[...new Set(adicionaisRepetidos)].join(', ')}`);
  if (ehPizzaria(d) && !d?.tamanhos?.length) erros.push('nenhum tamanho');
  for (const t of d?.tamanhos ?? []) {
    if (!(t.precoCentavos > 0) || !(t.fatias >= 1) || !(t.maxSabores >= 1 && t.maxSabores <= 6) || !(t.bordaPrecoCentavos >= 0)) {
      erros.push(`tamanho ${t.nome} com valores inválidos`);
    }
  }
  const nomes = [...(d?.salgadas ?? []), ...(d?.doces ?? [])].map(nomeDoSabor);
  if (d?.monteSuaPizza) nomes.push(d.monteSuaPizza.nome);
  for (const c of catalogo) for (const p of c?.produtos ?? []) nomes.push(p?.nome?.trim());
  const repetidos = nomes.filter((n, i) => nomes.indexOf(n) !== i);
  if (repetidos.length) erros.push(`produtos com o mesmo nome: ${[...new Set(repetidos)].join(', ')}`);
  if (erros.length) throw new Error(`dados inválidos: ${erros.join('; ')}`);
}

/** Imagem do JSON (PNG/JPEG/WebP até 500 KB, tipo pelos bytes, como a logo enviada pela retaguarda). */
function lerImagem(pasta, arquivo) {
  const dados = fs.readFileSync(path.join(pasta, arquivo));
  const mime = tipoDaImagem(dados);
  if (!mime) throw new Error(`imagem ${arquivo} não é PNG, JPEG nem WebP`);
  if (dados.length > MAX_IMAGEM_BYTES) throw new Error(`imagem ${arquivo} passa de 500 KB`);
  return { mime, dados };
}

/**
 * Cria a loja do JSON se o slug ainda não existe.
 * @returns {Promise<{ slug: string, resultado: 'CRIADA' | 'JA_EXISTE', produtos?: number }>}
 */
export async function semearLoja(prisma, dados, pasta) {
  conferirDados(dados);
  const { slug } = dados.loja;
  // Lidas antes da transação (erro de arquivo não abre transação).
  const logo = dados.loja.logo ? lerImagem(pasta, dados.loja.logo) : null;
  const foto = dados.fotoDasPizzas ? lerImagem(pasta, dados.fotoDasPizzas) : null;

  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`lojas-novas:${slug}`}, 0))`;
      if (await tx.loja.findUnique({ where: { slug }, select: { id: true } })) return { slug, resultado: 'JA_EXISTE' };

      const cor = dados.loja.corPrimaria ?? null;
      const loja = await tx.loja.create({
        data: {
          slug,
          nome: dados.loja.nome.trim(),
          descricao: dados.loja.descricao?.trim() || null,
          whatsapp: dados.loja.whatsapp ? normalizarWhatsapp(dados.loja.whatsapp) : '',
          ativa: false,
          corPrimaria: cor,
          corPrimariaPadrao: cor,
        },
        select: { id: true },
      });
      const lojaId = loja.id;
      if (logo) {
        const img = await tx.imagemLoja.create({ data: { lojaId, ...logo }, select: { id: true } });
        const url = `${PREFIXO_IMAGEM}${img.id}`;
        await tx.loja.update({ where: { id: lojaId }, data: { logoUrl: url, logoUrlPadrao: url } });
      }
      const imagemUrl = foto ? `${PREFIXO_IMAGEM}${(await tx.imagemLoja.create({ data: { lojaId, ...foto }, select: { id: true } })).id}` : null;

      await garantirIlhaPadrao(lojaId, tx);
      const { nome: nomeTurno, horarios = [] } = turnoDe(dados);
      const turno = await tx.turno.create({
        data: { lojaId, nome: nomeTurno ?? (ehPizzaria(dados) ? 'Pizzaria' : 'Loja') },
        select: { id: true },
      });
      if (horarios.length) {
        await tx.horarioTurno.createMany({ data: horarios.map((h) => ({ turnoId: turno.id, diaSemana: h.diaSemana, inicio: h.inicio, fim: h.fim })) });
      }
      if (dados.areaEntrega) {
        // Todos os bairros ativos da sede (a cidade da loja nova), com a taxa da loja.
        const bairros = await tx.bairro.findMany({ where: { ativo: true, lojaId: null, cidade: { sede: true } }, select: { id: true } });
        await tx.areaEntrega.createMany({ data: bairros.map((b) => ({ lojaId, bairroId: b.id, taxaCentavos: dados.areaEntrega.taxaCentavos })) });
      }

      await tx.tamanhoPizza.createMany({
        data: (dados.tamanhos ?? []).map((t, i) => ({
          lojaId,
          nome: t.nome,
          precoCentavos: t.precoCentavos,
          fatias: t.fatias,
          maxSabores: t.maxSabores,
          bordaPrecoCentavos: t.bordaPrecoCentavos,
          ordem: (i + 1) * 10,
        })),
      });
      await tx.bordaPizza.createMany({ data: (dados.bordas ?? []).map((nome, i) => ({ lojaId, nome, ordem: (i + 1) * 10 })) });

      const categoria = async (nome, ordem, dicaObservacao = null, alcoolica = false, aceitaObservacao = true) =>
        (await tx.categoria.create({ data: { lojaId, nome, ordem, dicaObservacao, alcoolica, aceitaObservacao }, select: { id: true } })).id;
      const produtos = [];
      const base = { lojaId, tipoPreco: 'UNIDADE', precoCentavos: 0, ativo: true, disponivelHoje: true, imagemUrl };
      if (dados.monteSuaPizza) {
        const categoriaId = await categoria(dados.monteSuaPizza.categoria ?? dados.monteSuaPizza.nome, 0);
        produtos.push({ ...base, categoriaId, nome: dados.monteSuaPizza.nome, descricao: dados.monteSuaPizza.descricao ?? '', pizza: 'MONTAR', ordem: 0 });
      }
      for (const [tipo, lista, ordemCategoria] of [
        ['SALGADA', dados.salgadas ?? [], 10],
        ['DOCE', dados.doces ?? [], 20],
      ]) {
        if (!lista.length) continue;
        const categoriaId = await categoria(tipo === 'SALGADA' ? dados.categorias.salgadas : dados.categorias.doces, ordemCategoria);
        lista.forEach((s, i) =>
          produtos.push({ ...base, categoriaId, nome: nomeDoSabor(s), descricao: s.descricao ?? '', pizza: tipo, ordem: (i + 1) * 10 }),
        );
      }
      // Banco de imagens da plataforma: foto (e descrição, se o produto não tem) pelo nome.
      const banco = dados.catalogo?.length ? await mapaPorTermo(tx) : new Map();
      const chaves = (dados.catalogo ?? []).flatMap((c) => c.produtos.map((p) => p.fotoDoBanco).filter(Boolean));
      const porChave = new Map(
        (chaves.length ? await tx.imagemCatalogo.findMany({ where: { chave: { in: chaves } }, select: { id: true, chave: true, descricao: true } }) : []).map((i) => [
          i.chave,
          { descricao: i.descricao, imagemUrl: `${PREFIXO_IMAGEM_CATALOGO}${i.id}` },
        ]),
      );
      const semFoto = chaves.filter((k) => !porChave.has(k));
      if (semFoto.length) throw new Error(`foto do banco de imagens não encontrada: ${[...new Set(semFoto)].join(', ')}`);
      for (const [i, c] of (dados.catalogo ?? []).entries()) {
        const categoriaId = await categoria(c.categoria.trim(), (i + 1) * 10, c.dicaObservacao?.trim() || null, c.alcoolica === true, c.aceitaObservacao !== false);
        c.produtos.forEach((p, j) => {
          const doBanco = p.imagemUrl ? null : p.fotoDoBanco ? porChave.get(p.fotoDoBanco) : banco.get(normalizarTermo(p.nome));
          produtos.push({
            ...base,
            categoriaId,
            nome: p.nome.trim(),
            descricao: p.descricao?.trim() ?? '',
            precoCentavos: p.opcoes ? precoMinimoDasOpcoes(p.opcoes.itens) : p.precoCentavos,
            tituloOpcoes: p.opcoes ? p.opcoes.titulo.trim() : null,
            imagemUrl: p.imagemUrl ?? doBanco?.imagemUrl ?? null,
            ordem: (j + 1) * 10,
          });
        });
      }
      const criados = await tx.produto.createManyAndReturn({ data: produtos, select: { id: true, nome: true } });
      await tx.produtoTurno.createMany({ data: criados.map((p) => ({ produtoId: p.id, turnoId: turno.id })) });

      const idPorNome = new Map(criados.map((p) => [p.nome, p.id]));
      const opcoes = (dados.catalogo ?? []).flatMap((c) =>
        c.produtos
          .filter((p) => p.opcoes)
          .flatMap((p) =>
            p.opcoes.itens.map((o, i) => ({ produtoId: idPorNome.get(p.nome.trim()), nome: o.nome.trim(), precoCentavos: o.precoCentavos, ordem: (i + 1) * 10 })),
          ),
      );
      if (opcoes.length) await tx.opcaoProduto.createMany({ data: opcoes });
      // Outras escolhas (grupo a grupo: as opções precisam do id do grupo).
      for (const c of dados.catalogo ?? []) {
        for (const p of c.produtos.filter((x) => x.escolhas?.length)) {
          for (const [i, g] of p.escolhas.entries()) {
            await tx.grupoEscolha.create({
              data: {
                produtoId: idPorNome.get(p.nome.trim()),
                titulo: g.titulo.trim(),
                minimo: g.minimo,
                maximo: g.maximo,
                ordem: (i + 1) * 10,
                opcoes: { create: g.itens.map((o, j) => ({ nome: o.nome.trim(), precoCentavos: o.precoCentavos, ordem: (j + 1) * 10 })) },
              },
            });
          }
        }
      }
      for (const [i, a] of (dados.adicionais ?? []).entries()) {
        const adicional = await tx.adicional.create({
          data: { lojaId, nome: a.nome.trim(), precoCentavos: a.precoCentavos, ordem: (i + 1) * 10 },
          select: { id: true },
        });
        await tx.produtoAdicional.createMany({
          data: produtosDoAdicional(a, dados.catalogo).map((nome) => ({ produtoId: idPorNome.get(nome), adicionalId: adicional.id })),
        });
      }
      return { slug, resultado: 'CRIADA', produtos: criados.length };
    },
    { maxWait: 10_000, timeout: 60_000 },
  );
}

/**
 * Todas as lojas novas da pasta. Um erro numa loja não impede as outras.
 * @returns {Promise<Array<{ slug: string, resultado: 'CRIADA' | 'JA_EXISTE' | 'ERRO', erro?: string }>>}
 */
export async function semearLojasNovas({ prisma, pasta = PASTA_LOJAS_NOVAS, log = console.log, avisar = console.error } = {}) {
  const arquivos = fs.existsSync(pasta) ? fs.readdirSync(pasta).filter((a) => a.endsWith('.json')).sort() : [];
  const resultados = [];
  for (const arquivo of arquivos) {
    let slug = arquivo.replace(/\.json$/, '');
    try {
      const dados = JSON.parse(fs.readFileSync(path.join(pasta, arquivo), 'utf8'));
      slug = dados?.loja?.slug ?? slug;
      const r = await semearLoja(prisma, dados, pasta);
      if (r.resultado === 'JA_EXISTE') log(`[lojas-novas] ${slug} já existe: nada a fazer.`);
      else log(`[lojas-novas] ${slug} criada (inativa) com ${r.produtos} produtos.`);
      resultados.push(r);
    } catch (err) {
      // Numa linha só: fácil de achar no log do Railway (busque "lojas-novas").
      const motivo = String(err?.message ?? err).replace(/\s+/g, ' ').trim();
      avisar(
        `\n*** [lojas-novas] ERRO NO CADASTRO DA LOJA NOVA ${slug}: ${motivo} ***\n` +
          '*** Nada desta loja foi gravado. A API sobe normalmente e o próximo deploy tenta de novo. ***\n',
      );
      resultados.push({ slug, resultado: 'ERRO', erro: motivo });
    }
  }
  return resultados;
}

// Execução direta (deploy): nunca derruba a API (sai com 0 mesmo com erro).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let prisma;
  try {
    ({ prisma } = await import('../src/lib/prisma.js'));
    await semearLojasNovas({ prisma });
  } catch (err) {
    console.error(`\n*** [lojas-novas] ERRO NO CADASTRO DAS LOJAS NOVAS: ${err.message} ***\n`);
  } finally {
    await prisma?.$disconnect().catch(() => {});
  }
  process.exit(0);
}
