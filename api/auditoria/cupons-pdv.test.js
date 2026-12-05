/**
 * AUDITORIA I (texto das comandas) e o PDV 0.3.17 contra a API atual.
 * Os trabalhos vêm da fila de impressão DE VERDADE (POST /equipe/impressoes/reservar, como o agente do
 * PDV 0.3.17/0.3.18: ilhas e documentos 4). O texto é montado:
 *  - com o shared ATUAL (o do PDV 0.3.18), em 80 mm (48 colunas) e 58 mm (32 colunas);
 *  - com o shared do PDV 0.3.17 (commit f299874), extraído em AUDIT_SHARED_0317 (pasta shared/src).
 * Confere que o "COBRAR" é o total do pedido (com o cupom) nos dois. Textos em auditoria/resultados/cupons/.
 */
import { test, describe, before, after } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { semBancoDeTeste } from '../test/helpers/banco.js';
import { montarAmbiente } from './ambiente.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const SAIDA = path.join(PASTA, 'resultados', 'cupons');
const R = { verificacoes: [] };
const conferir = (nome, ok, visto) => R.verificacoes.push({ nome, ok: Boolean(ok), visto });
const reais = (c) => `R$ ${(c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

describe('AUDITORIA I/compat: comandas do PDV e o 0.3.17', { skip: semBancoDeTeste }, () => {
  let A;
  let plat;
  let atual;
  let antigo;

  before(async () => {
    A = await montarAmbiente({ entregadores: 1 });
    plat = A.lojas[0];
    atual = await import('@restaurante/shared/cupom');
    const pasta0317 = process.env.AUDIT_SHARED_0317;
    if (pasta0317) antigo = await import(pathToFileURL(path.join(pasta0317, 'cupom.js')).href);
    mkdirSync(SAIDA, { recursive: true });
  });
  after(async () => {
    R.resumo = { total: R.verificacoes.length, falhas: R.verificacoes.filter((v) => !v.ok).map((v) => v.nome) };
    R.erros5xx = A.http.erros5xx;
    writeFileSync(path.join(PASTA, 'resultados', 'cupons-pdv.json'), JSON.stringify(R, null, 2));
    await A?.encerrar();
  });

  const reservar = async () => (await A.api('POST', '/equipe/impressoes/reservar', { token: plat.dono, corpo: { agente: 'pdv-auditoria', ilhas: true, documentos: 4 } })).corpo;
  const confirmar = async (ids) => {
    for (const id of ids) await A.api('POST', `/equipe/impressoes/${id}/confirmar`, { token: plat.dono, corpo: { agente: 'pdv-auditoria' } });
  };

  function textos(nome, trabalho, restaurante) {
    const out = {};
    for (const [rotulo, mod] of [['0318', atual], ['0317', antigo]]) {
      if (!mod) continue;
      for (const colunas of [48, 32]) {
        const linhas = mod.montarCupom(trabalho, { colunas, restaurante, qrMapa: true });
        const texto = mod.cupomParaTexto(linhas, colunas);
        out[`${rotulo}-${colunas}`] = texto;
        writeFileSync(path.join(SAIDA, `${nome}_pdv${rotulo}_${colunas === 48 ? '80mm' : '58mm'}.txt`), texto);
      }
    }
    return out;
  }

  test('ticket normal com cupom (dinheiro), Pix com cupom e a comanda de REFAÇÃO', async () => {
    // Relógio real: a janela da fila de impressão usa o dia operacional de "agora" e o trabalho grava
    // a hora do banco; com o relógio simulado no futuro a fila viria vazia (artefato do teste).
    A.relogio.agora = new Date();
    await A.api('PUT', '/plataforma/cupom-lancamento', { token: A.tk.admin, corpo: { ativo: true, inicio: '2026-12-01T00:00:00-03:00', fim: '2026-12-31T00:00:00-03:00', percentual: 7, tetoCentavos: 300, exigirVerificado: true } });
    const c1 = await A.novoCliente();
    const xtudo = plat.produtos.find((p) => p.nome === 'X-Tudo');
    const refri = plat.produtos.find((p) => p.nome === 'Refri');
    const itens = [{ produtoId: xtudo.id, quantidade: 2 }, { produtoId: refri.id, quantidade: 1 }];
    const din = await A.pedir(c1, plat, { itens });
    const c2 = await A.novoCliente();
    const pix = await A.pedir(c2, plat, { pagamento: 'PIX', itens: [{ produtoId: xtudo.id, quantidade: 1 }] });
    await A.aprovarPix(pix.corpo.pedido.id, plat);
    const fila = await reservar();
    R.filaBruta = { chaves: Object.keys(fila ?? {}), n: fila?.trabalhos?.length, tipos: fila?.trabalhos?.map((t) => `${t.tipo} p${t.pedido?.id} ilha:${t.ilha?.nome ?? '-'}`), erro: fila?.erro };
    const restaurante = fila.restaurante?.nome;
    const pd = await A.prisma.pedido.findUnique({ where: { id: din.corpo.pedido.id } });
    const pp = await A.prisma.pedido.findUnique({ where: { id: pix.corpo.pedido.id } });
    const tDin = fila.trabalhos.find((t) => t.pedido?.id === pd.id && t.tipo === 'PEDIDO' && !t.ilha);
    const tPix = fila.trabalhos.find((t) => t.pedido?.id === pp.id && t.tipo === 'PEDIDO' && !t.ilha);
    R.pedidoDinheiro = { subtotal: pd.subtotalCentavos, taxa: pd.taxaEntregaCentavos, desconto: pd.descontoCentavos, cupom: pd.cupomLancamentoCentavos, total: pd.totalCentavos };
    const td = textos('ticket-dinheiro-com-cupom', tDin, restaurante);
    const tp = textos('ticket-pix-com-cupom', tPix, restaurante);
    for (const [k, t] of Object.entries(td)) {
      conferir(`dinheiro com cupom (${k}): "COBRAR: ${reais(pd.totalCentavos)}"`, t.includes(`COBRAR: ${reais(pd.totalCentavos)}`), t.split('\n').filter((l) => /COBRAR|Cupom|Desconto|Total/i.test(l)));
    }
    for (const [k, t] of Object.entries(tp)) {
      conferir(`Pix com cupom (${k}): "PAGO ONLINE - NÃO COBRAR" e sem "COBRAR: R$"`, /PAGO ONLINE - N[AÃ]O COBRAR/.test(t) && !/COBRAR: R\$/.test(t), t.split('\n').filter((l) => /COBRAR|PAGO|Cupom|Desconto|Total/i.test(l)));
    }
    conferir('0.3.18 mostra "Cupom de lançamento" em linha própria', /Cupom de lan[cç]amento/i.test(td['0318-48']), td['0318-48'].split('\n').filter((l) => /Cupom|Desconto/i.test(l)));
    if (antigo) conferir('0.3.17 mostra o cupom como "Desconto" (sem a linha do cupom)', /Desconto/.test(td['0317-48']), td['0317-48'].split('\n').filter((l) => /Cupom|Desconto/i.test(l)));
    else conferir('shared do 0.3.17 disponível (AUDIT_SHARED_0317)', false, 'não definido');
    await confirmar(fila.trabalhos.map((t) => t.id));

    // REFAÇÃO: o entregador perdeu o pedido em dinheiro.
    const [e1] = A.entregadores;
    await A.api('PATCH', `/equipe/pedidos/${pd.id}/pronto`, { token: plat.dono });
    await A.api('POST', `/entregador/chamados/${pd.id}/aceitar`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${pd.id}/retirei`, { token: e1.token });
    await A.api('POST', `/entregador/chamados/${pd.id}/perdi`, { token: e1.token });
    const fila2 = await reservar();
    const tRef = fila2.trabalhos.find((t) => t.pedido?.id === pd.id && t.refacao && !t.ilha);
    const tr = textos('refacao', tRef, restaurante);
    for (const [k, t] of Object.entries(tr)) conferir(`refação (${k}): aviso "REFAÇÃO" e o entregador`, /REFA[CÇ][AÃ]O/.test(t) && t.includes(e1.nome.toUpperCase()) || t.includes(e1.nome), t.split('\n').slice(0, 8));
    // Largura: nenhuma linha passa da largura do papel (normal) nem da metade (grande, já ocupa o dobro).
    for (const [k, t] of Object.entries({ ...td, ...tp, ...tr })) {
      const col = k.endsWith('48') ? 48 : 32;
      const longas = t.split('\n').filter((l) => l.length > Math.ceil(col * 4 / 3));
      conferir(`largura (${k}): nenhuma linha acima de ${Math.ceil((col * 4) / 3)} caracteres (fonte pequena)`, longas.length === 0, longas);
    }
    await confirmar(fila2.trabalhos.map((t) => t.id));
  });
});
