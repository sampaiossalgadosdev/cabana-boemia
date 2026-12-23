/**
 * Regras puras do checkout do app (as mesmas do site: componentes
 * Finalizacao.jsx, FormEndereco.jsx e Checkout.jsx), testadas com node:test.
 */
import { ERROS_DE_CUPOM } from './cupons.js';
import { formatarPreco } from './dinheiro.js';
import { mensagensDaConciliacao } from './carrinho.js';
import { aplicarPrecosNovos, erroDoTroco, lerReais } from './pedido.js';
import { enderecoCompleto, errosDoComplemento } from '@restaurante/shared/endereco';

export { enderecoCompleto };

export const ERRO_GENERICO_ENVIO = 'Não foi possível enviar agora. Confira sua conexão e tente de novo.';
export const ERRO_GENERICO = 'Não foi possível concluir agora. Confira sua conexão e tente de novo.';

/** Erros da API que significam "o cardápio mudou": recarregar e conciliar a sacola. */
// ADICIONAL_INDISPONIVEL: um adicional foi desativado/tirado do produto; o cardápio novo o tira da sacola com aviso.
// INSUMO_PENDENTE: a loja ainda não informou um insumo do dia (ex.: pão); o produto sumiu do cardápio novo.
export const CARDAPIO_MUDOU = new Set([
  'ESTOQUE_INSUFICIENTE',
  'PRODUTO_INDISPONIVEL',
  'LOJA_FECHADA',
  'ADICIONAL_INDISPONIVEL',
  'INSUMO_PENDENTE',
  // Bebida alcoólica sem a declaração (cardápio velho sem a marca): recarrega e pergunta no próximo envio.
  'MAIORIDADE_NAO_CONFIRMADA',
  // Outras escolhas: uma saiu do ar ou o produto passou a pedir uma (a conciliação tira a linha).
  'ESCOLHA_INDISPONIVEL',
  'ESCOLHA_OBRIGATORIA',
  // Pizza: o tamanho ou a borda saiu do ar (a conciliação tira a pizza da sacola com aviso).
  'TAMANHO_INDISPONIVEL',
  // Opção (escolha obrigatória) desativada ou o produto passou a pedir a escolha: a conciliação tira a linha.
  'OPCAO_INDISPONIVEL',
  'OPCAO_OBRIGATORIA',
  'BORDA_INDISPONIVEL',
]);

/** Loja híbrida: o pagamento escolhido não vale no endereço (a API diz qual vale). */
export const FORMA_NAO_VALE_NO_ENDERECO = new Set(['SOMENTE_ONLINE_OUTRA_CIDADE', 'SOMENTE_NA_ENTREGA']);

/** "Rua das Flores, 120 - Casa 2" */
export const textoEndereco = (e) => `${e.rua}, ${e.numero}${e.complemento ? ` - ${e.complemento}` : ''}`;

/**
 * Na retirada no balcão o cliente paga na loja: qualquer forma (a regra "só dinheiro" é da entrega).
 * Cliente marcado ("cliente não atendeu", entregadores Etapa 3): só online, também na retirada.
 */
export const formasDaRetirada = (formas, somenteOnline = false) => ({
  online: formas?.online ?? [],
  naEntrega: somenteOnline ? [] : ['PIX', 'DINHEIRO', 'DEBITO', 'CREDITO'],
});

/** Aviso do checkout para o cliente marcado (só paga online pelo app). */
export const AVISO_SOMENTE_ONLINE =
  'Por causa de uma entrega em que você não atendeu o entregador, nesta conta os pedidos são só com pagamento online pelo app.';

/** Endereço pré-selecionado: o principal com bairro ativo, senão o primeiro ativo. */
export function enderecoInicial(enderecos) {
  return enderecos.find((e) => e.principal && e.bairro.ativo) ?? enderecos.find((e) => e.bairro.ativo) ?? null;
}

/** Erros de validação da API ({ campo, mensagem }[]) por campo; sem eles, `{ geral }`. */
export function errosPorCampo(erro, generico = ERRO_GENERICO) {
  const porCampo = Object.fromEntries((Array.isArray(erro?.detalhes) ? erro.detalhes : []).map((d) => [d.campo, d.mensagem]));
  return Object.keys(porCampo).length ? porCampo : { geral: erro?.status ? erro.message : generico };
}

/** Texto do 429 da troca de telefone (no máximo 5 números diferentes por conta por hora). */
export const MENSAGEM_TROCAS_DE_TELEFONE = 'Você já trocou de telefone várias vezes. Tente de novo em até 1 hora.';

/**
 * Erros do "Seu telefone" (PUT /cliente/me): o 429 (limite de trocas de número, auditoria de
 * segurança de 14/12/2026) vai embaixo do campo do celular; o resto como `errosPorCampo`.
 */
export function errosDoPerfil(erro, generico = ERRO_GENERICO) {
  if (erro?.status === 429) return { telefone: MENSAGEM_TROCAS_DE_TELEFONE };
  return errosPorCampo(erro, generico);
}

/**
 * Formulário de endereço: rua, número, bairro, complemento e ponto de referência obrigatórios
 * (os dois últimos com 2+ letras: o entregador acha a casa por eles). `completo: false` confere
 * só o que a busca no mapa usa (rua, número e bairro).
 */
export function validarEndereco(dados, { completo = true } = {}) {
  const erros = {};
  if (!String(dados.rua ?? '').trim()) erros.rua = 'Informe a rua';
  if (!String(dados.numero ?? '').trim()) erros.numero = 'Informe o número';
  if (!dados.bairroId) erros.bairroId = 'Escolha o bairro';
  return completo ? { ...erros, ...errosDoComplemento(dados) } : erros;
}

