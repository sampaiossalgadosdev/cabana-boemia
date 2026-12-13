import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * O React Native 0.88 (SDK 58) não tem mais `StyleSheet.absoluteFillObject` (só `absoluteFill`).
 * Espalhar o que não existe não dá erro: o estilo fica sem posição e a área some (altura zero).
 * Foi assim que os toques do Agora (passar, voltar, segurar) e o fundo da denúncia nunca funcionaram.
 */
function arquivos(pasta) {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = join(pasta, nome);
    return statSync(caminho).isDirectory() ? arquivos(caminho) : caminho.endsWith('.js') ? [caminho] : [];
  });
}

test('nenhum arquivo do app usa StyleSheet.absoluteFillObject (removido no React Native 0.88)', () => {
  const usos = arquivos(fileURLToPath(new URL('../src', import.meta.url))).filter((f) => readFileSync(f, 'utf8').includes('absoluteFillObject'));
  assert.deepEqual(usos, []);
});
