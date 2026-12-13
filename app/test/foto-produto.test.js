import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Foto do produto padronizada (pedido do dono, 2026-12-13): a imagem inteira na área (`contain`, sem
 * cortar a garrafa de 2 L), fundo branco, e o produto aberto (comum e pizza) sempre com a mesma área,
 * com o talher quando não há foto (antes, sem foto, a área sumia).
 */
const ler = (caminho) => readFileSync(fileURLToPath(new URL(`../src/${caminho}`, import.meta.url)), 'utf8');

test('a foto do produto aparece inteira (contain), nunca cortada (cover)', () => {
  const basicos = ler('componentes/basicos.js');
  const componente = basicos.slice(basicos.indexOf('export function ImagemProduto'), basicos.indexOf('export function Quantidade'));
  assert.match(componente, /contentFit="contain"/);
  assert.doesNotMatch(componente, /contentFit="cover"/);
  assert.match(basicos, /foto: \{ backgroundColor: t\.cores\.superficie \}/, 'fundo branco atrás da foto');
});

test('o produto aberto mostra sempre a área da foto (com o talher quando não há foto)', () => {
  for (const tela of ['app/produto.js', 'app/pizza.js']) {
    const codigo = ler(tela);
    assert.match(codigo, /<ImagemProduto url=\{produto\.imagemUrl\} estilo=\{\[s\.foto, /, tela);
    assert.doesNotMatch(codigo, /produto\.imagemUrl \?/, `${tela}: a área da foto não pode depender de ter foto`);
    assert.doesNotMatch(codigo, /semFoto/, tela);
    assert.match(codigo, /foto: \{ width: '100%', aspectRatio: 16 \/ 10 \}/, `${tela}: a mesma área para todo produto`);
  }
});

test('o campo de observação usa a dica da categoria (sucos, bebidas…) e, sem ela, a padrão', () => {
  const codigo = ler('app/produto.js');
  assert.match(codigo, /placeholder=\{produtosPorId\.get\(produtoId\)\?\.dicaObservacao \|\| DICA_OBSERVACAO_PADRAO\}/);
  assert.match(codigo, /DICA_OBSERVACAO_PADRAO = 'Ex\.: sem cebola, ponto da carne…'/);
});
