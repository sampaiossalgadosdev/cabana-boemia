import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Rodapé coberto pela barra do Android (testes no aparelho, 06 a 08/12/2026): a barra da sacola na
 * página da loja, a folha "Denunciar esta foto" e a folha "Postar no Agora" ficavam por baixo dos
 * botões do sistema. As três passam pelo RodapeSeguro (SafeAreaView com a borda de baixo, que soma
 * a área segura ao padding do estilo). O componente é JSX: aqui o código-fonte é conferido.
 */
const ler = (arquivo) => readFileSync(new URL(`../src/${arquivo}`, import.meta.url), 'utf8');

test('RodapeSeguro: SafeAreaView só com a borda de baixo, somando ao padding (modo padrão)', () => {
  const fonte = ler('componentes/RodapeSeguro.js');
  assert.match(fonte, /from 'react-native-safe-area-context'/);
  assert.match(fonte, /edges=\{\['bottom'\]\}/);
  assert.doesNotMatch(fonte, /mode=/, 'o modo padrão (padding) soma a área ao padding do estilo');
});

test('barra da sacola: na página da loja (sem abas) usa o RodapeSeguro; acima das abas fica como antes', () => {
  const barra = ler('componentes/BarraSacola.js');
  assert.match(barra, /export function BarraSacola\(\{ semAbas = false \}\)/);
  assert.match(barra, /const Caixa = semAbas \? RodapeSeguro : View;/);
  const loja = ler('app/loja/[slug].js');
  assert.match(loja, /<BarraSacola semAbas \/>/);
  assert.match(loja, /distanciaDoFim=\{bottom \+ \(sacolaDaqui \? 90 : 16\)\}/, 'os avisos sobem junto');
  assert.match(ler('app/(abas)/pedidos.js'), /<BarraSacola \/>/, 'em Pedidos as abas já tratam a área segura');
});

test('folhas presas embaixo dentro de Modal: denúncia do Agora e "Postar no Agora"', () => {
  assert.match(ler('componentes/VisualizadorAgora.js'), /<RodapeSeguro style=\{d\.denuncia\} accessibilityViewIsModal>/);
  assert.match(ler('componentes/AgoraDoDono.js'), /<RodapeSeguro style=\{s\.folha\}>/);
});
