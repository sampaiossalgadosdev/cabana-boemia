/**
 * Tela "Clientes" do ADMIN (plataforma): busca por telefone ou e-mail, "Desvincular telefone"
 * (número reciclado pela operadora), desmarcar o número "só pagamento online" e o histórico dos
 * desvínculos. Só leitura do cadastro + as duas ações; nada de editar dados do cliente.
 */
import { normalizarTelefone } from '@restaurante/shared/telefone';
import { prisma } from '../lib/prisma.js';
import { ErroHttp } from '../lib/erros.js';
import { desvincularTelefone } from './cliente.service.js';
import { desmarcarNumero, numeroMarcado } from './marcaTelefone.service.js';

const MAXIMO = 20;

const linha = (c, marcados) => ({
  id: c.id,
  nome: c.nome,
  email: c.email,
  telefone: c.telefone,
  telefoneVerificado: c.telefoneVerificado,
  telefoneVerificadoEm: c.telefoneVerificadoEm,
  google: Boolean(c.googleId),
  apple: Boolean(c.appleId),
  somenteOnline: c.somenteOnline,
  numeroMarcado: Boolean(c.telefone && marcados.get(c.telefone)),
  pedidos: c._count.pedidos,
  criadoEm: c.criadoEm,
});

/**
 * Busca: celular (com ou sem formatação) = contas com aquele telefone (verificado ou não);
 * senão, trecho do e-mail. `numero` = situação do número buscado (marcado), mesmo sem conta.
 */
export async function buscar(busca) {
  const texto = String(busca ?? '').trim();
  if (texto.length < 3) throw new ErroHttp(400, 'Digite pelo menos 3 caracteres (telefone ou e-mail).', { codigo: 'VALIDACAO' });
  const telefone = normalizarTelefone(texto);
  const where = telefone ? { telefone } : { email: { contains: texto.toLowerCase(), mode: 'insensitive' } };
  const clientes = await prisma.cliente.findMany({
    where,
    orderBy: [{ telefoneVerificado: 'desc' }, { id: 'asc' }],
    take: MAXIMO,
    include: { _count: { select: { pedidos: true } } },
  });
  const telefones = [...new Set([telefone, ...clientes.map((c) => c.telefone)].filter(Boolean))];
  const marcados = new Map(await Promise.all(telefones.map(async (t) => [t, await numeroMarcado(t).catch(() => false)])));
  return {
    clientes: clientes.map((c) => linha(c, marcados)),
    numero: telefone ? { telefone, marcado: Boolean(marcados.get(telefone)) } : null,
  };
}

/** "Desvincular telefone" (ver cliente.service.desvincularTelefone). */
export async function desvincular(clienteId, { usuarioId, motivo, agora }) {
  const r = await desvincularTelefone(clienteId, { usuarioId, motivo, agora });
  return { id: r.id, clienteId: r.clienteId, telefone: r.telefone, motivo: r.motivo, criadoEm: r.criadoEm };
}

/** Desmarca o número "só pagamento online" (a conta continua como está). */
export async function desmarcarTelefone(telefoneDigitado) {
  const telefone = normalizarTelefone(telefoneDigitado);
  if (!telefone) throw new ErroHttp(400, 'Celular inválido', { codigo: 'TELEFONE_INVALIDO' });
  if (!(await desmarcarNumero(telefone))) {
    throw new ErroHttp(404, 'Este número não está marcado.', { codigo: 'NAO_ENCONTRADO' });
  }
  return { desmarcado: true };
}

/** Histórico dos desvínculos (100 mais novos), com o ADMIN que fez. */
export async function historico() {
  const linhas = await prisma.desvinculoTelefone.findMany({
    orderBy: { criadoEm: 'desc' },
    take: 100,
    include: { usuario: { select: { nome: true } } },
  });
  return linhas.map((d) => ({
    id: d.id,
    clienteId: d.clienteId,
    telefone: d.telefone,
    motivo: d.motivo,
    criadoEm: d.criadoEm,
    usuario: d.usuario?.nome ?? null,
  }));
}
