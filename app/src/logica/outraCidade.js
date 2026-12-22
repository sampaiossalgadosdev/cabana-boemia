/**
 * Cidades no app (regras puras, sem React Native; testadas em test/outra-cidade.test.js).
 *
 * Lote das cidades (2026-12-20): a API manda em cada bairro a cidade (`cidadeId`, `cidade`), o
 * nome curto (`bairro`) e, fora da cidade da loja (ou da sede, sem loja), `outraCidade: true`. O
 * `nome` já vem pronto para mostrar ("Centro · Ribeirão do Pinhal"). No endereço o cliente escolhe a
 * cidade (com a faixa das taxas) e depois o bairro dela.
 */
import { faixaDeTaxas } from '@restaurante/shared/cidades';
import { formasPorEndereco, freteGratisValeNoBairro } from '@restaurante/shared/outraCidade';
import { formatarPreco } from './dinheiro.js';

/** Nome da cidade quando o bairro é de outra cidade (que não a da loja); null = mesma cidade. */
export function cidadeDoBairro(b) {
  if (!b?.outraCidade) return null;
  return (typeof b.cidade === 'string' && b.cidade.trim()) || b.nome || null;
}

/** O bairro é de outra cidade (que não a da loja)? */
export const ehOutraCidade = (b) => Boolean(b?.outraCidade);

/** Nome para mostrar (a API já manda com a cidade fora da sede). */
export const nomeDoLugar = (b) => b?.nome ?? '';

/** Nome curto do bairro (sem a cidade), para a lista dentro da cidade escolhida. */
export const nomeDoBairro = (b) => b?.bairro ?? b?.nome ?? '';

/**
 * Bairros agrupados por cidade, na ordem que vieram (a API manda a cidade da loja primeiro):
 * `[{ cidadeId, cidade, bairros, faixa }]` (`faixa` = a menor e a maior taxa, ou null sem taxas).
 * Bairro sem cidade (API antiga) fica num grupo só.
 */
export function agruparPorCidade(bairros) {
  const grupos = [];
  for (const b of bairros ?? []) {
    const id = b.cidadeId ?? null;
    let g = grupos.find((x) => x.cidadeId === id);
    if (!g) grupos.push((g = { cidadeId: id, cidade: b.cidade ?? null, bairros: [] }));
    g.bairros.push(b);
  }
  return grupos.map((g) => ({ ...g, faixa: faixaDeTaxas(g.bairros.map((b) => b.taxaCentavos)) }));
}

/** Detalhe da cidade no seletor: "Entrega R$ 20,00", "Entrega de R$ 20,00 a R$ 25,00" ou o próximo passo. */
export function detalheDaCidade(grupo) {
  const f = grupo?.faixa;
  if (!f) return 'Escolha o bairro em seguida';
  if (f.minimoCentavos === f.maximoCentavos) return `Entrega ${formatarPreco(f.minimoCentavos)}`;
  return `Entrega de ${formatarPreco(f.minimoCentavos)} a ${formatarPreco(f.maximoCentavos)}`;
}

/** Detalhe do bairro: "Entrega R$ 20,00" (sem taxa conhecida: nada). */
export const detalheDaTaxa = (b) => (Number.isInteger(b?.taxaCentavos) ? `Entrega ${formatarPreco(b.taxaCentavos)}` : undefined);

/** Cidade marcada no formulário pelo bairro escolhido (o id da cidade dele), ou null. */
export function cidadeDoFormulario(bairros, bairroId) {
  const b = (bairros ?? []).find((x) => x.id === bairroId);
  return b ? (b.cidadeId ?? null) : null;
}

/**
 * O frete grátis da loja vale no endereço? Na outra cidade, só com a opção da loja (a mesma regra da
 * API). Devolve a regra a usar (null = sem frete grátis neste endereço).
 */
export function freteGratisNoEndereco(freteGratis, bairro, loja) {
  if (!freteGratis) return null;
  return freteGratisValeNoBairro(loja, { outraCidade: ehOutraCidade(bairro) }) ? freteGratis : null;
}

