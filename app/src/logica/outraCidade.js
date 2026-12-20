/**
 * Outra cidade no app (regras puras, sem React Native; testadas em test/outra-cidade.test.js).
 *
 * No banco a cidade vizinha (ex.: "Ribeirão do Pinhal") é uma entrada da lista de bairros marcada
 * como outra cidade, com taxa fixa. Para o cliente ela aparece como CIDADE: ele escolhe "Abatiá"
 * (e depois o bairro) ou a outra cidade (e escreve o bairro dele no campo "Bairro e complemento").
 *
 * A API nova manda `outraCidade: true` e `cidade` (o nome limpo) só nessas entradas; a antiga manda só
 * o nome com "(informe o bairro no complemento)". As duas funcionam aqui.
 */
import {
  COMPLEMENTO_MIN_OUTRA_CIDADE,
  SUFIXO_OUTRA_CIDADE,
  formasPorEndereco,
  freteGratisValeNoBairro,
} from '@restaurante/shared/outraCidade';
import { formatarPreco } from './dinheiro.js';

/** A cidade da lista de bairros (a que não é "outra cidade"). */
export const CIDADE_DA_LISTA = 'Abatiá';

/** Valor do seletor de cidade para os bairros da lista. */
export const CIDADE_LISTA = 'lista';

/** Nome da cidade de uma entrada de outra cidade; null = bairro da cidade da lista. */
export function cidadeDoBairro(b) {
  if (!b) return null;
  if (typeof b.cidade === 'string' && b.cidade.trim()) return b.cidade.trim();
  const nome = String(b.nome ?? '');
  if (nome.endsWith(SUFIXO_OUTRA_CIDADE)) return nome.slice(0, -SUFIXO_OUTRA_CIDADE.length).trim();
  return b.outraCidade ? nome : null;
}

/** A entrada é de outra cidade? */
export const ehOutraCidade = (b) => cidadeDoBairro(b) != null;

/** Nome para mostrar: a cidade (sem a instrução do app antigo) ou o bairro. */
export const nomeDoLugar = (b) => cidadeDoBairro(b) ?? b?.nome ?? '';

/** Bairros da cidade da lista e as outras cidades, cada grupo na ordem que veio. */
export function separarCidades(bairros) {
  const lista = [];
  const outras = [];
  for (const b of bairros ?? []) (ehOutraCidade(b) ? outras : lista).push(b);
  return { lista, outras };
}

/** Cidade marcada no formulário pelo bairro escolhido: `CIDADE_LISTA` ou o id da outra cidade. */
export function cidadeDoFormulario(bairros, bairroId) {
  const b = (bairros ?? []).find((x) => x.id === bairroId);
  return b && ehOutraCidade(b) ? b.id : CIDADE_LISTA;
}

/** Texto do campo do complemento quando o endereço é de outra cidade. */
export const ROTULO_BAIRRO_E_COMPLEMENTO = 'Bairro e complemento';
export const PLACEHOLDER_BAIRRO_E_COMPLEMENTO = 'Ex.: Vila Nova, casa verde';
export const ajudaDoComplemento = (cidade) => `Escreva o seu bairro em ${cidade} e um complemento (ex.: casa verde).`;

/**
 * Erro do campo do complemento na outra cidade (o bairro real vai nele: pelo menos 4 letras, a mesma
 * regra da API). `{}` = tudo certo.
 */
export function errosDaOutraCidade(dados, bairro) {
  const cidade = cidadeDoBairro(bairro);
  if (!cidade) return {};
  if (String(dados?.complemento ?? '').trim().length >= COMPLEMENTO_MIN_OUTRA_CIDADE) return {};
  return { complemento: `Escreva o seu bairro em ${cidade} (pelo menos ${COMPLEMENTO_MIN_OUTRA_CIDADE} letras)` };
}

/** Detalhe da opção do seletor: "Entrega R$ 20,00" (sem taxa conhecida: nada). */
export const detalheDaTaxa = (b) => (Number.isInteger(b?.taxaCentavos) ? `Entrega ${formatarPreco(b.taxaCentavos)}` : undefined);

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
