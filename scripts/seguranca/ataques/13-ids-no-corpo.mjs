#!/usr/bin/env node
// Ataque 13 (variantes do achado dos clientes): ids de OUTRA loja ou de OUTRO cliente dentro do CORPO,
// o que a matriz (ids no caminho) não cobre.
//   node scripts/seguranca/ataques/13-ids-no-corpo.mjs
import { randomUUID } from 'node:crypto';
import { subirApi, entrarTodos, criarPlacar, salvar, prisma, LOJA_A, LOJA_B } from './_comum.mjs';

const p = criarPlacar('ids-no-corpo');
const s = await subirApi({ log: false });
const { api } = s;
const { ids, lojas } = await entrarTodos(s);
const idA = lojas[LOJA_A];
const idB = lojas[LOJA_B];
const cod = (r) => `${r.status} ${r.corpo?.erro?.codigo ?? ''}`.trim();
const de = async (lojaId) => ({
  categoria: (await prisma.categoria.findFirst({ where: { lojaId } })).id,
  turno: (await prisma.turno.findFirst({ where: { lojaId } })).id,
  insumo: (await prisma.insumo.findFirst({ where: { lojaId } })).id,
  produto: (await prisma.produto.findFirst({ where: { lojaId, nome: 'X-Falso' } })).id,
});
await api('GET', '/retaguarda/ilhas', { token: ids.donoB.token });
const A = await de(idA);
const B = await de(idB);
B.ilha = (await prisma.ilhaImpressao.findFirst({ where: { lojaId: idB } })).id;
const adB = (await api('POST', '/retaguarda/adicionais', { token: ids.donoB.token, corpo: { nome: 'Adicional de B', precoCentavos: 100 } })).corpo;
B.adicional = adB.adicional?.id ?? adB.id;
const base = { nome: 'Produto variante', categoriaId: A.categoria, tipoPreco: 'UNIDADE', precoCentavos: 500, ativo: true, turnoIds: [A.turno] };
const casos = [
  ['categoriaId da loja B', { ...base, categoriaId: B.categoria }],
  ['turnoIds da loja B', { ...base, turnoIds: [B.turno] }],
  ['insumo da loja B', { ...base, insumos: [{ insumoId: B.insumo, quantidade: 1 }] }],
  ['adicionalIds da loja B', { ...base, adicionalIds: [B.adicional] }],
  ['ilhaId da loja B', { ...base, ilhaId: B.ilha }],
];
for (const [rot, corpo] of casos) {
  const r = await api('POST', '/retaguarda/produtos', { token: ids.donoA.token, corpo: { ...corpo, nome: `${corpo.nome} ${rot}` } });
  p.registrar(`produto da loja A com ${rot}`, { esperado: '422', obtido: cod(r), achado: r.status < 300 });
}
let r = await api('POST', '/retaguarda/produtos/lote', { token: ids.donoA.token, corpo: { produtoIds: [B.produto], alteracao: { campo: 'ATIVO', valor: false } } });
p.registrar('alterar em lote um produto da loja B', { esperado: '422 PRODUTO_INVALIDO', obtido: cod(r), achado: r.status < 300 });
r = await api('PUT', `/retaguarda/categorias/${A.categoria}/ilha`, { token: ids.donoA.token, corpo: { ilhaId: B.ilha } });
p.registrar('categoria da loja A na ilha da loja B', { esperado: '422', obtido: cod(r), achado: r.status < 300 });
r = await api('POST', '/retaguarda/estoque/entrada', { token: ids.donoA.token, corpo: { insumoId: B.insumo, quantidade: 5 } });
p.registrar('entrada de estoque num insumo da loja B', { esperado: '404/422', obtido: cod(r), achado: r.status < 300 });
r = await api('POST', '/equipe/insumos/informes', { token: ids.donoA.token, corpo: { informes: [{ insumoId: B.insumo, tipo: 'SUBSTITUIR', quantidade: 0 }] } });
p.registrar('informe do dia num insumo da loja B (zerar)', { esperado: '422 INSUMO_INVALIDO', obtido: cod(r), achado: r.status < 300 });
r = await api('POST', '/retaguarda/cardapio-do-dia/liberar-tudo', { token: ids.donoA.token, corpo: { turnoId: B.turno } });
p.registrar('liberar tudo no turno da loja B', { esperado: '404/422', obtido: cod(r), achado: r.status < 300 });
r = await api('POST', '/equipe/comandas/1/itens', { token: ids.donoA.token, corpo: { produtoId: B.produto } });
p.registrar('item da loja B numa comanda', { esperado: '404/409', obtido: cod(r), achado: r.status < 300 });

// PDV: pedido com cliente qualquer da plataforma e endereço de OUTRO cliente.
const c1 = await prisma.cliente.findUnique({ where: { id: ids.clienteA.clienteId }, include: { enderecos: true } });
const c2 = await prisma.cliente.findUnique({ where: { id: ids.clienteB.clienteId }, include: { enderecos: true } });
r = await api('POST', '/equipe/pedidos', { token: ids.donoA.token, corpo: { clienteId: c1.id, enderecoId: c2.enderecos[0].id, itens: [{ produtoId: A.produto, quantidade: 1 }], formaPagamento: 'DINHEIRO', chaveIdempotencia: randomUUID() } });
p.registrar('PDV: pedido do cliente 1 com o endereço do cliente 2', { esperado: '422 ENDERECO_INVALIDO', obtido: cod(r), achado: r.status < 300 });
r = await api('POST', '/equipe/pedidos', { token: ids.donoA.token, corpo: { clienteId: c1.id, enderecoId: c1.enderecos[0].id, itens: [{ produtoId: A.produto, quantidade: 1 }], formaPagamento: 'DINHEIRO', chaveIdempotencia: randomUUID() } });
p.registrar('PDV: pedido para um cliente que nunca comprou na loja (só pelo id)', {
  esperado: 'documentar (mesma raiz dos clientes)', obtido: `${cod(r)}; endereço no pedido: ${r.corpo?.pedido?.enderecoTexto ? 'sim' : 'não'}`,
  achado: r.status < 300, nota: 'com o id sequencial de qualquer cliente, a loja cria um pedido e lê o endereço dele no pedido devolvido',
});
// Chave de idempotência de pedido de outra loja.
const chave = randomUUID();
await api('POST', '/equipe/pedidos', { token: ids.donoB.token, corpo: { clienteId: c2.id, enderecoId: c2.enderecos[0].id, itens: [{ produtoId: B.produto, quantidade: 1 }], formaPagamento: 'DINHEIRO', chaveIdempotencia: chave } });
r = await api('POST', '/equipe/pedidos', { token: ids.donoA.token, corpo: { clienteId: c1.id, enderecoId: c1.enderecos[0].id, itens: [{ produtoId: A.produto, quantidade: 1 }], formaPagamento: 'DINHEIRO', chaveIdempotencia: chave } });
p.registrar('chave de idempotência de um pedido da loja B usada pela loja A', { esperado: '409 CHAVE_EM_USO (sem devolver o pedido de B)', obtido: `${cod(r)} ${r.corpo?.pedido ? 'DEVOLVEU UM PEDIDO' : ''}`, achado: !!r.corpo?.pedido });

salvar('13-ids-no-corpo.json', p.resumo());
console.log(`\n${p.resumo().achados} achado(s) em ${p.resumo().total} casos.`);
await s.fechar();
await prisma.$disconnect();
