/**
 * Pizzaria da loja (retaguarda): tamanhos (preço, fatias, máximo de sabores, preço da borda) e
 * sabores de borda. Valem para todos os sabores (salgada e doce com o mesmo preço). Não se
 * exclui (itens de pedido apontam para eles): desativar tira do app e do PDV na hora e o pedido
 * recusa com 409 (TAMANHO_INDISPONIVEL / BORDA_INDISPONIVEL). Toda mudança avisa o PDV
 * (`cardapio:atualizado`, origem `pizza`).
 */
import { ErroHttp, ehDuplicado } from '../lib/erros.js';
import { avisarCardapioAtualizado } from '../lib/eventos.js';
import { faixaDePreco } from '@restaurante/shared/pizza';
import * as pizzaRepo from '../repositories/pizza.repository.js';

const nomeEmUso = (o) => new ErroHttp(409, `Já existe ${o} com este nome`, { codigo: 'NOME_EM_USO' });
const naoEncontrado = (o) => new ErroHttp(404, `${o} não encontrado`, { codigo: 'NAO_ENCONTRADO' });

/** Tamanhos e bordas da loja para a retaguarda (inclusive os inativos). */
export async function listar(lojaId) {
  const [tamanhos, bordas] = await Promise.all([pizzaRepo.listarTamanhos(lojaId), pizzaRepo.listarBordas(lojaId)]);
  return { tamanhos, bordas };
}

/**
 * Para os cardápios (app, site, PDV): só os tamanhos e bordas ATIVOS, ou null se a loja não
 * tem nenhum tamanho ativo (não é pizzaria). A faixa de preço do card sai daqui.
 */
export async function doCardapio(lojaId, db) {
  const [tamanhos, bordas] = await Promise.all([pizzaRepo.listarTamanhos(lojaId, db), pizzaRepo.listarBordas(lojaId, db)]);
  const ativos = tamanhos.filter((t) => t.ativo).map(({ ativo, ordem, ...t }) => t);
  if (!ativos.length) return null;
  return {
    tamanhos: ativos,
    bordas: bordas.filter((b) => b.ativo).map(({ id, nome }) => ({ id, nome })),
    faixa: faixaDePreco(ativos),
  };
}

/** Tamanhos e bordas (todos, por id) para calcular e validar o pedido. */
export async function paraPedido(lojaId, db) {
  const [tamanhos, bordas] = await Promise.all([pizzaRepo.listarTamanhos(lojaId, db), pizzaRepo.listarBordas(lojaId, db)]);
  return { tamanhos: new Map(tamanhos.map((t) => [t.id, t])), bordas: new Map(bordas.map((b) => [b.id, b])) };
}

async function gravar(lojaId, objeto, fn) {
  try {
    const r = await fn();
    avisarCardapioAtualizado(lojaId, 'pizza');
    return r;
  } catch (err) {
    if (ehDuplicado(err)) throw nomeEmUso(objeto);
    throw err;
  }
}

/** @param {{ nome, precoCentavos, fatias, maxSabores, bordaPrecoCentavos, ativo?, ordem? }} dados */
export function criarTamanho(lojaId, dados) {
  return gravar(lojaId, 'um tamanho', () => pizzaRepo.criarTamanho({ ...dados, lojaId }));
}

/** Parcial. De outra loja = 404. */
export async function atualizarTamanho(lojaId, id, dados) {
  if (!(await pizzaRepo.buscarTamanho(lojaId, id))) throw naoEncontrado('Tamanho');
  return gravar(lojaId, 'um tamanho', () => pizzaRepo.atualizarTamanho(id, dados));
}

/** @param {{ nome, ativo?, ordem? }} dados */
export function criarBorda(lojaId, dados) {
  return gravar(lojaId, 'uma borda', () => pizzaRepo.criarBorda({ ...dados, lojaId }));
}

export async function atualizarBorda(lojaId, id, dados) {
  if (!(await pizzaRepo.buscarBorda(lojaId, id))) throw naoEncontrado('Borda');
  return gravar(lojaId, 'uma borda', () => pizzaRepo.atualizarBorda(id, dados));
}