/**
 * Troco: só em dinheiro e só se o cliente marcou "Preciso de troco".
 * @returns {{ trocoParaCentavos: number | null, erro: string | null }}
 */
export function trocoDoCheckout({ forma, precisaTroco, texto, totalCentavos }) {
  if (forma !== 'DINHEIRO' || !precisaTroco) return { trocoParaCentavos: null, erro: null };
  const centavos = lerReais(texto);
  if (centavos == null) return { trocoParaCentavos: null, erro: 'Informe o valor, ex.: 100' };
  return { trocoParaCentavos: centavos, erro: erroDoTroco(centavos, totalCentavos) };
}

/**
 * O que fazer com o erro do POST /cliente/pedidos.
 * - 'sair': sessão morta (401).
 * - 'preco' (409 PRECO_ALTERADO): nada foi criado; aplicar preços/taxa/frete
 *   novos e pedir para tocar em "Enviar pedido" de novo (mesma chave).
 * - 'cardapio': estoque, produto ou loja mudou; recarregar o cardápio.
 * - 'endereco' (422 BAIRRO_FORA_DA_AREA): a loja não entrega no endereço; mostrar a mensagem e trocar o endereço.
 * - 'semEntregadores' (422 SEM_ENTREGADORES): ninguém para entregar agora; voltar a "Como receber".
 * - 'mensagem': a API recusou (mostra o texto dela) ou rede (genérico; a
 *   mesma chave de idempotência garante que reenviar não duplica).
 * @param {{ itens: any[], taxaBairroCentavos: number, taxaEntregaCentavos: number }} ctx
 */
export function interpretarErroDoEnvio(erro, { itens, taxaBairroCentavos, taxaEntregaCentavos, cupomCentavos = 0 }) {
  if (erro?.status === 401) return { acao: 'sair' };
  if (erro?.codigo === 'PRECO_ALTERADO') {
    const d = erro.detalhes ?? {};
    const r = aplicarPrecosNovos(itens, d.itens, d.tamanhosPizza);
    const linhas = mensagensDaConciliacao({ removidos: [], precosAlterados: r.alterados });
    const taxa = d.taxaEntregaCentavos;
    if (Number.isInteger(taxa) && taxa !== taxaEntregaCentavos) {
      linhas.push(taxa === 0 ? 'Seu pedido ganhou frete grátis.' : `A taxa de entrega mudou para ${formatarPreco(taxa)}.`);
    }
    // Cupom de lançamento: o período acabou (ou o cupom já foi usado) ou o desconto mudou.
    if ('cupom' in d) {
      const novo = d.cupom?.descontoCentavos ?? 0;
      if (novo !== cupomCentavos) {
        linhas.push(
          novo === 0
            ? 'O cupom de lançamento não vale mais para este pedido.'
            : cupomCentavos === 0
              ? `Seu pedido ganhou o cupom de lançamento (${formatarPreco(novo)} de desconto).`
              : `O desconto do cupom de lançamento mudou para ${formatarPreco(novo)}.`,
        );
      }
    }
    return {
      acao: 'preco',
      itens: r.alterados.length ? r.itens : null,
      taxaBairroCentavos:
        Number.isInteger(d.taxaBairroCentavos) && d.taxaBairroCentavos !== taxaBairroCentavos ? d.taxaBairroCentavos : null,
      freteGratis: 'freteGratis' in d ? { valor: d.freteGratis } : null,
      mensagem: [...(linhas.length ? linhas : ['Os preços mudaram.']), 'Confira o novo total e toque em "Enviar pedido" para confirmar.'].join(' '),
    };
  }
  // Cupom da carteira que não vale mais (usado, vencido, pedido mínimo...): o pedido segue sem ele.
  if (erro?.status && ERROS_DE_CUPOM.has(erro.codigo)) {
    return { acao: 'cupom', mensagem: `${erro.message} O cupom saiu do pedido: confira o novo total e toque em "Enviar pedido".` };
  }
  if (erro?.status && CARDAPIO_MUDOU.has(erro.codigo)) return { acao: 'cardapio', mensagem: erro.message };
  // A loja não entrega no bairro do endereço (a API manda "<Loja> não entrega no bairro X..."): trocar o endereço.
  if (erro?.codigo === 'BAIRRO_FORA_DA_AREA') return { acao: 'endereco', mensagem: erro.message };
  // Endereço salvo antes da regra, sem complemento ou referência: completar antes de enviar.
  if (erro?.codigo === 'ENDERECO_INCOMPLETO') return { acao: 'completar', mensagem: erro.message };
  // Loja com os entregadores do Taaki e ninguém disponível: só retirada (se a loja aceita).
  if (erro?.codigo === 'SEM_ENTREGADORES') return { acao: 'semEntregadores', mensagem: erro.message };
  // "Exigir telefone verificado para pedir" ligado e a conta sem o celular confirmado: abre a verificação.
  if (erro?.codigo === 'TELEFONE_NAO_VERIFICADO') return { acao: 'verificar', mensagem: erro.message };
  // Loja híbrida: a forma não vale para este endereço (outra cidade só pelo app; Abatiá só na entrega).
  if (FORMA_NAO_VALE_NO_ENDERECO.has(erro?.codigo)) return { acao: 'formas', mensagem: erro.message };
  return { acao: 'mensagem', mensagem: erro?.status ? erro.message : ERRO_GENERICO_ENVIO };
}
