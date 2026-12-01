import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Toda tela do menu precisa de um ícone e de um componente no `App.jsx`: sem o ícone, o menu
 * renderiza `undefined` e a retaguarda inteira não abre (aconteceu no lote "Alterar em lote",
 * e nem o build nem os outros testes pegavam). O `App.jsx` é JSX e o `rotas.js` usa o
 * `import.meta.env` do Vite (o node não importa nenhum dos dois), então o teste lê o código-fonte.
 */
const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
const icones = readFileSync(new URL('../src/componentes/Icones.jsx', import.meta.url), 'utf8');
const rotas = readFileSync(new URL('../src/lib/rotas.js', import.meta.url), 'utf8');

/** As telas de TELAS_LOJA e TELAS_PLATAFORMA (o menu é feito delas). */
function telasDoMenu() {
  const caminhos = [];
  for (const lista of ['TELAS_LOJA', 'TELAS_PLATAFORMA']) {
    const bloco = rotas.match(new RegExp(`export const ${lista} = \\[([\\s\\S]*?)\\n\\];`));
    assert.ok(bloco, `${lista} não encontrado no rotas.js`);
    caminhos.push(...[...bloco[1].matchAll(/caminho: '([\w-]+)'/g)].map((m) => m[1]));
  }
  assert.ok(caminhos.length >= 20, `poucas telas lidas (${caminhos.length})`);
  return caminhos;
}

/** `{ 'cardapio-do-dia': IconeX, produtos: IconeY }` de `const NOME = { ... };` → Map caminho → valor. */
function mapaDoApp(nome) {
  const bloco = app.match(new RegExp(`const ${nome} = \\{([\\s\\S]*?)\\n\\};`));
  assert.ok(bloco, `${nome} não encontrado no App.jsx`);
  const pares = [...bloco[1].matchAll(/^\s*'?([\w-]+)'?\s*:\s*(\w+),?\s*$/gm)].map((m) => [m[1], m[2]]);
  assert.ok(pares.length, `${nome} vazio`);
  return new Map(pares);
}

test('toda tela do menu (loja e plataforma) tem ícone e componente no App.jsx', () => {
  const ICONES = mapaDoApp('ICONES');
  const COMPONENTES = mapaDoApp('COMPONENTES');
  const telas = telasDoMenu();
  assert.ok(telas.includes('lote'), 'a tela "Alterar em lote" está no menu');
  const semIcone = telas.filter((c) => !ICONES.has(c));
  const semComponente = telas.filter((c) => !COMPONENTES.has(c));
  assert.deepEqual(semIcone, [], 'tela sem ícone no ICONES do App.jsx');
  assert.deepEqual(semComponente, [], 'tela sem componente no COMPONENTES do App.jsx');
});

test('todo ícone usado no menu existe em Icones.jsx e é importado no App.jsx', () => {
  const importados = new Set(app.match(/import \{([^}]*)\} from '\.\/componentes\/Icones\.jsx'/)?.[1].split(',').map((s) => s.trim()).filter(Boolean));
  for (const [caminho, icone] of mapaDoApp('ICONES')) {
    assert.match(icones, new RegExp(`export const ${icone} =`), `${icone} (tela ${caminho}) não existe em Icones.jsx`);
    assert.ok(importados.has(icone), `${icone} (tela ${caminho}) não é importado no App.jsx`);
  }
});
