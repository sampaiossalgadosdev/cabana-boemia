/**
 * Adicionais da loja (retaguarda): bacon extra, ovo, queijo… com preço (zero =
 * grátis). Não se exclui (itens de pedido apontam para eles): desativar tira o
 * adicional de todos os canais na hora (cardápios só mandam os ativos e o pedido
 * recusa com 409 ADICIONAL_INDISPONIVEL). Não baixam estoque. Toda mudança avisa
 * o PDV (`cardapio:atualizado`, origem `adicionais`).
 */
import { ErroHttp, ehDuplicado } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import * as adicionalRepo from '../repositories/adicional.repository.js';

const nomeEmUso = () => new ErroHttp(409, 'Já existe um adicional com este nome', { codigo: 'NOME_EM_USO' });
const naoEncontrado = () => new ErroHttp(404, 'Adicional não encontrado', { codigo: 'NAO_ENCONTRADO' });

const publico = ({ _count, ...a }) => ({ ...a, ...(_count && { quantidadeProdutos: _count.produtos }) });

export async function listar(lojaId) {
  return (await adicionalRepo.listar(lojaId)).map(publico);
}

async function gravar(lojaId, fn) {
  try {
    const adicional = await fn();
    avisarCardapioAtualizado(lojaId, 'adicionais');
    return publico(adicional);
  } catch (err) {
    if (ehDuplicado(err)) throw nomeEmUso();
    throw err;
  }
}

/** @param {{ nome: string, precoCentavos: number, ativo?: boolean, ordem?: number }} dados */
export function criar(lojaId, dados) {
  return gravar(lojaId, () => adicionalRepo.criar({ ...dados, lojaId }));
}

/** Parcial. De outra loja = 404 (como inexistente). */
export async function atualizar(lojaId, id, dados) {
  if (!(await adicionalRepo.buscar(lojaId, id))) throw naoEncontrado();
  return gravar(lojaId, () => adicionalRepo.atualizar(id, dados));
}
