/**
 * "Alterar em lote" (puro, testado). Passo 1: o campo e o destino (`escolha`); passo 2: os
 * produtos; passo 3: a conferência (valor atual e novo de cada um). Nada é gravado antes do
 * "Confirmar". As regras que bloqueiam são as mesmas da API (que confere de novo).
 */
import { conferirReajuste, lerPercentual, reajusteValido, textoDoPercentual } from '@restaurante/shared/reajuste';
import { formatarReais } from './dinheiro.js';
import { filtrarPorNome } from './busca.js';
import { ilhaDoProduto, textoDaIlha } from './ilhas.js';

export const CAMPOS_LOTE = [
  { campo: 'CATEGORIA', rotulo: 'Categoria' },
  { campo: 'ATIVO', rotulo: 'Ativo/inativo no cadastro' },
  { campo: 'DISPONIVEL_HOJE', rotulo: 'Disponível hoje' },
  { campo: 'ILHA', rotulo: 'Ilha de impressão' },
  { campo: 'ADICIONAIS', rotulo: 'Adicionais' },
  { campo: 'PRECO', rotulo: 'Preço (reajuste)' },
];

/** Escolha vazia do passo 1. `ilha`: '' (nada), 'categoria' (seguir a categoria) ou o id. */
export const escolhaVazia = () => ({
  campo: '',
  categoriaId: '',
  valor: null,
  ilha: '',
  acao: 'INCLUIR',
  adicionalIds: [],
  modo: 'PERCENTUAL',
  direcao: 'AUMENTAR',
  percentual: '',
  valorCentavos: null,
});

/** O reajuste da escolha no formato do shared/da API (percentual em centésimos de ponto). */
export function reajusteDaEscolha(e) {
  const valor = e.modo === 'PERCENTUAL' ? lerPercentual(e.percentual) : e.valorCentavos;
  return { modo: e.modo, direcao: e.direcao, valor };
}

/** O que falta no passo 1 (null = pode seguir). */
export function problemaDaEscolha(e) {
  switch (e.campo) {
    case 'CATEGORIA':
      return e.categoriaId ? null : 'Escolha a categoria de destino.';
    case 'ATIVO':
    case 'DISPONIVEL_HOJE':
      return typeof e.valor === 'boolean' ? null : 'Escolha o novo valor.';
    case 'ILHA':
      return e.ilha ? null : 'Escolha a ilha de destino.';
    case 'ADICIONAIS':
      return e.adicionalIds.length ? null : 'Escolha pelo menos um adicional.';
    case 'PRECO':
      return reajusteValido(reajusteDaEscolha(e))
        ? null
        : e.modo === 'PERCENTUAL'
          ? 'Informe o percentual (de 0,01 a 1000, até 2 casas).'
          : 'Informe o valor do reajuste.';
    default:
      return 'Escolha o que alterar.';
  }
}

const comInativa = (nome, ativa) => (ativa ? nome : `${nome} (inativa)`);

/** "Categoria: Bebidas", "Preço: aumentar 7,5%"… (título da conferência). */
export function descricaoDaEscolha(e, dados) {
  switch (e.campo) {
    case 'CATEGORIA': {
      const c = dados.categorias.find((x) => x.id === Number(e.categoriaId));
      return `Categoria: ${c ? comInativa(c.nome, c.ativo) : '—'}`;
    }
    case 'ATIVO':
      return e.valor ? 'Ativar no cadastro' : 'Desativar no cadastro';
    case 'DISPONIVEL_HOJE':
      return e.valor ? 'Disponível hoje' : 'Fora de hoje';
    case 'ILHA': {
      if (e.ilha === 'categoria') return 'Ilha de impressão: seguir a categoria';
      const i = dados.ilhas.find((x) => x.id === Number(e.ilha));
      return `Ilha de impressão: ${i ? comInativa(i.nome, i.ativa) : '—'}`;
    }
    case 'ADICIONAIS': {
      const nomes = dados.adicionais.filter((a) => e.adicionalIds.includes(a.id)).map((a) => a.nome).join(', ');
      return `${e.acao === 'INCLUIR' ? 'Incluir' : 'Tirar'} adicionais: ${nomes}`;
    }
    case 'PRECO': {
      const r = reajusteDaEscolha(e);
      const quanto = r.modo === 'PERCENTUAL' ? textoDoPercentual(r.valor) : formatarReais(r.valor);
      return `Preço: ${r.direcao === 'AUMENTAR' ? 'aumentar' : 'diminuir'} ${quanto}`;
    }
    default:
      return '';
  }
}

