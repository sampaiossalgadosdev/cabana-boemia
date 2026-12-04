// Todo tipo de alerta do banco (enum TipoAlerta do schema) tem nome na tela Alertas,
// senão a tela mostra o código cru (ex.: "SMS_LIMITE"). Lê o código-fonte: a tela é JSX.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ler = (caminho) => readFileSync(new URL(caminho, import.meta.url), 'utf8');

test('todo TipoAlerta do schema tem nome em TIPOS_ALERTA', () => {
  const schema = ler('../../api/prisma/schema.prisma');
  const corpo = schema.match(/enum TipoAlerta \{([\s\S]*?)\}/)[1];
  const tipos = [...corpo.matchAll(/^\s*([A-Z][A-Z_]+)\b/gm)].map((m) => m[1]);
  assert.ok(tipos.length > 10);
  const tela = ler('../src/telas/TelaAlertas.jsx');
  const mapa = tela.match(/export const TIPOS_ALERTA = \{([\s\S]*?)\};/)[1];
  const nomeados = new Set([...mapa.matchAll(/^\s*([A-Z][A-Z_]+):/gm)].map((m) => m[1]));
  const faltando = tipos.filter((t) => !nomeados.has(t));
  assert.deepEqual(faltando, []);
});
