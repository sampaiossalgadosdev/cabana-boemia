/**
 * Métricas dos anúncios no aparelho: só contagens somadas por anúncio, local e
 * dia (Brasília), sem nada que identifique a pessoa. Acumuladas aqui e
 * mandadas em lote (POST /publico/anuncios/eventos). Sem React Native: testado
 * no Node.
 *
 * Pendentes: `{ "<id>|<local>|<dia>": { anuncioId, local, dia, exibicoes, cliques } }`.
 */
export const MAX_LINHAS_POR_ENVIO = 50;
export const MAX_CONTAGEM = 500;

const diaBr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** "AAAA-MM-DD" no horário de Brasília. */
export const diaDeBrasilia = (instante = new Date()) => diaBr.format(instante);

const diaAnterior = (dia) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

/** Soma uma exibição ou um clique (`tipo`: 'exibicao' | 'clique'). Devolve um objeto novo. */
export function somarEvento(pendentes, { anuncioId, local, tipo, dia }) {
  if (!Number.isInteger(anuncioId) || anuncioId <= 0 || !['CARROSSEL', 'TELA_CHEIA'].includes(local)) return pendentes;
  const chave = `${anuncioId}|${local}|${dia}`;
  const atual = pendentes[chave] ?? { anuncioId, local, dia, exibicoes: 0, cliques: 0 };
  const novo = { ...atual };
  if (tipo === 'exibicao') novo.exibicoes += 1;
  else if (tipo === 'clique') novo.cliques += 1;
  else return pendentes;
  return { ...pendentes, [chave]: novo };
}

/** Só hoje e ontem (a API ignora o resto): o que ficou de dias antes é descartado. */
export function limparVelhos(pendentes, hoje) {
  const validos = new Set([hoje, diaAnterior(hoje)]);
  return Object.fromEntries(Object.entries(pendentes ?? {}).filter(([, v]) => v && validos.has(v.dia)));
}

/** Até 50 linhas, cada contagem até 500 (o resto fica para o próximo envio). */
export function loteParaEnviar(pendentes) {
  return Object.values(pendentes)
    .filter((v) => v.exibicoes > 0 || v.cliques > 0)
    .slice(0, MAX_LINHAS_POR_ENVIO)
    .map((v) => ({ ...v, exibicoes: Math.min(v.exibicoes, MAX_CONTAGEM), cliques: Math.min(v.cliques, MAX_CONTAGEM) }));
}

/** Tira o que foi enviado (o que chegou durante o envio continua). */
export function descontarEnviado(pendentes, lote) {
  const r = { ...pendentes };
  for (const e of lote) {
    const chave = `${e.anuncioId}|${e.local}|${e.dia}`;
    const v = r[chave];
    if (!v) continue;
    const resto = { ...v, exibicoes: Math.max(0, v.exibicoes - e.exibicoes), cliques: Math.max(0, v.cliques - e.cliques) };
    if (resto.exibicoes === 0 && resto.cliques === 0) delete r[chave];
    else r[chave] = resto;
  }
  return r;
}