// ───────── Passo 2: seleção ─────────

/** Produtos visíveis no filtro (busca sem acento, categoria e situação). */
export function filtrarProdutos(produtos, { busca = '', categoriaId = '', situacao = 'ativos' } = {}) {
  return filtrarPorNome(produtos, busca).filter(
    (p) =>
      (!categoriaId || p.categoria.id === Number(categoriaId)) &&
      (situacao === 'todos' || (situacao === 'ativos' ? p.ativo : !p.ativo)),
  );
}

/** Todos os visíveis estão marcados? (falso com a lista vazia) */
export const todosVisiveisMarcados = (marcados, visiveis) =>
  visiveis.length > 0 && visiveis.every((p) => marcados.includes(p.id));

/** "Selecionar todos": marca os visíveis; se já estavam todos, desmarca só eles. Os de fora do filtro ficam. */
export function alternarVisiveis(marcados, visiveis) {
  const ids = visiveis.map((p) => p.id);
  if (todosVisiveisMarcados(marcados, visiveis)) return marcados.filter((id) => !ids.includes(id));
  return [...marcados, ...ids.filter((id) => !marcados.includes(id))];
}

// ───────── Passo 3: conferência ─────────

const textoPreco = (p, centavos) => `${formatarReais(centavos)}${p.tipoPreco === 'POR_KG' ? '/kg' : ''}`;
const textoAdicionais = (lista) => (lista.length ? lista.map((a) => a.nome).join(', ') : 'Nenhum');

/** Lista de nomes para as mensagens: "A, B e C". */
export function listaDeNomes(nomes) {
  if (nomes.length <= 1) return nomes.join('');
  return `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}`;
}

/**
 * A conferência: uma linha por produto escolhido (`{ id, nome, atual, novo, muda }`), quantos
 * mudam, o que bloqueia o lote inteiro (`bloqueio`: mensagem com os nomes) e os avisos.
 * Com o preço, `precosNovos` vai no corpo (a API confere contra o dela).
 * @param {object[]} produtos os escolhidos, na ordem da lista
 */
