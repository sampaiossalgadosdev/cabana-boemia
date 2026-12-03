/**
 * Métricas dos anúncios do app: exibições (o app só conta depois de 1 s
 * visível) e cliques, por anúncio, dia (horário de Brasília) e local
 * (carrossel ou tela cheia).
 *
 * - Só contagens somadas: nada que identifique a pessoa (sem conta, sem IP,
 *   sem aparelho). O app acumula e manda em lote (POST /publico/anuncios/eventos).
 * - Proteção contra números inflados só com limites (decisão do dono: a
 *   cobrança é por mensalidade, os números são para acompanhamento): até 50
 *   linhas e 500 por contagem em cada envio, limite de envios por IP (só na
 *   memória), só anúncios que estavam programados para aquele dia, e só hoje
 *   ou ontem (o que ficou no aparelho de um dia para o outro).
 */
import { ErroHttp } from '../lib/erros.js';
import { diaLocal, intervaloDoDia, paraCampoData } from '../lib/fuso.js';
import { prisma } from '../lib/prisma.js';
import { situacao } from './anuncio.service.js';

export const LOCAIS = ['CARROSSEL', 'TELA_CHEIA'];
export const MAX_LINHAS_POR_ENVIO = 50;
export const MAX_CONTAGEM = 500;
/** Período máximo do relatório (dias). */
export const MAX_DIAS_RELATORIO = 366;