/**
 * Formas de pagamento sem a prévia da API (ela ainda não chegou ou falhou): as da configuração da
 * loja, com a regra da loja híbrida pelo endereço (outra cidade só pelo app; bairro da cidade só na
 * entrega). Sem a configuração (API antiga): null, como antes.
 */
export function formasSemPrevia(loja, bairro) {
  const formas = loja?.formasPagamento;
  if (!formas) return null;
  const modoEntrega = loja.outraCidadeSoPeloApp ? 'HIBRIDO' : 'PROPRIO';
  return formasPorEndereco(formas, { modoEntrega, bairro: bairro ? { outraCidade: ehOutraCidade(bairro) } : null });
}

/** Aviso quando nenhuma forma de pagamento sobrou para o endereço. */
export function avisoSemFormas({ bairro, loja }) {
  const cidade = cidadeDoBairro(bairro);
  if (cidade && loja?.outraCidadeSoPeloApp) {
    return `Para ${cidade}, o pagamento é só pelo app (Pix ou cartão), e esta loja não está recebendo pelo app agora. Escolha outro endereço ou tente mais tarde.`;
  }
  return 'Nenhuma forma de pagamento disponível para este pedido agora. Tente de novo em alguns minutos.';
}

/**
 * Desconto no frete (pago pelo Taaki) em linhas para a tela: a API manda a taxa CHEIA e a linha verde
 * junta (cupom de lançamento + desconto no frete, pelo app 1.0.0). Aqui a taxa sai riscada com o valor
 * que o cliente paga, e a linha verde fica só com o cupom (se houver). O total não muda.
 * Só para mostrar: o 409 da API continua comparado com o `resumo` original.
 */
export function resumoComDescontoFrete(resumo, previa) {
  const df = previa?.descontoFrete;
  if (!resumo || !df || !(df.descontoCentavos > 0) || !Number.isInteger(resumo.taxaEntregaCentavos)) {
    return { ...resumo, taxaCheiaCentavos: null, descontoFrete: null };
  }
  const taxaCheia = resumo.taxaEntregaCentavos;
  let cupom = resumo.cupom ?? null;
  if (cupom) {
    const resto = cupom.descontoCentavos - df.descontoCentavos;
    const sufixo = ` + ${df.nome}`;
    cupom = resto > 0 ? { nome: cupom.nome.endsWith(sufixo) ? cupom.nome.slice(0, -sufixo.length) : cupom.nome, descontoCentavos: resto } : null;
  }
  return {
    ...resumo,
    taxaEntregaCentavos: Math.max(0, taxaCheia - df.descontoCentavos),
    taxaCheiaCentavos: taxaCheia,
    descontoFrete: { nome: df.nome, descontoCentavos: df.descontoCentavos },
    cupom,
  };
}

/** "Ribeirão do Pinhal", "Ribeirão do Pinhal e Santa Amélia", "A, B e C". */
export function juntarNomes(nomes) {
  const n = nomes.filter(Boolean);
  if (n.length <= 1) return n[0] ?? '';
  return `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}`;
}

/**
 * Faixa da página da loja: as outras cidades onde ela entrega, se lá o pagamento é só pelo app e o
 * desconto no frete do Taaki. null = a loja não entrega em outra cidade (ou a API é a antiga).
 */
export function faixaOutrasCidades(config) {
  const cidades = (config?.outrasCidades ?? []).map((c) => c?.nome).filter(Boolean);
  if (!cidades.length) return null;
  const partes = [];
  if (config.outraCidadeSoPeloApp) partes.push(cidades.length === 1 ? 'Para lá, o pagamento é pelo app (Pix ou cartão).' : 'Para essas cidades, o pagamento é pelo app (Pix ou cartão).');
  const d = config.descontoFrete;
  if (d && d.valorCentavos > 0 && d.compras > 0) {
    partes.push(
      `Desconto de ${formatarPreco(d.valorCentavos)} no frete ${d.compras === 1 ? 'na primeira compra' : `nas ${d.compras} primeiras compras`} pelo app (com o celular confirmado).`,
    );
  }
  return { titulo: `Também entregamos em ${juntarNomes(cidades)}.`, texto: partes.join(' ') };
}
