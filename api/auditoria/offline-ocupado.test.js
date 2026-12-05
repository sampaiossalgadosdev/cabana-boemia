/**
 * AUDITORIA (vale atenção): o entregador que está NO MEIO de uma entrega (Retirei feito, indo ao
 * cliente) fica offline sozinho se um chamado novo esperar 15 minutos sem ele aceitar? E, se todos os
 * online estiverem nessa situação, o app passa a recusar pedidos com SEM_ENTREGADORES?
 */
import { test, describe, before, after } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { semBancoDeTeste } from '../test/helpers/banco.js';
import { montarAmbiente } from './ambiente.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));

describe('AUDITORIA: entregador ocupado e o offline automático', { skip: semBancoDeTeste }, () => {
  let A;
  before(async () => {
    A = await montarAmbiente({ entregadores: 2 });
  });
  after(async () => {
    await A?.encerrar();
  });

  test('os dois entregadores levando pedidos; chamado novo espera 16 min', async () => {
    const plat = A.lojas[0];
    const chamado = await import('../src/services/chamado.service.js');
    for (const e of A.entregadores) {
      const r = await A.pedir(await A.novoCliente(), plat);
      await A.api('PATCH', `/equipe/pedidos/${r.corpo.pedido.id}/pronto`, { token: plat.dono });
      await A.api('POST', `/entregador/chamados/${r.corpo.pedido.id}/aceitar`, { token: e.token });
      await A.api('POST', `/entregador/chamados/${r.corpo.pedido.id}/retirei`, { token: e.token });
    }
    const novo = await A.pedir(await A.novoCliente(), plat);
    await A.api('PATCH', `/equipe/pedidos/${novo.corpo.pedido.id}/pronto`, { token: plat.dono });
    const linha = [];
    for (let m = 1; m <= 16; m++) {
      A.avancar(1);
      await chamado.rodarRotina(A.relogio.agora);
      if (m === 14 || m === 15 || m === 16) {
        const est = await A.prisma.entregador.findMany({ select: { online: true, motivoOffline: true } });
        linha.push({ minuto: m, entregadores: est });
      }
    }
    const cfg = await A.api('GET', `/publico/lojas/${plat.slug}/config`);
    const outroPedido = await A.pedir(await A.novoCliente(), plat);
    const resultado = { linha, entregadoresDisponiveisNaVitrine: cfg.corpo?.entregadoresDisponiveis ?? cfg.corpo?.config?.entregadoresDisponiveis, proximoPedidoDoApp: `${outroPedido.status} ${outroPedido.corpo?.erro?.codigo ?? ''}` };
    mkdirSync(path.join(PASTA, 'resultados'), { recursive: true });
    writeFileSync(path.join(PASTA, 'resultados', 'offline-ocupado.json'), JSON.stringify(resultado, null, 2));
    console.log(JSON.stringify(resultado));
  });
});
