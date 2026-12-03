/**
 * Marca "só pagamento online" pelo TELEFONE (além da conta): o "Pedido devolvido: cliente não
 * atendeu" marca o número do pedido (HMAC com o CAMPANHA_TELEFONE_SECRET, como o cupom), e
 * qualquer conta que VERIFICAR aquele número herda a marca. Desvincular o telefone não apaga;
 * só o ADMIN desmarca. Sem o segredo válido, só a conta é marcada (aviso no log).
 */
import { prisma } from '../lib/prisma.js';
import { problemaNoSegredo } from '../lib/pagamentoOnline.js';
import { hashTelefone } from './campanha.service.js';

const hashOuNulo = (telefone, env) =>
  telefone && problemaNoSegredo('CAMPANHA_TELEFONE_SECRET', env) === null ? hashTelefone(telefone, env) : null;

/** O número está marcado? */
export async function numeroMarcado(telefone, { db = prisma, env = process.env } = {}) {
  const telefoneHash = hashOuNulo(telefone, env);
  if (!telefoneHash) return false;
  return (await db.telefoneSomenteOnline.count({ where: { telefoneHash } })) > 0;
}

/**
 * O cadastro com a marca que vale: a da conta ou a do número verificado dela.
 * Falha na consulta não bloqueia nada (fica a da conta).
 */
export async function comMarcaDoNumero(cliente, { db = prisma, env = process.env } = {}) {
  if (!cliente || cliente.somenteOnline || !cliente.telefoneVerificado || !cliente.telefone) return cliente;
  try {
    return (await numeroMarcado(cliente.telefone, { db, env })) ? { ...cliente, somenteOnline: true } : cliente;
  } catch (erro) {
    console.warn(`Marca do número: consulta falhou (${erro.message})`);
    return cliente;
  }
}

/** Marca o número (na transação de quem chama). Já marcado = nada muda. */
export async function marcarNumero(tx, { telefone, pedidoId = null, clienteId = null, agora = new Date() }, env = process.env) {
  const telefoneHash = hashOuNulo(telefone, env);
  if (!telefoneHash) {
    if (telefone) console.warn('Marca do número: CAMPANHA_TELEFONE_SECRET ausente; só a conta ficou marcada.');
    return false;
  }
  await tx.telefoneSomenteOnline.createMany({ data: [{ telefoneHash, pedidoId, clienteId, marcadoEm: agora }], skipDuplicates: true });
  return true;
}

/** ADMIN desmarca o número. @returns {Promise<boolean>} se havia marca. */
export async function desmarcarNumero(telefone, { db = prisma, env = process.env } = {}) {
  const telefoneHash = hashOuNulo(telefone, env);
  if (!telefoneHash) return false;
  const { count } = await db.telefoneSomenteOnline.deleteMany({ where: { telefoneHash } });
  return count > 0;
}