const diaAnterior = (dia) => {
  const d = paraCampoData(dia);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/**
 * Soma os eventos recebidos. Linhas de dia fora de hoje/ontem ou de anúncio que
 * não existe ou não estava programado naquele dia são ignoradas (o app não
 * precisa tentar de novo). Concorrência: soma atômica no banco (ON CONFLICT).
 * @returns {Promise<{ aceitos: number }>}
 */
export async function registrar(eventos, agora = new Date()) {
  const hoje = diaLocal(agora);
  const diasValidos = new Set([hoje, diaAnterior(hoje)]);
  const somados = new Map();
  for (const e of eventos) {
    if (!diasValidos.has(e.dia) || (e.exibicoes === 0 && e.cliques === 0)) continue;
    const chave = `${e.anuncioId}|${e.dia}|${e.local}`;
    const atual = somados.get(chave) ?? { anuncioId: e.anuncioId, dia: e.dia, local: e.local, exibicoes: 0, cliques: 0 };
    atual.exibicoes += e.exibicoes;
    atual.cliques += e.cliques;
    somados.set(chave, atual);
  }
  if (!somados.size) return { aceitos: 0 };

  const ids = [...new Set([...somados.values()].map((e) => e.anuncioId))];
  const anuncios = new Map((await prisma.anuncio.findMany({ where: { id: { in: ids } }, select: { id: true, inicio: true, fim: true } })).map((a) => [a.id, a]));
  const linhas = [...somados.values()]
    .filter((e) => {
      const a = anuncios.get(e.anuncioId);
      if (!a) return false;
      const { inicio, fim } = intervaloDoDia(e.dia, 0);
      return a.inicio < fim && a.fim > inicio; // programado naquele dia
    })
    // Ordem fixa: duas somas ao mesmo tempo travam as linhas na mesma ordem (sem deadlock).
    .sort((x, y) => x.anuncioId - y.anuncioId || x.dia.localeCompare(y.dia) || x.local.localeCompare(y.local));
  if (!linhas.length) return { aceitos: 0 };

  await prisma.$transaction(
    linhas.map(
      (e) => prisma.$executeRaw`
        INSERT INTO "MetricaAnuncio" ("anuncioId", "dia", "local", "exibicoes", "cliques", "atualizadoEm")
        VALUES (${e.anuncioId}, ${e.dia}::date, ${e.local}::"LocalAnuncio", ${e.exibicoes}, ${e.cliques}, now())
        ON CONFLICT ("anuncioId", "dia", "local") DO UPDATE SET
          "exibicoes" = "MetricaAnuncio"."exibicoes" + EXCLUDED."exibicoes",
          "cliques" = "MetricaAnuncio"."cliques" + EXCLUDED."cliques",
          "atualizadoEm" = now()`,
    ),
  );
  return { aceitos: linhas.length };
}

const vazio = () => ({ exibicoes: 0, cliques: 0 });
const somar = (a, b) => ({ exibicoes: a.exibicoes + b.exibicoes, cliques: a.cliques + b.cliques });

/**
 * Relatório da retaguarda (ADMIN) no período [de, ate] (dias de Brasília,
 * inclusivos): cada anúncio programado no período (mesmo sem número), com
 * carrossel, tela cheia e total; com `anuncioId`, também dia a dia.
 */
export async function relatorio({ de, ate, anuncioId }, agora = new Date()) {
  if (de > ate) throw new ErroHttp(400, 'O início do período precisa ser antes do fim', { codigo: 'VALIDACAO' });
  const dias = (paraCampoData(ate) - paraCampoData(de)) / 86_400_000 + 1;
  if (dias > MAX_DIAS_RELATORIO) throw new ErroHttp(400, `Escolha um período de até ${MAX_DIAS_RELATORIO} dias`, { codigo: 'VALIDACAO' });
  const inicio = intervaloDoDia(de, 0).inicio;
  const fim = intervaloDoDia(ate, 0).fim;

  const filtroAnuncio = anuncioId != null ? { id: anuncioId } : {};
  const [anuncios, metricas] = await Promise.all([
    prisma.anuncio.findMany({
      where: { ...filtroAnuncio, OR: [{ inicio: { lt: fim }, fim: { gt: inicio } }, { metricas: { some: { dia: { gte: paraCampoData(de), lte: paraCampoData(ate) } } } }] },
      select: { id: true, anuncianteNome: true, inicio: true, fim: true, ativo: true },
      orderBy: [{ inicio: 'desc' }, { id: 'desc' }],
    }),
    prisma.metricaAnuncio.findMany({
      where: { dia: { gte: paraCampoData(de), lte: paraCampoData(ate) }, ...(anuncioId != null ? { anuncioId } : {}) },
      orderBy: [{ dia: 'asc' }, { local: 'asc' }],
    }),
  ]);
  if (anuncioId != null && !anuncios.length) throw new ErroHttp(404, 'Anúncio não encontrado', { codigo: 'NAO_ENCONTRADO' });

  const porAnuncio = new Map(anuncios.map((a) => [a.id, { carrossel: vazio(), telaCheia: vazio() }]));
  for (const m of metricas) {
    const p = porAnuncio.get(m.anuncioId);
    if (!p) continue;
    const campo = m.local === 'CARROSSEL' ? 'carrossel' : 'telaCheia';
    p[campo] = somar(p[campo], m);
  }
  const resposta = {
    de,
    ate,
    anuncios: anuncios.map((a) => {
      const p = porAnuncio.get(a.id);
      return {
        anuncioId: a.id,
        anunciante: a.anuncianteNome,
        inicio: a.inicio,
        fim: a.fim,
        situacao: situacao(a, agora),
        carrossel: p.carrossel,
        telaCheia: p.telaCheia,
        total: somar(p.carrossel, p.telaCheia),
      };
    }),
  };
  if (anuncioId != null) {
    const porDia = new Map();
    for (const m of metricas) {
      const dia = m.dia.toISOString().slice(0, 10);
      const d = porDia.get(dia) ?? { dia, carrossel: vazio(), telaCheia: vazio() };
      d[m.local === 'CARROSSEL' ? 'carrossel' : 'telaCheia'] = { exibicoes: m.exibicoes, cliques: m.cliques };
      porDia.set(dia, d);
    }
    resposta.dias = [...porDia.values()].map((d) => ({ ...d, total: somar(d.carrossel, d.telaCheia) }));
  }
  return resposta;
}

