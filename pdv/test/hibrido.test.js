import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botaoChamarTaaki, maquininhaPendente, rotuloFinalizar, textoDoChamado, textoEntregaHibrido } from '../src/renderer/src/lib/painel.js';

const pendente = (formaPagamento) => ({
  status: 'SAIU_ENTREGA',
  formaPagamento,
  enderecoTexto: 'Rua A, 1',
  entregaPlataforma: true,
  taakiChamadoEm: '2026-11-14T23:00:00Z',
  chamado: {
    status: 'ACEITO',
    aceitoEm: 'x',
    retiradoEm: 'x',
    entregueEm: '2026-11-14T23:30:00Z',
    dinheiroCentavos: 4250,
    dinheiroRecebidoEm: null,
    dinheiroLiberadoEm: null,
    entregador: { nome: 'Marcos', telefone: '43999990000' },
  },
});

test('maquininha pendente: "Recebi a maquininha de volta" e o texto do chamado; dinheiro continua igual', () => {
  assert.equal(maquininhaPendente(pendente('DEBITO')), true);
  assert.equal(maquininhaPendente(pendente('PIX')), true);
  assert.equal(maquininhaPendente(pendente('DINHEIRO')), false);
  assert.equal(rotuloFinalizar(pendente('CREDITO')), 'Recebi a maquininha de volta');
  assert.equal(rotuloFinalizar(pendente('DINHEIRO')), 'Recebi o dinheiro do entregador');
  assert.equal(textoDoChamado(pendente('DEBITO')).texto, 'Maquininha da loja com Marcos: cobrou R$ 42,50 (dar baixa ao receber a maquininha)');
  assert.match(textoDoChamado(pendente('DINHEIRO')).texto, /^Dinheiro pendente com Marcos: R\$ 42,50/);
});

test('botão "Chamar entregador Taaki" pela prévia da API: aparece, travado com o motivo ou não aparece', () => {
  assert.equal(botaoChamarTaaki(null), null, 'API antiga ou sem rede: sem o botão');
  assert.deepEqual(botaoChamarTaaki({ podeChamar: true, codigo: null }), { bloqueado: false, motivo: '' });
  for (const codigo of ['SO_HIBRIDO', 'SEM_ENTREGA', 'JA_CHAMADO', 'ENTREGA_EM_ANDAMENTO', 'PEDIDO_ENCERRADO']) {
    assert.equal(botaoChamarTaaki({ podeChamar: false, codigo }), null, codigo);
  }
  const fora = botaoChamarTaaki({ podeChamar: false, codigo: 'BAIRRO_FORA_DA_TABELA', mensagem: 'O bairro Sítio não está na tabela do Taaki: chame o motoboy da loja.' });
  assert.deepEqual(fora, { bloqueado: true, motivo: 'O bairro Sítio não está na tabela do Taaki: chame o motoboy da loja.' });
  assert.equal(botaoChamarTaaki({ podeChamar: false, codigo: 'TERMO_HIBRIDO_PENDENTE', mensagem: 'x' }).bloqueado, true);
  assert.equal(botaoChamarTaaki({ podeChamar: false, codigo: 'SAIU_PARA_ENTREGA', mensagem: 'x' }).bloqueado, true);
});

test('linha "Entrega:" do detalhe na loja híbrida', () => {
  const p = { enderecoTexto: 'Rua A, 1', retirarNoBalcao: false, taakiChamadoEm: null };
  assert.equal(textoEntregaHibrido(p, { podeChamar: true }), 'Entrega: motoboy da loja');
  assert.equal(textoEntregaHibrido({ ...p, taakiChamadoEm: 'x' }, { podeChamar: false, codigo: 'JA_CHAMADO' }), 'Entrega: entregador do Taaki (chamado pela loja)');
  assert.equal(textoEntregaHibrido(p, { podeChamar: false, codigo: 'SO_HIBRIDO' }), null, 'loja que não é híbrida');
  assert.equal(textoEntregaHibrido(p, null), null);
  assert.equal(textoEntregaHibrido({ ...p, retirarNoBalcao: true }, { podeChamar: true }), null);
});
