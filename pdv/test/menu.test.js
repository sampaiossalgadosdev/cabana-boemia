import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { alertasDoMenu, rotuloDoMenu } from '../src/renderer/src/lib/menu.js';

const hoje = new Date().toISOString();
const antiga = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();

describe('menu ☰ do PDV', () => {
  test('tudo certo: nenhum aviso (impressão desligada também não é problema)', () => {
    assert.deepEqual(alertasDoMenu({ conexao: 'conectado', impressao: { estado: 'ok', modo: 'impressora', pendentes: 0 }, caixa: { abertoEm: hoje } }), []);
    assert.deepEqual(alertasDoMenu({ conexao: 'conectado', impressao: { estado: 'desligado' }, caixa: null }), []);
    assert.deepEqual(alertasDoMenu({ conexao: 'conectado', impressao: null, caixa: undefined }), []);
    // Os primeiros segundos depois de entrar: o agente ainda está verificando a impressora.
    assert.deepEqual(alertasDoMenu({ conexao: 'conectado', impressao: { estado: 'verificando', conexao: 'verificando' } }), []);
  });

  test('conexão caída, impressora com problema e caixa de outro dia aparecem no ☰', () => {
    const a = alertasDoMenu({
      conexao: 'reconectando',
      impressao: { estado: 'sem-papel', conexao: 'online', pendentes: 2 },
      caixa: { abertoEm: antiga },
    });
    assert.deepEqual(a.map((x) => x.chave), ['conexao', 'impressora', 'caixa']);
    assert.equal(a[1].grave, true, 'sem papel é vermelho');
    assert.equal(a[1].texto, 'Sem papel · 2 na fila');
    assert.equal(a[0].grave, false);
    assert.match(rotuloDoMenu(a), /atenção: reconectando ao servidor; sem papel · 2 na fila; caixa aberto desde outro dia/);
  });

  test('impressora offline e desconectado', () => {
    const a = alertasDoMenu({ conexao: 'desligado', impressao: { estado: 'ok', conexao: 'offline' } });
    assert.deepEqual(a.map((x) => [x.chave, x.grave]), [['conexao', false], ['impressora', false]]);
    assert.equal(a[0].texto, 'Sem conexão com o servidor');
    assert.match(rotuloDoMenu([]), /^Menu: abrir\/fechar a loja/);
  });
});
