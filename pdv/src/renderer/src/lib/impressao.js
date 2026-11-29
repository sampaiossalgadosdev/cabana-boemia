/**
 * Resumo do agente de impressão para a barra: impressora OK, sem papel ou
 * erro, offline (impressora ou servidor) ou desligada neste computador.
 */
export function resumoImpressao(s) {
  if (!s || s.estado === 'desligado') return { classe: 'desligado', texto: 'Impressão desligada' };
  if (s.conexao === 'offline') return { classe: 'offline', texto: 'Impressora offline', dica: 'Sem conexão com o servidor' };
  const fila = s.pendentes > 0 ? ` · ${s.pendentes} na fila` : '';
  switch (s.estado) {
    case 'ok':
      return { classe: 'ok', texto: `${s.modo === 'arquivo' ? 'Modo teste (.txt)' : 'Impressora OK'}${fila}`, dica: s.mensagem };
    case 'sem-papel':
      return { classe: 'erro', texto: `Sem papel${fila}`, dica: 'Troque a bobina: os cupons saem sozinhos depois' };
    case 'erro':
      return { classe: 'erro', texto: `Erro na impressora${fila}`, dica: s.mensagem };
    case 'offline':
      return { classe: 'offline', texto: `Impressora offline${fila}`, dica: s.mensagem };
    default:
      return { classe: 'offline', texto: 'Impressora…', dica: 'Verificando' };
  }
}

// ───────── Ilhas e impressoras da loja (tela "Impressoras" e aviso) ─────────

const PROBLEMAS = { offline: 'offline', 'sem-papel': 'sem papel', erro: 'com erro' };

/**
 * Avisos de impressora de ILHA com problema (o da principal fica no indicador da barra):
 * `[{ ilhaId, nome, texto, detalhe, pendentes }]`. "Imprimir na principal" só com pendentes.
 */
export function avisosDeIlhas(status) {
  if (!status || status.estado === 'desligado') return [];
  return (status.destinos ?? [])
    .filter((d) => d.ilhaId != null && PROBLEMAS[d.estado])
    .map((d) => ({
      ilhaId: d.ilhaId,
      nome: d.nome,
      texto: `Impressora da ilha ${d.nome} ${PROBLEMAS[d.estado]}${d.pendentes ? ` · ${d.pendentes} na fila` : ''}`,
      detalhe: d.mensagem,
      pendentes: d.pendentes ?? 0,
    }));
}

/** Formulário de uma impressora: a salva na loja ou, sem ela, a deste computador (USB). */
export function formularioDaImpressora(impressora, local = null) {
  if (impressora) {
    return {
      tipo: impressora.tipo,
      nomeWindows: impressora.nomeWindows ?? '',
      ip: impressora.ip ?? '',
      porta: impressora.porta ?? 9100,
      largura: impressora.largura ?? 48,
      tabela: impressora.tabela ?? 'cp860',
      guilhotina: impressora.guilhotina !== false,
      qrMapa: impressora.qrMapa !== false,
    };
  }
  return {
    tipo: 'USB',
    nomeWindows: local?.impressora ?? '',
    ip: '',
    porta: 9100,
    largura: local?.largura ?? 48,
    tabela: local?.tabela ?? 'cp860',
    guilhotina: local?.guilhotina !== false,
    qrMapa: local?.qrMapa !== false,
  };
}

/** Estado de um destino (principal ou ilha) para a tela: `{ classe, texto }`. */
export function estadoDoDestino(destino) {
  if (!destino) return { classe: 'desligado', texto: 'Sem informação' };
  const fila = destino.pendentes ? ` · ${destino.pendentes} na fila` : '';
  if (destino.estado === 'ok') return { classe: 'ok', texto: `OK${fila}` };
  if (destino.estado === 'sem-papel') return { classe: 'erro', texto: `Sem papel${fila}` };
  if (destino.estado === 'erro') return { classe: 'erro', texto: `${destino.mensagem || 'Erro'}${fila}` };
  if (destino.estado === 'offline') return { classe: 'offline', texto: `Offline${fila}` };
  return { classe: 'offline', texto: 'Verificando…' };
}
