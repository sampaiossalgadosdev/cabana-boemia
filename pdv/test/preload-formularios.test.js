import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configImpressaoDoFormulario } from '../src/preload/formularios.js';
import { criarConfig } from '../src/main/config.js';

describe('preload: impressora deste computador (primeira execução)', () => {
  const form = { modo: 'impressora', impressora: 'EPSON TM-T20', largura: 48, tabela: 'cp860', guilhotina: true };

  test('"QR do mapa" desligado chega ao main como false; ligado ou ausente, true', () => {
    assert.equal(configImpressaoDoFormulario({ ...form, qrMapa: false }).qrMapa, false);
    assert.equal(configImpressaoDoFormulario({ ...form, qrMapa: true }).qrMapa, true);
    assert.equal(configImpressaoDoFormulario(form).qrMapa, true);
  });

  test('salvo desligado e lido de volta desligado (preload + config.json)', () => {
    const caminho = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pdv-qr-')), 'config.json');
    const config = criarConfig({ caminho, apiUrlPadrao: 'http://x' });
    config.definirImpressao(configImpressaoDoFormulario({ ...form, qrMapa: false }));
    assert.equal(criarConfig({ caminho, apiUrlPadrao: 'http://x' }).impressao().qrMapa, false);
  });
});
