/**
 * Pizza na retaguarda (puro, testado): tamanhos, bordas e o tipo de pizza do produto.
 * O preço da pizza é o do tamanho (salgada e doce iguais); a borda custa o preço dela no tamanho.
 */
import { faixaDePreco, textoDaFaixa, textoDosSabores } from '@restaurante/shared/pizza';
import { centavosParaCampo, lerReais } from './dinheiro.js';

/** Opções do campo "Pizza" no cadastro do produto. */
export const TIPOS_PIZZA = [
  ['', 'Não é pizza'],
  ['SALGADA', 'Sabor de pizza salgada'],
  ['DOCE', 'Sabor de pizza doce'],
  ['MONTAR', '“Monte sua pizza” (meio a meio)'],
];

/** Etiqueta na lista de produtos. */
export const NOME_TIPO_PIZZA = {
  SALGADA: 'Pizza salgada',
  DOCE: 'Pizza doce',
  MONTAR: 'Monte sua pizza',
};

/** "8 fatias · até 2 sabores". */
export function resumoDoTamanho(t) {
  return `${t.fatias} ${t.fatias === 1 ? 'fatia' : 'fatias'} · ${textoDosSabores(t.maxSabores).toLowerCase()}`;
}

/** Preço do produto na lista: pizza = a faixa dos tamanhos ativos ("R$ 35,00 a R$ 100,00"). */
export function precoDaPizzaNaLista(tamanhos) {
  return textoDaFaixa(faixaDePreco(tamanhos)) ?? 'Sem tamanho ativo';
}

/** Formulário do tamanho (textos dos campos) a partir do cadastro, ou vazio. */
export function formularioDoTamanho(t) {
  return {
    nome: t?.nome ?? '',
    preco: t ? centavosParaCampo(t.precoCentavos) : '',
    fatias: t ? String(t.fatias) : '',
    maxSabores: t ? String(t.maxSabores) : '1',
    precoBorda: t ? centavosParaCampo(t.bordaPrecoCentavos) : '',
  };
}

const inteiroEntre = (texto, min, max) => {
  if (!/^\d+$/.test(String(texto).trim())) return null;
  const n = Number(texto);
  return n >= min && n <= max ? n : null;
};

/**
 * Confere o formulário do tamanho: `{ erros, dados }` (dados só sem erro, no formato da API).
 * Preço > 0; fatias 1 a 64; sabores 1 a 6; borda >= 0 (0,00 = borda grátis).
 */
export function lerTamanho(form) {
  const erros = {};
  const precoCentavos = lerReais(form.preco);
  const fatias = inteiroEntre(form.fatias, 1, 64);
  const maxSabores = inteiroEntre(form.maxSabores, 1, 6);
  const bordaPrecoCentavos = lerReais(form.precoBorda);
  if (!form.nome.trim()) erros.nome = 'Informe o nome (ex.: Grande)';
  if (precoCentavos == null || precoCentavos <= 0) erros.precoCentavos = 'Informe o preço da pizza neste tamanho';
  if (fatias == null) erros.fatias = 'De 1 a 64 fatias';
  if (maxSabores == null) erros.maxSabores = 'De 1 a 6 sabores';
  if (bordaPrecoCentavos == null) erros.bordaPrecoCentavos = 'Informe o preço da borda (0,00 = grátis)';
  if (Object.keys(erros).length) return { erros, dados: null };
  return {
    erros,
    dados: {
      nome: form.nome.trim(),
      precoCentavos,
      fatias,
      maxSabores,
      bordaPrecoCentavos,
    },
  };
}

/** Link da foto aceito no produto: vazio, https:// ou a imagem guardada no banco (/api/publico/imagens/12). */
export function fotoValida(texto) {
  const v = String(texto ?? '').trim();
  return v === '' || /^\/api\/publico\/(catalogo\/)?imagens\/\d+$/.test(v) || /^https:\/\/\S+$/.test(v);
}