export function conferencia(produtos, e, dados) {
  let linhas = [];
  let bloqueio = null;
  const avisos = [];
  let precosNovos;

  switch (e.campo) {
    case 'CATEGORIA': {
      const destino = dados.categorias.find((c) => c.id === Number(e.categoriaId));
      linhas = produtos.map((p) => ({
        id: p.id,
        nome: p.nome,
        atual: comInativa(p.categoria.nome, p.categoria.ativo),
        novo: comInativa(destino.nome, destino.ativo),
        muda: p.categoria.id !== destino.id,
      }));
      if (!destino.ativo) {
        avisos.push(`A categoria ${destino.nome} está inativa: esses produtos não vão aparecer no app, no site nem no PDV enquanto ela estiver inativa.`);
      }
      break;
    }
    case 'ATIVO': {
      const texto = (v) => (v ? 'Ativo' : 'Inativo');
      linhas = produtos.map((p) => ({ id: p.id, nome: p.nome, atual: texto(p.ativo), novo: texto(e.valor), muda: p.ativo !== e.valor }));
      const semPreco = e.valor ? produtos.filter((p) => !p.ativo && p.precoCentavos <= 0) : [];
      if (semPreco.length) bloqueio = `Defina o preço antes de ativar: ${listaDeNomes(semPreco.map((p) => p.nome))}.`;
      break;
    }
    case 'DISPONIVEL_HOJE': {
      const texto = (v) => (v ? 'Disponível hoje' : 'Fora de hoje');
      linhas = produtos.map((p) => ({
        id: p.id,
        nome: p.nome,
        atual: texto(p.disponivelHoje),
        novo: texto(e.valor),
        muda: p.disponivelHoje !== e.valor,
      }));
      break;
    }
    case 'ILHA': {
      const ilhaId = e.ilha === 'categoria' ? null : Number(e.ilha);
      const destino = ilhaId == null ? null : dados.ilhas.find((i) => i.id === ilhaId);
      linhas = produtos.map((p) => ({
        id: p.id,
        nome: p.nome,
        atual: textoDaIlha(ilhaDoProduto(p, dados.categorias, dados.ilhas)),
        novo: destino
          ? comInativa(destino.nome, destino.ativa)
          : `Segue a categoria: ${textoDaIlha(ilhaDoProduto({ ...p, ilhaId: null }, dados.categorias, dados.ilhas))}`,
        muda: (p.ilhaId ?? null) !== ilhaId,
      }));
      if (destino && !destino.ativa) {
        avisos.push(`A ilha ${destino.nome} está inativa: enquanto ela estiver inativa, esses produtos imprimem na ilha da categoria (ou na padrão).`);
      }
      break;
    }
    case 'ADICIONAIS': {
      const escolhidos = dados.adicionais.filter((a) => e.adicionalIds.includes(a.id));
      const ordem = new Map(dados.adicionais.map((a, i) => [a.id, i]));
      linhas = produtos.map((p) => {
        const atuais = p.adicionais ?? [];
        const depois =
          e.acao === 'INCLUIR'
            ? [...atuais, ...escolhidos.filter((a) => !atuais.some((x) => x.id === a.id))].sort((a, b) => (ordem.get(a.id) ?? 0) - (ordem.get(b.id) ?? 0))
            : atuais.filter((a) => !e.adicionalIds.includes(a.id));
        return { id: p.id, nome: p.nome, atual: textoAdicionais(atuais), novo: textoAdicionais(depois), muda: depois.length !== atuais.length };
      });
      const porKg = e.acao === 'INCLUIR' ? produtos.filter((p) => p.tipoPreco === 'POR_KG') : [];
      if (porKg.length) bloqueio = `Produto por quilo não tem adicionais: ${listaDeNomes(porKg.map((p) => p.nome))}. Tire da seleção para continuar.`;
      break;
    }
    case 'PRECO': {
      const r = conferirReajuste(produtos, reajusteDaEscolha(e));
      const porId = new Map(produtos.map((p) => [p.id, p]));
      linhas = r.linhas.map((l) => ({
        id: l.id,
        nome: l.nome,
        atual: textoPreco(porId.get(l.id), l.atual),
        novo: textoPreco(porId.get(l.id), l.novo),
        muda: l.novo !== l.atual,
        invalido: l.novo <= 0 || r.acimaDoMaximo.includes(l),
      }));
      precosNovos = r.linhas.map((l) => ({ produtoId: l.id, precoCentavos: l.novo }));
      if (r.zerados.length) {
        bloqueio = `Estes produtos ficariam com preço zero ou negativo: ${listaDeNomes(r.zerados.map((l) => l.nome))}. Mude o reajuste ou tire-os da seleção.`;
      } else if (r.acimaDoMaximo.length) {
        bloqueio = `Estes produtos passariam de R$ 100.000,00: ${listaDeNomes(r.acimaDoMaximo.map((l) => l.nome))}.`;
      }
      break;
    }
    default:
      break;
  }
  return { linhas, alterados: linhas.filter((l) => l.muda).length, bloqueio, avisos, precosNovos };
}

/** Corpo de `POST /retaguarda/produtos/lote`. */
export function corpoDoLote(produtoIds, e, { precosNovos } = {}) {
  const base = { campo: e.campo };
  switch (e.campo) {
    case 'CATEGORIA':
      return { produtoIds, alteracao: { ...base, categoriaId: Number(e.categoriaId) } };
    case 'ATIVO':
    case 'DISPONIVEL_HOJE':
      return { produtoIds, alteracao: { ...base, valor: e.valor } };
    case 'ILHA':
      return { produtoIds, alteracao: { ...base, ilhaId: e.ilha === 'categoria' ? null : Number(e.ilha) } };
    case 'ADICIONAIS':
      return { produtoIds, alteracao: { ...base, acao: e.acao, adicionalIds: e.adicionalIds } };
    case 'PRECO':
      return { produtoIds, alteracao: { ...base, ...reajusteDaEscolha(e), precosNovos } };
    default:
      throw new Error('Escolha o que alterar');
  }
}
