import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paginaPrivacidade } from '../src/routes/legal.routes.js';
import { DOCUMENTOS_APP } from '../src/lib/controlador.js';

/**
 * Política do app conferida contra o que o código coleta (revisão para a App Store, 15/12/2026):
 * SMS pela Comtele, e-mail do pagador ao Mercado Pago, dados dos entregadores, o entregador
 * recebendo os dados do cliente depois do aceite e os códigos do celular depois da exclusão.
 */
test('política: Comtele, Mercado Pago, entregadores e códigos do celular; versão nova dos documentos', () => {
  const p = paginaPrivacidade('titular@exemplo.com');
  const compartilhamos = p.slice(p.indexOf('3. Com quem compartilhamos'), p.indexOf('4. Anúncios'));
  assert.match(compartilhamos, /Comtele/);
  assert.match(compartilhamos, /Mercado Pago/);
  assert.match(compartilhamos, /seu e-mail/);
  assert.match(compartilhamos, /Entregadores do Taaki/);
  assert.match(compartilhamos, /nome, telefone e endereço de entrega/);
  assert.match(p, /código de 6 números/);
  assert.match(p, /chave Pix/);
  assert.match(p, /data de nascimento/);
  assert.match(p, /CNH/);
  assert.match(p, /identificador de notificação do aparelho dele/);
  assert.match(p, /continua guardado depois da exclusão da conta/);
  assert.equal(DOCUMENTOS_APP.versao, '2026-12-15');
  assert.match(p, /15 de dezembro de 2026/);
});
